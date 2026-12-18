'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const bin = path.join(__dirname, '..', 'bin', 'agent-rules.cjs');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rules-home-'));
const install = (...args) =>
  spawnSync(process.execPath, [bin, ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
const read = (name) => fs.readFileSync(path.join(home, name), 'utf8');
const json = (name) => JSON.parse(read(name));

assert.equal(install().status, 1, 'no command prints usage and fails');
assert.equal(install('uninstall').status, 1, 'unknown command fails');

fs.mkdirSync(path.join(home, '.claude'));
fs.writeFileSync(
  path.join(home, '.claude', 'settings.json'),
  JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }),
);
fs.mkdirSync(path.join(home, '.agents'));
fs.writeFileSync(path.join(home, '.agents', 'install.cjs'), 'old installer');

const first = install('install');
assert.equal(first.status, 0, first.stderr);
const backup = first.stdout.match(/Verified backup (.+)/)[1].trim();
assert.equal(fs.readFileSync(path.join(backup, '.agents', 'install.cjs'), 'utf8'), 'old installer');
assert.equal(fs.existsSync(path.join(home, '.agents', 'install.cjs')), false, 'obsolete file removed after backup');

for (const module of ['adapter', 'compliance', 'git', 'inventory', 'state']) {
  assert.ok(fs.existsSync(path.join(home, '.agents', 'hooks', `${module}.cjs`)), `${module}.cjs is installed`);
}

const rules = read('.agents/AGENTS.md');
for (const name of ['.claude/CLAUDE.md', '.codex/AGENTS.md', '.copilot/copilot-instructions.md']) {
  assert.equal(read(name), rules, name + ' shows AGENTS.md');
}
assert.equal(read('.claude/skills/compliance/SKILL.md'), read('.agents/skills/compliance/SKILL.md'));

const claude = json('.claude/settings.json');
assert.equal(claude.model, 'opus', 'unrelated settings are kept');
const commands = (hooks) => hooks.flatMap((group) => group.hooks.map((hook) => hook.command));
assert(commands(claude.hooks.Stop).includes('echo mine'), 'unrelated hooks are kept');
for (const event of ['PreToolUse', 'PostToolUse', 'Stop']) {
  assert(commands(claude.hooks[event]).some((c) => c.includes('adapter.cjs') && c.includes('claude')), event);
}
assert(commands(json('.codex/hooks.json').hooks.Stop).some((c) => /adapter\.cjs"? codex stop/.test(c)));
assert(json('.copilot/hooks/compliance.json').hooks.agentStop.some((h) => /adapter\.cjs"? copilot stop/.test(h.bash)));

const again = install('install');
assert.equal(again.status, 0, again.stderr);
assert.match(again.stdout, /Already installed and verified\./);
console.log('install passed: usage, backup, obsolete files, links, merged hook configs, idempotent rerun');
