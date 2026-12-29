import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { FIXTURE_REGION_JKT_ID, getCatalogFixture } from '../src/fixtures'
import { readUndersizedTouchTargets } from './a1-helpers'
import { gotoWithLocale, seedSignedInHint, type E2ELocale } from './helpers'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']
const VISITS_KEY = 'rumaq:pwa:visits'
const DISMISSED_KEY = 'rumaq:pwa:install-dismissed'
const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const COOLOFF_MS = 30 * 24 * 60 * 60 * 1000

const VIEWPORTS = [
  { label: '360', width: 360, height: 740 },
  { label: '390', width: 390, height: 844 },
] as const

const PREVIEW_ROOT = resolve(import.meta.dirname, '..', 'test-results', 'w4-1142-preview')

const copyFor = (locale: E2ELocale) => ({
  title: locale === 'en' ? 'Add RumaQ to your Home Screen' : 'Pasang RumaQ di Layar Utama',
  body:
    locale === 'en'
      ? 'Open faster and keep viewing saved promos when the signal drops.'
      : 'Buka lebih cepat dan tetap bisa lihat promo tersimpan saat sinyal hilang.',
  cta: locale === 'en' ? 'Install' : 'Pasang',
  dismiss: locale === 'en' ? 'Not now' : 'Nanti saja',
  hiddenStatus: locale === 'en' ? 'Install suggestion hidden.' : 'Saran pemasangan disembunyikan.',
  iosTitle: locale === 'en' ? 'How to add on iPhone' : 'Cara memasang di iPhone',
  iosStep1:
    locale === 'en' ? 'In Safari, tap the Share button.' : 'Di Safari, ketuk tombol Bagikan.',
  iosStep2:
    locale === 'en'
      ? 'Choose “Add to Home Screen”, then tap “Add”.'
      : 'Pilih “Tambahkan ke Layar Utama”, lalu ketuk “Tambah”.',
  iosDone: locale === 'en' ? 'Got it' : 'Mengerti',
})

async function seedSecondVisit(page: Page, dismissal?: { count: number; at: number }) {
  await page.addInitScript(
    ({ visitsKey, dismissedKey, seededDismissal }) => {
      window.localStorage.setItem(visitsKey, '1')
      if (seededDismissal && !window.localStorage.getItem(dismissedKey)) {
        window.localStorage.setItem(dismissedKey, JSON.stringify(seededDismissal))
      }
    },
    { visitsKey: VISITS_KEY, dismissedKey: DISMISSED_KEY, seededDismissal: dismissal ?? null }
  )
}

async function stubStandaloneDisplayMode(page: Page) {
  await page.addInitScript(() => {
    const original = window.matchMedia?.bind(window)
    window.matchMedia = ((query: string) => {
      if (query === '(display-mode: standalone)') {
        return {
          matches: true,
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        } as unknown as MediaQueryList
      }
      if (original) {
        return original(query)
      }
      return {
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      } as unknown as MediaQueryList
    }) as typeof window.matchMedia
  })
}

async function dispatchBeforeInstallPrompt(
  page: Page,
  outcome: 'accepted' | 'dismissed' = 'accepted'
): Promise<{ defaultPrevented: boolean }> {
  return page.evaluate((selectedOutcome) => {
    const win = window as typeof window & {
      __pwaInstallPromptCalls?: number
      __pwaBeforeInstallPrevented?: boolean
    }
    win.__pwaInstallPromptCalls = 0
    const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
    }
    event.prompt = async () => {
      win.__pwaInstallPromptCalls = (win.__pwaInstallPromptCalls ?? 0) + 1
    }
    event.userChoice = Promise.resolve({ outcome: selectedOutcome, platform: 'web' })
    window.dispatchEvent(event)
    win.__pwaBeforeInstallPrevented = event.defaultPrevented
    return { defaultPrevented: event.defaultPrevented }
  }, outcome)
}

async function readPromptCalls(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as typeof window & { __pwaInstallPromptCalls?: number }).__pwaInstallPromptCalls ?? 0
  )
}

async function readDismissal(page: Page): Promise<{ count: number; at: number } | null> {
  return page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    try {
      const parsed = JSON.parse(raw) as { count?: unknown; at?: unknown }
      return typeof parsed.count === 'number' && typeof parsed.at === 'number'
        ? { count: parsed.count, at: parsed.at }
        : null
    } catch {
      return null
    }
  }, DISMISSED_KEY)
}

