'use strict';
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;
const TIMEOUT_MS = 5000;

// Git reports R:/ where the shell reports r:\, so every path gets an upper-case drive letter.
function absolutePath(...parts) {
  return path.resolve(...parts).replace(/^[a-z]:/, (drive) => drive.toUpperCase());
}

function runGit(cwd, args, input) {
  const result = spawnSync('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], {
    cwd,
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: TIMEOUT_MS,
    maxBuffer: MAX_OUTPUT_BYTES,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' },
  });
  if (result.error) {
    throw result.error;
  }
  return result;
}

function git(cwd, args, input) {
  const result = runGit(cwd, args, input);
  if (result.status !== 0) {
    throw new Error(`Cannot inspect Git ${args[0]} (exit ${result.status})`);
  }
  return result.stdout;
}

function repositoryRoot(cwd) {
  const result = runGit(cwd, ['rev-parse', '--show-toplevel']);
  if (result.status === 0) {
    return absolutePath(result.stdout.trimEnd());
  }
  if (result.stderr.includes('not a git repository')) {
    return undefined;
  }
  throw new Error(`Cannot inspect Git rev-parse (exit ${result.status})`);
}

module.exports = { absolutePath, git, repositoryRoot };
