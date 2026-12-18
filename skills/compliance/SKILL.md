---
name: compliance
description: Check the current task's diff and actions against ~/.agents/AGENTS.md and the repository's instructions (CLAUDE.md, AGENTS.md, applicable Copilot instructions, contributing docs). Use after changing code, configuration, or documentation, and before any Git commit.
---

# Compliance Check

Use the loaded global instructions and read any missing repository guidance. If a hook has not already supplied a review digest, run exactly `echo COMPLIANCE_STATUS` as a standalone shell command. The expected hook denial supplies a digest and changed paths. If no digest appears, review manually and report inactive enforcement.

Review paths supplied by the user or hook, plus any other task edits. Before a commit, the review covers the entire proposed commit, but files already reviewed in this session and unchanged since need no second pass.

1. Collect the changes to these files; if none are listed, use the files changed since this skill last ran. Skip unchanged files already reviewed, also for commit reviews and the stop check. Use `git diff` and `git diff --cached` limited to those paths in each repository; read untracked files and files outside a repository directly.
2. Check every changed hunk:
   - Scope: only requested changes; no unrelated refactoring, renames, dependency upgrades, or changes to public APIs or existing behavior.
   - Cleanup: no unused imports, dead code, debugging statements, TODOs, stubs, or placeholders.
   - Comments: only one-line "why" comments; shortcuts use `shortcut: <the limit>, <when to upgrade>`.
   - Types: no new `any`, unsafe or non-null assertions, `@ts-ignore`/`@ts-expect-error`, or lint/type-check suppressions.
   - Errors and security: no swallowed errors or unexplained fallbacks; no hardcoded secrets or environment-specific values.
   - Tests: behavior changes and bug fixes are covered; no tests weakened, skipped, or deleted.
   - Generated files and lockfiles: not edited by hand.
   - Dependencies: each new dependency was justified (why, purpose) with alternatives listed, is the established best-practice choice, and was approved by the user before installation.
   - UI: no avoidable flickering, content shifts, or layout shifts.
   - Conventions: matches repository instructions and existing patterns.
   - Scripts and diagnostics: check target compatibility and execution steps. Verify state-changing scripts fail fast and preserve existing data. Verify read-only diagnostics record failed checks, continue collection and redact sensitive output.
   - README: in each changed `README.md`, sections are concise, commands and scripts are complete and runnable as pasted (choices in variables at the start, no inline placeholders or abbreviations), and install, upgrade and uninstall are covered where supported.
   - AI disclaimer: in each repository with changes and a GitHub remote (`git remote -v`), `README.md` contains an AI disclaimer with the content and placement the global instructions require, whether or not `README.md` changed; add or correct it if not.
3. Git: no commit, push, branch, stash, or history change without explicit authorization for that exact operation. Commits follow the repository's convention (default Conventional Commits) and include a changeset when the repository uses Changesets.
4. Fix violations within the authorized scope.
5. Run the relevant checks, detected from package scripts and CI configuration, skipping any that already passed after the last edit: formatter and linter on the changed files, type checker, and tests covering the changes. Run the full test suite and build only when shared code, build configuration, or dependencies changed, or before a commit.
6. After reviewing and verifying the exact changes, run the standalone `echo COMPLIANCE_REVIEWED_<digest>` command supplied by the hook. If the digest has changed, review the new changes before acknowledging. If you fixed anything, request a fresh digest first. Never invent a digest. Never acknowledge an incomplete review or commit with unresolved violations. Repeat after further edits and before each commit. If blocked, report the issue instead.
7. Check the reply against the global language, communication, response structure and prompt review rules.
8. Report in the reply's own `## Compliance` section, after the task's result and verification, never mixed into them. Use exactly these bullets, one line each, writing "none" when empty:

   ```markdown
   ## Compliance

   - **Enforcement:** hook digest acknowledged, hook listed no paths so edits reviewed manually, or no hook response so reviewed manually
   - **Reviewed:** files or diff scope
   - **Fixed:** violations fixed
   - **Unresolved:** violations or conflicting requirements
   - **Checks:** run with results; skipped because already passed; not run, with reason
   ```

This skill does not grant authorization for Git operations, architectural changes, or destructive actions.
