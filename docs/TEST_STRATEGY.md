# RumaQ — Testing Strategy

Test and check scripts print failures only; full output is written to `test-results/*.log` (gitignored), and CI uploads those logs when a run fails.

## Unit & integration tests

| Suite     | Location              | Runner     | Environment                                                             | Command                          |
| --------- | --------------------- | ---------- | ----------------------------------------------------------------------- | -------------------------------- |
| `scripts` | `scripts/*.test.ts`   | `bun test` | Offline Bun                                                             | `./scripts/test.sh unit scripts` |
| `server`  | `server/**/*.test.ts` | `bun test` | Real PostgreSQL 17 + `pgvector` + `pg_trgm` (via `server/compose.yaml`) | `./scripts/test.sh unit server`  |
| `web`     | `web/src/**/*.test.*` | `vp test`  | jsdom + Testing Library                                                 | `./scripts/test.sh unit web`     |

Run all unit suites together with:

```bash
./scripts/test.sh unit
```

For a faster pre-PR pass, run the suites the current change set can reach — the same `ci-scope` / `unit-test-scope` policy as the PR gate:

```bash
./scripts/test.sh affected
```

It skips all guard and unit work for docs/non-code changes and otherwise runs the guard battery, `unit scripts`, and whichever of `unit server` / `unit web` the change set reaches. Style, generated-artifact drift, audits and E2E stay separate; see their commands below.

### Real PostgreSQL guarantee (`unit server`)

`./scripts/test.sh unit server` starts a throwaway PostgreSQL 17 container (`pgvector` + `pg_trgm`) from `server/compose.yaml` when `RUMAQ_TEST_PG_ADMIN_URL` is unset (Docker required), tears it down on exit, and fails rather than skips if PostgreSQL is unreachable or if `pg-backed tests ran: 0`.

## End-to-end tests (`web/e2e/`)

Playwright + `@axe-core/playwright` specs live under `web/e2e/` against the built `web` app and production SSR/CSP code. Two lanes (owner decision 2026-12-30):

- **Per-PR** (`web-qa` in `.github/workflows/ci.yml`, `E2E_SUITE=pr E2E_LOCALES=id`): the flow-logic specs only — history/URL state, offline snapshots, install state machine, shopping flows, admin queues, SSR/CSP/hydration, fixture wiring — id locale. CI narrows the run further to the specs the PR's changed web paths cover (`scripts/github/e2e-scope.sh` against `scripts/github/e2e-spec-map.txt`; an unmapped web path runs the full PR lane, and so does any non-web path that reaches the `web-qa` gate — the server CSP/SSR paths, `scripts/`, root manifests — while paths the gate cannot reach skip e2e). The selected list runs as four parallel `web-qa (<shard>/4)` jobs; `--shard` only splits execution, so every selected test still runs exactly once. The PR lane relies on the runner image's Chromium shared libraries (nightly keeps `--with-deps`). Catches browser-only regressions in ~30–90s typical.
- **Nightly** (`.github/workflows/e2e-nightly.yml`, cron 02:00 WIB + manual dispatch): the full spec matrix, id+en, including geometry/a11y (`a11y-wcag`, `responsive-matrix`, `keyboard-focus`), A1 layout suites and the screenshot lane. Informational: triage failures next day, no release gate.

Locale coverage: specs loop over `E2E_LOCALES` (`web/e2e/helpers.ts`) — `E2E_LOCALES=id` runs the id lane only; i18n key parity stays unit-tested (`web/src/i18n/parity.test.ts`).

Copy de-pinning: PR-lane specs resolve catalog-derived UI copy from the app's own locale catalogs via `copy(locale, 'key')` (`web/e2e/i18n.ts`), so wording edits in `web/src/i18n/locales/*.json` move the DOM and copy()-based expectations together. Residual literal copy pins remain — nightly-only specs, removed-wording guards, formatted dates, `catalog-copy.ts` values, and hardcoded export payloads (`WhatsAppExport.ts`) — so a wording edit can still break those assertions; fixture/data strings stay literal by design. Locale JSON changes are outside the per-PR e2e scope because they are skipped as a change class; that skip protects copy()-based assertions only, since a literal pin would still need the nightly lane to catch a wording break. Exact copy stays unit-pinned (`i18n/parity.test.ts`, `WhatsAppExport.test.ts`, `truth-formatters*.test.ts`, `share-payload.test.ts`, `page-titles.test.ts`).

Run a lane locally with the same env vars; coverage includes:

