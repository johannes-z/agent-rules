# How the review gate works

## Files after installation

| Path | Purpose |
| --- | --- |
| `~/.agents/AGENTS.md` | Global instructions, linked into each agent |
| `~/.agents/settings.json` | Feature switches: `promptTips` and `compliance`; `AGENTS.md` is rendered from them at install |
| `~/.agents/VERSION` | Commit of the last install, shown by `agent-rules version` and marked by `agent-rules list` |
| `~/.agents/skills/compliance/SKILL.md` | The compliance review procedure |
| `~/.agents/hooks/adapter.cjs` | Entry point for every hook: reads each agent's payload and answers in that agent's block or deny format |
| `~/.agents/hooks/compliance.cjs` | The review gate: which files need a review, challenges and approvals |
| `~/.agents/hooks/inventory.cjs` | Finds changed files and their content hashes |
| `~/.agents/hooks/git.cjs` | Runs Git and normalizes paths |
| `~/.agents/hooks/settings.cjs` | Reads and validates `settings.json`; the hooks allow everything while `compliance` is off |
| `~/.agents/hooks/state.cjs` | Stores each session's state under a lock |
| `~/.agents/state/` | One JSON file per agent session, created and removed automatically |
| `~/.agents/backups/` | Backups written by the installer |

## Hook events

| Agent | Config file | Events |
| --- | --- | --- |
| Claude Code | `~/.claude/settings.json` | `PreToolUse` (Bash, PowerShell, Edit, Write, NotebookEdit, MultiEdit), `PostToolUse` (file edit tools), `Stop` |
| Codex | `~/.codex/hooks.json` | `PreToolUse` (Bash, apply_patch), `PostToolUse` (apply_patch), `Stop` |
| Copilot CLI | `~/.copilot/hooks/compliance.json` | `preToolUse`, `postToolUse`, `agentStop` |

Each entry runs `<node or bun> ~/.agents/hooks/adapter.cjs <agent> <pre|post|stop>` with a 20-second timeout, using Bun when the install ran through `bunx`.

## The gate

1. **Baseline.** On the first hook call of a session in a directory, the hook records a content hash of every changed file there. Inside a repository it asks Git (modified, untracked but not ignored, and staged files). Outside one it scans the folder, and hands nested repositories to Git, so ignored build output never counts.
2. **Tracking.** After each native file edit it records that file too, also outside any repository.
3. **Challenge.** On `git commit`, on `echo COMPLIANCE_STATUS` and at stop, it lists every file whose content differs from the baseline and is not approved. A commit or status request also lists everything staged. The message ends with `echo COMPLIANCE_REVIEWED_<digest>`.
4. **Approval.** The agent reviews those files with the compliance skill and runs that exact command. The digest covers the files' content, so a code for older content is refused. Each file is approved with its content and the blob `git add` would store for it.
5. **No repeats.** An approved file stays approved while its content is unchanged, across commits and working-directory changes. A stop blocks once for a set of unreviewed changes; later stops only warn until those files change again. Commits stay gated until the files are reviewed.
6. **Reset.** A stop with nothing outstanding resets the session's state, so the next turn starts from a fresh baseline. Approvals of files that are still uncommitted are kept, so committing them in a later turn needs no second review.

## Known limits

- The hook cannot tell who changed a file: your own edits made while an agent works are listed too.
- Outside a repository the folder scan stops after 3000 entries, skips common dependency and build folders, and does not run in the home folder, the drive root or the temp folder.
- Files over 32 MiB are compared by size and modification time instead of a content hash.
- A hook that fails (for example, Git missing) blocks the tool call and reports the error.
