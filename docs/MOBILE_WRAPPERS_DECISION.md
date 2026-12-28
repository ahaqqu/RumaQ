# Mobile Native Wrappers — Decision Document

**Status:** Active for v2 (TWA First — Android)  
**Date:** 2026-12-28 (supersedes 2026-08-02 v1 deferral)  
**Decision owner:** RumaQ maintainers  
**Implementation plan:** [docs/plan/v2-android-app.md](plan/v2-android-app.md)

## Decision

RumaQ v2 ships on the web as a **Progressive Web App (PWA)** and delivers its first Google Play Store Android app (`com.ahaqqu.rumaq`) as a **Trusted Web Activity (TWA)** using Google's `androidbrowserhelper` library in a standalone `android/` directory.

The earlier v1 recommendation (Capacitor) is **superseded for v2 Android v1** because v2's production security model makes TWA materially simpler, safer, and faster to ship without weakening browser CSRF or session guarantees.

## Evaluation (RumaQ v2)

| Option                              | Verdict                       | Reasoning                                                                                                                                                                                                                                                                                                                                                                        |
| :---------------------------------- | :---------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Trusted Web Activity (TWA)**      | **Selected (Android v1)**     | Runs `https://rumaq.ahaqqu.com` fullscreen inside Chrome verified via `/.well-known/assetlinks.json`. Works natively with `__Host-rumaq_v2_session` cookies, `sameOriginMutations` CSRF checks, AutQ OIDC + PKCE, CSP nonces, and Workbox `runtimeCaching: []`. Instant web deploys; 100% Truth Contract and `id`/`en` parity; Play Store AAB with verified Android App Links.   |
| **Capacitor**                       | **Deferred (Track 2 option)** | Bundles `web/dist/client` inside a local Android WebView (`https://localhost`), which breaks `__Host-` host-only cookies, trips `sameOriginMutations` (`403 cross_origin`), and cannot run OIDC login inside WebView. Worth revisiting only if native SDK plugins are needed alongside shared React UI — and requires a dedicated mobile Bearer session auth slice on `server/`. |
| **Native Kotlin + Jetpack Compose** | **Deferred (Track 2 option)** | Best long-term native feel, Jetpack Glance widgets, Room offline persistence, and CameraX/ML Kit capture, but requires rebuilding and maintaining UI, i18n, and all 17 Truth Contract states alongside mobile Bearer session auth on `server/`.                                                                                                                                  |
| **Tauri**                           | **Not selected**              | Adds Rust/mobile build complexity with no advantage over TWA or Kotlin for RumaQ's stack.                                                                                                                                                                                                                                                                                        |
| **Cordova**                         | **Rejected**                  | Legacy technology superseded by TWA and Capacitor.                                                                                                                                                                                                                                                                                                                               |

## Why TWA First for v2

- **Zero backend auth weakening:** Keeps `__Host-` `HttpOnly; Secure; SameSite=Lax` cookies, AutQ OIDC PKCE, and strict `sameOriginMutations` intact.
- **100% Truth Contract parity:** Every promo validity rule, WIB date boundary, and Workbox zero-API-cache privacy guarantee stays in one place (`web/` + `server/`).
- **Consumer-only Android App Links:** Verified links open consumer routes (`/`, `/promos`, `/campaigns/*`, `/products/*`, `/shopping`, `/watchlist`, `/profile`, `/household/*`) in-app while excluding `/admin/*`, `/api/*`, and `/account/*`.
- **Clean upgrade runway:** A standalone Gradle Kotlin project in `android/` can later add native Kotlin modules (e.g., Glance widget, FCM service, CameraX) without changing the Play Store application ID (`com.ahaqqu.rumaq`).

## When to Graduate to Track 2 (Native Modules / Shell)

Revisit a mobile Bearer session auth slice and native Android modules when any of the following become hard requirements:

- **Home screen shopping widget** (Jetpack Glance).
- **Native CameraX + ML Kit barcode/receipt capture** (once Phase 8 Receipts backend ships).
- **Native FCM push notifications** beyond Web Push / daily digest needs.
- **Native offline Room database** beyond browser `localStorage` for guest/synced lists.
- **iOS App Store distribution** (TWA is Android-only; iOS requires Capacitor or a native Swift shell).

## Risks & Mitigations

- **Devices without a TWA-capable browser:** Configure `FALLBACK_STRATEGY = customtabs` (never WebView fallback) so OIDC sign-in continues working safely.
- **Digital Asset Links mismatch (URL bar visible):** Serve `/.well-known/assetlinks.json` from `rumaq-web-api` supporting comma-separated SHA-256 fingerprints (Play App Signing + upload/debug key) and verify nginx in `ahaqqu/vps` does not block `/.well-known/`.
- **Offline first-launch UX:** Keep Workbox `runtimeCaching: []` (zero resurrected offers or cached private routes) and verify offline guest `/shopping`/`/watchlist` plus the honest offline `/` state in Playwright and physical-device QA.
