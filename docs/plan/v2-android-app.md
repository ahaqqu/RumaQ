# RumaQ v2 — Android App (TWA) Implementation Plan

> Status: **Proposed (Planning PR)** · Supersedes v1 deferral in [MOBILE_WRAPPERS_DECISION.md](../MOBILE_WRAPPERS_DECISION.md) · Design baseline: [v2-design.md](v2-design.md) · Program state: [v2-program-state.md](v2-program-state.md)
>
> This document defines the owner-confirmed requirements, architecture, slice breakdown, CI/deploy isolation, Play Store release readiness, and verification gates for shipping the RumaQ v2 Android app (`com.ahaqqu.rumaq`). It authorizes no code changes, host changes, or Play Store uploads by itself until reviewed and merged.

---

## 1. Locked Owner Decisions

| Dimension               | Locked Decision                                                                                                                              | Rationale & Impact                                                                                                                                                             |
| :---------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Architecture**        | **Trusted Web Activity (TWA)** via `com.google.androidbrowserhelper:androidbrowserhelper` over `https://rumaq.ahaqqu.com`                    | Reuses the live v2 PWA shell with zero backend auth rewrite, instant updates on web deploy, and 100% parity with the v2 Truth Contract (`v2-design.md` §2) and `id`/`en` copy. |
| **Distribution**        | **Google Play Store** (Internal Testing → Closed Testing → Production)                                                                       | Play App Signing, signed `.aab` artifacts, automatic user updates, and verified App Links trust.                                                                               |
| **Android v1 Scope**    | Full consumer v2 parity (**Beranda**, **Promo**, **Brosur**, **Belanja / Favorit**, **Profil**, optional **Pantry**) + **Android App Links** | Native-only features (FCM push digest, Jetpack Glance widgets, CameraX/ML Kit scanning, Room offline DB) remain deferred to Track 2.                                           |
| **Repository & App ID** | Standalone `android/` directory in `ahaqqu/RumaQ` · Permanent Application ID `com.ahaqqu.rumaq`                                              | Mirrors standalone `server/` and `web/` isolation, while keeping CI scope rules and Digital Asset Links in sync.                                                               |
| **Admin Scope**         | **Consumer-only** (`/admin/*` excluded from App Links)                                                                                       | Admin review workbench links open in the mobile browser instead of being hijacked into the consumer TWA.                                                                       |
| **OS & Form Factor**    | **Android 8.0+ (`minSdk = 26`)**, `compileSdk = 35`, `targetSdk = 35`, phone-first (responsive on tablets)                                   | Covers ~97%+ active Android devices with modern adaptive icons and Play Store API 35 compliance.                                                                               |
| **Fallback Strategy**   | **`customtabs`** (never WebView fallback)                                                                                                    | AutQ / Google OIDC blocks embedded WebViews; Custom Tabs preserve Chrome's shared cookie jar and `__Host-` session cookies.                                                    |

---

## 2. Why TWA Fits RumaQ v2 Architecture

RumaQ v2's production security and PWA model makes TWA the highest-leverage first Android release:

1. **Zero Auth / CSRF Friction**:
   - `server/src/modules/account/helpers.ts` issues host-only `__Host-rumaq_v2_session` and `__Host-rumaq_v2_oidc_tx` cookies (`HttpOnly; Secure; SameSite=Lax; Path=/`) over AutQ OIDC Authorization Code + PKCE.
   - `server/src/platform/http/index.ts` (`sameOriginMutations`) enforces `Origin === https://rumaq.ahaqqu.com` or `Sec-Fetch-Site: same-origin` on every non-GET mutation (rejecting cross-origin `https://localhost` / `capacitor://localhost` WebViews with `403 cross_origin`).
   - Because TWA executes on the real `https://rumaq.ahaqqu.com` origin inside Chrome, cookies, CSP nonces, `sameOriginMutations`, and OIDC redirects work untouched.
2. **Existing PWA & A1 Shell Readiness**:
   - `web/vite.config.ts` already publishes `manifest.webmanifest` (`display: standalone`, `id: '/'`, `theme_color: #1A1513`, `background_color: #1A1513`, 192px/512px/maskable icons) and Workbox (`runtimeCaching: []`).
   - `web/index.html` already declares `viewport-fit=cover` and `<meta name="theme-color" content="#1A1513" />`.
   - `web/src/components/AppShell.tsx` already respects `env(safe-area-inset-bottom)` with the A1 "Roast & Ember" (`#1A1513`) mobile-first 5-tab navigation shell.
