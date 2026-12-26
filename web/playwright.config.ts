import { defineConfig, devices } from '@playwright/test'

const liveBaseUrl = process.env.RUMAQ_E2E_BASE_URL
const previewUrl = 'http://127.0.0.1:4173'

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results/playwright-artifacts',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 2,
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
        command: 'VITE_ENABLE_FIXTURES=true bun run build && bun run e2e/preview-server.ts',
        url: `${previewUrl}/healthz`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
})
