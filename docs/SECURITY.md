# Security

How RumaQ v2 protects user data, credentials, and public integrity. For system topology see [`docs/ARCHITECTURE.md`](ARCHITECTURE.md).

## Model & principles

- **Same-origin edge + VPS architecture.** Cloudflare proxy terminates TLS (Full Strict) in front of VPS nginx and `rumaq-web-api`. Cookies and API requests share `https://rumaq.ahaqqu.com`.
- **Least-privilege database roles.** Public catalog reads run under `rumaq_readonly` with zero access to `private.*`. Private user and household tables enforce PostgreSQL Row-Level Security (RLS). Cross-account and cross-household IDs return `404` (no resource existence leak).
- **No source maps in production.** The `web/` build emits no source maps, and the public `/assets/*` route serves only content-hashed allowlisted extensions (JS, CSS, fonts, images); `.map` and unknown files answer `404` with `no-store`.
- **Strict secret isolation.** Environment variables are validated per entrypoint (`R7`). Google GenAI SDK and `GEMINI_API_KEY` are strictly banned from `server/` (`R16`) — AI extraction runs only in `RumaQ-pipeline`. Never commit or read `.env` files.
- **Declarative host config.** All nginx, systemd, sudoers, and backup changes go through [`ahaqqu/vps`](https://github.com/ahaqqu/vps) PRs — never ad-hoc edits on the server.

## Authentication & sessions

- Federated sign-in uses **AutQ OIDC** (Authorization Code + PKCE, RFC 9207 `iss` validation) via `openid-client` (`server/src/platform/auth/`, enforced by `R14`).
- Sessions are stored server-side in `private.sessions` (reachable only through `src/core/accounts/repository.ts`, enforced by `R13`).
- Session cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS.
- Sign-out revokes the server session and clears client caches and persisted state so shared devices never leak previous-account data.
- Admin role mutations are fail-closed via `bun run --cwd server admin-role` (see [`docs/RUNBOOK_ADMIN_ROLES.md`](RUNBOOK_ADMIN_ROLES.md)).

## Content Security Policy (CSP) & HTTP headers

- CSP is mounted once in `createBaseApp` (`server/src/platform/http/index.ts`) — never duplicated in nginx or route handlers.
- `script-src` contains no `'unsafe-inline'`. Every React SSR document allocates a fresh per-response cryptographic nonce passed to `renderToReadableStream(..., { nonce })` and echoed in `script-src 'nonce-…'`.
- Security headers include `X-Frame-Options: DENY` and HSTS; private/household/admin routes send `Cache-Control: private, no-store` and bypass Cloudflare edge caching and Workbox runtime caching.
- Guarded end-to-end by `web/e2e/ssr-csp.spec.ts` and `web/e2e/pwa-privacy-offline.spec.ts`.

## Abuse controls

- **Trusted client key.** The public API derives the client key only from a non-loopback socket peer or, for loopback-proxied requests carrying `x-forwarded-proto`, from nginx's overwritten `x-real-ip` (`server/src/platform/http/client-ip.ts`). `x-forwarded-for` and `cf-connecting-ip` are never read, and IPv6 keys collapse to their `/64` prefix.
- **Offer-report limits.** `POST /api/v1/offers/:offerId/report` rejects an unresolvable proxied client key with `400` and writes no row; a `10`-per-`10`-second in-memory pre-filter sheds same-key floods before validation; one open report per `(offer, reason, client key)` per 60 minutes and 10 reports per client key per 10 minutes are enforced atomically in PostgreSQL under a per-key advisory lock, with `reporter_ip_hash` `NOT NULL`. Every `429` returns an integer `Retry-After` and `cache-control: no-store`.
- **Public read/search/page limits.** Before routing, public `/api/v1/*` reads are limited to 300 per minute per trusted client key, `/api/v1/*` requests carrying `q` (any value, valid or not) to 60 per minute, and public SSR/page routes to 120 per minute (`server/src/modules/public/rate-policy.ts`). Fixed-window tables are in-memory, bounded to 20,000 keys per class (a full table refuses new keys), and an unresolved client key shares one `unknown` bucket; limited requests never reach a handler, DB read, or write. Every `429` carries an integer `Retry-After` and `cache-control: no-store`. The report pre-filter shares the same limiter instance, so a report is counted once.
- **Bounded search-term recording.** `app.public_search_term_daily` is written only for a real `200` to `GET /api/v1/offers?q=…` — never `304`, `HEAD`, `400`, `404`, or `429`. Recordable terms are capped at 2,000 distinct terms per Asia/Jakarta day, buffered in memory, and flushed at most once per 10 seconds as one batch upsert of at most 500 rows; a failed flush logs one warning per minute and drops the batch. Retention stays 400 days and runs from the flush tick at most once per day per process.

## Data isolation & privacy

- **Parameterized SQL only.** All database queries use `postgres.js` tagged templates inside `src/core/*/repository.ts` or `src/platform/db/` (`R3`).
- **RLS + household modules.** Optional household modules (such as Pantry) are default-off, enforce module-enabled checks inside the transaction, keep data on disable until explicit purge, and separate export from typed-confirmation purge.
- **No silent guest/account merge.** Guest watchlist and shopping items remain local until the user explicitly triggers import after signing in.
- **No PII in search analytics.** `app.public_search_term_daily` stores aggregate `(term, day)` counts only — no IP, account, device, or session columns — and automatically deletes rows older than 400 days.
- **Internal ingest isolation.** `/internal/v1/*` is loopback-only with bearer authentication and blocked externally by nginx.

## Backups & recovery

- Nightly encrypted `restic` PostgreSQL 17 dumps upload to private R2 storage with rolling retention (`rumaq-backup.timer` in `ahaqqu/vps`).
- Weekly Sunday `05:15 UTC` restore drills (`.github/workflows/restore-drill-v2.yml`) verify snapshot freshness (≤ 48h), raw-dump ledger integrity, forward migration onto real data, and strict read-only verification as `rumaq_readonly`.

## Dependency & vulnerability management

- Dependabot monitors `/`, `/server`, `/web`, and `github-actions` (`.github/dependabot.yml`).
- `.github/workflows/audit.yml` runs `bun audit` daily (`07:00 UTC`) across lockfiles.
- Unfixable/breaking findings become `security`-labeled issues and auto-close when a subsequent audit passes.

## Reporting

For private security reports, open a GitHub Security Advisory on this repository. For non-sensitive issues, open an issue with the `security` label.