3. **Truth Contract Preservation**:
   - Workbox `runtimeCaching: []` (`web/e2e/pwa-privacy-offline.spec.ts`) guarantees private `/account/*` data never enters CacheStorage and expired offers are never resurrected offline, while guest `/shopping` and `/watchlist` flows keep working locally offline.

### System & Auth Flow

```mermaid
flowchart TD
    User["Android User (API 26+)"] -->|"Tap App Icon or https://rumaq.ahaqqu.com/* link"| Intent["Android App Links Resolver"]
    Intent -->|"Verified via /.well-known/assetlinks.json"| TWA["com.ahaqqu.rumaq LauncherActivity (TWA)"]
    Intent -->|"/admin/*, /api/*, /account/*"| Browser["Default Mobile Browser"]

    TWA -->|"Fullscreen Chrome Custom Tab (no URL bar)"| WebAPI["rumaq-web-api (https://rumaq.ahaqqu.com)"]
    WebAPI -->|"GET /.well-known/assetlinks.json"| DAL["Digital Asset Links JSON (Play + Debug SHA-256)"]
    WebAPI -->|"SSR / CSR + Workbox SW (runtimeCaching: [])"| UI["RumaQ v2 Web Shell (A1 Roast & Ember)"]

    UI -->|"Sign In → /account/signin"| OIDC["AutQ OIDC + PKCE (Custom Tab shows auth URL bar)"]
    OIDC -->|"302 → /account/callback"| Cookie["Sets __Host-rumaq_v2_session in Chrome Cookie Jar"]
    Cookie -->|"303 → return_to (/profile, /shopping)"| TWA
```

---

## 3. Ordered Implementation Slices (`A1`–`A4`)

Each slice ships as its own focused PR branched from `main` (or stacked in order).

| Slice    | Scope                                                                   | Exclusive Ownership                                                                                                                                                              |
| :------- | :---------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`A1`** | Repository & CI scope isolation for `android/**`                        | `scripts/github/skippable-paths.txt`, `scripts/test/{unit-test-scope,ci-scope}.sh`, root `vite.config.ts`, `.gitignore`, `.gitattributes`                                        |
| **`A2`** | Server Digital Asset Links & Web PWA polish                             | `server/src/entrypoints/web-api/{main,app}.ts`, `server/src/modules/public/{index.ts,assetlinks.test.ts}`, `web/src/lib/navigation-fallback{.ts,.test.ts}`, `web/vite.config.ts` |
| **`A3`** | Standalone Android TWA Gradle app & build script                        | `android/**`, `scripts/build-android.sh`                                                                                                                                         |
| **`A4`** | Android CI/release workflow, VPS nginx/env check & Play Store checklist | `.github/workflows/android.yml`, `ahaqqu/vps` `rumaq/` (separate repo PR), local `docs/MANUAL_ACTIONS.md`                                                                        |

---

### Slice A1 — Repository & CI Scope Isolation (`android/**`)

Ensure `android/**`-only commits skip unrelated server/web unit tests and web E2E suites, and keep `vp check` and Git safe against Gradle artifacts and signing keystores.

1. **`scripts/github/skippable-paths.txt`**: Add `skip ^android/` to `unit/server`, `unit/web`, and `ci` (since `.github/workflows/android.yml` owns Android PR verification).
2. **Offline CI Guard Tests**: Add `android/**` skip assertions to:
   - `scripts/test/unit-test-scope.sh`
   - `scripts/test/ci-scope.sh`
3. **Root `vite.config.ts`**: Add `'android/**'` to `fmt.ignorePatterns` and `lint.ignorePatterns` so `vp check` does not scan Gradle/Kotlin/XML files.
4. **`.gitignore`**: Ignore Android build outputs and local signing material so keystores can never be committed:
   ```gitignore
   android/.gradle/
   android/**/build/
   android/local.properties
   android/keystore.properties
   android/*.jks
   android/*.keystore
   android/**/*.jks
   android/**/*.keystore
   ```
5. **`.gitattributes`**: Pin `android/gradlew text eol=lf mode=755`.

---

### Slice A2 — Server Digital Asset Links & Web PWA Polish (`server/` + `web/`)

#### Server (`server/`)

1. **Strict Environment Config (`server/src/entrypoints/web-api/main.ts`)**:
   - Add two optional fields to `webApiEnv`:
     - `RUMAQ_ANDROID_PACKAGE_NAME`: optional string matching `/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/`, defaulting to `'com.ahaqqu.rumaq'`.
     - `RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS`: optional comma-separated list of uppercase colon-hex SHA-256 fingerprints matching `/^([0-9A-F]{2}:){31}[0-9A-F]{2}(,([0-9A-F]{2}:){31}[0-9A-F]{2})*$/` (supporting both Play App Signing key and upload/debug key simultaneously during testing or key rotation).
