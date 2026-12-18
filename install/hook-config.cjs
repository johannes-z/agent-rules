'use strict';

const TIMEOUT_SECONDS = 20;
const CONFIG_FILES = {
  claude: '.claude/settings.json',
  codex: '.codex/hooks.json',
  copilot: '.copilot/hooks/compliance.json',
};
const EVENTS = [
  { phase: 'pre', name: 'PreToolUse', copilotName: 'preToolUse' },
  { phase: 'post', name: 'PostToolUse', copilotName: 'postToolUse' },
  { phase: 'stop', name: 'Stop', copilotName: 'agentStop' },
];
const MATCHERS = {
  claude: {
    pre: '^(Bash|PowerShell|Edit|Write|NotebookEdit|MultiEdit)$',
    post: '^(Edit|Write|NotebookEdit|MultiEdit)$',
  },
  codex: {
    pre: '^(Bash|apply_patch)$',
    post: '^apply_patch$',
  },
};
// Also matches the Python and PowerShell hooks of earlier versions, so updates replace them.
const OWN_HOOK = /[\\/](require-compliance\.(py|ps1)|adapter\.cjs)(["' ]|$)/;
const isWindows = process.platform === 'win32';

function quote(value) {
  return /^[A-Za-z0-9_:.\\/-]+$/.test(value) ? value : `"${value}"`;
}

/** Builds `<node> <adapter> <agent> <phase>`; refuses paths that cannot be quoted safely for every shell. */
function createHookCommand(nodePath, adapterPath) {
  if (/["$'^`%!\r\n]/.test(nodePath + adapterPath)) {
    throw new Error('Cannot safely quote command paths');
  }
  return (agent, phase) => `${quote(nodePath)} ${quote(adapterPath)} ${agent} ${phase}`;
}

function isOwnHook(hook) {
  return [hook.command, hook.bash, hook.powershell].some((command) => command && OWN_HOOK.test(command));
}

function emptyConfig(agent) {
  return agent === 'copilot' ? { version: 1 } : {};
}

function copilotEntries(existing, command) {
  const bash = isWindows ? command.replaceAll('\\', '/') : command;
  return [...existing.filter((hook) => !isOwnHook(hook)), { type: 'command', bash, timeoutSec: TIMEOUT_SECONDS }];
}

function groupedEntries(agent, phase, existing, command) {
  const kept = existing
    .map((group) => ({ ...group, hooks: group.hooks.filter((hook) => !isOwnHook(hook)) }))
    .filter((group) => group.hooks.length > 0);
  const matcher = phase === 'stop' ? {} : { matcher: MATCHERS[agent][phase] };
  const shell = agent === 'claude' && isWindows ? { shell: 'powershell' } : {};
  return [...kept, { ...matcher, hooks: [{ type: 'command', ...shell, command, timeout: TIMEOUT_SECONDS }] }];
}

/** Returns `config` with this package's hooks replacing earlier ones; other hooks stay untouched. */
function withOwnHooks(agent, config, hookCommand) {
  const hooks = { ...config.hooks };
  for (const { phase, name, copilotName } of EVENTS) {
    const command = hookCommand(agent, phase);
    if (agent === 'copilot') {
      hooks[copilotName] = copilotEntries(hooks[copilotName] ?? [], command);
    } else {
      hooks[name] = groupedEntries(agent, phase, hooks[name] ?? [], command);
    }
  }
  return { ...config, hooks };
}

module.exports = { CONFIG_FILES, createHookCommand, emptyConfig, withOwnHooks };
