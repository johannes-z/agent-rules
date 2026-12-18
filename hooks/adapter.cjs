'use strict';
const fs = require('node:fs');
const {run} = require('./compliance.cjs');
const [agent,phase] = process.argv.slice(2);
const copilot = agent === 'copilot';
function reply(result) {
  if (!result) return;
  if (result.warning) {
    console.error(result.warning);
    return;
  }
  const reason = result.reason;
  if (phase === 'stop') console.log(JSON.stringify({decision:'block',reason}));
  else if (phase === 'pre') {
    const deny = {permissionDecision:'deny',permissionDecisionReason:reason};
    console.log(JSON.stringify(copilot ? deny : {hookSpecificOutput:{hookEventName:'PreToolUse',...deny}}));
  } else console.error(reason);
}
try {
  const raw = JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
  const session = raw.session_id ?? raw.sessionId;
  const tool = raw.tool_name ?? raw.toolName ?? '';
  const shell = /^(bash|powershell|run_in_terminal|exec_command|shell_command)$/i.test(tool);
  const edit = /^(apply_patch|edit|write|multiedit|notebookedit|create|str_replace_editor)$/i.test(tool);
  if (phase === 'pre' && !shell && !edit || phase === 'post' && !edit) return;
  let input = raw.tool_input ?? raw.toolArgs ?? {};
  if (typeof input === 'string' && input.trim().startsWith('{')) input = JSON.parse(input);
  const command = shell && phase === 'pre' ? String(input.command ?? input.cmd ?? '').trim() : '';
  const commit = /(?:^|[\s;&|('"/\\])git(?:\.exe)?['"]?\s+(?:(?:-C|-c|--git-dir|--work-tree)\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s+|--?[^\s;&|]+\s+)*commit(?=$|[\s;&|)'"])/i.test(command);
  const result = run({agent,session,phase,command,commit,input,cwd:raw.cwd});
  reply(result);
} catch (error) {
  reply({reason:'Compliance hook failed: '+error.message});
  if (phase === 'post') process.exitCode = 1;
}
