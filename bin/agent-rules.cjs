#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { applyChanges, removeEmptyDirectories } = require('../install/apply.cjs');
const { describeCommit, describeInstall } = require('../install/describe.cjs');
const { createHookCommand } = require('../install/hook-config.cjs');
const { DEFAULT_SETTINGS, readSettings } = require('../hooks/settings.cjs');
const {
  SETTINGS_FILE,
  planInstall,
  planUninstall,
  readInstalledCommit,
  recordInstalledCommit,
} = require('../install/plan.cjs');
const { repository } = require('../package.json');

const SETTING_NAMES = Object.keys(DEFAULT_SETTINGS);
const USAGE = [
  'Usage: agent-rules install [<commit>] | agent-rules uninstall | agent-rules version | agent-rules list',
  `       agent-rules config [${SETTING_NAMES.join('|')} on|off]`,
].join('\n');
const REPOSITORY = repository.replace(/^github:/, '');
// Tells the copy started at the chosen commit to run the command itself; earlier commits read this name, so it stays.
const RUN_HERE_VARIABLE = 'AGENT_RULES_INSTALL_SELF';
const isWindows = process.platform === 'win32';
const COMMIT_ARGUMENT = /^[0-9a-f]{7,40}$/;
// Deepest first, so a parent is only removed once its children are gone.
const DIRECTORIES_LEFT_BY_UNINSTALL = [
  '.claude/skills/compliance',
  '.agents/skills/compliance',
  '.agents/skills',
  '.agents/hooks',
  '.agents/state',
  '.copilot/hooks',
];

// bunx runs this file with node because of its shebang, but sets the user agent; `bunx --bun` runs it as bunx.
function isRunByBun() {
  return process.versions.bun !== undefined || (process.env.npm_config_user_agent ?? '').startsWith('bun/');
}

// Asks the runtime on PATH for its own path, since process.execPath may be node under bunx or bunx itself.
function findRuntime(name) {
  const result = spawnSync(name, ['-p', 'process.execPath'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`${name} not found on PATH`);
  }
  return result.stdout.trim();
}

// `bunx --bun` runs this file as bunx and puts a temporary bun shim first on PATH; the real bun sits next to bunx.
function findBun() {
  if (process.versions.bun === undefined) {
    return findRuntime('bun');
  }
  const executable = path.basename(process.execPath);
  if (!executable.startsWith('bunx')) {
    return process.execPath;
  }
  return path.join(path.dirname(process.execPath), executable.replace(/^bunx/, 'bun'));
}

function backupDirectory(home) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  return path.join(home, '.agents', 'backups', timestamp);
}

function installSelf(home) {
  const adapter = path.join(home, '.agents', 'hooks', 'adapter.cjs');
  const runtime = isRunByBun() ? findBun() : findRuntime('node');
  const changes = planInstall(home, path.join(__dirname, '..'), createHookCommand(runtime, adapter));
  // The launcher reports the result, so files that already match need no message here.
  if (changes.size > 0) {
    applyChanges(home, changes, backupDirectory(home));
  }
}

function uninstall(home) {
  const changes = planUninstall(home);
  if (changes.size === 0) {
    console.log('Not installed.');
    return;
  }
  const backups = backupDirectory(home);
  applyChanges(home, changes, backups);
  removeEmptyDirectories(home, DIRECTORIES_LEFT_BY_UNINSTALL);
  console.log('Uninstalled. Earlier versions of changed files are in', path.dirname(backups));
}

function runGit(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.error) {
    throw result.error;
  }
  return result;
}

