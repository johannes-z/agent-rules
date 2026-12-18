#!/usr/bin/env node
'use strict';
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { applyChanges, removeEmptyDirectories } = require('../install/apply.cjs');
const { createHookCommand } = require('../install/hook-config.cjs');
const { planInstall, planUninstall, readInstalledCommit, recordInstalledCommit } = require('../install/plan.cjs');
const { repository } = require('../package.json');

const USAGE = 'Usage: agent-rules install [<commit>] | agent-rules uninstall | agent-rules version | agent-rules list';
const REPOSITORY = repository.replace(/^github:/, '');
// Set for the copy that `install` starts at the chosen commit, so that copy installs itself instead of starting another.
const INSTALL_SELF_VARIABLE = 'AGENT_RULES_INSTALL_SELF';
const isWindows = process.platform === 'win32';
const FULL_COMMIT = /^[0-9a-f]{40}$/;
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
  if (changes.size === 0) {
    console.log('Already installed and verified.');
    return;
  }
  applyChanges(home, changes, backupDirectory(home));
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

async function fetchGitHub(resource) {
  const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/${resource}`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'agent-rules' },
  });
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status} ${response.statusText} for ${REPOSITORY}/${resource}`);
  }
  return response.json();
}

function latestCommit() {
  const result = spawnSync('git', ['ls-remote', `https://github.com/${REPOSITORY}.git`, 'HEAD'], { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    throw new Error(`Cannot read the latest commit of ${REPOSITORY}: ${result.error?.message ?? result.stderr.trim()}`);
  }
  const commit = result.stdout.split('\t')[0];
  if (!FULL_COMMIT.test(commit)) {
    throw new Error(`Unexpected answer for the latest commit of ${REPOSITORY}: ${result.stdout.trim()}`);
  }
  return commit;
}

// Runs the same runner that started this copy, so the hooks keep their runtime.
function runnerCommand(spec) {
  if (isRunByBun()) {
    return [findBun(), ['x', spec, 'install']];
  }
  if ((process.env.npm_config_user_agent ?? '').startsWith('pnpm/')) {
    return ['pnpm', ['dlx', spec, 'install']];
  }
  return ['npx', ['--yes', spec, 'install']];
}

// A cached runner copy may be any commit, so install always starts the requested or latest commit explicitly.
async function install(home, requested) {
  if (process.env[INSTALL_SELF_VARIABLE] === '1') {
    installSelf(home);
    return;
  }
  const commit = requested ? (await fetchGitHub(`commits/${requested}`)).sha : latestCommit();
  console.log('Installing commit', commit);
  const [command, args] = runnerCommand(`github:${REPOSITORY}#${commit}`);
  // npx and pnpm are .cmd shims on Windows, which Node.js starts only through a shell; the arguments are fixed.
  const result = spawnSync(command, args, {
    stdio: 'inherit',
    env: { ...process.env, [INSTALL_SELF_VARIABLE]: '1' },
    shell: isWindows && !path.isAbsolute(command),
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    return;
  }
  // The started copy cannot see its own commit, so the launcher records it.
  recordInstalledCommit(home, commit);
}

function version(home) {
  const commit = readInstalledCommit(home);
  if (commit === null) {
    console.log('No commit recorded. Run install to install the latest commit.');
  } else {
    console.log(commit);
  }
}

async function list(home) {
  const commits = await fetchGitHub('commits?per_page=20');
  const installed = readInstalledCommit(home);
  for (const { sha, commit } of commits) {
    const subject = commit.message.split('\n')[0];
    const marker = sha === installed ? '  (installed)' : '';
    console.log(`${sha.slice(0, 7)}  ${commit.committer.date.slice(0, 10)}  ${subject}${marker}`);
  }
}

const COMMANDS = { install, uninstall, version, list };
const [command, ...rest] = process.argv.slice(2);
const isValid =
  Object.hasOwn(COMMANDS, command ?? '') &&
  (command === 'install' ? rest.length <= 1 && rest.every((value) => COMMIT_ARGUMENT.test(value)) : rest.length === 0);
if (!isValid) {
  console.error(USAGE);
  process.exitCode = 1;
} else {
  Promise.resolve()
    .then(() => COMMANDS[command](os.homedir(), ...rest))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
