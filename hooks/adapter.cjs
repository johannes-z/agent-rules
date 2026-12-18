'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { run } = require('./compliance.cjs');
const { readSettings } = require('./settings.cjs');

const SHELL_TOOLS = /^(bash|powershell|run_in_terminal|exec_command|shell_command)$/i;
const EDIT_TOOLS = /^(apply_patch|edit|write|multiedit|notebookedit|create|str_replace_editor)$/i;
const GIT_COMMIT =
  /(?:^|[\s;&|('"/\\])git(?:\.exe)?['"]?\s+(?:(?:-C|-c|--git-dir|--work-tree)\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s+|--?[^\s;&|]+\s+)*commit(?=$|[\s;&|)'"])/i;
const PATCH_FILE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;

const [agent, phase] = process.argv.slice(2);

function readEvent() {
  const raw = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
  let input = raw.tool_input ?? raw.toolArgs ?? {};
  // Copilot passes the tool arguments as a JSON string.
  if (typeof input === 'string' && input.trim().startsWith('{')) {
    input = JSON.parse(input);
  }
  return {
    session: raw.session_id ?? raw.sessionId,
    cwd: raw.cwd,
    tool: raw.tool_name ?? raw.toolName ?? '',
    input,
  };
}

function editedFiles(input) {
  const names = [input.file_path, input.notebook_path, input.path];
  const patch = typeof input === 'string' ? input : (input.input ?? input.command ?? '');
  for (const match of String(patch).matchAll(PATCH_FILE)) {
    names.push(match[1]);
  }
  return names.filter((name) => typeof name === 'string' && name !== '');
}

function reply(result) {
  if (!result) {
    return;
  }
  if (result.warning) {
    console.error(result.warning);
    return;
  }
  if (phase === 'stop') {
    console.log(JSON.stringify({ decision: 'block', reason: result.reason }));
  } else if (phase === 'pre') {
    const deny = { permissionDecision: 'deny', permissionDecisionReason: result.reason };
    const output = agent === 'copilot' ? deny : { hookSpecificOutput: { hookEventName: 'PreToolUse', ...deny } };
    console.log(JSON.stringify(output));
  } else {
    console.error(result.reason);
  }
}

function main() {
  if (!readSettings(path.join(__dirname, '..', 'settings.json')).compliance) {
    return;
  }
  const { session, cwd, tool, input } = readEvent();
  const isShell = SHELL_TOOLS.test(tool);
  const isEdit = EDIT_TOOLS.test(tool);
  if ((phase === 'pre' && !isShell && !isEdit) || (phase === 'post' && !isEdit)) {
    return;
  }
  const command = isShell && phase === 'pre' ? String(input.command ?? input.cmd ?? '').trim() : '';
  const result = run({
    agent,
    session,
    phase,
    cwd,
    command,
    commit: GIT_COMMIT.test(command),
    edited: phase === 'post' ? editedFiles(input) : [],
  });
  reply(result);
}

try {
  main();
} catch (error) {
  reply({ reason: `Compliance hook failed: ${error.message}` });
  if (phase === 'post') {
    process.exitCode = 1;
  }
}