async function expectNoCriticalOrSerious(page: Page, label: string): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze()
  const severe = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.impact === 'serious'
  )
  expect(
    severe,
    `Expected 0 critical/serious axe violations on ${label}, found:\n${JSON.stringify(severe, null, 2)}`
  ).toEqual([])
}

async function expectNoOverflow(page: Page, label: string): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth, `Horizontal overflow on ${label}`).toBeLessThanOrEqual(
    overflow.innerWidth
  )
}

async function expectNoUndersizedTargets(page: Page, label: string): Promise<void> {
  expect(await readUndersizedTouchTargets(page), `Undersized targets on ${label}`).toEqual([])
}

async function expectDialogTargets44(page: Page): Promise<void> {
  const undersized = await page.evaluate(() => {
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')
    if (!dialog) return [{ tag: 'dialog', text: 'missing', width: 0, height: 0 }]
    return Array.from(dialog.querySelectorAll<HTMLElement>('button, a')).flatMap((el) => {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return []
      return rect.width < 43.5 || rect.height < 43.5
        ? [
            {
              tag: el.tagName.toLowerCase(),
              text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40),
              width: Math.round(rect.width),
              height: Math.round(rect.height),
            },
          ]
        : []
    })
  })
  expect(undersized, 'Undersized targets inside the iOS instructions sheet').toEqual([])
}

async function savePreview(
  page: Page,
  viewportLabel: string,
  locale: E2ELocale,
  filename: string,
  options: { fullPage?: boolean } = {}
): Promise<void> {
  const dir = resolve(PREVIEW_ROOT, viewportLabel, locale)
  mkdirSync(dir, { recursive: true })
  await page.screenshot({ path: resolve(dir, filename), fullPage: options.fullPage ?? false })
}

async function routeSignedInAccount(page: Page, locale: E2ELocale) {
  let meRequests = 0
  const fixture = getCatalogFixture('one')
  const home = fixture.homeByRegion[FIXTURE_REGION_JKT_ID] ?? Object.values(fixture.homeByRegion)[0]
  expect(home).toBeDefined()
  await page.route('**/api/v1/meta*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fixture.meta),
    })
  })
  await page.route('**/api/v1/home*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...home!,
        topDiscount: [],
        endingSoon: [],
        newlyApproved: [],
        campaigns: [],
      }),
    })
  })
  await page.route('**/account/me', async (route) => {
    meRequests += 1
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        user_id: '01930000-0000-7000-8000-000000009901',
        email: 'keluarga@rumaq.test',
        roles: ['user'],
      }),
    })
  })
  await page.route('**/account/settings', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        locale,
        retailerRegionId: null,
        version: 1,
        updatedAt: '2026-12-01T00:00:00.000Z',
      }),
    })
  })
  await page.route('**/account/lists*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ lists: [] }),
    })
  })
  await page.route('**/account/watchlists*', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ watchlists: [] }),
    })
  })
  await page.route('**/account/household', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        household: { id: 'hh-1', name: 'Rumahku', role: 'owner', version: 1 },
        modules: [],
      }),
    })
  })
  await seedSignedInHint(page)
  return { meRequests: () => meRequests }
}

