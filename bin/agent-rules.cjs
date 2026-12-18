#!/usr/bin/env node
'use strict';
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { applyChanges, removeEmptyDirectories } = require('../install/apply.cjs');
const { createHookCommand } = require('../install/hook-config.cjs');
const { planInstall, planUninstall } = require('../install/plan.cjs');

const USAGE = 'Usage: agent-rules install | agent-rules uninstall';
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

function install(home) {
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

const COMMANDS = { install, uninstall };
const args = process.argv.slice(2);
if (args.length !== 1 || !Object.hasOwn(COMMANDS, args[0])) {
  console.error(USAGE);
  process.exitCode = 1;
} else {
  COMMANDS[args[0]](os.homedir());
}