- **SSR, CSP & hydration** (`ssr-csp.spec.ts`, `ssr-hydration.spec.ts`) — per-response nonces, no `'unsafe-inline'`, clean React 19 hydration.
- **Human page titles** (`page-titles.spec.ts`, plus title assertions in `ssr-csp.spec.ts` and `pwa-privacy-offline.spec.ts`) — localized static/detail/offline titles on direct load and client navigation, no raw UUIDs.
- **WCAG 2.2 AA & keyboard focus** (`a11y-wcag.spec.ts`, `keyboard-focus.spec.ts`) — fails on critical or serious axe-core violations.
- **PWA privacy & offline behavior** (`pwa-privacy-offline.spec.ts`) — private/household routes never cached and zero `/api|/account|/internal|/admin` or JSON entries in Cache Storage; offline Home serves the deliberate same-device public snapshot with its banner.
- **PWA install hint** (`pwa-install-hint.spec.ts`) — stubbed `beforeinstallprompt` + `userChoice`, second-visit eligibility, standalone/TWA hiding, permanent first dismissal storage, iOS 2-step instructions sheet, `apple-touch-icon` link/source/precache, guest + signed-in Home/Profile placement, 390 id/en axe AA, 44px targets and zero horizontal overflow; preview screenshots land in `web/test-results/w4-1142-preview/`.
- **PWA offline public snapshot** (`pwa-offline-snapshot.spec.ts`) — fresh snapshot writes with a future `nextTransitionAt`, fresh Home/Promos snapshot fallback via SW and route failure, aged snapshot panel + `Terakhir tersimpan`, no-snapshot panel + `neverSaved`, filtered Promos offline panel with no snapshot tiles/banner, date-filtered Home/Promos snapshot isolation from the default view (exact `requestAsOf` matching and shared-meta persistence gate), hidden load-more while serving a snapshot, retry checking state and banner hiding only after a successful live fetch, fixture mode (`?fixture=`) disabling snapshot read/write, Cache Storage audit for zero API/JSON entries, 360/390 id/en screenshots, zero horizontal overflow and axe-core WCAG 2.2 AA.
- **Responsive layout matrix** (`responsive-matrix.spec.ts`) — zero horizontal overflow from `320px` to `1440px`.
- **Feature & design-system flows** (`a1-home`, `a1-promos`, `a1-campaigns`, `a1-personal`, `a1-shopping-list-flows`, `admin-review-live`, `pantry-gate-c6`, `card-mode-compact`, `product-back-nav`, `product-proof-link`, `product-sticky-bar`, `campaign-page-url`, `shopping-custom-unit`, `route-state`, `fixtures-17`).

Run the per-PR lane locally with the same change-set selection as `web-qa` (both read `e2e-scope.sh` through the shared `scripts/github/e2e-selection.sh` parser):

```bash
./scripts/test.sh e2e
```

The full nightly matrix (every spec, both locales) is still:

```bash
bun run --cwd web e2e
```

Both commands build the fixture bundle unless `E2E_SKIP_BUILD` is set. `./scripts/build.sh` builds the production bundle without fixtures and is not reused by these lanes; to skip the Playwright rebuild, build the fixture bundle once and set `E2E_SKIP_BUILD=1`:

```bash
VITE_ENABLE_FIXTURES=true ./scripts/build.sh
E2E_SKIP_BUILD=1 ./scripts/test.sh e2e
```

## Offline CI guards (`scripts/test.sh`)

| Command                             | Verifies                                                                                              |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `./scripts/test.sh deploy-vps`      | VPS deploy script argument handling, dry-run plan, dispatch-only workflow gate                        |
| `./scripts/test.sh migrations`      | `server/migrations/` is strictly append-only (no edits, deletes, or renames)                          |
| `./scripts/test.sh changed-paths`   | Three-dot PR change-set resolver (fails safe on unavailable base)                                     |
| `./scripts/test.sh reaches`         | Generated-artifact reach rules (`api-server`, `api-web`, `deps`, `deps-server`, `deps-web`)           |
| `./scripts/test.sh unit-test-scope` | Scope rules for `unit/server` and `unit/web` (including `web` cross-imports from `server/`)           |
| `./scripts/test.sh e2e-scope`       | PR-lane e2e spec selection: changed-path → spec map, fail-safe full lane, skip classes, map integrity |
| `./scripts/test.sh ci-scope`        | Docs/non-code fast path skips code gates while still running `vp check`                               |
| `./scripts/test.sh affected-scope`  | Local `test.sh affected` selection: docs skip, reachable suites, fail-safe unknown path               |
| `./scripts/test.sh e2e-local`       | Local `test.sh e2e` wrapper: skip, selected-spec forwarding, env, shared e2e verdict/spec parser      |