async function captureIconPreview(page: Page, viewportLabel: string, locale: E2ELocale) {
  const origin = new URL(page.url()).origin
  const iconPage = await page.context().newPage()
  try {
    await iconPage.setViewportSize({ width: 520, height: 260 })
    await iconPage.goto(`${origin}/privacy`, { waitUntil: 'domcontentloaded' })
    await iconPage.setContent(`<!doctype html>
      <html>
        <head>
          <style>
            body { margin: 0; background: #faf6f0; color: #211c19; font: 600 13px/1.4 "Plus Jakarta Sans", system-ui, sans-serif; }
            main { display: flex; align-items: center; gap: 28px; padding: 28px 32px; }
            figure { margin: 0; display: grid; gap: 8px; justify-items: center; }
            img { display: block; width: 180px; height: 180px; }
            .masked { border-radius: 22.37%; overflow: hidden; }
            figcaption { font-size: 12px; color: #62564d; }
          </style>
        </head>
        <body>
          <main>
            <figure>
              <img src="${origin}/apple-touch-icon.png" width="180" height="180" alt="apple-touch-icon.png" />
              <figcaption>apple-touch-icon.png · 180×180</figcaption>
            </figure>
            <figure>
              <img class="masked" src="${origin}/apple-touch-icon.png" width="180" height="180" alt="iOS rounded mask preview" />
              <figcaption>iOS rounded mask</figcaption>
            </figure>
          </main>
        </body>
      </html>`)
    const img = iconPage.locator('img').first()
    await expect
      .poll(async () =>
        img.evaluate((el: HTMLImageElement) => ({
          complete: el.complete,
          width: el.naturalWidth,
          height: el.naturalHeight,
        }))
      )
      .toEqual({ complete: true, width: 180, height: 180 })
    const sourceResponse = await iconPage.request.get(`${origin}/apple-touch-icon.png`)
    expect(sourceResponse.status()).toBe(200)
    expect(sourceResponse.headers()['content-type'] ?? '').toContain('image/png')
    const dir = resolve(PREVIEW_ROOT, viewportLabel, locale)
    mkdirSync(dir, { recursive: true })
    await iconPage.screenshot({ path: resolve(dir, 'apple-touch-icon.png') })
  } finally {
    await iconPage.close()
  }
}

