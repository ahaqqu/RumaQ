---
name: thermos-with-comments
description: Thermos depth of the `code-review` skill — runs the two thermo-nuclear review passes (security/correctness + code quality) and posts each finding as an itemized GitHub review comment (A1, A2…, B1, B2…, C1, C2…) with a summary comment and recommendation. Loaded by `code-review` (mandatory for code-touching PRs) — never dispatched directly.
disable-model-invocation: true
---

# Thermos With Comments

> **Library skill** — not an entry point. Reached only through the `code-review` skill (its thermos depth).

Use this skill when a review's findings must land on the PR as individually-referencable, itemized comments — the implement → review → fix loop, and the only thermos arm `code-review` ever calls. It runs the two thermo passes and posts the itemized report to the PR instead of synthesizing in chat, returning the same itemized report to the caller.

The review standards are inherited from `thermo-nuclear-review/SKILL.md` (security/correctness) and `thermo-nuclear-code-quality-review/SKILL.md` (maintainability). Load both and run them yourself in this session.

## Review passes (single session, no subagents)

Do **not** dispatch subagents or launch any background agents — the entire review runs in the one session agent. Run the two passes sequentially against the same scoped diff + PR context:

1. **Security/correctness pass** — follow the prompt in `thermo-nuclear-review/SKILL.md`; produce a prioritized, numbered list of findings.
2. **Maintainability pass** — follow the prompt in `thermo-nuclear-code-quality-review/SKILL.md` on the same diff; produce a prioritized, numbered list of findings.

## Workflow

1. Resolve the PR: `gh pr view` for the current branch (or a PR number the caller hands you). Record the PR number and head SHA.
2. Run both review passes sequentially yourself as described above (all in this session — no subagents). Each pass returns a prioritized, numbered list of findings.
3. Synthesize: merge the two passes. Deduplicate overlapping findings, weight overlaps more heavily, resolve disagreements with your own judgment. Do not restate each pass wholesale — the deliverable is one unified, itemized report.
4. Assign each finding a **stable item ID**:
   - `A1, A2, …` — security / correctness findings (from the security/correctness pass).
   - `B1, B2, …` — code-quality / maintainability findings (from the maintainability pass).
   - `C1, C2, …` — post-synthesis / cross-cutting findings (from your own merge: conflicts, systemic issues, or findings neither reviewer caught alone).
   - Never renumber after publication. If a finding is withdrawn later, mark it `withdrawn — <reason>`; do not reuse its ID.
5. Build each item's payload. Every item has:
   - `**[ID]**` prefix — e.g. `**[A1]**` — so users can instruct fixes by ID without ambiguity.
   - Priority (High / Medium / Low).
   - `file:line` anchor when the changed line is identifiable; otherwise a file + region.
   - Evidence (concrete code reference or behavior trace, no speculation).
   - Recommended fix.
6. **Stale pending-draft preflight.** GitHub allows one pending review per user per pull request (its 422 text: "user_id can only have one pending review per pull request"), so a stale PENDING review draft under the authenticated account forces 422s on review-comment creation. List `gh api repos/{owner}/{repo}/pulls/{n}/reviews` and delete any PENDING draft (`gh api -X DELETE repos/{owner}/{repo}/pulls/{n}/reviews/<review_id>`) before posting.
7. Post each item as an **individual GitHub review comment** — the summary never substitutes for it.
   - **Mandatory line-anchoring**: every item with any locatable anchor is an inline review comment on its file and line. Resolve the line from the file at the PR head SHA and confirm it is part of the PR diff; a `position` computed from `gh pr diff --patch` is wrong on multi-commit PRs because that output is a format-patch series. Post all anchorable items in one `COMMENT` review via `gh api --method POST repos/{owner}/{repo}/pulls/{n}/reviews --input -` with a JSON body containing `commit_id` (the PR head SHA), `event: "COMMENT"`, and a `comments` array of `{path, line, side}` objects (`side` is `RIGHT` for added/context lines and `LEFT` for deleted lines; add `start_line`/`start_side` for a range). If an item's exact line is not in the diff, anchor the nearest changed line and say so, or use the PR-level fallback. Each comment quotes or references the offending line so the thread is self-contained.
   - Build the JSON with `jq` and feed it with `--input -` (or use `-F body=@file` for form fields). NEVER pass `-f body=@file` — `-f` sends the literal string. Validate the payload's `comments[].body` values before posting.
   - Fall back to a **PR-level comment** via `gh api repos/{owner}/{repo}/issues/{n}/comments` only for genuinely unanchorable findings (cross-cutting, process notes); the comment must open with the justification, e.g. "no single anchorable line: …". Never silently drop a finding because anchoring failed.
   - Verify each comment landed (`gh api repos/{owner}/{repo}/pulls/{n}/comments` or `gh pr view --comments`); the completion criterion for posting is "every item ID is present in the PR discussion".
8. Post one **summary comment** (via `gh api repos/{owner}/{repo}/issues/{n}/comments`) with:
   - An item index table: `ID | Priority | File | Short title` for every posted item.
   - An overall recommendation: `approve`, `request-changes`, or `escalate` (when evidence is inconclusive or the fix requires the author's judgment).
   - Per-item fix recommendations (the same text as each comment, in one place for triage).
   - A line stating that items can be addressed individually by ID, e.g. "Reply to individual comments with **accept** or **reject** plus reasoning. If you only want a subset fixed, instruct by ID, e.g. 'fix A1–A3, reject B2'."
9. Return to the caller: the PR URL, the full itemized report (all IDs, priorities, files, one-line summaries, and each item's posted review-comment ID so dispositions can thread on the original comment), and the posted-comment verification result.

## Comment body template (per item)

```markdown
**[A1]** (High) `server/src/modules/public/index.ts:127`

<One-sentence finding statement.>

**Evidence.** <Concrete code quote, behavior trace, or reproduction. No "maybe".>

**Recommended fix.** <Specific structural or behavioral change.>
```

## Summary comment template

```markdown
## Thermos review — <head-sha-short>

**Recommendation:** <approve | request-changes | escalate>

| ID  | Priority | File                                         | Finding       |
| --- | -------- | -------------------------------------------- | ------------- |
| A1  | High     | `server/src/modules/public/index.ts:127`     | <short title> |
| B1  | Medium   | `web/src/features/catalog/OfferCard.tsx:118` | <short title> |

### Per-item recommendations

- **[A1]** — <recommended fix>
- **[B1]** — <recommended fix>

Reply to individual comments with **accept** or **reject** plus reasoning. To apply a subset, instruct by ID, e.g. "fix A1–A3, reject B2".
```

## Critical rules

- NEVER post a finding you have not traced end-to-end (same standard as the underlying thermo skills).
- NEVER compute inline review positions from `gh pr diff --patch` on multi-commit PRs; post inline comments with the reviews API and `{path, line, side}`.
- NEVER pass `-f body=@file`; use `-F body=@file` or a jq-built JSON payload fed with `--input -`.
- NEVER skip posting because anchoring failed — justify the PR-level fallback in the comment itself.
- NEVER let the summary be the only place a finding exists — each item is an individual, line-anchored review comment; the summary indexes.
- NEVER renumber or reuse item IDs after publication.
- If CI is red or the PR has unresolved merge conflicts, still post the review — but mark the recommendation `escalate` and say why.
