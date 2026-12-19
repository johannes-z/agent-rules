'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');

const bin = path.join(__dirname, '..', 'bin', 'agent-rules.cjs');
const newHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rules-home-'));
const executableOf = (runtime) => spawnSync(runtime, ['-p', 'process.execPath'], { encoding: 'utf8' }).stdout.trim();
const { recordInstalledCommit } = require('../install/plan.cjs');
const { describeInstall } = require('../install/describe.cjs');

/**
 * Runs the installer with node, as npx and pnpx do; `userAgent` imitates the runner that started it.
 * `install` acts as the copy started at the chosen commit, so this checkout is installed offline.
 */
function runInstaller(home, args, userAgent) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, AGENT_RULES_INSTALL_SELF: '1' };
  delete env.npm_config_user_agent;
  if (userAgent) {
    env.npm_config_user_agent = userAgent;
  }
  return spawnSync('node', [bin, ...args], { encoding: 'utf8', env });
}

const home = newHome();
const install = (...args) => runInstaller(home, args);
const read = (name) => fs.readFileSync(path.join(home, name), 'utf8');
const json = (name) => JSON.parse(read(name));
const commands = (hooks) => hooks.flatMap((group) => group.hooks.map((hook) => hook.command));

assert.equal(install().status, 1, 'no command prints usage and fails');
assert.equal(install('remove').status, 1, 'unknown command fails');
assert.equal(install('install', 'main').status, 1, 'install accepts only a commit hash');
assert.equal(install('install', 'abc').status, 1, 'install rejects hashes shorter than 7 characters');
assert.equal(install('version', 'abc1234').status, 1, 'other commands take no argument');

fs.mkdirSync(path.join(home, '.claude'));
fs.writeFileSync(
  path.join(home, '.claude', 'settings.json'),
  JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }),
);
fs.mkdirSync(path.join(home, '.agents'));
fs.writeFileSync(path.join(home, '.agents', 'install.cjs'), 'old installer');

const versionOutput = () => install('version').stdout.trim();
assert.match(versionOutput(), /No commit recorded/, 'version before install');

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
  assert.equal(read(name), rules, `${name} shows AGENTS.md`);
}
assert.equal(read('.claude/skills/compliance/SKILL.md'), read('.agents/skills/compliance/SKILL.md'));

