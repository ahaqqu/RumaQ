# Onboarding — First-Time Setup

A walkthrough from a clean clone to running tests and local dev servers for RumaQ v2. For the testing details see [`TEST_STRATEGY.md`](TEST_STRATEGY.md).

## 1. Prerequisites

- [Bun](https://bun.sh) matching `packageManager` in `package.json` (`1.4.0`).
- Docker (required for `./scripts/test.sh unit server`, which spins up a real PostgreSQL 17 + `pgvector` + `pg_trgm` database from `server/compose.yaml`).

## 2. Install dependencies

```bash
bun install
```

Never use `npm install` or `npm ci`. Root `bun install` installs both standalone packages (`server/` and `web/`) via `postinstall`, hardlinking shared packages from Bun's global cache.

## 3. Verify your checkout

```bash
./scripts/style.sh --check       # formatting, lint, and typecheck (vp check)
./scripts/test.sh unit scripts   # root CLI tests
./scripts/test.sh unit server    # Bun + real PG17 (Docker)
./scripts/test.sh unit web       # Vitest + jsdom
./scripts/build.sh               # web client + SSR + prerender build
```

## 4. Local dev servers

- **Web dev server**: `bun run --cwd web dev` (Vite dev server)
- **Server web-api**: `bun run --cwd server dev:web-api` (requires local PostgreSQL 17 and strict `RUMAQ_*` environment variables — see `server/src/entrypoints/web-api/` and `.env.example`)
- **Server worker**: `bun run --cwd server dev:worker`

Do not commit `.env` files or real credentials, and never read/display `.env` contents in agent sessions.

## 5. Where things live

| Path                   | What                                                                                     |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| `server/`              | Standalone Bun + Hono + PG17 backend (own `bun.lock`)                                    |
| `server/migrations/`   | Append-only PostgreSQL migrations (`YYYYMMDDNNNNNN_description.sql`)                     |
| `server/openapi/`      | Generated OpenAPI documents (`web-api.json`, `internal.json`)                            |
| `server/src/contract/` | Pure TS + Valibot schemas synced to `RumaQ-pipeline` (`contract-v2/`)                    |
| `web/`                 | Standalone React 19 + TanStack Router SSR + PWA frontend (own `bun.lock`)                |
| `web/e2e/`             | Playwright + axe-core E2E specs                                                          |
| `scripts/`             | `deploy.sh`, `test.sh`, `docs.sh`, `check.sh`, `build.sh`, `style.sh`, `admin-review.sh` |
| `docs/plan/`           | v2 design, architecture, and program-state docs                                          |

## Common issues

- **Docker unreachable during `unit server`** — start Docker, or point `RUMAQ_TEST_PG_ADMIN_URL` at a local PG17 + `pgvector` + `pg_trgm` instance.
- **Generated API drift in CI** — run `./scripts/docs.sh` and commit updated `server/openapi/` and `web/src/lib/api-types.gen.ts`.
- **CI fails with `Permission denied` on a new script** — add it to `.gitattributes` with `mode=755` and run `git update-index --chmod=+x <script>`.
- **Style/lint failures** — run `./scripts/style.sh` to autofix (husky runs formatting checks on commit).
- **Stale `node_modules` after branch switches** — `rm -rf node_modules server/node_modules web/node_modules && bun install`.
