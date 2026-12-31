---
name: code-review
description: Use when reviewing a pull request after it is created. The single review entry point — sets the review depth (normal for docs/skill-only changes and temporary/one-off/disposable code/tasks, thermos mandatory for durable runtime/product/infra code) and verifies philosophy and guardrail compliance.
---

# Code Review

Use this skill when reviewing a pull request after it has been created. It is the single entry point for all review: the thermo passes are reached through this skill — always via `.agents/skills/thermos-with-comments/SKILL.md`, which posts the itemized findings on the PR.

## Review depth (determined by the change, not negotiated)

- **Normal** — this skill's philosophy and guardrail review only. Allowed when the PR touches **no durable code**: docs, skills, agent-instruction files, plans/ADRs, specs, and similar non-runtime surfaces, **or** temporary, one-off, or disposable code/tasks (e.g., export wrappers, benchmark scripts, one-off migration/cleanup helpers).
- **Thermos (mandatory for durable code)** — if the diff touches any durable runtime, product, or infrastructure code (`server/`, `web/`, `scripts/`, `server/migrations/`, `.github/workflows/`) outside the temporary/one-off/disposable exemption above, run `.agents/skills/thermos-with-comments/SKILL.md`: run both thermo-nuclear passes (security/correctness + maintainability) yourself in the same session — no subagents — and post the itemized findings as PR comments. This is not optional and not a recommendation — a PR that changes durable code is always reviewed at thermos depth.

There is no third depth. If a PR mixes durable code and docs (or temporary helpers), thermos applies to the whole PR.

Findings land on the PR as itemized comments via `thermos-with-comments`. Per `AGENTS.md`, never merge the PR yourself — request human review, and the CI gate (`scripts/github/ci.sh`) must be green before merge.

## Inputs

- The pull request diff.
- `docs/ARCHITECTURE.md` — verify the changes align with the goals, constraints, and security checklist.
- `AGENTS.md` — verify the changes comply with guardrails.
- `docs/BACKEND_CONVENTIONS.md` and `docs/FRONTEND_CONVENTIONS.md` — verify the changes follow the coding conventions.

## Philosophy alignment

RumaQ's goals and invariants are defined in `docs/ARCHITECTURE.md` §1. For each, check if the PR upholds or violates it:

- **Evidence-first public truth**: Does every published offer keep its brochure page and bounding-box proof? Could unverified or held tiles publish silently?
- **Guest-first UX**: Do public routes, local Watchlist, and Shopping List keep working without signing in? Are zero `/account/*` fetches issued for guests?
- **Strict isolation**: Do public reads stay on `rumaq_readonly` with zero access to `private.*`? Do private/household tables enforce RLS and return `404` on foreign IDs?
- **Manual deploys & declarative host config**: Does the PR avoid ad-hoc host edits or second deploy/apply paths outside `ahaqqu/vps` and `scripts/deploy.sh`?

## Guardrail compliance

For each changed file, verify against `AGENTS.md`, the conventions docs, and the architecture rules:

Backend (`docs/BACKEND_CONVENTIONS.md`):

- Layer and boundary rules (`R0`–`R16` in `server/src/architecture.test.ts`) hold — no upward imports, no cycles, SQL only in `repository.ts` / `platform/db/`, `openid-client` only in `platform/auth/`, `@aws-sdk/*` only in `platform/storage/`, no GenAI SDK or `GEMINI_API_KEY` (`R16`).
- Valibot validates all route inputs (params, query, body) via `@hono/standard-validator`.
- Queries use parameterized `postgres.js` tagged templates; private/household tables enforce RLS with zero `rumaq_readonly` grants; concurrent transitions lock explicitly (`FOR UPDATE` / `FOR NO KEY UPDATE`) inside one transaction.
- Migrations under `server/migrations/` are strictly append-only (`./scripts/test.sh migrations`).
- Auth uses existing AutQ OIDC / session helpers; cookies stay `HttpOnly`, `SameSite=Lax`, `Secure`; cache headers use shared helpers (`private, no-store` on private/household/admin routes).
- CSP is mounted once in `createBaseApp` (`script-src` free of `'unsafe-inline'`, fresh per-response SSR nonce).
- Route changes carry `describeRoute` annotations and regenerate `server/openapi/{web-api,internal}.json` + `web/src/lib/api-types.gen.ts` via `./scripts/docs.sh` (`./scripts/check.sh`).
- Errors never leak raw internal messages or stack traces; structured logs never include tokens, cookies, or secrets.

