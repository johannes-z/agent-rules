'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execSync } = require('node:child_process');
const { run } = require('../hooks/compliance.cjs');
const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rules-scenarios-'));
const repo = path.join(parent, 'repo');
fs.mkdirSync(repo);
const sh = (c) => execSync(c, { cwd: repo, stdio: 'pipe' }).toString();
const CI = 'git ' + 'commit';
sh('git init -q && git config user.email t@t && git config user.name t && git config core.autocrlf false');
fs.writeFileSync(path.join(repo, '.gitignore'), 'out/\n');
fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
sh(`git add . && ${CI} -qm init`);
const session = 'test-' + Date.now();
let cwd = repo;
const ev = (phase, command = '', input = {}) =>
  run({ agent: 'claude', session, phase, command, commit: command.startsWith(CI), input, cwd });
const digestOf = (r) => r.reason.match(/COMPLIANCE_REVIEWED_([a-f0-9]{64})/)[1];
const write = (name, text) => {
  fs.writeFileSync(path.join(repo, name), text);
  ev('post', '', { file_path: path.join(repo, name) });
};
const review = () => {
  const r = ev('pre', 'echo COMPLIANCE_STATUS');
  assert(r && r.reason, 'a review is requested');
  assert.equal(ev('pre', 'echo COMPLIANCE_REVIEWED_' + digestOf(r)), undefined, 'receipt accepted');
  return r;
};
const pass = (name) => console.log('pass: ' + name);

ev('pre', 'ls');
write('a.txt', 'two\n');
review();
sh('git add a.txt');
assert.equal(ev('pre', `${CI} -m x`), undefined, 'commit after review needs no second review');
sh(`${CI} -qm x`);
assert.equal(ev('stop'), undefined, 'stop after commit needs no second review');
pass('edit, review, stage, commit, stop: one review');

ev('pre', 'ls');
write('a.txt', 'three\n');
review();
fs.writeFileSync(path.join(repo, 'a.txt'), 'four\n');
let r = ev('pre', `${CI} -am y`);
assert(r && r.reason.includes('a.txt'), 'change after review is gated');
ev('pre', 'echo COMPLIANCE_REVIEWED_' + digestOf(r));
fs.writeFileSync(path.join(repo, 'a.txt'), 'six\n');
sh('git add a.txt');
fs.writeFileSync(path.join(repo, 'a.txt'), 'four\n');
r = ev('pre', `${CI} -m z`);
assert(r && r.reason.includes('a.txt'), 'staged content differing from the reviewed file is gated');
ev('pre', 'echo COMPLIANCE_REVIEWED_' + digestOf(r));
sh(`${CI} -qm z`);
assert.equal(ev('stop'), undefined);
pass('changed or differently staged content after review is gated');

// The session starts in the non-repository parent, works in the repo, and stops in the parent (lowercase drive).
cwd = parent.replace(/^[A-Z]:/, (d) => d.toLowerCase());
ev('pre', 'ls');
cwd = repo;
write('a.txt', 'seven\n');
fs.mkdirSync(path.join(repo, 'out'), { recursive: true });
fs.writeFileSync(path.join(repo, 'out', 'report.html'), 'build output\n');
r = review();
assert(!r.reason.includes('report.html'), 'ignored build output is not listed');
sh(`git add a.txt && ${CI} -qm seven`);
cwd = parent.replace(/^[A-Z]:/, (d) => d.toLowerCase());
assert.equal(ev('stop'), undefined, 'stop in another directory honors the review');
pass('approvals hold across working directories; ignored output is skipped');

cwd = repo;
ev('pre', 'ls');
fs.writeFileSync(path.join(repo, 'b.txt'), 'someone else\n');
r = ev('pre', 'echo COMPLIANCE_REVIEWED_' + '0'.repeat(64));
assert(r && r.reason.includes('b.txt'), 'forged receipt rejected');
r = ev('stop');
assert(r && r.reason && r.reason.includes('b.txt'), 'first stop blocks on the unreviewed file');
r = ev('stop');
assert(r && r.warning && !r.reason, 'second stop warns instead of blocking again');
assert(ev('pre', `${CI} -am b`).reason.includes('b.txt'), 'commit stays gated');
fs.writeFileSync(path.join(repo, 'b.txt'), 'changed again\n');
r = ev('stop');
assert(r && r.reason, 'a new change blocks the stop once more');
pass('unreviewed files block a stop once per change; commits stay gated');