2. **Digital Asset Links Route (`server/src/modules/public/index.ts` + `app.ts`)**:
   - Serve `GET /.well-known/assetlinks.json`:
     - When `RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS` is unset → `404` with `Cache-Control: no-store`.
     - When configured → `200`, `Content-Type: application/json; charset=utf-8`, `Cache-Control: public, max-age=300, s-maxage=300`, body:
       ```json
       [
         {
           "relation": ["delegate_permission/common.handle_all_urls"],
           "target": {
             "namespace": "android_app",
             "package_name": "com.ahaqqu.rumaq",
             "sha256_cert_fingerprints": ["AA:BB:CC:..."]
           }
         }
       ]
       ```
3. **Unit Tests (`server/src/modules/public/assetlinks.test.ts`)**:
   - Verify `404` (`no-store`) when unset, `200` with single and multiple fingerprints when set, and strict Valibot boot rejection on invalid package names or malformed fingerprints.

#### Web (`web/`)

1. **Workbox Denylist (`web/src/lib/navigation-fallback.ts` + test)**:
   - Add `/^\/\.well-known\//` to `NAVIGATION_FALLBACK_DENYLIST` so Workbox never intercepts `/.well-known/*` navigations with `/index.html`.
2. **PWA Manifest Polish (`web/vite.config.ts`)**:
   - Add `orientation: 'portrait'` and launcher `shortcuts` (**Promo** → `/promos`, **Brosur** → `/campaigns`, **Belanja** → `/shopping`).
   - Keep `runtimeCaching: []` and `#1A1513` theme/background colors unchanged.

---

### Slice A3 — Standalone Android TWA Project (`android/`)

A minimal, auditable Gradle Kotlin DSL project using Google's official `androidbrowserhelper` library (avoiding opaque Node/Bubblewrap generator wrappers and keeping the codebase cleanly extensible if native Kotlin features are added later).

#### Layout

```text
android/
├── build.gradle.kts
├── settings.gradle.kts
├── gradle.properties
├── gradlew
├── gradlew.bat
├── gradle/wrapper/
└── app/
    ├── build.gradle.kts
    ├── proguard-rules.pro
    └── src/
        ├── main/
        │   ├── AndroidManifest.xml
        │   ├── java/com/ahaqqu/rumaq/
        │   │   ├── RumaQApplication.kt
        │   │   └── LauncherActivity.kt
        │   └── res/
        │       ├── values/{colors,strings,styles}.xml
        │       ├── values-en/strings.xml
        │       ├── xml/{filepaths,shortcuts}.xml
        │       ├── mipmap-anydpi-v26/{ic_launcher,ic_launcher_round}.xml
        │       └── drawable/ & mipmap-*/ (derived from web/public/logo-rumaq-v3.svg & icon-maskable-512x512.png)
        └── test/java/com/ahaqqu/rumaq/
            └── AppLinksManifestTest.kt
```

#### Key Manifest & Build Requirements

- `namespace = "com.ahaqqu.rumaq"`, `applicationId = "com.ahaqqu.rumaq"`, `minSdk = 26`, `compileSdk = 35`, `targetSdk = 35`.
- `com.google.androidbrowserhelper:androidbrowserhelper:2.6.2` + `androidx.browser:browser:1.8.0`.
- Status bar, navigation bar, and splash background set to `#1A1513` (matching A1 "Roast & Ember") with `300ms` fade-out and `FileProvider` authority `com.ahaqqu.rumaq.fileprovider`.
- `FALLBACK_STRATEGY = customtabs` (never WebView fallback).
- **Consumer-only Android App Links** (`android:autoVerify="true"` on `https://rumaq.ahaqqu.com`):
  - Included: `/`, `/promos`, `/campaigns`, `/products`, `/shopping`, `/watchlist`, `/profile`, `/household`, `/privacy`, `/credits`.
  - Excluded: `/admin`, `/api`, `/account`, `/internal`, `/.well-known`.