test.describe('PWA install hint (#1142)', () => {
  for (const vp of VIEWPORTS) {
    for (const locale of ['id', 'en'] as const satisfies readonly E2ELocale[]) {
      test(`guest Home/Profile + signed-in Home/Profile at ${vp.label}px (${locale})`, async ({
        page,
      }) => {
        const copy = copyFor(locale)
        await page.setViewportSize({ width: vp.width, height: vp.height })
        await seedSecondVisit(page)

        // --- Home: end-of-feed in-flow card ---
        await gotoWithLocale(page, '/?fixture=partial-total', locale)
        const homePrompt = await dispatchBeforeInstallPrompt(page)
        expect(homePrompt.defaultPrevented).toBe(true)
        const homeCard = page.getByTestId('pwa-install-prompt-home')
        await expect(homeCard).toBeVisible()
        await expect(page.getByRole('heading', { name: copy.title })).toBeVisible()
        await expect(page.getByText(copy.body)).toBeVisible()
        await expect(page.getByRole('button', { name: copy.cta })).toBeVisible()
        await expect(page.getByRole('button', { name: copy.dismiss })).toBeVisible()
        await expect(page.locator('link[rel="apple-touch-icon"]').first()).toHaveAttribute(
          'href',
          '/apple-touch-icon.png'
        )

        const homeGeometry = await homeCard.evaluate((card) => {
          const rect = card.getBoundingClientRect()
          const style = window.getComputedStyle(card)
          return {
            position: style.position,
            insideMain: Boolean(card.closest('main#main-content')),
            isLastInFeed: card.parentElement?.lastElementChild === card,
            top: rect.top,
            height: rect.height,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })
        expect(homeGeometry.position, 'install card must not be fixed').not.toBe('fixed')
        expect(homeGeometry.insideMain).toBe(true)
        expect(homeGeometry.isLastInFeed, 'Home card should sit at the end of the feed').toBe(true)
        expect(homeGeometry.height).toBeGreaterThan(100)
        expect(homeGeometry.scrollWidth).toBeLessThanOrEqual(homeGeometry.innerWidth)

        await expectNoOverflow(page, `Home (${vp.label} ${locale})`)
        await expectNoUndersizedTargets(page, `Home (${vp.label} ${locale})`)
        await expectNoCriticalOrSerious(page, `Home install card (${vp.label} ${locale})`)

        await homeCard.scrollIntoViewIfNeeded()
        await savePreview(page, vp.label, locale, 'home-end-of-feed.png')
        await savePreview(page, vp.label, locale, 'home-end-of-feed-full.png', {
          fullPage: true,
        })

        // --- Profile guest: inline card before the guest card ---
        await gotoWithLocale(page, '/profile?fixture=partial-total', locale)
        await dispatchBeforeInstallPrompt(page)
        const profileCard = page.getByTestId('pwa-install-prompt-profile')
        await expect(profileCard).toBeVisible()
        await expect(page.getByRole('heading', { name: copy.title })).toBeVisible()
        const profileGeometry = await profileCard.evaluate((card) => {
          const rect = card.getBoundingClientRect()
          return {
            position: window.getComputedStyle(card).position,
            insideMain: Boolean(card.closest('main#main-content')),
            top: rect.top,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
          }
        })
        expect(profileGeometry.position, 'Profile install card must not be fixed').not.toBe('fixed')
        expect(profileGeometry.insideMain).toBe(true)
        expect(profileGeometry.scrollWidth).toBeLessThanOrEqual(profileGeometry.innerWidth)
        await expectNoOverflow(page, `Profile guest (${vp.label} ${locale})`)
        await expectNoUndersizedTargets(page, `Profile guest (${vp.label} ${locale})`)
        await expectNoCriticalOrSerious(page, `Profile install card (${vp.label} ${locale})`)
        await profileCard.scrollIntoViewIfNeeded()
        await savePreview(page, vp.label, locale, 'profile-card.png')

        // --- Signed-in Profile + Home (no fixture query: fixture mode returns guest) ---
        const account = await routeSignedInAccount(page, locale)
        await gotoWithLocale(page, '/profile', locale)
        await expect(page.getByText('keluarga@rumaq.test')).toBeVisible()
        expect(account.meRequests()).toBeGreaterThan(0)
        await dispatchBeforeInstallPrompt(page)
        const signedInProfileCard = page.getByTestId('pwa-install-prompt-profile')
        await expect(signedInProfileCard).toBeVisible()
        await expectNoOverflow(page, `Profile signed-in (${vp.label} ${locale})`)
        await expectNoUndersizedTargets(page, `Profile signed-in (${vp.label} ${locale})`)
        await signedInProfileCard.scrollIntoViewIfNeeded()
        await savePreview(page, vp.label, locale, 'profile-signed-in-card.png')

        await gotoWithLocale(page, '/', locale)
        await dispatchBeforeInstallPrompt(page)
        await expect(page.getByTestId('pwa-install-prompt-home')).toBeVisible()
        await expectNoOverflow(page, `Home signed-in (${vp.label} ${locale})`)
        await expectNoUndersizedTargets(page, `Home signed-in (${vp.label} ${locale})`)

        await captureIconPreview(page, vp.label, locale)
      })
    }
  }

  test('the "Pasang" CTA triggers the stored prompt once and hides on accept', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await seedSecondVisit(page)
    await gotoWithLocale(page, '/profile?fixture=partial-total', 'id')
    const dispatched = await dispatchBeforeInstallPrompt(page, 'accepted')
    expect(dispatched.defaultPrevented).toBe(true)

    const card = page.getByTestId('pwa-install-prompt-profile')
    await expect(card).toBeVisible()
    await page.getByRole('button', { name: 'Pasang' }).click()
    await expect(card).toHaveCount(0)
    expect(await readPromptCalls(page)).toBe(1)
    await expect(page.getByTestId('pwa-install-dismissed-status-profile')).toHaveCount(0)
    expect(await readDismissal(page)).toBeNull()
  })

  test('a dismissed native prompt records the cool-off and announces it', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await seedSecondVisit(page)
    await gotoWithLocale(page, '/profile?fixture=partial-total', 'id')
    await dispatchBeforeInstallPrompt(page, 'dismissed')

    await page.getByRole('button', { name: 'Pasang' }).click()
    await expect(page.getByTestId('pwa-install-prompt-profile')).toHaveCount(0)
    await expect(page.getByTestId('pwa-install-dismissed-status-profile')).toHaveText(
      'Saran pemasangan disembunyikan.'
    )
    const stored = await readDismissal(page)
    expect(stored?.count).toBe(1)
    expect(stored?.at).toEqual(expect.any(Number))
  })

  test('× dismisses with the 30-day cool-off and stays hidden after reload', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await seedSecondVisit(page)
    await gotoWithLocale(page, '/profile?fixture=partial-total', 'id')
    await dispatchBeforeInstallPrompt(page)

    const card = page.getByTestId('pwa-install-prompt-profile')
    await expect(card).toBeVisible()
    await page.getByRole('button', { name: 'Nanti saja' }).click()
    await expect(card).toHaveCount(0)
    await expect(page.getByTestId('pwa-install-dismissed-status-profile')).toHaveText(
      'Saran pemasangan disembunyikan.'
    )

    const stored = await readDismissal(page)
    expect(stored?.count).toBe(1)
    expect(stored?.at).toEqual(expect.any(Number))

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('main#main-content')).toBeVisible()
    await dispatchBeforeInstallPrompt(page)
    await expect(page.getByTestId('pwa-install-prompt-profile')).toHaveCount(0)
  })

  test('after the 30-day cool-off expires, a second dismissal is permanent', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await seedSecondVisit(page, { count: 1, at: Date.now() - COOLOFF_MS - 60_000 })
    await gotoWithLocale(page, '/profile?fixture=partial-total', 'id')
    await dispatchBeforeInstallPrompt(page)

    const card = page.getByTestId('pwa-install-prompt-profile')
    await expect(card).toBeVisible()
    await page.getByRole('button', { name: 'Nanti saja' }).click()
    await expect(card).toHaveCount(0)
    expect((await readDismissal(page))?.count).toBe(2)

    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(page.locator('main#main-content')).toBeVisible()
    await dispatchBeforeInstallPrompt(page)
    await expect(page.getByTestId('pwa-install-prompt-profile')).toHaveCount(0)
  })

  test('hides in standalone display-mode even when the prompt event fires', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await seedSecondVisit(page)
    await stubStandaloneDisplayMode(page)
    await gotoWithLocale(page, '/profile?fixture=partial-total', 'id')
    await dispatchBeforeInstallPrompt(page)
    await expect(page.getByTestId('pwa-install-prompt-profile')).toHaveCount(0)
  })

  test('hides on the first visit even after the prompt event fires', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/profile?fixture=partial-total', 'id')
    await dispatchBeforeInstallPrompt(page)
    await expect(page.getByTestId('pwa-install-prompt-profile')).toHaveCount(0)
    const visits = await page.evaluate((key) => window.localStorage.getItem(key), VISITS_KEY)
    expect(visits).toBe('1')
  })
})

