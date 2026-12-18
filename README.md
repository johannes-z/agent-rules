# agent-rules

> [!NOTE]
> This project was developed with AI coding assistants under human direction. Every change was reviewed and tested by the maintainer before release. It comes without warranty.

Shared global instructions and a compliance review gate for Claude Code, OpenAI Codex CLI and GitHub Copilot CLI on Windows, Linux and macOS.

- [`AGENTS.md`](AGENTS.md): the rules every agent follows.
- [`skills/compliance/SKILL.md`](skills/compliance/SKILL.md): how an agent reviews its changes against those rules.
- Hooks that block commits and the end of a turn until the agent has reviewed every file it changed. See [how the review gate works](docs/how-it-works.md).

## Requirements

- Node.js 20 or later, as `node` on `PATH`
- Git

## Install or update

Use any one of these:

```bash
npx github:johannes-z/agent-rules install
```

```bash
pnpx github:johannes-z/agent-rules install
```

```bash
bunx github:johannes-z/agent-rules install
```

To install a specific commit, append it to the repository name, for example `npx github:johannes-z/agent-rules#<commit> install`.

The installer:

- copies `AGENTS.md`, the compliance skill and the hooks to `~/.agents`
- links `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.copilot/copilot-instructions.md` and `~/.claude/skills/compliance/SKILL.md` to those copies
- adds its hooks to `~/.claude/settings.json`, `~/.codex/hooks.json` and `~/.copilot/hooks/compliance.json` and keeps all other settings
- backs up every file it changes to `~/.agents/backups/<timestamp>/`

After installing, start Codex once and confirm the new hooks when it asks. After switching Node.js versions, install again.

## Recommended Claude Code settings

Add to `~/.claude/settings.json`:

```json
{
  "attribution": { "commit": "", "pr": "", "sessionUrl": false },
  "includeGitInstructions": false
}
```

This removes co-author lines and session links from commits and lets the Git rules in `AGENTS.md` replace Claude Code's built-in ones.

Optionally, add `"autoMemoryEnabled": false` to keep `AGENTS.md` the only source of rules. Automatic memory is per machine, unversioned and Claude Code only, so it can drift from `AGENTS.md`; in exchange, Claude Code remembers project facts and corrections between sessions.

## Development

```bash
node test/hooks.test.cjs
node test/scenarios.test.cjs
node test/install.test.cjs
```

CI runs these tests on Ubuntu, Windows and macOS.

## Uninstall

Restore the files listed in `~/.agents/backups/<timestamp>/manifest.json` from that folder, or remove the hook entries that run `adapter.cjs` and the links listed above.