- Release builds require signing configuration via environment variables (`ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) or ignored `android/keystore.properties`, and enable R8 (`minifyEnabled = true`, `shrinkResources = true`).
- **Manifest invariant unit test (`AppLinksManifestTest.kt`)**: asserts all consumer routes are present, `/admin`, `/api`, `/account`, and `/internal` are absent, and `FALLBACK_STRATEGY` is `customtabs`.
- **Single build script (`scripts/build-android.sh`, executable bit + `.gitattributes` `mode=755`)**:
  - `./scripts/build-android.sh check` (JVM unit tests + Android Lint)
  - `./scripts/build-android.sh debug` (debug APK)
  - `./scripts/build-android.sh release` (signed release AAB)
  - `./scripts/build-android.sh verify-assetlinks` (live `/.well-known/assetlinks.json` schema + package probe)

---

### Slice A4 — CI Pipeline, VPS Host Config & Play Store Release

1. **GitHub Actions (`.github/workflows/android.yml`)**:
   - **PR Gate** (`pull_request` touching `android/**` or `scripts/build-android.sh`): sets up JDK 17 + Gradle cache, runs `./scripts/build-android.sh check` and `./scripts/build-android.sh debug`, uploads `app-debug.apk` as a workflow artifact.
   - **Release Workflow** (`workflow_dispatch` with `versionCode`/`versionName` inputs, or tag `android-v*`): decodes `ANDROID_KEYSTORE_BASE64` to a temporary file cleaned up in `if: always()`, builds signed `app-release.aab`, uploads artifact, and optionally publishes to Google Play **Internal Testing** track when `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` is configured.
2. **Cross-repo VPS Check (`ahaqqu/vps`, `rumaq/`)**:
   - Confirm nginx forwards `/.well-known/assetlinks.json` to `rumaq-web-api` (exempt from any dotfile deny rule).
   - Add `RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS` to the `rumaq-web-api` env template.
3. **Owner Manual Actions (`docs/MANUAL_ACTIONS.md`, local-only)**:
   - Generate and back up `upload-keystore.jks` locally (never commit).
   - Register `com.ahaqqu.rumaq` in Google Play Console with **Play App Signing** enabled; copy Play App Signing SHA-256 (+ upload/debug SHA-256 for internal QA) to VPS env.
   - Add signing secrets to GitHub Actions (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`; optional `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`).
   - Complete Google Play Data Safety form (no third-party ad tracking, optional AutQ account sync, export & delete supported), Privacy Policy URL (`https://rumaq.ahaqqu.com/privacy`), and `id`/`en` store assets.
   - Verify on Internal Testing → complete Closed Testing (12 testers / 14 days if personal Play account) → promote to Production.

---

## 4. Verification Plan

### Automated Gates

- **Slice A1**:
  - `./scripts/test.sh unit-test-scope`
  - `./scripts/test.sh ci-scope`
  - `./scripts/style.sh --check`
- **Slice A2**:
  - `./scripts/test.sh unit server`
  - `./scripts/test.sh unit web`
  - `bun run --cwd web e2e -- e2e/pwa-privacy-offline.spec.ts`
- **Slices A3–A4** (GitHub Actions `ubuntu-latest` or local machine with JDK 17 + Android SDK):
  - `./scripts/build-android.sh check`
  - `./scripts/build-android.sh debug`
  - `./scripts/build-android.sh verify-assetlinks` (after VPS deploy)

### Physical Device / Emulator QA Checklist (API 26–35)

1. **Zero URL Bar**: Play Internal Testing install opens `https://rumaq.ahaqqu.com/` fullscreen after `#1A1513` splash fade-out (`adb shell pm get-app-links com.ahaqqu.rumaq` shows `verified`).
2. **Consumer-only App Links**: `/products/<uuid>` and `/campaigns/<uuid>` open inside RumaQ; `/admin/review` opens in the mobile browser.
3. **AutQ OIDC & Option B Guest Import**: guest shopping/watchlist → sign in via AutQ in Custom Tab → returns fullscreen to RumaQ → Import Preview persists to account → session survives force-close → logout clears private state while keeping guest storage separate.
4. **External Intents & Back Navigation**: WhatsApp shopping list export opens WhatsApp; official brochure source opens Custom Tab; system Back closes modals before popping routes or exiting.
5. **Offline Truth Contract**: Airplane Mode keeps guest `/shopping` and `/watchlist` editable and renders `"Kamu sedang offline"` on `/` with zero resurrected offers.

---

## 5. Future Upgrade Path (Track 2 — Deferred)

Only if post-launch needs require capabilities unavailable to TWA (e.g., Jetpack Glance home screen shopping widget, CameraX + ML Kit barcode/receipt capture for Phase 8 Receipts, or native FCM push alerts beyond Web Push):

1. **Mobile Session Auth Slice on `server/`**: add Chrome Custom Tabs OIDC PKCE → App Link one-time code exchange → opaque revocable Bearer session token stored in Android Keystore, with `requireSession` and `sameOriginMutations` allowing Bearer `/account/*` mutations strictly when `Cookie` is absent (mirroring the existing `allowBearerAdmin` pattern).
2. **Native Module / Shell**: either add targeted Kotlin/Compose features (Glance widget, FCM service, CameraX activity) directly inside the existing `android/` project, or evaluate a full Kotlin + Compose client generated from `server/openapi/web-api.json`.
