---
name: pr-creation
description: |
  Creating or opening a pull request. Invoke when the user says "create a PR",
  "open a PR", "pr-creation", or "submit PR". Do NOT invoke for simply fixing
  CI or pushing commits — only when a new PR needs to be opened or an existing
  PR needs its description updated.
---

# pr-creation

## Repo adaptation

The paths `docs/TEST_STRATEGY.md` and `scripts/check.sh` are RumaQ-specific. In any other repo, use the test, style, and check entrypoints named by its `AGENTS.md`; a missing RumaQ path is not a failure. Repo-specific rules always win.

## Workflow

1. Check current state: `git status`, `git log --oneline -5`, and check if a PR already exists for the branch (`gh pr list --head <branch>`).
2. If not exist, create a new branch from `main`. If the branch already exists, ensure it is up to date with `main` and resolve any conflicts.
3. Triage the change set once with `git diff --name-only origin/main...HEAD` plus `git status --porcelain`:
   - **Docs/non-code set** — every changed path is `docs/**`, `.agents/**`, Markdown (`*.md`), `LICENSE` or `.gitignore`. Take the **Docs / non-code fast path** below.
   - **Code set** — anything else; continue with steps 4–6.
4. Analyze the security and performance implications of the actual changes.
5. Read only the docs that describe the changed behaviour (and docs the changed code references); update whichever side is out of sync. Do not sweep every file under `docs/`.
6. Ensure all acceptance criteria in `docs/TEST_STRATEGY.md` that the change can reach are met and pass: `./scripts/test.sh affected` (guard battery + reachable unit suites) and `./scripts/test.sh e2e` (PR-lane specs selected by the change set).
7. Run `./scripts/check.sh` before pushing: it regenerates the API docs and the typed client and fails on drift, printing the failing lines only. The commit hook owns formatting, and `./scripts/github/ci.sh` stays on GitHub — never run it by hand. `check.sh` skips in under a second when the change set cannot reach either generated document.
8. Push the changes and create the PR with below format.
9. Read the CI result on the PR (`gh pr checks --watch --fail-fast`). When a gate fails, run only that gate locally, fix it, and push again until the PR is green.
10. Once all CI gates pass, request a human review and wait for approval before merging.

## Docs / non-code fast path

Use this when every changed path is docs, `.agents/**`, Markdown, `LICENSE` or `.gitignore`:

- Read only the changed files and the files/commands/symbols they directly reference; verify links, paths and commands still exist. Do not read or audit the whole `docs/` tree and do not validate unrelated docs against code.
- Skip security/performance analysis: write `None — documentation only.` in both body sections.
- Skip tests and acceptance-criteria work: write `N/A — docs-only change; no testable code change.` in **Acceptance Criteria**. `./scripts/check.sh` still runs (it skips automatically).
- CI's `ci-scope.sh` fast path skips the code gates for this change set and runs only the style check; do not inspect logs of skipped gates.
- Keep the full PR body format below, but fill every code section with `None` — do not investigate unchanged code to justify it. Keep **Context** and **Summary** brief (2–4 sentences).

## PR Title Format

```
<type>(<scope>): <short summary>     # max 72 chars
```

Types: `feat` · `fix` · `refactor` · `docs` · `chore`
Scope: the resource or route touched

## PR Description / Body Format

The PR description is the body shown in GitHub. Write it in Markdown with the following sections in order:

## Context

**As** <role>
**Given** <current situation>
**When** <change is applied>
**Then** <expected outcome>

## Summary

Clear and concise summary of the changes, not a list of files.

## Architecture

Architectural changes. Write `None` if none.

## Backend

Backend changes with automation test proof. Write `None` if none.

## Frontend

Frontend changes with automation test proof. Write `None` if none.

## Security Review

Security implications of the actual changes. Write `None` if none.

## Performance Review

Performance implications of the actual changes. Write `None` if none.

## Acceptance Criteria

Checklist of acceptance criteria met or not, based on `docs/TEST_STRATEGY.md`.

## Documentation

Checklist of documentation updated or added.

## Limitations & Warnings

Any limitations or warnings, or `None`.

All sections must be written. Write `None` if there are no relevant changes for that section.

## PR Rules (non-negotiable)

- PR title and PR body/description must follow the formats defined above.
- Never merge your own PR — submit for human review only.
- Never create a PR with a dirty working tree (must be committed). If unclear whether to commit or discard changes, ask for confirmation before committing.
- Always create a PR even for trivial changes — every change needs a review trail.
- If a human-review gate was triggered (destructive migration, new dependency, auth change), state it prominently in **Limitations & Warnings**.
