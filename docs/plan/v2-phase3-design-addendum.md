# RumaQ v2 — Phase 3 Design Addendum (Public Design Foundation)

> Parent: [#764](https://github.com/ahaqqu/RumaQ/issues/764) (Phase 3 — Public design foundation) · Program: [#758](https://github.com/ahaqqu/RumaQ/issues/758) · Design: [v2-design.md](v2-design.md) · Plan: [v2-ground-up-plan.md](v2-ground-up-plan.md) · Program state: [v2-program-state.md](v2-program-state.md)
>
> **Status:** Reconciled from Product Manager and Product Architect passes (2026-12-01) following Phase 2 Exit sign-off and Owner **Option B** directive. C1–C6 remain unsigned; zero paid model runs, live scrapes, or offer publications are authorized in Phase 3.

---

## 1. Locked Owner Decisions for Phase 3

1. **Option B — Personal Cloud Sync Pulled into Phase 3:** Personal `private.user_settings`, `private.watchlists`, `private.watchlist_items`, `private.lists`, and `private.list_items` (with RLS + composite `(user_id, parent_id)` FKs) ship in Phase 3 (`P3-4`) so clicking **"Tambahkan data perangkat ini"** after AutQ sign-in persists and syncs personal watchlists and shopping lists across devices immediately. Optional household modules (`Pantry`, `Receipts`, `Tasks`, `Calendar`, `Documents`) remain excluded and default-off until Phase 8 (C6).
2. **Authoritative Precedence (`v2-design.md` §2, §9, §10 over `feat/prototype-v2`):** Production code adopts the v3 Editorial Hangat palette, typography, transparent House-Q logo, price legibility, and Belanja craft while strictly stripping conflicting prototype patterns (label-less nav icons, center `Qila` AI button, desktop phone frame, `innerHTML`, demo `PRODUCTS`/`HIST`, aggregate Rp savings, popularity/view/save counters, single-store `"Termurah"`, gendered `Rina`/`ibu()` copy, static guest push-alert toggles, and CC-BY Noun Project icons).
3. **Standalone `web/` Package & Zero Node on VPS:** `web/` (`@rumaq/web`) is a standalone Bun package with its own `bun.lock` and exact pins; root `workspaces` stays unchanged so frozen `backend/`, `frontend/`, and `contract/` remain byte-untouched (`650d598..main`).
4. **Honest Empty Launch:** `rumaq-v2.ahaqqu.com` launches with zero demo offers; all 7 request/truth states (`loading`, `genuine empty`, `no filter result`, `offline`/`5xx`/`429`, `stale`, `expired`, `withdrawn`) and all 17 deterministic fixtures are explicitly designed and verified.

### Owner-Taste Defaults Highlighted for C1 Confirmation

(Do not block Waves 3A–3B; confirm or override before Wave 3C–3E locks final copy/concept screens):

- **T1 (Tagline):** Default `id`: `"Anti boncos in this economy"` / `en`: `"Shop smart in this economy"` (alt: strictly utilitarian `"Cek promo terverifikasi sebelum belanja"`).
- **T2 (`Qila` Illustration):** Static decorative brand SVG only (`aria-hidden="true"`, reduced-motion safe, zero AI/chat claims) on empty states & sign-in entry (alt: omit completely in Phase 3). **Updated 2026-12-15 (owner decision):** the mascot is the locked Kakatua Monokel artwork — no longer the interim house glyph — and renders the prototype's idle loop (float/blink/crest-twitch/twinkle, `aria-hidden`, frozen under `prefers-reduced-motion`, still zero AI/chat claims) on empty states & sign-in entry. **Updated 2026-12-26 (#1090/#1104):** it also sits decoratively in the Home summary hero, and every decorative placement renders at the shared 80px size (§8.1 of `UX_DESIGN_SYSTEM.md`).
- **T3 (`/admin/review` in Phase 3):** Role-gated, clearly badged fixture-backed responsive concept workbench proving the 5 queue tabs, zoom/pan/rotate brochure viewer, and `missing-cost` publication preview for C1 review without Phase 5 backend queues.
- **T4 (`Favorit` Nav Icon):** `Bookmark` (`lucide-react`) in Phase 3, reserving `Bell` for future account-only alerts (Phase 8+).

---

## 2. Visual & Product Contract

- **WCAG 2.2 AA Token Fixes over Prototype:**
  - Canvas/Surfaces: `--bg: #FAF6F0`, `--surface: #FFFFFF`, `--surface-2: #F3ECE2`, `--dark: #211C19`, `--dark-2: #332B26`.
  - Ink & Control Borders: `--ink: #211C19`, `--ink-2: #62564D`, **`--ink-3: #73665C`** (darkened from `#9A8C80` for `>=4.7:1` AA), **`--line-control: #8D7F73`** (`>=3.6:1` SC 1.4.11 UI boundary), `--line: #EBE2D6`, `--line-2: #DFD3C3`.
  - Accents: `--berry: #C20E56`, `--berry-deep: #980942`, `--berry-soft: #FCE7F0`, `--berry-softer: #FFF3F7`, `--gold: #F5A617` (dark ink only, never white text), `--gold-soft: #FEF3D4`, `--gold-ink: #7A4E04`, **`--emerald: #0D7A54`** (darkened from `#0F8A5F` for `5.34:1` white-on-emerald), `--emerald-soft: #E7F7F0`, `--emerald-ink: #0B6344`, plus semantic `--danger: #B42318`, `--danger-soft: #FEF3F2`, `--warn-ink: #9A3412`, `--warn-soft: #FFF7ED`.
- **Typography & Micro-Layout:** Self-hosted `@fontsource-variable/fraunces` + `@fontsource-variable/plus-jakarta-sans`; `12px` (`0.75rem`) strict floor; `16px` mobile inputs; brand (`Merk`) first; `Rp` at `0.58em` with `tabular-nums`; `lucide-react` icons only.
- **Navigation & Responsive Breakpoints:**
  - 5 labelled mobile destinations (`repeat(5, 1fr)`, `>=44×44px` hit targets, `safe-area-inset-bottom`): **Beranda** (`/`), **Promo** (`/promos`), **Favorit** (`/watchlist`), **Belanja** (`/shopping`), **Profil** (`/profile`).
  - Tested across `320`, `390`, `768`, `1024`, `1440` widths + landscape + `200%` text zoom + `400%` reflow + `prefers-reduced-motion: reduce`.
- **Guest Local Store (`rumaq:v2:guest:v1`) & Option B Import:**
  - Versioned localStorage schema (`locale`, `retailerRegionId`, `watchlistItems`, `shoppingList`); zero anonymous server calls.
  - `/account/signin?return_to=<relative_path>` validates relative path in `__Host-rumaq_v2_oidc_tx`; `/account/callback` redirects `303` to `return_to` (preserving `/account/me` fallback when absent).
  - Non-empty guest store triggers focus-trapped Import Preview (`Tambahkan data perangkat ini` vs `Jangan impor`): dedupes products by `productId` and keywords by normalized text; on material shopping-list conflict, defaults to creating a separate `guest_import` list without overwriting account rows; clears local data only after HTTP 2xx + user confirmation; `POST /account/logout` clears TanStack Query cache (`queryClient.clear()`) while keeping guest data separate; `/profile` exposes `Hapus data lokal perangkat ini` and `GET /account/export`.

---

## 3. Technical Architecture

- **CI & Deploy Scope (`P3-1`):** `web/**` joins `server/**` in `scripts/github/needs-deploy.sh`, `skippable-paths.txt` (with `unit/web` triggering on `web/**` and `server/openapi/web-api.json`), `unit-test-scope.sh`, `reaches.sh` (`deps-web`, `api-web`, fixing `scripts/test/reaches.sh` `web/package.json` fixture collision → `other/package.json`), `.dockerignore`, `.github/dependabot.yml`, `.github/workflows/{ci,pr-e2e-smoke}.yml` (`"v2-phase*/**"`), root `package.json`, and root `vite.config.ts`. `unit web` runs `bunx vp test` inside `web/`.
- **Selective SSR (`P3-2`):**
  - SSR routes (`/`, `/campaigns`, `/campaigns/:id`, `/products/:id`): public only, zero cookies inspected, single-hop `core/publication` read.
  - Prerendered static (`/privacy`, `/credits`, `/promos` entry shell).
  - Strict CSR (`/watchlist`, `/shopping`, `/profile`, `/household/*`, `/admin/*`): `Cache-Control: private, no-store`.
  - **Spike Gate:** Time-boxed proof of TanStack Start on `bun@1.4.0` + `vite-plus@1.6.0` + `typescript@7.0.2` inside `rumaq-web-api`. Failing any of the 6 binary gates (toolchain, `vp check`, single-process Hono mount, single-hop loader + exact `ETag`/WIB TTL, artifact/memory `<150 MiB` delta + zero Node, zero private leakage) immediately activates **Architecture B**: Vite client + self-bundled `web/dist/ssr/entry-server.js` (`renderToReadableStream`, `ssr.noExternal: true`, zero Node builtins) loaded dynamically at runtime by `server/src/modules/public/web.ts`.
- **Minimal Catalog Schema & `/api/v1/*` (`P3-3`):**
  - Migration `20261201000801_catalog_display.sql`: adds `app.products` (`pg_trgm` GIN index, nullable `category_slug`, `products_guard` trigger), `app.offer_versions.product_id` (nullable in draft, required on `accepted` via `offer_versions_accept` + frozen in `offer_versions_guard`), and `app.campaign_revisions.{title,valid_during}` (frozen in `campaign_revisions_guard`). Updates `test-support/fixtures/registry.ts` accordingly.
  - Public JSON under `/api/v1/{meta,home,offers,campaigns,campaigns/:id,products/:id}`: Valibot strict input validation (closes R9 `B3`), distinct-offer keyset cursor pagination, grouped `prices: [{ basis, amount }]`, direct-link `404` vs `200` `expired`/`withdrawn` status, ETag including `publication_batches` + `source_state_events` (`public_visibility`) + Jakarta date + canonical query, `s-maxage <= 60` clamped to WIB midnight, `Cache-Control: no-store` enforced in `createBaseApp` `onError`/`notFound`, optional `RUMAQ_PUBLIC_EVIDENCE_BASE_URL` and `RUMAQ_WEB_DIST_DIR='web-dist'` in `webApiEnv`, and `openapi-typescript` generating `web/src/lib/api-types.gen.ts`.
- **Option B Personal Schema & RLS (`P3-4`):**
  - Migration `20261201000802_personal_state.sql`: `private.{user_settings,watchlists,watchlist_items,lists,list_items}` with composite `(user_id, parent_id)` FKs, `ENABLE RLS` + `rumaq_app` owner policies, `bump_version_and_updated_at()` triggers, zero `rumaq_readonly` grants.
  - Generalize `findCompositeFkViolations` in `server/src/schema-shape.test.ts` to enforce both `household_id` and `user_id` composite FK pairs (with synthetic negative probes + live `23503` tests).
  - Add `core/personal/`, validated `return_to`, widened `privateNoStore()` across `/account/*`, and `/account/{settings,watchlists,lists,import/preview,import,export}` endpoints.
- **VPS Serving & PWA Cache-Privacy (`P3-5`, `P3-10`):**
  - `scripts/deploy/server-vps.sh` + `scripts/test/deploy-vps.sh` stage & pack `web-dist/` without `web/node_modules`, preserving `/readyz` byte-for-byte. Optional non-blocking `ahaqqu/vps` nginx polish for gzip/headers/origin rate limits.
  - Workbox uses `runtimeCaching: []` and strict `navigateFallbackDenylist` (`/api/`, `/account/`, `/internal/`, `/healthz`, `/readyz`, `/admin`) so private routes never enter CacheStorage and expired offers never resurrect offline.

---

## 4. Ordered Slice Plan (`P3-1`..`P3-10`)

| Wave   | Slice                                                                                                               | Depends On             | Exclusive Ownership                                                                                                                                                                                                                                    | v1 Deploy?                        |
| :----- | :------------------------------------------------------------------------------------------------------------------ | :--------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------- |
| **3A** | `P3-1` — `web/**` scope rule & CI plumbing                                                                          | —                      | `scripts/**`, `.dockerignore`, `.github/**`, root `package.json`, root `vite.config.ts`                                                                                                                                                                | Yes (1 boring)                    |
| **3A** | `P3-2` — Standalone `web/` + selective SSR proof                                                                    | `P3-1`                 | `web/{package.json,bun.lock,tsconfig.json,vite.config.ts,scripts,src}`, `server/src/modules/public/web.ts`, `server/src/entrypoints/web-api/{app,main}.ts`                                                                                             | No (if `ci.sh` guarded in `P3-1`) |
| **3B** | `P3-3` — Minimal catalog schema & `/api/v1/*`                                                                       | — (`server/**`)        | `server/migrations/20261201000801_*`, `server/src/core/{products,offers,campaigns,publication}/**`, `server/src/modules/public/{index,schemas,cache}.ts`, `server/src/platform/http/index.ts`, `server/test-support/**`, `server/openapi/web-api.json` | No                                |
| **3B** | `P3-4` — Option B personal schema, RLS, `return_to` & `/account/*`                                                  | `P3-3`                 | `server/migrations/20261201000802_*`, `server/src/schema-shape.test.ts`, `server/src/domain/{return-to,personal}.ts`, `server/src/core/personal/**`, `server/src/modules/account/**`, `server/openapi/web-api.json`                                    | No                                |
| **3B** | `P3-5` — VPS `web-dist/` bundling & deploy guard                                                                    | `P3-2`                 | `scripts/deploy/server-vps.sh`, `scripts/test/deploy-vps.sh` (+ optional `ahaqqu/vps` polish)                                                                                                                                                          | Yes (1 boring)                    |
| **3C** | `P3-6` — Tokens, components, adaptive shell, i18n & 17-state fixtures                                               | `P3-2`, `P3-4`         | `web/src/{styles,components,i18n,lib/api-*,lib/truth-*,lib/cn,fixtures}/**`                                                                                                                                                                            | No                                |
| **3D** | `P3-7` — Public explorer & evidence routes (`/`, `/promos`, `/campaigns*`, `/products/:id`, `/privacy`, `/credits`) | `P3-6`                 | `web/src/features/catalog/**`, `web/src/routes/{index,promos,campaigns*,products*,privacy,credits}.tsx`                                                                                                                                                | No                                |
| **3D** | `P3-8` — Guest store, `/watchlist`, `/shopping`, `/profile`                                                         | `P3-6`                 | `web/src/lib/guest-store.ts`, `web/src/features/{watchlist,shopping,profile}/**`, `web/src/routes/{watchlist,shopping,profile}.tsx`                                                                                                                    | No                                |
| **3D** | `P3-9` — Auth split, explicit import preview & `/admin/*` review concept                                            | `P3-6`                 | `web/src/features/{auth,admin-concept}/**`, `web/src/routes/admin*.tsx`                                                                                                                                                                                | No                                |
| **3E** | `P3-10` — PWA hardening, Playwright + axe WCAG 2.2 AA QA & C1 evidence                                              | `P3-7`, `P3-8`, `P3-9` | `web/src/features/pwa/**`, `web/e2e/**`, `web/playwright.config.ts`, `.github/workflows/ci.yml` (`web-qa`)                                                                                                                                             | No                                |
