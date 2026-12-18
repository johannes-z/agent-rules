#!/usr/bin/env node
'use strict';
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { applyInstall } = require('../install/apply.cjs');
const { createHookCommand } = require('../install/hook-config.cjs');
const { planInstall } = require('../install/plan.cjs');

const USAGE = 'Usage: agent-rules install';

// Hooks need node itself, also when the installer runs under bunx.
function findNode() {
  const result = spawnSync('node', ['-p', 'process.execPath'], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error('node not found on PATH');
  }
  return result.stdout.trim();
}

function install() {
  const home = os.homedir();
  const adapter = path.join(home, '.agents', 'hooks', 'adapter.cjs');
  const changes = planInstall(home, path.join(__dirname, '..'), createHookCommand(findNode(), adapter));
  if (changes.size === 0) {
    console.log('Already installed and verified.');
    return;
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  applyInstall(home, changes, path.join(home, '.agents', 'backups', timestamp));
}

const args = process.argv.slice(2);
if (args.length !== 1 || args[0] !== 'install') {
  console.error(USAGE);
  process.exitCode = 1;
} else {
  install();
}
