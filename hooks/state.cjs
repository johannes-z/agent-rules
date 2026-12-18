'use strict';
const fs = require('node:fs');
const path = require('node:path');

const STATE_DIR = path.join(__dirname, '..', 'state');
const LOCK_TIMEOUT_MS = 6000;
const LOCK_RETRY_MS = 30;
const sleepCell = new Int32Array(new SharedArrayBuffer(4));

// Agents can run hooks in parallel; a lock directory serializes them across processes.
function acquireLock(lock) {
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      return;
    } catch (error) {
      if (error.code !== 'EEXIST' || Date.now() > deadline) {
        throw error;
      }
      Atomics.wait(sleepCell, 0, 0, LOCK_RETRY_MS);
    }
  }
}

/** Saves the state `update` changed, or deletes it when `update` returns `{ reset: true }`. */
function withSessionState(key, update) {
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const file = path.join(STATE_DIR, `${key}.json`);
  const lock = `${file}.lock`;
  acquireLock(lock);
  try {
    const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    const result = update(state);
    if (result?.reset) {
      fs.rmSync(file, { force: true });
      return undefined;
    }
    const temporary = `${file}.${process.pid}`;
    fs.writeFileSync(temporary, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(temporary, file);
    return result;
  } finally {
    fs.rmdirSync(lock);
  }
}

module.exports = { withSessionState };