const claude = json('.claude/settings.json');
assert.equal(claude.model, 'opus', 'unrelated settings are kept');
assert.ok(commands(claude.hooks.Stop).includes('echo mine'), 'unrelated hooks are kept');
for (const event of ['PreToolUse', 'PostToolUse', 'Stop']) {
  assert.ok(commands(claude.hooks[event]).some((c) => c.includes('adapter.cjs') && c.includes('claude')), event);
}
assert.ok(commands(json('.codex/hooks.json').hooks.Stop).some((c) => /adapter\.cjs"? codex stop/.test(c)));
assert.ok(json('.copilot/hooks/compliance.json').hooks.agentStop.some((h) => /adapter\.cjs"? copilot stop/.test(h.bash)));

const node = executableOf('node');
assert.ok(commands(claude.hooks.Stop).some((c) => c.startsWith(node)), 'npx and pnpx installs run the hooks with node');

const again = install('install');
assert.equal(again.status, 0, again.stderr);
assert.equal(again.stdout, '', 'files that already match change nothing and print nothing');
// Settings default to on, render AGENTS.md without markers, and drop the sections they turn off.
assert.deepEqual(json('.agents/settings.json'), { promptTips: true, compliance: true }, 'install writes default settings');
assert.doesNotMatch(rules, /agent-rules:/, 'installed AGENTS.md has no section markers');
assert.match(rules, /## Prompt Review/);
assert.match(rules, /## Compliance/);
fs.writeFileSync(path.join(home, '.agents', 'settings.json'), '{ "promptTips": false }');
const tipsOff = install('install');
assert.equal(tipsOff.status, 0, tipsOff.stderr);
assert.deepEqual(json('.agents/settings.json'), { promptTips: false, compliance: true }, 'missing settings get defaults');
assert.doesNotMatch(read('.claude/CLAUDE.md'), /## Prompt Review/, 'linked instructions drop turned-off sections');
assert.match(read('.claude/CLAUDE.md'), /## Compliance/);
fs.writeFileSync(path.join(home, '.agents', 'settings.json'), '{ "promptTips": true, "colour": true }');
assert.match(install('install').stderr, /Unknown setting colour/, 'unknown settings fail the install');
assert.doesNotMatch(read('.agents/AGENTS.md'), /## Prompt Review/, 'a failed install changes nothing');
fs.writeFileSync(path.join(home, '.agents', 'settings.json'), '{}');
assert.equal(install('install').status, 0);
assert.equal(read('.claude/CLAUDE.md'), rules, 'turning a setting back on restores its section');

const commit = 'a'.repeat(40);
recordInstalledCommit(home, commit);
assert.equal(versionOutput(), commit, 'version shows the recorded commit');

// An upgrade replaces linked files, which symlinks already show before their own step runs.
fs.writeFileSync(path.join(home, '.agents', 'AGENTS.md'), 'older rules');
fs.writeFileSync(path.join(home, '.agents', 'skills', 'compliance', 'SKILL.md'), 'older skill');
const upgrade = install('install');
assert.equal(upgrade.status, 0, upgrade.stderr);
assert.equal(read('.claude/CLAUDE.md'), rules, 'links show the upgraded AGENTS.md');
assert.equal(read('.claude/skills/compliance/SKILL.md'), read('.agents/skills/compliance/SKILL.md'));

// Uninstall keeps other settings and hooks, and a file the user put in place of a link.
fs.rmSync(path.join(home, '.codex', 'AGENTS.md'));
fs.writeFileSync(path.join(home, '.codex', 'AGENTS.md'), 'my own codex rules');
const removed = install('uninstall');
assert.equal(removed.status, 0, removed.stderr);
const kept = json('.claude/settings.json');
assert.equal(kept.model, 'opus', 'uninstall keeps unrelated settings');
assert.deepEqual(commands(kept.hooks.Stop), ['echo mine'], 'uninstall keeps only unrelated hooks');
assert.equal(kept.hooks.PreToolUse, undefined, 'events left empty are removed');
assert.equal(read('.codex/AGENTS.md'), 'my own codex rules', 'a replaced link stays');
assert.match(versionOutput(), /No commit recorded/, 'uninstall removes the commit record');
for (const name of [
  '.codex/hooks.json',
  '.copilot/hooks/compliance.json',
  '.claude/CLAUDE.md',
  '.copilot/copilot-instructions.md',
  '.claude/skills/compliance',
  '.agents/AGENTS.md',
  '.agents/settings.json',
  '.agents/hooks',
  '.agents/skills',
]) {
  assert.equal(fs.existsSync(path.join(home, name)), false, `${name} is removed`);
}
assert.ok(fs.readdirSync(path.join(home, '.agents', 'backups')).length >= 2, 'backups are kept');
assert.match(install('uninstall').stdout, /Not installed\./);
assert.equal(install('constructor').status, 1, 'only known commands run');
assert.equal(install('config', 'promptTips', 'maybe').status, 1, 'config accepts only on or off');

const configHome = newHome();
const configured = runInstaller(configHome, ['config', 'promptTips', 'off']);
assert.equal(configured.status, 0, configured.stderr);
assert.match(configured.stdout, /Takes effect with the next install/, 'config before any install only saves the setting');
assert.equal(runInstaller(configHome, ['config']).stdout, 'promptTips: off\ncompliance: on\n');
assert.equal(runInstaller(configHome, ['install']).status, 0);
assert.doesNotMatch(fs.readFileSync(path.join(configHome, '.agents', 'AGENTS.md'), 'utf8'), /## Prompt Review/);

const bunHome = newHome();
const viaBunx = runInstaller(bunHome, ['install'], 'bun/1.5.0 npm/? node/v26.12.1');
assert.equal(viaBunx.status, 0, viaBunx.stderr);
const bunStop = JSON.parse(fs.readFileSync(path.join(bunHome, '.claude', 'settings.json'), 'utf8')).hooks.Stop;
assert.ok(commands(bunStop).some((c) => c.startsWith(executableOf('bun'))), 'bunx installs run the hooks with bun');
assert.equal(runInstaller(bunHome, ['uninstall']).status, 0);
for (const name of ['.claude/settings.json', '.codex/hooks.json', '.copilot/hooks/compliance.json']) {
  assert.equal(fs.existsSync(path.join(bunHome, name)), false, `${name} created by install is removed when left empty`);
}

const older = { sha: 'a'.repeat(40), date: '2026-01-01T10:00:00.000Z' };
const newer = { sha: 'b'.repeat(40), date: '2026-01-02T11:30:00.000Z' };
assert.equal(
  describeInstall(older, newer, ['docs: reword', 'fix(hooks): keep approvals', 'chore: tidy', 'feat!: drop node 18']),
  'Upgraded from aaaaaaa (2026-01-01 10:00 UTC) to bbbbbbb (2026-01-02 11:30 UTC)\n  - fix(hooks): keep approvals\n  - feat!: drop node 18',
  'an upgrade lists its feat and fix commits indented below',
);
assert.equal(
  describeInstall(newer, older, ['fix: anything']),
  'Downgraded from bbbbbbb (2026-01-02 11:30 UTC) to aaaaaaa (2026-01-01 10:00 UTC)',
  'a downgrade lists no changes',
);
assert.equal(
  describeInstall({ sha: older.sha, date: null }, newer, []),
  'Upgraded from aaaaaaa (no longer in the repository) to bbbbbbb (2026-01-02 11:30 UTC)',
);

console.log('install passed: usage, backup, obsolete files, links, merged hook configs, runtime, idempotent rerun, settings, config, version, upgrade, uninstall, changes');
