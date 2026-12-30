# Backend Conventions (`server/`)

Conventions and enforced architecture rules for the RumaQ v2 backend (`server/`). `server/src/architecture.test.ts` enforces the layer and boundary rules (`R0`–`R16`) on every test run.

## Layer structure and import matrix

Dependencies flow one way only:

```
entrypoints → modules → core → platform → domain → contract
```

- `contract` — pure TypeScript + Valibot only (`R2`). Shared vocabulary and wire schemas synced to `RumaQ-pipeline` (`contract-v2/`).
- `domain` — pure TypeScript only (`R2`). Domain types and rules with no external dependencies.
- `platform` — `config`, `crypto`, `db`, `http`, `log`, `storage`, `auth`. Owns external SDKs and env parsing.
- `core/<feature>/` — business logic and repositories. Other layers import a feature through `src/core/<feature>/index.ts` only (`R11`).
- `modules/{account,admin,internal,public,worker}/` — Hono route modules and request/response HTTP mapping.
- `entrypoints/{web-api,worker,migrate,restore-verify,admin-role,live-r2-check}/` — process entrypoints and strict per-unit env parsing.

Enforced boundaries (`server/src/architecture.test.ts`):

- **R0**: Every source file lives in a layer directory.
- **R1**: Strictly obey the layer import matrix above (no upward imports; no cycles — `import/no-cycle` is a lint error).
- **R2**: `contract` and `domain` stay pure (only `valibot` allowed in `contract`).
- **R3**: Tagged `sql` templates and `postgres` imports live only in `src/core/*/repository.ts` and `src/platform/db/`.
- **R4 / R5**: `@aws-sdk/*` lives only in `src/platform/storage/`; object deletion lives only in `src/platform/storage/retention.ts` (invoked from `entrypoints/worker/`).
- **R6**: `hono`, `hono-openapi`, and `@hono/*` live only in `src/platform/http/`, `src/modules/`, and `src/entrypoints/`.
- **R7**: `Bun.env` / `process.env` reads live only in `src/platform/config/`. Each entrypoint validates its own strict schema with `parseEnv` so unexpected `RUMAQ_*` keys fail fast.
- **R8**: No ad-hoc random UUID calls (`randomUUID()` / `gen_random_uuid()`); use the project's deterministic/UUIDv7 ID helpers.
- **R9**: `server/` never imports outside `src/` and `test-support/`.
- **R11**: Cross-feature imports into `src/core/<feature>/` go through `index.ts`.
- **R13**: Exempt auth tables (`private.auth_identities`, `private.sessions`, `private.user_roles`) are accessed only in `src/core/accounts/repository.ts`.
- **R14**: `openid-client` lives only in `src/platform/auth/`.
- **R15**: The current-offer pointer table (`published_current`) is queried only in `src/core/publication/repository.ts`.
- **R16**: Google GenAI SDK and `GEMINI_API_KEY` are strictly banned from `server/` (AI extraction runs in `RumaQ-pipeline` only).

## Validation and contracts

- Validate all route inputs (params, query, body) with Valibot via `@hono/standard-validator`.
- Annotate routes with `describeRoute` from `hono-openapi` so `server/openapi/{web-api,internal}.json` stays accurate.
- When changing `server/src/contract/` in a way consumed by the scraper pipeline, ship the RumaQ PR first, then run `./scripts/sync-contract.sh <sha>` in `RumaQ-pipeline`.
- Keep changes to `server/openapi/` and `web/src/lib/api-types.gen.ts` in sync via `./scripts/docs.sh` (verified by `./scripts/check.sh`).

## Database and migrations

- Use `postgres.js` parameterized tagged template queries (`sql\`...\``) — never concatenate user input.
- Private tenant/personal/household tables enforce PostgreSQL Row-Level Security (RLS) and carry zero `rumaq_readonly` grants.
- Public reads execute under the read-only role and query the single current-offer primitive in `src/core/publication/repository.ts`.
- Migrations live in `server/migrations/YYYYMMDDNNNNNN_description.sql` and are **append-only**: never edit, rename, or delete an applied migration (`./scripts/test.sh migrations` enforces this). Checksums are verified by the migration runner (`rumaq-migrate`).
- Use explicit locking (`FOR UPDATE` / `FOR NO KEY UPDATE`) on concurrent state transitions and keep related writes inside one transaction (`sql.begin(...)`).

## Auth, caching, and errors

