# Frontend Conventions (`web/`)

Conventions for the RumaQ v2 frontend (`web/`): React 19, TypeScript, TanStack Router (selective SSR + prerender + PWA), TanStack Query, Tailwind v4, and the A1 "Roast & Ember" design system.

## Styling and design system

- Follow [`docs/UX_DESIGN_SYSTEM.md`](UX_DESIGN_SYSTEM.md) for visual tokens, typography (`Fraunces` + `Plus Jakarta Sans`), card craft, Indonesian-first copy voice, and UX invariants.
- **One statement per fact, one control per action** (UX invariant §1.9, owner refinement 2027-01-01): a page states each fact exactly once and renders each action exactly once. Before adding copy or a button, check the page for an existing instance of the same fact/action (status banner, date, count, disabled-state explanation, entry to the same view) and merge or remove instead of appending — no duplicate warnings, no repeated dates, no second button that opens the same view.
- Buttons follow the §3.6 color contract: at most **one gold CTA per page** (`.a1-gold-cta`); every other action uses the quiet outline pair (`.a1-outline-cta` on dark surfaces, `.a1-outline-cta-light` on porcelain) or `.a1-secondary-cta`/`.a1-card-add` where that contract assigns them; only selected/active states turn berry.
- Use Tailwind v4 utility classes and the semantic tokens in `web/src/styles/tokens.css`.
- Public routes use the **A1 "Roast & Ember"** dark espresso/berry/gold palette (`.a1-page-outer` / `.a1-canvas`). Only `/admin*` remains on the light editorial tokens.
- Render `Rp` smaller than the digits with `font-variant-numeric: tabular-nums`.
- Keep touch targets at least `44×44px`, strict `12px` text floor, and `16px` mobile inputs. Never hide destructive actions behind `:hover`.
- Never hardcode user-facing copy — add strings to `web/src/i18n/locales/id.json` and `en.json` (`react-i18next`), keeping both locales in parity.

## Components and structure

- Use TypeScript (`.ts` / `.tsx`) throughout `web/src/`.
- Group domain UI under `web/src/features/<feature>/` (`catalog`, `shopping`, `watchlist`, `pantry`, `profile`, `auth`, `pwa`, `share`, `admin-review`, `admin-concept`) and shared primitives under `web/src/components/`.
- Use `lucide-react` for icons.
- Share actions for public detail pages live in `web/src/features/share/`: `share-payload.ts` holds the pure id/en payload builders (member-basis prices qualified as `Harga member` / `Member price`, matching the Belanja WhatsApp export, and an unknown basis never presented as regular), the `?lang=en`-only-for-English share URL rule and the encoded `wa.me` URL; `use-share.ts` calls `navigator.share`/`canShare` synchronously in the click handler (user activation preserved), treats `AbortError`/`InvalidStateError` and repeat taps while a native share is pending as no-ops and opens the fallback sheet otherwise; `ShareButton.tsx` is the 44px `Share2` trigger on the product top row and campaign header; `ShareSheet.tsx` is the `ModalDialog tone="a1"` fallback (WhatsApp link, copy link with `role="status"` confirmation, read-only URL). Keep share UI copy on `share.*` and clipboard failures on `common.clipboardFailed`; Belanja's checklist copy stays unchanged.
- Keep accessible names aligned with visible text (WCAG 2.5.3): form/select triggers include their selected value (`Label: value`), the bottom-nav badge count belongs to the link name (badge `aria-hidden`), page search sits in a `role="search"` landmark, steppers are labelled `role="group"`s, and tabs follow the WAI-ARIA APG pattern (roving `tabindex`, ArrowLeft/Right/Home/End, `role="tabpanel"` + `aria-labelledby`). Use that tab pattern only for a true tab interface with `role="tabpanel"` content; list pickers and segmented switches that merely select a value are labelled `role="group"`s of `aria-pressed` buttons with native tab order and Enter/Space (e.g. `ShoppingListSwitcher`).
- Never hand-edit `web/src/lib/api-types.gen.ts` or `web/src/routeTree.gen.ts`. Regenerate API types with `bun run --cwd web api:types` (or `./scripts/docs.sh` from root).

## Routing, SSR, and hydration

- Routes are file-based under `web/src/routes/` (TanStack Router).
- Use TanStack Router navigation primitives (`<Link>`, `useNavigate`) rather than raw anchors or manual `window.location` mutation.
- Keep SSR and client rendering deterministic: never branch on `window`, `Date.now()`, or `localStorage` during the initial render pass of SSR routes.
- Route search params that affect rendering must be parsed consistently on server and client (see `docs/BACKEND_CONVENTIONS.md` → **CSP and SSR HTML**).
- Page titles are route-owned and localized: static/not-found routes resolve `pageTitles.*` keys through `resolveStaticPageTitleKey` (`web/src/lib/page-titles.ts`) in `RouteTitleSync`; product/campaign detail pages call `useDocumentTitle` with the loaded name via `normalizeDetailTitleName`. Never render generic `RumaQ` or raw UUIDs in `<title>`; keep `id.json`/`en.json` in parity and mirror `server/src/modules/public/web-titles.ts`.

## State, privacy, and PWA

