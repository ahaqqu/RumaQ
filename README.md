# RumaQ

Indonesian-first supermarket promo comparison, brochure evidence viewer, shopping list, and optional household Pantry companion (`https://rumaq.ahaqqu.com`).

---

## For users

- **Home & Promo Explorer** — search verified supermarket promos by brand, category, or store, showing shelf price, member price, savings, and validity dates.
- **Brochure Viewer** — inspect original campaign pages with clickable bounding-box proof for every extracted offer.
- **Watchlist & Shopping List** — guest-first in local storage, with optional cloud sync across devices after sign-in via AutQ (explicit import, never silent merge).
- **Household Pantry (optional module)** — default-off under `/profile#household-modules`; tracks on-hand stock with WIB expiry indicators and a 1-click shopping-list bridge.

---

## For developers

| Layer    | Technology                                                                                                                      |
| -------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Web      | React 19 + TypeScript + TanStack Router (selective SSR + PWA) + TanStack Query + Tailwind v4 (A1 "Roast & Ember" design system) |
| Server   | Bun 1.4.0 + Hono 5 + Valibot + `postgres.js` + `openid-client` (OIDC) + `@aws-sdk/client-s3` (R2)                               |
| Database | PostgreSQL 17 with `pgvector` and `pg_trgm` (row-level security on private tenant tables)                                       |
| Storage  | Cloudflare R2 (public media CDN at `https://media.rumaq.ahaqqu.com`, private evidence & restic backups)                         |
| Auth     | AutQ OIDC (Authorization Code + PKCE, RFC 9207 `iss` validation)                                                                |
| Edge     | Cloudflare orange-cloud proxy (Full Strict TLS) in front of VPS nginx                                                           |

### Quick start

```bash
bun install
./scripts/test.sh unit scripts
./scripts/test.sh unit server   # requires Docker for PG17 + pgvector + pg_trgm
./scripts/test.sh unit web
./scripts/style.sh --check
```

For a change-scoped pre-PR pass, run `./scripts/test.sh affected` and `./scripts/test.sh e2e`; the commands above remain the full local verification.