Run the full offline guard + unit battery with `./scripts/test.sh all`.

## Scope & fast paths

- `scripts/github/changed-paths.sh` resolves the PR diff (three-dot against base tip).
- `scripts/github/ci-scope.sh` lets pure docs, `.agents/**`, Markdown, `LICENSE`, and `.gitignore` PRs skip code gates and run only `./scripts/style.sh --check`; the `unit/server` and `unit/web` rows in `skippable-paths.txt` carry the same `LICENSE`/`.gitignore` skips, so the split PR lanes and `web-qa` skip those change sets too.
- `scripts/github/unit-test-scope.sh` runs `server` tests on `server/`, `scripts/`, root manifests, and unknown paths; `web` (and `web-qa`) also runs when `server/openapi/web-api.json` or the SSR/CSP server runtime closure imported by `web/e2e/ssr-csp-server.ts` changes (`platform/http/`, `platform/crypto/`, `platform/log/`, `platform/db/`, `platform/storage/port.ts`, `contract/`, `domain/`, `core/{audit,campaigns,evidence,ingest,market-benchmarks,non-promo-flags,publication,runs,sources}/`, `modules/public/`).
- `scripts/github/e2e-scope.sh` maps changed `web/` paths to the PR-lane e2e specs whose cover they match (`scripts/github/e2e-spec-map.txt`, first column = spec, remaining columns = `web/src/...` prefixes). A changed web path reaching no cover selects the full PR lane (fail safe), and so does a path outside `web/` that the `unit/web` rows of `skippable-paths.txt` let reach `web-qa` (the SSR/CSP server paths, `scripts/`, root manifests, unknown paths — no cover can describe what they touch); `web/src/*.test.ts(x)`, locale JSON, nightly-only specs and paths the table says cannot reach `web-qa` select nothing. A broken map or table exits non-zero with no verdict, which fails the job. `web/playwright.config.ts` reads the same map for its `E2E_SUITE=pr` testMatch, so lane and selection cannot drift.
- `scripts/check.sh` checks drift on `server/openapi/{web-api,internal}.json` and `web/src/lib/api-types.gen.ts` (`--all` forces both).
- `.github/workflows/ci.yml` splits the PR gate into parallel `ci-code` (guards, style, drift, script tests, audits), `ci-server` (web build for the real-dist test + PG17 suite), and `ci-web` (web unit suite + web build) lanes. Each lane resolves its own change scope: `ci-server` and `ci-web` run their suites only when `unit-test-scope` says yes (the unit tables carry the same `LICENSE`/`.gitignore` skip rows as `ci-scope`), and `unit server` starts PostgreSQL only on that lane. The required `ci` check aggregates them, and the selected `web-qa` e2e list runs in four parallel shards. Pushes to main still run `./scripts/github/ci.sh` with no argument (`all`), so deploys keep the full gate.

## Live smoke & disaster-recovery drills

- **Production smoke** (`.github/workflows/smoke.yml`, every 6 hours): executes `scripts/github/smoke-v2.sh` against `https://rumaq.ahaqqu.com` (`/healthz`, `/readyz`, SSR headers, public catalog API, AutQ sign-in redirect). Failures create or update one `smoke-failure` issue per failing check.
- **PostgreSQL restore drill** (`.github/workflows/restore-drill-v2.yml`, Sundays `05:15 UTC` + manual dispatch): checks restic snapshot freshness (≤ 48h), restores into a scratch PG17 DB, runs `ledger-only` raw-dump verification, forward-migrates the scratch DB to `main` HEAD, and runs strict full verification as `rumaq_readonly`.

## Acceptance criteria

- [ ] Code style, lint, and typecheck pass — `./scripts/style.sh --check`
- [ ] Generated OpenAPI specs and web API types match — `./scripts/check.sh`
- [ ] Reachable unit suites & offline guards pass — `./scripts/test.sh affected` (CI `ci-code` / `ci-server` / `ci-web` lanes; `./scripts/test.sh all` is the full guard + unit battery)
- [ ] Append-only migration guard passes — `./scripts/test.sh migrations`
- [ ] Affected E2E / accessibility / SSR-CSP specs pass — `./scripts/test.sh e2e` (CI `web-qa` shards)
- [ ] Live production smoke (`smoke.yml`) stays green after deploy
