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

/** Builds `<runtime> <adapter> <agent> <phase>`; refuses paths that cannot be quoted safely for every shell. */
function createHookCommand(runtimePath, adapterPath) {
  if (/["$'^`%!\r\n]/.test(runtimePath + adapterPath)) {
    throw new Error('Cannot safely quote command paths');
  }
  return (agent, phase) => `${quote(runtimePath)} ${quote(adapterPath)} ${agent} ${phase}`;
}

function isOwnHook(hook) {
  return [hook.command, hook.bash, hook.powershell].some((command) => command && OWN_HOOK.test(command));
}

function emptyConfig(agent) {
  return agent === 'copilot' ? { version: 1 } : {};
}

function removeOwnHooks(agent, entries) {
  if (agent === 'copilot') {
    return entries.filter((hook) => !isOwnHook(hook));
  }
  return entries
    .map((group) => ({ ...group, hooks: group.hooks.filter((hook) => !isOwnHook(hook)) }))
    .filter((group) => group.hooks.length > 0);
}

function ownEntry(agent, phase, command) {
  if (agent === 'copilot') {
    const bash = isWindows ? command.replaceAll('\\', '/') : command;
    return { type: 'command', bash, timeoutSec: TIMEOUT_SECONDS };
  }
  const matcher = phase === 'stop' ? {} : { matcher: MATCHERS[agent][phase] };
  const shell = agent === 'claude' && isWindows ? { shell: 'powershell' } : {};
  return { ...matcher, hooks: [{ type: 'command', ...shell, command, timeout: TIMEOUT_SECONDS }] };
}

/** Returns `config` with this package's hooks replacing earlier ones; other hooks stay untouched. */
function withOwnHooks(agent, config, hookCommand) {
  const hooks = { ...config.hooks };
  for (const { phase, name, copilotName } of EVENTS) {
    const event = agent === 'copilot' ? copilotName : name;
    hooks[event] = [...removeOwnHooks(agent, hooks[event] ?? []), ownEntry(agent, phase, hookCommand(agent, phase))];
  }
  return { ...config, hooks };
}

/** Returns `config` without this package's hooks, dropping events and the `hooks` key once they are empty. */
function withoutOwnHooks(agent, config) {
  const hooks = {};
  for (const [event, entries] of Object.entries(config.hooks ?? {})) {
    const kept = removeOwnHooks(agent, entries);
    if (kept.length > 0) {
      hooks[event] = kept;
    }
  }
  const rest = { ...config };
  delete rest.hooks;
  return Object.keys(hooks).length > 0 ? { ...rest, hooks } : rest;
}

module.exports = { CONFIG_FILES, createHookCommand, emptyConfig, withOwnHooks, withoutOwnHooks };