`server/` and `web/` are standalone Bun packages with their own lockfiles; root `bun install` installs both via `postinstall`. See [`docs/ONBOARDING.md`](docs/ONBOARDING.md) for local setup and [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full architecture.

---

## For ops

### Deploy (manual-only)

Production deploys run on demand via `.github/workflows/deploy.yml` with `confirm=rumaq-app` (`mode=deploy|rollback`), or locally via:

```bash
./scripts/deploy.sh server vps --dry-run
./scripts/deploy.sh server vps
./scripts/deploy.sh server vps --rollback
```

Host configuration (nginx, systemd units, env templates, sudoers, `ops/doctor.sh`, nightly restic backup) lives in [`ahaqqu/vps`](https://github.com/ahaqqu/vps) under `rumaq/`. Never edit the box directly.

### Scraper & data pipeline (separate repo)

Store discovery, Gemini extraction, enrichment, and scheduled runs live in the private [RumaQ-pipeline](https://github.com/ahaqqu/RumaQ-pipeline) repo (`./scripts/deploy.sh groceries vps` there). RumaQ exposes only the loopback `/internal/v1/*` ingest surface and the shared contract in `server/src/contract/` (synced to `contract-v2/` via `./scripts/sync-contract.sh <sha>` in `RumaQ-pipeline`).

### Smoke checks & backups

- **Production smoke** (`.github/workflows/smoke.yml`, every 6 hours): runs `scripts/github/smoke-v2.sh` against `https://rumaq.ahaqqu.com`. On failure, opens a `smoke-failure` issue.
- **Database backups & restore drill**: nightly encrypted `restic` PostgreSQL 17 dumps to R2 (`rumaq-backup.timer` in `ahaqqu/vps`), verified weekly on Sundays `05:15 UTC` by `.github/workflows/restore-drill-v2.yml` (two-stage read-only ledger check → scratch forward-migration → full verification as `rumaq_readonly`).

---

## Scripts

| Script                       | When to use                                 | How to use                                               | What it does                                                                                                                                   |
| ---------------------------- | ------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/build.sh`           | Verify the web client + SSR bundle compiles | `./scripts/build.sh`                                     | Runs `bun run --cwd web build` (client + SSR + prerender)                                                                                      |
| `scripts/check.sh`           | Before pushing API/contract changes         | `./scripts/check.sh [--all]`                             | Regenerates `server/openapi/` and `web/src/lib/api-types.gen.ts` and fails on drift                                                            |
| `scripts/clean-worktrees.sh` | After heavy worktree use, to reclaim disk   | `./scripts/clean-worktrees.sh [--list]`                  | Removes stale RumaQ worktrees and orphan directories whose work is merged                                                                      |
| `scripts/deploy.sh`          | Deploying or rolling back the v2 VPS server | `./scripts/deploy.sh server vps [--dry-run\|--rollback]` | Builds and deploys (or rolls back) the v2 server artifact on the VPS                                                                           |
| `scripts/docs.sh`            | After adding/changing server routes         | `./scripts/docs.sh`                                      | Regenerates `server/openapi/{web-api,internal}.json` and `web/src/lib/api-types.gen.ts`                                                        |
| `scripts/style.sh`           | Check or fix formatting and lint            | `./scripts/style.sh` / `./scripts/style.sh --check`      | Runs `vp check` (formatting + lint + typecheck) across the repo                                                                                |
| `scripts/test.sh`            | Unit suites, scoped checks or guards        | `./scripts/test.sh [unit ...\|affected\|e2e\|...]`       | Dispatches tests; `affected` runs reachable suites + guards, `e2e` selects PR-lane specs. See [`docs/TEST_STRATEGY.md`](docs/TEST_STRATEGY.md) |
| `scripts/admin-review.sh`    | Scoped admin review & pipeline-health CLI   | `./scripts/admin-review.sh pipeline-health`              | Queries scoped admin Bearer endpoints without reading secrets directly                                                                         |

---

## Agent skills

Invoke project skills with `/<skill-name>` (canonical copy in `.agents/skills/`):

| Skill                   | When to use                                                |
| ----------------------- | ---------------------------------------------------------- |
| `pr-creation`           | Creating or opening a pull request                         |
| `guided-implementation` | Implementing a complex or unclear plan from a markdown doc |
| `code-review`           | Reviewing a PR (normal for docs/skills, thermos for code)  |
| `code-audit`            | Read-only audit of state machines, coupling, docs/comments |
| `manager`               | Orchestrating GitHub-issue workstreams via subagents       |
| `daily-report`          | Read-only status briefing across repos, CI, backups, inbox |
| `admin-review`          | Reviewing admin queues and pipeline health via scoped CLI  |
| `security-audit`        | Coverage-led security review / vulnerability hunt          |

Note: `.agents/skills/security-audit/` is vendored verbatim from [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) (MIT) and excluded from `vp check`; re-sync from upstream instead of editing locally.

---

## Further docs

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — v2 system architecture, layer rules, DB, auth, and operations
- [`docs/BACKEND_CONVENTIONS.md`](docs/BACKEND_CONVENTIONS.md) — `server/` coding conventions
- [`docs/FRONTEND_CONVENTIONS.md`](docs/FRONTEND_CONVENTIONS.md) — `web/` coding conventions
- [`docs/UX_DESIGN_SYSTEM.md`](docs/UX_DESIGN_SYSTEM.md) — A1 "Roast & Ember" visual tokens and UX invariants
- [`docs/TEST_STRATEGY.md`](docs/TEST_STRATEGY.md) — unit, PG17, Playwright E2E, smoke, and CI guard strategy
- [`docs/SECURITY.md`](docs/SECURITY.md) — security model, RLS, sessions, CSP, and secrets
- [`docs/ONBOARDING.md`](docs/ONBOARDING.md) — first-time local setup
- [`docs/RUNBOOK_ADMIN_ROLES.md`](docs/RUNBOOK_ADMIN_ROLES.md) — granting/revoking admin roles
- [`docs/QA.md`](docs/QA.md) — live exploratory QA workflow
- [`docs/plan/v2-program-state.md`](docs/plan/v2-program-state.md) — v2 program resume point and gate record
- [Delivery Kanban](https://github.com/users/ahaqqu/projects/4) — work items and status (GitHub Issues)
