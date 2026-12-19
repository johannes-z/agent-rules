'use strict';
// Review-gate scenarios: a repository inside a non-repository parent, driven through `run` directly.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { run } = require('../hooks/compliance.cjs');

const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rules-scenarios-'));
const repo = path.join(parent, 'repo');
const session = `test-${Date.now()}`;
const lowerCaseDrive = (folder) => folder.replace(/^[A-Z]:/, (drive) => drive.toLowerCase());
let cwd = repo;

const sh = (command) => execSync(command, { cwd: repo, stdio: 'pipe' }).toString();
const send = (phase, { command = '', edited = [] } = {}) =>
  run({ agent: 'claude', session, phase, cwd, command, commit: command.startsWith('git commit'), edited });
const shell = (command) => send('pre', { command });
const stop = () => send('stop');
const receiptFor = (result) => `echo COMPLIANCE_REVIEWED_${result.reason.match(/COMPLIANCE_REVIEWED_([a-f0-9]{64})/)[1]}`;
const file = (name) => path.join(repo, name);
const writeOutside = (name, text) => fs.writeFileSync(file(name), text);
const edit = (name, text) => {
  writeOutside(name, text);
  send('post', { edited: [file(name)] });
};
const review = () => {
  const result = shell('echo COMPLIANCE_STATUS');
  assert.ok(result?.reason, 'a review is requested');
  assert.equal(shell(receiptFor(result)), undefined, 'the receipt is accepted');
  return result;
};

fs.mkdirSync(repo);
sh('git init -q && git config user.email t@t && git config user.name t && git config core.autocrlf false');
writeOutside('.gitignore', 'out/\n');
writeOutside('a.txt', 'one\n');
sh('git add . && git commit -qm init');

// One review covers staging, the commit and the stop.
shell('ls');
edit('a.txt', 'two\n');
review();
sh('git add a.txt');
assert.equal(shell('git commit -m x'), undefined, 'commit after review needs no second review');
sh('git commit -qm x');
assert.equal(stop(), undefined, 'stop after commit needs no second review');
console.log('pass: edit, review, stage, commit, stop: one review');

// A review in one turn covers committing the same content in the next.
shell('ls');
edit('a.txt', 'reviewed last turn\n');
review();
assert.equal(stop(), undefined, 'a reviewed turn stops cleanly');
shell('ls');
assert.equal(shell('git commit -am w'), undefined, 'commit in the next turn needs no second review');
sh('git commit -qam w');
assert.equal(stop(), undefined, 'stop after that commit needs no second review');
console.log('pass: approvals carry over to the next turn');

// Content changed after the review, or staged differently, is gated again.
shell('ls');
edit('a.txt', 'three\n');
review();
writeOutside('a.txt', 'four\n');
let result = shell('git commit -am y');
assert.ok(result?.reason.includes('a.txt'), 'a change after review is gated');
shell(receiptFor(result));
writeOutside('a.txt', 'six\n');
sh('git add a.txt');
writeOutside('a.txt', 'four\n');
result = shell('git commit -m z');
assert.ok(result?.reason.includes('a.txt'), 'staged content other than the reviewed file is gated');
shell(receiptFor(result));
sh('git commit -qm z');
assert.equal(stop(), undefined);
console.log('pass: changed or differently staged content after review is gated');

// The session starts in the non-repository parent (lower-case drive letter), works in the repository and stops in the parent.
cwd = lowerCaseDrive(parent);
shell('ls');
cwd = repo;
edit('a.txt', 'seven\n');
fs.mkdirSync(file('out'), { recursive: true });
writeOutside('out/report.html', 'build output\n');
result = review();
assert.ok(!result.reason.includes('report.html'), 'ignored build output is not listed');
sh('git add a.txt && git commit -qm seven');
cwd = lowerCaseDrive(parent);
assert.equal(stop(), undefined, 'a stop in another directory honors the review');
console.log('pass: approvals hold across working directories; ignored output is skipped');

// Unreviewed files block a stop once per change; commits stay gated.
cwd = repo;
shell('ls');
writeOutside('b.txt', 'someone else\n');
result = shell(`echo COMPLIANCE_REVIEWED_${'0'.repeat(64)}`);
assert.ok(result?.reason.includes('b.txt'), 'a forged receipt is refused');
result = stop();
assert.ok(result?.reason?.includes('b.txt'), 'the first stop blocks on the unreviewed file');
result = stop();
assert.ok(result?.warning && !result.reason, 'the second stop warns instead of blocking again');
assert.ok(shell('git commit -am b').reason.includes('b.txt'), 'the commit stays gated');
writeOutside('b.txt', 'changed again\n');
assert.ok(stop()?.reason, 'a new change blocks the stop once more');
console.log('pass: unreviewed files block a stop once per change; commits stay gated');

const key = createHash('sha256').update(JSON.stringify(['claude', session])).digest('hex');
fs.rmSync(path.join(__dirname, '..', 'state', `${key}.json`));
