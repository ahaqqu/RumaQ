import { readFileSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

const liveBaseUrl = process.env.RUMAQ_E2E_BASE_URL
const previewUrl = 'http://127.0.0.1:4173'

/**
 * Two suite lanes (owner decision 2026-12-30, replacing per-PR full e2e):
 * - `E2E_SUITE=pr` (per-PR web-qa): flow-logic specs listed in
 *   scripts/github/e2e-spec-map.txt, id locale via E2E_LOCALES. CI narrows
 *   the run further to the specs the changed paths cover
 *   (scripts/github/e2e-scope.sh); the nightly lane still runs everything.
 * - default (nightly cron + manual dispatch): every spec, both locales.
 */
const prSuite = process.env.E2E_SUITE === 'pr'

const PR_LANE_SPECS = readFileSync(
  new URL('../scripts/github/e2e-spec-map.txt', import.meta.url),
  'utf8'
)
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line.length > 0 && !line.startsWith('#'))
  .map((line) => (line.split(/\s+/)[0] ?? '').replace(/\.spec\.ts$/, ''))

/** The PR-lane testMatch mirrors the spec map, so the two cannot drift. */
const PER_PR_TEST_MATCH = new RegExp(
  `(?:^|/)(${PR_LANE_SPECS.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\.spec\\.ts$`
)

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