- Rely on existing AutQ OIDC / session middleware (`src/platform/auth/` and `src/modules/account/`); never re-implement session checks.
- Keep cookies `HttpOnly`, `SameSite=Lax`, and `Secure` on HTTPS.
- Set `Cache-Control` via shared helpers: public catalog GETs are cacheable with ETags; `/account/*`, `/admin/*`, `/household/*`, and errors return `private, no-store` / `no-cache`.
- Return structured, consistent error shapes; never leak stack traces or raw database errors to clients.
- Resolve the client address only through `resolveClientKey` (`src/platform/http/client-ip.ts`) — never read `x-forwarded-for` or `cf-connecting-ip`, and never build an ad-hoc header chain.
- Apply rate limits only through the shared `FixedWindowLimiter` / `tooManyRequests` helpers (`src/platform/http/rate-limit.ts`); every `429` carries an integer `Retry-After` (≥ 1 second) and `cache-control: no-store`.
- Public reads never write per request: public read/search handlers stay read-only; search-term analytics are buffered and flushed in bounded batches off the request path, and public read rate limits are in-memory (`modules/public/rate-policy.ts`), never per-request DB writes.
- Log structured JSON via `src/platform/log/`; never log tokens, cookies, or secrets.

## CSP and SSR HTML

- Mount the Content-Security-Policy once per app in `createBaseApp` (`server/src/platform/http/index.ts`) through the shared `buildContentSecurityPolicy()` builder and `contentSecurityPolicy()` middleware. Never add a second CSP header through `secureHeaders`, a route handler, or nginx; `script-src` stays free of `'unsafe-inline'`.
- Static, prerendered, CSR-shell, and JSON/API responses use the nonce-less static policy. Build-time prerender calls `renderPublicPage` without a nonce so output remains deterministic and contains no executable inline scripts.
- Every React SSR document (including 404 and invalid-id pages) allocates a fresh per-response nonce with `allocateCspNonce(c)`, passes it through `PublicSsrInput.cspNonce` / `SsrRenderInput.cspNonce` into React 19 `renderToReadableStream(..., { nonce })`, and lets `contentSecurityPolicy()` echo the same value as `script-src 'nonce-…'`. Do not reuse or cache nonces.
- SSR ETags derive from the renderer, data, meta, head, and normalized render-search seeds — never the nonce — so distinct representations on one canonical path keep distinct validators. A 304 omits CSP so the cached HTML keeps the policy that matches its stored inline scripts.
- Include route search that changes rendering (`?date=`, `?view=`, `?page=`, `?bbox=`) in the SSR render URL, parse it with the same qss/JSON normalization as TanStack Router (duplicate keys dropped, quoted JSON strings and numeric forms normalized) and use TanStack Query's canonical sorted-key hashes for dehydrated state; otherwise hydrated HTML mismatches the client router. `web/e2e/ssr-csp.spec.ts` guards the production CSP header, nonce matching, streaming reveal execution, and clean hydration.
- Public `<title>` copy lives in `server/src/modules/public/web-titles.ts` (`PUBLIC_TITLES`, `formatPublicDetailTitle`, `normalizePublicTitleName`, `resolveCsrShellTitle`). Detail SSR heads derive the title from the loaded product/campaign name via `headFromData` in `handlePublicSsr` and fall back to localized not-found/route titles; CSR-shell responses rewrite `<title>` from pathname + locale. Never expose raw UUIDs or generic `RumaQ` in titles; reject UUID-like names in server and client normalization.

## Testing

- Write tests with `bun:test` colocated alongside the code (`*.test.ts`).
- Database tests run against a real PostgreSQL 17 + `pgvector` + `pg_trgm` database via `./scripts/test.sh unit server` (started from `server/compose.yaml` when `RUMAQ_TEST_PG_ADMIN_URL` is unset).
- Tests fail rather than silently skip when PostgreSQL is unreachable.
- Remember that the server code `web/e2e/ssr-csp-server.ts` reaches at runtime — `server/src/platform/{http,crypto,log}/`, `server/src/platform/db/`, `server/src/platform/storage/port.ts`, `server/src/contract/`, `server/src/domain/`, `server/src/core/{audit,campaigns,evidence,ingest,market-benchmarks,non-promo-flags,publication,runs,sources}/`, `server/src/modules/public/`, and `server/openapi/web-api.json` — also triggers the `web` unit and `web-qa` E2E suites; the rest of `server/` skips them.

## Quick-start checklist for new server changes

1. Schema changes: append `server/migrations/YYYYMMDDNNNNNN_description.sql`; never edit applied migrations.
2. Add or update contract schemas in `server/src/contract/` and domain types in `server/src/domain/`.
3. Implement SQL strictly in `server/src/core/<feature>/repository.ts` and expose the feature through `server/src/core/<feature>/index.ts`.
4. Add Hono routes in `server/src/modules/<surface>/`, validate with Valibot, and annotate with `describeRoute`.
5. Run `./scripts/docs.sh` and commit updated `server/openapi/` and `web/src/lib/api-types.gen.ts` (verify with `./scripts/check.sh`).
6. Run `./scripts/style.sh --check` and `./scripts/test.sh unit server`.
