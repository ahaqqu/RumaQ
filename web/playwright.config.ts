import { defineConfig, devices } from '@playwright/test'

const liveBaseUrl = process.env.RUMAQ_E2E_BASE_URL
const previewUrl = 'http://127.0.0.1:4173'

/**
 * Two suite lanes (owner decision 2026-12-30, replacing per-PR full e2e):
 * - `E2E_SUITE=pr` (per-PR web-qa): flow-logic specs only, id locale via
 *   E2E_LOCALES — copy/geometry/a11y coverage moved to the nightly lane
 *   because it churns on wording and layout tweaks that units already pin.
 * - default (nightly cron + manual dispatch): every spec, both locales.
 */
const prSuite = process.env.E2E_SUITE === 'pr'

/** Specs whose value is browser-only interplay (history, offline, install, SW, admin queues). */
const PER_PR_TEST_MATCH =
  /(?:^|\/)(?:a1-shopping-list-flows|admin-review-live|card-mode-compact|campaign-page-url|fixtures-17|pantry-gate-c6|page-titles|pwa-install-hint|pwa-offline-snapshot|pwa-privacy-offline|product-back-nav|product-proof-link|product-share|product-sticky-bar|promos-date-range|promos-zero-result|route-state|ssr-csp|ssr-hydration)\.spec\.ts$/

// The CI web-qa job pre-builds the fixture bundle; skipping the identical
// webServer rebuild removes a second full vite build from every run.
const webServerBuild = process.env.E2E_SKIP_BUILD
  ? ''
  : 'VITE_ENABLE_FIXTURES=true bun run build && '

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results/playwright-artifacts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 4,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }]],
  use: {
    baseURL: liveBaseUrl || previewUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      args: ['--disable-dev-shm-usage'],
    },
  },
  projects: liveBaseUrl
    ? [
        {
          name: 'chromium-live',
          use: {
            ...devices['Desktop Chrome'],
            baseURL: liveBaseUrl,
          },
          testMatch:
            /(?:^|\/)(?:a11y-wcag|responsive-matrix|a1-[^/]+|keyboard-focus|pwa-privacy-offline)\.spec\.ts$/,
        },
      ]
    : prSuite
      ? [
          {
            name: 'chromium-hermetic-pr',
            use: {
              ...devices['Desktop Chrome'],
              baseURL: previewUrl,
            },
            testMatch: PER_PR_TEST_MATCH,
          },
        ]
      : [
          {
            name: 'chromium-hermetic',
            use: {
              ...devices['Desktop Chrome'],
              baseURL: previewUrl,
            },
          },
        ],
  webServer: liveBaseUrl
    ? undefined
    : {
        command: `${webServerBuild}bun run e2e/preview-server.ts`,
        url: `${previewUrl}/healthz`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
})