test.describe('iOS Safari install hint (#1142)', () => {
  test.use({ userAgent: IPHONE_SAFARI_UA })

  for (const vp of VIEWPORTS) {
    for (const locale of ['id', 'en'] as const satisfies readonly E2ELocale[]) {
      test(`2-step instructions sheet at ${vp.label}px (${locale})`, async ({ page }) => {
        const copy = copyFor(locale)
        await page.setViewportSize({ width: vp.width, height: vp.height })
        await seedSecondVisit(page)
        await gotoWithLocale(page, '/profile?fixture=partial-total', locale)

        const card = page.getByTestId('pwa-install-prompt-profile')
        await expect(card).toBeVisible()
        await expect(page.getByRole('heading', { name: copy.title })).toBeVisible()
        await expectNoCriticalOrSerious(page, `iOS card (${vp.label} ${locale})`)
        await expectNoUndersizedTargets(page, `iOS card (${vp.label} ${locale})`)

        await page.getByRole('button', { name: copy.cta }).click()
        const dialog = page.getByRole('dialog', { name: copy.iosTitle })
        await expect(dialog).toBeVisible()
        await expect(page.getByText(copy.iosStep1)).toBeVisible()
        await expect(page.getByText(copy.iosStep2)).toBeVisible()
        await expect(page.getByRole('button', { name: copy.iosDone })).toBeVisible()
        await expectDialogTargets44(page)
        await expectNoOverflow(page, `iOS sheet (${vp.label} ${locale})`)
        await expectNoCriticalOrSerious(page, `iOS instructions sheet (${vp.label} ${locale})`)

        await savePreview(page, vp.label, locale, 'ios-instructions.png')

        await page.getByRole('button', { name: copy.iosDone }).click()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(card).toBeVisible()
      })
    }
  }

  test('hides on the first iOS visit and in iOS standalone mode', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await gotoWithLocale(page, '/profile?fixture=partial-total', 'id')
    await expect(page.getByTestId('pwa-install-prompt-profile')).toHaveCount(0)

    // Second visit + iOS standalone: the visit threshold is met, but the
    // standalone flag still hides the hint.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true })
    })
    await gotoWithLocale(page, '/profile?fixture=partial-total', 'id')
    expect(await page.evaluate((key) => window.localStorage.getItem(key), VISITS_KEY)).toBe('2')
    await expect(page.getByTestId('pwa-install-prompt-profile')).toHaveCount(0)
  })
})
