# RumaQ — Full-Stack Architecture

RumaQ v2 is an Indonesian-first supermarket promo comparison, brochure evidence viewer, shopping-list, and optional household Pantry companion served from `https://rumaq.ahaqqu.com`.

> **Testing strategy** → [`docs/TEST_STRATEGY.md`](TEST_STRATEGY.md) · **Backend rules** → [`docs/BACKEND_CONVENTIONS.md`](BACKEND_CONVENTIONS.md) · **Frontend rules** → [`docs/FRONTEND_CONVENTIONS.md`](FRONTEND_CONVENTIONS.md) · **Security summary** → [`docs/SECURITY.md`](SECURITY.md)

## 1. Goals & invariants

- **Evidence-first public truth.** Every published offer links back to its original brochure page and bounding box. Unverified or held tiles never publish silently.
- **Guest-first UX.** Home, Promo Explorer, Brochure Viewer, Watchlist, and Shopping List work immediately without signing in. Personal cloud sync and optional household modules (starting with Pantry) require explicit opt-in via AutQ OIDC.
- **Hidden, not gated (optional household modules).** When the shopper is signed out or an optional household module (e.g. Pantry/Stok) is disabled, its tab/segment/shortcut and feature entry points are hidden and its routes redirect away (`/household/pantry` → `/shopping`; `/household` → `/profile` for guests or `/profile#household-modules` when no module is enabled) — never rendered as a locked, disabled, or guest guard screen with a CTA. Module enablement lives only in Profile → household modules. Pending or errored auth/household state keeps the entry point hidden, and guests emit zero `/account/*` requests.
- **Strict isolation.** Public catalog reads run under a read-only PostgreSQL role with zero access to `private.*`. Personal and household tables enforce Row-Level Security (RLS) inside PostgreSQL.
- **Manual deploys & declarative host config.** Host configuration lives exclusively in [`ahaqqu/vps`](https://github.com/ahaqqu/vps) under `rumaq/`. Server deploys are manually dispatched (`confirm=rumaq-app`).

## 2. High-level stack

| Layer    | Service / Technology                                                            | Role                                                                                     |
| -------- | ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Edge     | Cloudflare orange-cloud proxy (Full Strict TLS)                                 | TLS termination, CDN edge, Web Analytics, private-route cache bypass                     |
| Web      | React 19 + TypeScript + TanStack Router (selective SSR + prerender + PWA)       | Guest-first public explorer, brochure viewer, personal lists, Pantry, and Admin UI       |
| API      | Bun 1.4.0 + Hono 5 + Valibot (`rumaq-web-api`)                                  | Public `/api/v1/*`, authenticated `/account/*`, `/admin/*`, loopback `/internal/v1/*`    |
| Worker   | Bun 1.4.0 (`rumaq-worker`)                                                      | Durable outbox processing, retention sweeps, and background tasks                        |
| Migrator | Bun 1.4.0 one-shot (`rumaq-migrate`)                                            | Applies append-only SQL migrations with checksum verification before service restart     |
| Database | PostgreSQL 17 + `pgvector` + `pg_trgm`                                          | Catalog, evidence lineage, publication pointers, and RLS-protected private tables        |
| Storage  | Cloudflare R2 (public media domain `https://media.rumaq.ahaqqu.com` + private)  | Evidence pages, approved product images, and encrypted nightly `restic` backups          |
| Auth     | AutQ OIDC (Authorization Code + PKCE + RFC 9207 `iss` validation)               | Federated sign-in and server-side session cookies (`HttpOnly`, `SameSite=Lax`, `Secure`) |
| Pipeline | Private [`RumaQ-pipeline`](https://github.com/ahaqqu/RumaQ-pipeline) (separate) | Store discovery, Gemini extraction/categorization, image enrichment, scheduled runs      |

## 3. Repository layout

```
RumaQ/
├── server/                     # Standalone Bun package (own bun.lock)
│   ├── compose.yaml            # PG17 + pgvector + pg_trgm test database
│   ├── migrations/             # Append-only PostgreSQL migrations (checksum-verified)
│   ├── openapi/                # Generated OpenAPI specs (web-api.json, internal.json)
│   ├── scripts/                # Operational setup helpers
│   ├── src/
│   │   ├── contract/           # Pure TS + Valibot vocabulary/wire schemas (synced to pipeline)
│   │   ├── domain/             # Pure TS domain types and invariants
│   │   ├── platform/           # auth, config, crypto, db, http, log, storage
│   │   ├── core/               # Feature domains (accounts, catalog/offers, publication, pantry, ...)
│   │   ├── modules/            # Hono route modules (account, admin, internal, public, worker)
│   │   ├── entrypoints/        # web-api, worker, migrate, restore-verify, admin-role, live-r2-check
│   │   └── architecture.test.ts # Enforced layer and boundary rules (R0–R16)
│   └── test-support/           # Real PG17 test harness
├── web/                        # Standalone Bun package (own bun.lock)
│   ├── codegen/                # Generates web/src/lib/api-types.gen.ts from server/openapi/web-api.json
│   ├── e2e/                    # Playwright + axe-core E2E specs (SSR, CSP, WCAG, PWA, Pantry, A1)
│   ├── public/                 # Static assets and logo mark
│   ├── scripts/                # Build-time prerender script
│   └── src/
│       ├── components/         # Shared UI primitives
│       ├── features/           # catalog, shopping, watchlist, pantry, profile, auth, pwa, admin-review
│       ├── i18n/locales/       # id.json and en.json (react-i18next)
│       ├── lib/                # API client, generated api-types.gen.ts, query helpers
│       ├── routes/             # TanStack Router file-based routes
│       └── styles/tokens.css   # Editorial light tokens (/admin*) + A1 "Roast & Ember" tokens
├── scripts/                    # Developer, deploy, docgen, test, and CI helper entrypoints
│   ├── deploy.sh               # Single deploy entrypoint (`server vps [--dry-run|--rollback]`)
│   ├── test.sh                 # Single test entrypoint (`unit`, `migrations`, `deploy-vps`, guards)
│   ├── docs.sh                 # Regenerates server/openapi/* and web/src/lib/api-types.gen.ts
│   ├── check.sh                # Pre-push generated-artifact drift check
│   ├── build.sh                # Runs `bun run --cwd web build`
│   ├── style.sh                # Runs `vp check` (format + lint + typecheck)
│   ├── admin-review.sh         # Scoped Bearer CLI for admin review and pipeline health
│   ├── deploy/                 # server-vps.sh
│   ├── github/                 # CI-only scripts (ci.sh, smoke-v2.sh, scope gates)
│   └── test/                   # Test runners and offline CI guards
├── .github/workflows/          # ci, deploy, smoke, restore-drill-v2, audit, auto-merge-dependabot
└── docs/                       # Architecture, conventions, UX system, security, QA, plans
```

## 4. Request flow & runtime surfaces

All public traffic arrives via Cloudflare proxy → VPS nginx → `rumaq-web-api`:

- **Public SSR & API (`/` , `/promos`, `/campaigns/*`, `/products/*`, `/api/v1/*`)**: Selective React 19 SSR with per-response CSP nonces, deterministic prerendered shells, and ETag-validated public JSON reads powered by the read-only PostgreSQL role.
- **Unknown routes (#1122)**: GET/HEAD to an unmatched non-reserved web path returns `404` with `no-store` and no cookies, DB, loaders or ETag, rendering the localized `RootNotFound` inside the app shell (SSR HTML). Trailing-slash web paths keep the exact-match `404` + `no-store` policy and serve the localized CSR shell; unknown `/api/*` and other reserved namespaces keep their existing JSON/static/auth response (`{"error":"not_found"}` for the base app), and missing `/assets/*` stay plain-text `404` with `no-store`.
- **Detail-route not-found (#1124)**: malformed `/products/:id` / `/campaigns/:id` IDs (rejected before any lookup) and valid-but-missing IDs (`getProductById` / `getCampaignById` return `null`) return `404` with `no-store` and render the localized product/campaign not-found panel inside the app shell at the requested detail URL. Valid missing IDs hydrate the detail query in its serialized API `404` error state so the first client render matches SSR (no React #418) and mount does not refetch the definitive 404; not-found titles use the localized not-found copy instead of the raw UUID, and malformed IDs never reach the API.
- **Page titles (#1134)**: Public SSR detail routes put the loaded product/campaign name in `<title>` (`<name> — RumaQ`); static routes and not-found states use localized `PUBLIC_TITLES` in `server/src/modules/public/web-titles.ts`, never raw UUIDs. CSR-shell responses rewrite `<title>` from the requested pathname and `?lang` locale (`web-titles.ts` → `web-shell.ts`), and the client `RouteTitleSync` / detail-page `useDocumentTitle` keep `document.title` localized on navigation. With the PWA navigation fallback, the precached shell's route-specific `<title>` appears only after hydration; canonical/hreflang/OG metadata stays SSR-only and is not guaranteed for offline-cache fallbacks.
- **Static assets (`/assets/*`)**: Serves only content-hashed allowlisted extensions (JS, CSS, fonts, images). Source maps are omitted from the build, and `.map` / unknown files return `404` with `no-store`.
- **Authenticated user & household surfaces (`/account/*`, `/watchlist`, `/shopping`, `/household/*`, `/profile`)**: Requires valid AutQ OIDC session cookie; returns `Cache-Control: private, no-store` and bypasses Cloudflare/Workbox caching.
- **Admin surfaces (`/admin`, `/admin/review`, `/api/admin/*`)**: Role-gated operator workflows (review queue, held tiles, product merge, source certification, `run_mode` switch, pipeline health). Scoped Bearer CLI (`./scripts/admin-review.sh`) supports non-destructive review and diagnostics without reading secrets directly.
- **Internal ingest surface (`/internal/v1/*`)**: Loopback-only, bearer-authenticated channel consumed by `RumaQ-pipeline` on the same VPS. Blocked at nginx from the public internet.
- **Health endpoints (`/healthz`, `/readyz`)**: Liveness and migration-head readiness checks used by deploy health gates and `smoke-v2.sh`.

## 5. Authentication & authorization

- Sign-in uses **AutQ OIDC** (Authorization Code + PKCE, RFC 9207 `iss` validation) via `openid-client`, isolated strictly to `server/src/platform/auth/`.
- Sessions are stored server-side in `private.sessions` (accessible only via `src/core/accounts/repository.ts`, enforced by `R13`) and referenced by an `HttpOnly`, `SameSite=Lax`, `Secure` cookie.
- Cross-origin state-changing requests are rejected; sign-out clears server and client caches so shared devices never leak previous-account state.
- Admin roles are managed fail-closed via `bun run --cwd server admin-role` (see [`docs/RUNBOOK_ADMIN_ROLES.md`](RUNBOOK_ADMIN_ROLES.md)).

## 6. Database & migrations

PostgreSQL 17 with `pgvector` and `pg_trgm` separates public and private data:

- **`app.*` schema**: Public catalog, stores, campaigns, evidence metadata, offers, `published_current` pointer table (queried strictly in `src/core/publication/repository.ts`, enforced by `R15`), migration ledger (`app.migrations`), and aggregate public search-term stats.
- **`private.*` schema**: Users, auth identities, sessions, roles, personal watchlists/shopping lists, household modules, and Pantry items. Protected by RLS policies with zero grants to the read-only role.
- **Append-only migrations**: Numbered SQL files under `server/migrations/` (`YYYYMMDDNNNNNN_description.sql`). Applied migrations are never edited, deleted, or renamed (`./scripts/test.sh migrations` enforces this); `rumaq-migrate` verifies checksums on every deploy before restarting services.

### Public search-term log (#1011)

The public route (`GET /api/v1/offers?q=`) records aggregate search terms in `app.public_search_term_daily`: one row per `(term, day)` with `term`, the Asia/Jakarta `day`, `searches`, `zero_result_searches`, and `last_result_count`. Terms are NFKC-normalised, lowercased, whitespace-collapsed, trimmed, and cut at 80 characters. Terms that are empty after normalisation, have four or more tokens, are digits only, contain `@`, or contain a run of ten or more digits are not recorded. There is no column for an IP address, account, device, or session — the table is readable by SQL only, with no API or admin view.

Rows older than 400 days are deleted automatically: each server process runs `delete from app.public_search_term_daily where day < current_date - 400` at most once a day. The write is best-effort and detached from the response (errors are caught and logged at warning level), and it runs on every validated request carrying `q`, including an ETag 304 hit.

```sql
select term, sum(searches) as searches, sum(zero_result_searches) as zero_result_searches
from app.public_search_term_daily
where day >= current_date - 30
group by term
order by zero_result_searches desc, searches desc;
```

## 7. Data pipeline integration (`RumaQ-pipeline`)

All store discovery, scraping, Gemini OCR/extraction, categorization, and image enrichment live in the private [`RumaQ-pipeline`](https://github.com/ahaqqu/RumaQ-pipeline) repository (`./scripts/deploy.sh groceries vps` there). Rule `R16` (`server/src/architecture.test.ts`) forbids the Google GenAI SDK and `GEMINI_API_KEY` inside `server/`.

- **Shared contract**: Canonical schemas live in `server/src/contract/` here. When changing a pipeline-consumed schema, merge the RumaQ PR first, then run `./scripts/sync-contract.sh <sha>` in `RumaQ-pipeline` to update `contract-v2/`.
- **Scheduling**: Certified stores configured as `run_mode='scheduled'` run unattended on the VPS timer (`rumaq-v2-scheduled.timer` in `ahaqqu/vps`) with hard USD spend caps and kill-switch support in `/admin/review`.

### Failure traceability, isolation, retry idempotency & admin-review recovery

Every store onboarded to RumaQ v2 must uphold four cross-repo operational invariants across `RumaQ`, `RumaQ-pipeline`, and `ahaqqu/vps`:

- **Traceability:** Failures carry deterministic correlation fields (`storeCode`, `runId`, `revisionId`, `sourceCampaignRef`, `unitSlug`, `pageNo`, `sourceTileId`, `sentinelOrErrorCode`, `pipelineReleaseRef`) across RumaQ run events, `scheduled-status`, and structured logs, surfaced via `./scripts/admin-review.sh pipeline-health --store=<code>` (`latestScheduledStatus`, `latestRuns`, and the 8 `anomalyFlags`: `no_active_campaign`, `no_recent_revision_7d`, `partial_capture_stuck`, `coverage_blocked`, `open_non_promo_flags`, `last_scheduled_failed`, `last_run_non_terminal`, `run_quarantined`). Each revision manifest should populate provenance fields (surfaced as `sourcePermalink` and `sourceCaption` on `admin-review` `pages` and `task` responses) so reviewers inspect source context alongside `brochurePage` evidence; isolated discovery skips/failures record into `skippedPosts` (and, as a required multi-brochure onboarding invariant for `#1363`/`#1364`, `manifest.failedBrochures` / `manifest.deferredBrochures` rather than silently dropping items).
- **Isolation (4 blast-radius boundaries):**
  1. _Store boundary:_ Separate `store_code`, systemd timer/unit, lockfile, status file, `active-runs.json`, and `BudgetGuard` — sibling stores are never impacted.
  2. _Discovery boundary:_ Today, hub-wide outages (`empty_hub` and anti-bot challenges) fail closed at `$0` AI, while per-campaign `validity_ambiguous` (`settle-revisions.ts` → `review_required`) isolates without poisoning healthy sibling campaigns. _(Required multi-brochure onboarding invariant, tracked under `#1363`/`#1364`: `>= 50%` detail/PDF failures must fail closed at `$0` AI, whereas `< 50%` single-brochure failures must isolate into `manifest.failedBrochures` / `manifest.deferredBrochures` rather than failing the whole hub or silently dropping brochures.)_
  3. _Multi-revision extraction & auto-publish boundary (target invariant):_ One revision's `auto_publish_incomplete` or non-fatal `extract_failed` must not starve healthy sibling revisions. _(Pending hardening in `RumaQ-pipeline`'s `orchestrator/run-scheduled.ts`, tracked with `#1363`/`#1364`: today `run-scheduled.ts` exits `targetRevisions` immediately on the first `auto_publish_incomplete` or `extract_failed`; the required refactor isolates per-revision failures, finishes healthy siblings, and reports all affected `revisionId`s at `finalize(1, ...)`.)_ Global halts (`BudgetExceededError`, `401`/`403` auth errors, and mid-run kill-switch) still stop immediately.
  4. _Tile boundary:_ Single-tile OCR schema or semantic violations auto-quarantine only that tile; sibling tiles on the same page continue normally.
- **Idempotency on retry:**
  - Complete revisions skip at `$0` via `sourceCampaignRef` and exact ordered `pageSha256Hexes` dedup.
  - Partial captures reuse existing `capturing` revisions rather than allocating duplicates; pages are content-addressed (`evidence_sha256`, `unique (campaign_revision_id, page_no)`).
  - Crash and budget-abort retries resume from `active-runs.json` and `.sha256`-verified local spools (`extractedPageNos` skipped on server; spooled pages replayed without re-billing Gemini).
  - Retrying after `auto_publish_incomplete` never re-OCRs extracted pages or duplicates `source_tiles`; once `admin-review` completes the revision, the next scheduled tick prunes `active-runs.json` and skips it at `$0`.
  - DB seeds use `ON CONFLICT DO NOTHING`; `admin-review` mutations enforce optimistic concurrency (`expectedVersion` → `409` on stale state); batch publication commits use deterministic `idempotencyKey` + `expectedManifestHashHex` (checked against `batch.manifestHashHex`, with `manifestSha256Hex` checked on revision registration).
- **`admin-review` recovery & boundary:**

| Failure class                                                                                                        | Detection (`./scripts/admin-review.sh`)                                                                                           | Recovery path                                                                                                                                                                                                                                                           | Boundary                                                                                                                         |
| :------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------- |
| **Held / quarantined tiles or `auto_publish_incomplete`**                                                            | `pipeline-health --store=<code>` (`last_scheduled_failed`), `queues --revision=<id>`, `held-tiles <id>`                           | Inspect `pages <id>` + `task <taskId>` + `download-evidence` → `decide-extraction` / `decide-identity` / `decide-category` → `auto-publish <id>` (or `complete-revision` + `create-batch`/`approve-batch`/`commit-batch`, or `rescue-publish` / `rescue-split-publish`) | Self-service via `admin-review`                                                                                                  |
| **Non-grocery leak past filter/blocklist**                                                                           | `pipeline-health` (`open_non_promo_flags`), `non-promo-flags --store-code=<code>`                                                 | Check `pages <id>` + `download-evidence` → reject tiles via `decide-extraction` → `flag-non-promo` / `resolve-non-promo`                                                                                                                                                | Self-service via `admin-review` (+ optional blocklist PR)                                                                        |
| **Single-campaign `validity_ambiguous` (`coverage_blocked`)**                                                        | `pipeline-health` (`coverage_blocked`), `pages <id>`                                                                              | Inspect Page 1 via `download-evidence`; ground dates in `decide-extraction` if extracted, or escalate for pipeline `--mode=reprocess --revision-id=<id>` if blocked pre-extract                                                                                         | Diagnosed in `admin-review`; re-extract run escalated to owner/pipeline                                                          |
| **Post-publish catalog defect**                                                                                      | `reports --status=open`, `live-offers`, `products --q=<search>`                                                                   | `update-offer` / `hide-offer` / `restore-offer`, `update-product`, `merge-product --dry-run` → `resolve-report`                                                                                                                                                         | Self-service via `admin-review`                                                                                                  |
| **Pre-extraction infra / source failure** _(anti-bot `403`, Apify `402`, `budget_aborted`, missing renderer, `503`)_ | `pipeline-health --store=<code>` (`latestScheduledStatus`, `latestRuns.{discover,extract,reprocess}.latestEvent`, `anomalyFlags`) | Trace correlation fields via `admin-review`; next idempotent tick or owner-run script recovers without corrupt public data                                                                                                                                              | Escalated to owner (`admin-review` has no scrape-trigger capability and intentionally returns `403` on `certify` and `run-mode`) |

## 8. Deployment, smoke checks & backups

- **Deploy**: Manual dispatch of `.github/workflows/deploy.yml` with `confirm=rumaq-app` (`mode=deploy|rollback`), or locally via `./scripts/deploy.sh server vps [--dry-run|--rollback]`. `rumaq-migrate` runs before service restart, and a failed migration or readiness check triggers rollback.
- **Host configuration**: Defined solely in [`ahaqqu/vps`](https://github.com/ahaqqu/vps) under `rumaq/` (nginx, systemd units, env templates, sudoers, `ops/doctor.sh`, backup timer). Never edit the server directly.
- **Production smoke**: `.github/workflows/smoke.yml` runs every 6 hours using `scripts/github/smoke-v2.sh` against `https://rumaq.ahaqqu.com`. Failures open or update one `smoke-failure` issue per failing check, with the check name in the title and the latest run/message in the body.
- **Backups & DR restore drill**: Nightly encrypted `restic` PostgreSQL 17 dumps upload to R2 via `rumaq-backup.timer` (`ahaqqu/vps`). Every Sunday at `05:15 UTC` (or manually), `.github/workflows/restore-drill-v2.yml` checks snapshot freshness (≤ 48h), restores into a throwaway PG17 scratch DB, runs Stage 1 read-only ledger verification (`ledger-only`), Stage 2 scratch forward-migration (`migrate up`), and Stage 3 strict full verification (`full`) as `rumaq_readonly`.

## 9. Vulnerability management

- **Dependabot** (`.github/dependabot.yml`) keeps `/`, `/server`, `/web`, and `github-actions` dependencies up to date; `.github/workflows/auto-merge-dependabot.yml` handles eligible patch/security bumps after CI passes (VPS deploys remain manual).
- **Daily audit** (`.github/workflows/audit.yml`, `07:00 UTC`) runs `bun audit` across lockfiles and opens PRs/issues when actionable vulnerabilities are found.
