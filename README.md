# agent-rules

> [!NOTE]
> This project was developed with AI coding assistants under human direction. Every change was reviewed and tested by the maintainer before release. It comes without warranty.

One set of global instructions and one compliance check for three coding agents: Claude Code, OpenAI Codex CLI and GitHub Copilot CLI, on Windows, Linux and macOS.

## Features

- **Shared instructions.** [`AGENTS.md`](AGENTS.md) holds the rules every agent follows: communication style, Git rules, engineering principles and prompt review. Each agent reads the same file through a link.
- **Compliance skill.** [`skills/compliance/SKILL.md`](skills/compliance/SKILL.md) tells the agent how to review its own changes against those rules and the repository's instructions.
- **Enforcement.** Hooks block commits and the end of a turn until the agent has reviewed every file it changed. A reviewed, unchanged file is never asked about twice. See [How the review gate works](docs/how-it-works.md).
- **Safe install.** The installer backs up every file it changes, rolls back on error and does nothing when everything is already in place.

## Requirements

- Node.js 20 or later, as `node` on `PATH`
- Git
- Access to this private repository through your Git credentials

## Install and update

```bash
npx github:johannes-z/agent-rules install
```

Run the same command to update. It installs the default branch; append `#<tag or commit>` to install a specific version. If `npx` reuses an older cached copy, name the commit explicitly.

The installer:

- copies `AGENTS.md`, the compliance skill and the hooks into `~/.agents`
- links `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` and `~/.copilot/copilot-instructions.md` to `~/.agents/AGENTS.md`, and `~/.claude/skills/compliance/SKILL.md` to the skill (symlinks; hard links on Windows when symlinks are not permitted)
- adds its hooks to `~/.claude/settings.json`, `~/.codex/hooks.json` and `~/.copilot/hooks/compliance.json`, keeping your other settings and hooks
- removes files from earlier hand-copied installs (`~/.agents/install.cjs`, `~/.agents/test.cjs`, `~/.agents/README.md`) and copies of the compliance skill under `~/.codex/skills` and `~/.copilot/skills`
- backs up every file it changes to `~/.agents/backups/<timestamp>/`

The hooks run the copies in `~/.agents` with an absolute `node` path, so they work offline and never download anything. After switching Node versions with a version manager such as nvm, run the install command again.

After installing, start each agent once:

- **Claude Code:** `/hooks` lists the three entries.
- **Codex:** confirm the new hooks when it asks you to trust them.
- **Copilot CLI:** check that your version loads `~/.copilot/hooks/compliance.json`.

## Recommended Claude Code settings

The installer does not change these; add them to `~/.claude/settings.json` yourself:

```json
{
  "attribution": { "commit": "", "pr": "", "sessionUrl": false },
  "includeGitInstructions": false,
  "autoMemoryEnabled": false
}
```

- `attribution`: no co-author lines or session links in commits and pull requests, as `AGENTS.md` requires.
- `includeGitInstructions`: leaves out Claude Code's built-in Git instructions, so the Git rules in `AGENTS.md` apply.
- `autoMemoryEnabled`: turns off automatic memory.

## Changing the rules

Edit `AGENTS.md` or the skill in this repository, run the tests, push, and run the install command on each machine.

```bash
node test/hooks.test.cjs && node test/scenarios.test.cjs && node test/install.test.cjs
```

CI runs the same tests on Ubuntu, Windows and macOS.

## Uninstall

Remove the hook entries that run `adapter.cjs` from the three config files, and the links listed above. Or restore the original files from `~/.agents/backups/<timestamp>/`; its `manifest.json` lists which of them existed before.