/** Runs `use` with the repository's commits, from a temporary clone that holds no file contents. */
function withHistory(use) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rules-history-'));
  try {
    const clone = runGit(['clone', '--quiet', '--bare', '--filter=tree:0', `https://github.com/${REPOSITORY}.git`, directory]);
    if (clone.status !== 0) {
      throw new Error(`Cannot clone ${REPOSITORY}: ${clone.stderr.trim()}`);
    }
    return use((...args) => runGit(['-C', directory, ...args]));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

const parseCommit = (line) => {
  const [sha, seconds, subject] = line.split('\t');
  return { sha, date: new Date(Number(seconds) * 1000).toISOString(), subject };
};

/** Resolves a hash, short hash or `HEAD` to `{ sha, date, subject }`, or `null` when the repository lacks it. */
function findCommit(git, ref) {
  const log = git('log', '-1', '--format=%H%x09%ct%x09%s', `${ref}^{commit}`, '--');
  return log.status === 0 ? parseCommit(log.stdout.trim()) : null;
}

/** Subjects of the commits reachable from `to` but not from `from`, newest first. */
function commitSubjects(git, from, to) {
  const log = git('log', '--no-merges', '--format=%s', `${from}..${to}`, '--');
  if (log.status !== 0) {
    throw new Error(`Cannot list the commits from ${from} to ${to}: ${log.stderr.trim()}`);
  }
  return log.stdout.split('\n').filter(Boolean);
}

// Runs the same runner that started this copy, so the hooks keep their runtime.
function runnerCommand(spec, args) {
  if (isRunByBun()) {
    return [findBun(), ['x', spec, ...args]];
  }
  if ((process.env.npm_config_user_agent ?? '').startsWith('pnpm/')) {
    return ['pnpm', ['dlx', spec, ...args]];
  }
  return ['npx', ['--yes', spec, ...args]];
}

/** Runs this tool at `commit` with `args` and returns its exit code. */
function runAt(commit, args) {
  const [command, runnerArgs] = runnerCommand(`github:${REPOSITORY}#${commit}`, args);
  // npx and pnpm are .cmd shims on Windows, which Node.js starts only through a shell; the arguments are validated.
  const result = spawnSync(command, runnerArgs, {
    stdio: 'inherit',
    env: { ...process.env, [RUN_HERE_VARIABLE]: '1' },
    shell: isWindows && !path.isAbsolute(command),
  });
  if (result.error) {
    throw result.error;
  }
  return result.status ?? 1;
}

function launchInstall(home, requested) {
  const previous = readInstalledCommit(home);
  const [from, to, subjects] = withHistory((git) => {
    // A recorded commit can vanish from the repository, for example after a force push.
    const installed = previous ? (findCommit(git, previous) ?? { sha: previous, date: null }) : null;
    const target = findCommit(git, requested ?? 'HEAD');
    const inRepository = installed !== null && installed.date !== null && target !== null;
    return [installed, target, inRepository ? commitSubjects(git, installed.sha, target.sha) : []];
  });
  if (to === null) {
    throw new Error(`No commit ${requested} in ${REPOSITORY}`);
  }
  const status = runAt(to.sha, ['install']);
  if (status !== 0) {
    process.exitCode = status;
    return;
  }
  // The started copy cannot see its own commit, so the launcher records it.
  recordInstalledCommit(home, to.sha);
  console.log(describeInstall(from, to, subjects));
}

// A cached runner copy may be any commit, so every command runs at the installed commit, or the newest before any install.
function launch(home, command, rest) {
  if (command === 'install') {
    launchInstall(home, rest[0]);
    return;
  }
  const commit = readInstalledCommit(home) ?? withHistory((git) => findCommit(git, 'HEAD')).sha;
  process.exitCode = runAt(commit, [command, ...rest]);
}

function version(home) {
  const commit = readInstalledCommit(home);
  if (commit === null) {
    console.log('No commit recorded. Run install to install the latest commit.');
  } else {
    console.log(commit);
  }
}

function list(home) {
  const log = withHistory((git) => git('log', '-20', '--format=%H%x09%ct%x09%s', 'HEAD'));
  if (log.status !== 0) {
    throw new Error(`Cannot list the commits of ${REPOSITORY}: ${log.stderr.trim()}`);
  }
  const installed = readInstalledCommit(home);
  for (const commit of log.stdout.trim().split('\n').map(parseCommit)) {
    const marker = commit.sha === installed ? '  (installed)' : '';
    console.log(`${describeCommit(commit)}  ${commit.subject}${marker}`);
  }
}

function config(home, name, value) {
  const file = path.join(home, '.agents', SETTINGS_FILE);
  const settings = readSettings(file);
  if (name === undefined) {
    for (const [setting, enabled] of Object.entries(settings)) {
      console.log(`${setting}: ${enabled ? 'on' : 'off'}`);
    }
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ...settings, [name]: value === 'on' }, null, 2)}\n`);
  console.log(`${name}: ${value}`);
  const installed = readInstalledCommit(home);
  if (installed === null) {
    console.log('Takes effect with the next install.');
    return;
  }
  // This copy is the installed commit, so installing itself applies the setting to AGENTS.md without upgrading.
  installSelf(home);
}

const COMMANDS = { install: installSelf, uninstall, version, list, config };
const ARGUMENTS_VALID = {
  install: (rest) => rest.length <= 1 && rest.every((value) => COMMIT_ARGUMENT.test(value)),
  config: (rest) => rest.length === 0 || (rest.length === 2 && SETTING_NAMES.includes(rest[0]) && ['on', 'off'].includes(rest[1])),
};
const [command, ...rest] = process.argv.slice(2);
const isValid = Object.hasOwn(COMMANDS, command ?? '') && (ARGUMENTS_VALID[command]?.(rest) ?? rest.length === 0);
if (!isValid) {
  console.error(USAGE);
  process.exitCode = 1;
} else {
  const home = os.homedir();
  Promise.resolve()
    .then(() => (process.env[RUN_HERE_VARIABLE] === '1' ? COMMANDS[command](home, ...rest) : launch(home, command, rest)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