Frontend (`docs/FRONTEND_CONVENTIONS.md`):

- Styling uses Tailwind v4 utilities, semantic tokens in `web/src/styles/tokens.css`, and the A1 "Roast & Ember" palette on public routes (`/admin*` stays light editorial).
- `44×44px` touch targets, `12px` text floor, `16px` mobile inputs, `Rp` scaled smaller with `tabular-nums`, destructive actions never hidden behind `:hover`.
- Navigation uses TanStack Router file-based routes and primitives; SSR render paths remain deterministic.
- Data flows through TanStack Query; no guest `/account/*` fetches; no silent guest/account merge; render-phase mirror instead of `setState`-in-effect.
- Private/household routes stay excluded from Workbox runtime caching (`runtimeCaching: []` and denylist); no source maps emitted.

Cross-cutting:

- User-facing strings live in `web/src/i18n/locales/id.json` and `en.json` (`react-i18next`) in parity — no hardcoded copy — terminology per `docs/GLOSSARY.md` (enforced by glossary.test.ts); also sweep hardcoded component literals.
- `.env` files are never read or displayed; no secrets, IPs, host paths, or server account names committed.
- Deploys go through `scripts/deploy.sh` and tests through `scripts/test.sh`; new shell scripts are added to `.gitattributes` with `mode=755` and executable bit.
- Dependencies are public, trusted libraries; `server/src/contract/` changes consumed by `RumaQ-pipeline` ship here first, then sync via `./scripts/sync-contract.sh <sha>` (`contract-v2/`).
- Changes come through PRs (never directly to `main`), CI is green before merge, and new endpoints/UI flows have tests under `server/` and `web/e2e/` per `docs/TEST_STRATEGY.md`.

## Posting contract (any PR comment, incl. thermos findings)

- **One individual review comment per finding.** Each finding exists as its own review comment carrying a stable ID; a summary comment may index the items but must never be the only place a finding exists. Dispositions thread on the original comment.
- **Line-anchored by default.** Any finding with a locatable anchor must be an inline review comment on its file and line, resolved via the diff (`gh pr diff --patch` → diff position), and must quote or reference the offending line so the thread is self-contained.
- **PR-level fallback is justified, not silent.** Reserve PR-level comments for genuinely unanchorable findings (cross-cutting, process notes); the comment itself must open with the justification, e.g. "no single anchorable line: …".
- **Stale pending-draft preflight.** GitHub allows one pending review per user per pull request (its 422 text: "user_id can only have one pending review per pull request"); a stale PENDING review draft under the authenticated account forces 422s on review-comment creation. Before posting itemized comments, list `gh api repos/{owner}/{repo}/pulls/{n}/reviews`, and delete any PENDING draft (`gh api -X DELETE repos/{owner}/{repo}/pulls/{n}/reviews/<review_id>`).

## Output

Report:

- Philosophy violations: which goal/constraint is violated, which file, and why.
- Guardrail violations: which rule is broken, which file and line.
- Thermo findings (when code was touched): the itemized report posted by thermos-with-comments (A/B/C IDs), merged and prioritized.
- Approval or rejection with justification.

Recommend blocking the PR (request-changes) on any security, correctness, or guardrail violation that must be fixed before merge; flag convention deviations as discussion points for author response. Per `AGENTS.md`, the PR merges only after the CI gate is green and a human approves — never merge it yourself.
