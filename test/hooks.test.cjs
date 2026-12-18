'use strict';
// End-to-end: runs the adapter as each agent would, with that agent's payload and reply format.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');

const adapter = path.join(__dirname, '..', 'hooks', 'adapter.cjs');
const stateDirectory = path.join(__dirname, '..', 'state');
const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rules-hooks-'));

const SHELL_TOOL = { claude: 'Bash', codex: 'Bash', copilot: 'powershell' };
const EDIT_TOOL = { claude: 'Write', codex: 'apply_patch', copilot: 'create' };

function createAgent(agent) {
  const session = randomUUID();
  const cwd = path.join(parent, agent);
  fs.mkdirSync(cwd);
  const target = path.join(cwd, 'test.md');
  const editInput = {
    claude: { file_path: target },
    codex: { command: '*** Add File: test.md' },
    copilot: { path: target },
  }[agent];

  /** Sends one hook event; returns the block or deny reason, or null when allowed. */
  const send = (phase, { command = '', edit = false } = {}) => {
    const tool = edit ? EDIT_TOOL[agent] : SHELL_TOOL[agent];
    const input = edit ? editInput : { command };
    const payload =
      agent === 'copilot'
        ? { cwd, sessionId: session, toolName: tool, toolArgs: JSON.stringify(input) }
        : { cwd, session_id: session, tool_name: tool, tool_input: input };
    const result = spawnSync(process.execPath, [adapter, agent, phase], {
      input: JSON.stringify(payload),
      encoding: 'utf8',
      timeout: 15000,
    });
    assert.equal(result.status, 0, result.stderr);
    if (!result.stdout.trim()) {
      return null;
    }
    const output = JSON.parse(result.stdout);
    const decision = output.hookSpecificOutput ?? output;
    if (phase === 'stop') {
      assert.equal(decision.decision, 'block');
      return decision.reason;
    }
    assert.equal(decision.permissionDecision, 'deny');
    return decision.permissionDecisionReason;
  };

  return {
    session,
    write: (text) => fs.writeFileSync(target, text),
    shell: (command) => send('pre', { command }),
    beforeEdit: () => send('pre', { edit: true }),
    afterEdit: () => send('post', { edit: true }),
    stop: () => send('stop'),
    git: (...args) => {
      const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
    },
  };
}

const receiptOf = (reason) => reason.match(/echo COMPLIANCE_REVIEWED_[a-f0-9]{64}/)[0];

for (const name of ['claude', 'codex', 'copilot']) {
  const agent = createAgent(name);

  // Nothing changed: everything passes.
  assert.equal(agent.shell('git status'), null);
  assert.equal(agent.stop(), null);

  // A native edit blocks the stop and commits until reviewed; a receipt for older content is refused.
  assert.equal(agent.beforeEdit(), null);
  agent.write('one');
  agent.afterEdit();
  const first = receiptOf(agent.stop());
  assert.match(agent.shell('git commit --dry-run'), /Compliance review/);
  agent.write('two');
  const second = receiptOf(agent.shell(first));
  assert.notEqual(first, second);
  assert.equal(agent.shell(second), null);
  assert.equal(agent.stop(), null);

  // A shell edit is found by the stop check.
  assert.equal(agent.shell('echo three > test.md'), null);
  agent.write('three');
  assert.match(agent.stop(), /test.md/);
  assert.equal(agent.shell(receiptOf(agent.shell('echo COMPLIANCE_STATUS'))), null);
  assert.equal(agent.stop(), null);

  // Staged content gates commits until reviewed; reviewed content may be committed repeatedly.
  agent.git('init', '-q');
  agent.git('add', '--', 'test.md');
  const third = receiptOf(agent.shell('git -C . commit --dry-run'));
  assert.match(agent.shell('echo COMPLIANCE_STATUS'), /test.md/);
  assert.equal(agent.shell(third), null);
  agent.write('four');
  agent.git('add', '--', 'test.md');
  const fourth = receiptOf(agent.shell('git commit --dry-run'));
  assert.notEqual(third, fourth);
  assert.equal(agent.shell(fourth), null);
  assert.equal(agent.shell('git commit --dry-run'), null);
  assert.equal(agent.shell('git commit --dry-run'), null);

  // New staged content gates the next commit again.
  agent.write('five');
  agent.git('add', '--', 'test.md');
  assert.match(agent.shell('git commit --dry-run'), /Compliance review/);

  const key = createHash('sha256').update(JSON.stringify([name, agent.session])).digest('hex');
  fs.rmSync(path.join(stateDirectory, `${key}.json`));
  console.log(`${name} passed`);
}

// With compliance turned off in settings.json, the installed hooks allow everything.
const agentsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-rules-agents-'));
fs.cpSync(path.dirname(adapter), path.join(agentsDirectory, 'hooks'), { recursive: true });
fs.writeFileSync(path.join(agentsDirectory, 'settings.json'), '{ "compliance": false }');
const statusEvent = { cwd: parent, session_id: randomUUID(), tool_name: 'Bash', tool_input: { command: 'echo COMPLIANCE_STATUS' } };
const disabled = spawnSync(process.execPath, [path.join(agentsDirectory, 'hooks', 'adapter.cjs'), 'claude', 'pre'], {
  input: JSON.stringify(statusEvent),
  encoding: 'utf8',
  timeout: 15000,
});
assert.equal(disabled.status, 0, disabled.stderr);
assert.equal(disabled.stdout, '', 'disabled compliance allows a status request');
assert.equal(fs.existsSync(path.join(agentsDirectory, 'state')), false, 'disabled compliance keeps no session state');
console.log('compliance off passed');
