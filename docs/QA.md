# RumaQ — Live QA Workflow

Standing workflow for optional exploratory QA passes against **production** (`https://rumaq.ahaqqu.com`). It complements — never replaces — [`docs/TEST_STRATEGY.md`](TEST_STRATEGY.md), `web/e2e/`, `server/` PG17 integration tests, and the scheduled `smoke.yml` workflow (`scripts/github/smoke-v2.sh`).

For local pre-PR verification, run `./scripts/test.sh affected` (reachable unit suites + guards), `./scripts/test.sh e2e` (affected PR-lane specs), and `./scripts/style.sh --check`; `./scripts/check.sh` covers generated drift. `./scripts/test.sh unit server` starts a real PG17 container (Docker required).

## 1. Trigger and tracking ticket

- Trigger: optional step after significant features (new surface, new migration, auth/authorization change), or on demand from the owner.
- **One tracking ticket per run**, titled `QA run YYYY-MM-DD-NN — <short description>`. The ticket holds the run's purpose, target build, safety rules, process contract, and acceptance checkboxes, and is the only place results are posted (one results comment per run — no scatter).
- The run closes when the manager's triage is recorded on the ticket.

## 2. QA persona and briefing template

The pass is executed by a QA-engineer subagent (meticulous, adversarial-but-safe, evidence-driven). Briefing template:

```
Persona: QA engineer — meticulous, adversarial-but-safe, evidence-driven.
Target: <live URL> — build <sha/features deployed>. REAL app, REAL data.
Tracking ticket: <issue URL> — read first; safety rules there are absolute.
Auth: Use only owner-approved QA test accounts (AutQ OIDC); never touch
pre-existing family/household data. For guest-first surfaces, test without
signing in first.
Tooling: Playwright from web/ (@playwright/test); scratch scripts ONLY under
/tmp/qa-run-<N>/; never modify tracked files.
Time-box: ~45–60 min active testing, ~75 min total; report honestly what
was not covered.
Deliverable: ONE results comment on the ticket (format in docs/QA.md §6),
plus the standing-workflow docs PR if the workflow itself changed.
```

## 3. Scope template

Positive (real user flows):

- Guest-first flows: Home, Promo Explorer (`/promos`), Brochure Directory & Viewer (`/campaigns`, `/campaigns/:id`), Product Detail (`/products/:id`), local Watchlist & Shopping List.
- Authenticated flows (when a QA account is provided): AutQ sign-in/sign-out, explicit import preview (never silent merge), cloud sync, opt-in household module toggle (`/profile#household-modules`), Pantry (`/household/pantry`).
- Admin gates (when testing non-admin vantage): verify `/api/admin/*` refuses unauthorized requests cleanly.
- PWA service-worker install/activate and cache headers (`private, no-store` on `/household/*`, `/profile`, `/admin*`).

Negative (each probe needs an expected response named up front):

- Unauthenticated: `/account/*` and `/api/admin/*` → `401` with `no-store`; `/internal/v1/*` externally → `404`.
- Authorization: cross-household / cross-resource probes with random IDs on GET and write methods — expect `404` with generic bodies (no existence leak); admin API with non-admin session → `403`.
- Static assets: `/assets/nonexistent.map` → `404` with `no-store`.
- Unknown web routes: direct GET `/zzzz`, `/foo/bar`, `/promos/foo`, `/products/foo/bar`, `/watchlist/extra`, `/login` → `404` localized HTML app 404 with nav/back-home and `no-store`; `/api/v1/unknown` → `404` JSON `{"error":"not_found"}` with `no-store`; `/assets/nonexistent.map` → plain-text `404` with `no-store`; check `id`/`en`; `?lang=fr` falls back to the `id` 404 with `no-store`.
- Detail-route 404s: direct GET `/products/not-a-uuid`, `/products/11111111-1111-1111-1111-111111111111`, `/campaigns/11111111-1111-1111-1111-111111111111`, `/products/01a2ffff-ffff-7fff-bfff-ffffffffffff`, `/campaigns/01a2ffff-ffff-7fff-bfff-ffffffffffff` → `404` localized not-found `h1` (`Produk/Kampanye tidak ditemukan` / `en`), no outage panel, no raw-UUID `<title>`, zero console #418/page errors, and `no-store`; check `id`/`en`.
- CSP & headers: single CSP header without `'unsafe-inline'` in `script-src`, fresh per-response nonce on SSR routes, `X-Frame-Options: DENY`.
- Console sweep: collect page console errors for the whole run; unexpected frontend console errors are findings (`S3`/`S4`).

## 4. Safety rules (the contract — absolute)

- QA may create/modify/delete ONLY entities it created itself, prefixed `QA-`.
- NEVER touch pre-existing user, catalog, or household data — read-only browsing only.
- No load/perf testing; human-pace interactions only.
- Never read/display `.env` contents; no secrets, tokens, or cookie values in evidence; evidence (screenshots/traces) stays out of git.
- If a test would be destructive beyond QA's own sandbox, skip and document.
- Rejected operations (validation failures, `4xx`) are fair game because they persist nothing — verify nothing persisted after each probe.

## 5. Evidence policy

- Screenshots, traces, console logs, and Playwright results go to `/tmp/qa-run-<N>/evidence/` — never into the repo.
- Scratch specs live in `/tmp/qa-run-<N>/`; tracked files are never modified by a QA run.
- Reference evidence by absolute path in the results comment.
- No secrets, tokens, cookie values, or `.env` contents in evidence or comments (cookie metadata such as length/expiry is fine).
- End-of-run hygiene: sign out and verify any `QA-`-prefixed state left behind is documented in the cleanup statement.

## 6. Results comment format (one comment per run)

Post this structure on the tracking ticket:

1. **Verdict line**: `PASS` / `PASS-WITH-FINDINGS` / `FAIL` + one-paragraph executive summary.
2. **Environment**: live build markers verified (`/readyz`, routes, SW behavior), tooling, evidence location.
3. **Positive results**: table (flow, result, notes).
4. **Negative results**: table (probe, expected, actual, verdict).
5. **Findings**: `QA-F1`, `QA-F2`… each with severity (`S1` blocker/security, `S2` major, `S3` minor, `S4` nit), area, evidence-based repro steps, and suggested disposition (bug ticket / quick fix / by-design / needs decision).
6. **Untestable + why** (e.g. admin-only screens, second account, scheduled runs).
7. **Cleanup statement**: exact `QA-` state remaining on live (goal: none).

## 7. Manager triage

After the results comment lands, the manager triages each finding:

- **Bug** → its own ticket with the severity and repro from the finding.
- **Quick fix** → implementation workflow: implement → thermos review → PR.
- **Needs product decision** → pending owner, noted on the ticket.
- **Infra/env gap** → owner action item recorded in `docs/MANUAL_ACTIONS.md` (numbered ID, step-by-step, location-labeled) and referenced by ID from the triage comment.
- **No action** → note the disposition on the ticket (e.g. by-design).

### Merge authority

**Workflow ticket PRs are ALWAYS merged by the owner, never by the manager/agents — even when the owner is AFK.** The corollary: the manager reviews the QA docs PR (the run's `docs/QA.md` / `AGENTS.md` process-line changes), posts any findings as review comments, but leaves the merge button to the owner. A QA run is not closed by merging its docs PR; it is closed by recorded triage.
