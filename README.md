# agent-rules

> [!NOTE]
> This project was developed with AI coding assistants under human direction. Every change was reviewed and tested by the maintainer before release. It comes without warranty.

Shared global instructions and a compliance review gate for Claude Code, OpenAI Codex CLI and GitHub Copilot CLI on Windows, Linux and macOS.

- [`AGENTS.md`](AGENTS.md): the rules every agent follows.
- [`skills/compliance/SKILL.md`](skills/compliance/SKILL.md): how an agent reviews its changes against those rules.
- Hooks that block commits and the end of a turn until the agent has reviewed every file it changed ([how it works](docs/how-it-works.md)).

## Requirements

- Node.js 20 or later, or Bun, on `PATH`
- Git

## Install

Run one of these. The hooks then run with the same runtime: Bun for `bunx`, Node.js for `npx` and `pnpx`.

```bash
npx github:johannes-z/agent-rules install
```

```bash
pnpx github:johannes-z/agent-rules install
```

```bash
bunx github:johannes-z/agent-rules install
```

The installer:

- copies `AGENTS.md`, the compliance skill and the hooks to `~/.agents`
- links `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.copilot/copilot-instructions.md` and `~/.claude/skills/compliance/SKILL.md` to those copies
- adds its hooks to `~/.claude/settings.json`, `~/.codex/hooks.json` and `~/.copilot/hooks/compliance.json`, keeping all other settings
- backs up every file it changes to a new folder in `~/.agents/backups`

Then start Codex once and confirm the new hooks when it asks.

## Upgrade

Set `VERSION` to a branch, tag or commit; naming it also bypasses an older cached copy. These scripts are for bash (Git Bash on Windows). Upgrade again after switching Node.js versions.

```bash
VERSION=main
npx "github:johannes-z/agent-rules#${VERSION}" install
```

```bash
VERSION=main
pnpx "github:johannes-z/agent-rules#${VERSION}" install
```

```bash
VERSION=main
bunx "github:johannes-z/agent-rules#${VERSION}" install
```

## Uninstall

Run one of these:

```bash
npx github:johannes-z/agent-rules uninstall
```

```bash
pnpx github:johannes-z/agent-rules uninstall
```

```bash
bunx github:johannes-z/agent-rules uninstall
```

It removes the hooks, the links and the files in `~/.agents`, keeps your other settings and any file you put in place of a link, and backs up every file it changes to `~/.agents/backups`.

## Recommended Claude Code settings

Add to `~/.claude/settings.json`:

```json
{
  "attribution": { "commit": "", "pr": "", "sessionUrl": false },
  "includeGitInstructions": false
}
```

- `attribution`: no co-author lines or session links in commits.
- `includeGitInstructions`: the Git rules in `AGENTS.md` replace Claude Code's built-in ones.

Optional: `"autoMemoryEnabled": false` keeps `AGENTS.md` the only source of rules. Memory is per machine, unversioned and Claude Code only, but it remembers project facts between sessions.

## Development

Node.js:

```bash
node test/hooks.test.cjs
node test/scenarios.test.cjs
node test/install.test.cjs
```

Bun:

```bash
bun test/hooks.test.cjs
bun test/scenarios.test.cjs
bun test/install.test.cjs
```

The install test needs both `node` and `bun` on `PATH`. CI runs both sets on Ubuntu, Windows and macOS.