- Use TanStack Query for server state; invalidate affected queries after mutations, and use optimistic snapshot/rollback only where helpful.
- Never fetch `/account/*` endpoints for unauthenticated guests.
- Guest state (watchlist, shopping list) stays local until explicit user-triggered import after sign-in — never silently merge guest and account data.
- Device-local preferences live in `rumaq:*` `localStorage` keys and must be registered in `LOCAL_DEVICE_STORAGE_KEYS` (`web/src/lib/local-device-data.ts`) so Clear local device data removes them; each clear must reset in-memory state and notify `useSyncExternalStore` subscribers in the same tab. Never call `localStorage.clear()`.
- The PWA install hint lives in `web/src/features/pwa/{use-install-prompt.ts,InstallPrompt.tsx}` over the pure resolver/storage helpers in `web/src/lib/pwa-install.ts` (`rumaq:pwa:visits`, `rumaq:pwa:install-dismissed`). It captures `beforeinstallprompt` with `preventDefault()`, renders an in-flow card on Home end-of-feed and Profil (never fixed), opens the iOS 2-step `ModalDialog tone="a1"` instructions sheet, and hides in standalone/TWA, on the first visit, on unsupported browsers, or during the 30-day/permanent dismissal. Keep `web/public/apple-touch-icon.png` (180×180 opaque) linked in `web/index.html` and the SSR head, precached by Workbox, and served by `server/src/modules/public/web.ts`.
- To sync a component's own draft state with a new server payload, use a guarded render-phase mirror rather than a `setState`-in-effect cascade (`react/set-state-in-effect` is an error). Keep effects for external systems (`i18next`, DOM, storage).
- Private/household routes (`/household`, `/profile`, `/admin*`) must stay excluded from Workbox runtime caching (`runtimeCaching: []` and denylist rules). Never cache private HTML or JSON in the service worker.
- The deliberate offline public snapshot's pure store/fallback/online-status helpers live in `web/src/lib/pwa/` (`public-snapshot.ts`, `with-snapshot-fallback.ts`, `use-online-status.ts`), with `OfflineSnapshotBanner` and the shared `useOfflineSnapshotBanner` hook in `web/src/features/pwa/offline-snapshot/` (`localStorage` key `rumaq:pwa:public-snapshot:v1`, registered in `LOCAL_DEVICE_STORAGE_KEYS`): public `meta`/`home`/default first-page `offers` slices only, shape-validated and capped (~512KB), with freshness ending at the first WIB midnight (max 24 h) or an earlier future `nextTransitionAt`. Each slice persists a `requestAsOf` date/range identity (`null` for scope-less default, an ISO date, or `from..to` range) and reads require an exact match, so date/range-filtered Home/Promos slices never serve the default view; date/range-filtered meta reads never persist into the shared meta slice. Reads cache the parsed/validated record keyed by the raw stored string so unchanged online renders skip re-parsing. `networkMode: 'always'` + `withPublicSnapshotFallback` serve a fresh matching slice only on `ApiError.isNetworkOffline`; private/account/household queries are never persisted, and fixture mode (`?fixture=`) disables snapshot read/write. `OfflineSnapshotBanner` is driven by `usePublicSnapshotProvenance` (`live | snapshot`, SSR-safe) via `useOfflineSnapshotBanner` and hides only after a successful live fetch; Promos snapshots cover only the default unfiltered view and hide load-more while serving one. Clear local device data clears the snapshot, resets provenance, and fences in-flight writes via the snapshot generation.
- Ship no source maps in production client builds.

## Auth

- Rely on the existing AutQ OIDC session hooks and server-side auth state; never store auth tokens in `localStorage`.
- On sign-out, clear client caches and persisted state via the shared sign-out helper so shared devices never leak previous-account data.

## Testing

- Unit tests use `vp test` (Vitest + jsdom + Testing Library), colocated alongside source files (`*.test.ts` / `*.test.tsx`).
- End-to-end tests live in `web/e2e/*.spec.ts` (Playwright + `@axe-core/playwright`). They cover SSR, CSP nonces, hydration, WCAG 2.2 AA (zero critical/serious violations), PWA privacy and the offline public snapshot (`pwa-offline-snapshot.spec.ts`: fresh/aged/no-snapshot/filtered/retry, fixture-disabled, Cache Storage audit, 360/390 id/en, axe, overflow), responsive viewports (`320`–`1440`), A1 flows, and Pantry Gate C6 checks. Share flows are covered by `web/e2e/product-share.spec.ts` (stubbed `navigator.share`, fallback sheet, `wa.me` href, clipboard copy + status, 360/390 id/en, axe). The PWA install hint is covered by `web/e2e/pwa-install-hint.spec.ts` (stubbed `beforeinstallprompt`, standalone hiding, dismissal cool-off/permanent, iOS instructions sheet, `apple-touch-icon`, 360/390 id/en, axe, 44px targets, zero overflow).
- Run unit tests via `./scripts/test.sh unit web` and verify the full production build (`client + SSR + prerender`) via `./scripts/build.sh`.

## Quick-start checklist for new web changes

1. If backend schemas changed, run `./scripts/docs.sh` to regenerate `web/src/lib/api-types.gen.ts`.
2. Add or update routes under `web/src/routes/` and feature code under `web/src/features/<feature>/`.
3. Add both `id` and `en` copy in `web/src/i18n/locales/`.
4. Keep A1 tokens, `44×44px` targets, SSR determinism, and zero guest `/account/*` fetches intact.
5. Add unit tests (`*.test.tsx`) and, for new UI flows or accessibility-sensitive screens, a Playwright spec in `web/e2e/`.
6. Run `./scripts/style.sh --check`, `./scripts/test.sh unit web`, and `./scripts/build.sh`.
