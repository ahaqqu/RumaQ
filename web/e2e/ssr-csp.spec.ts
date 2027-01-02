import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, test, type APIResponse, type Page, type Response } from '@playwright/test'
import {
  SSR_CSP_CAMPAIGN_ID,
  SSR_CSP_PRODUCT_ID,
  SSR_CSP_STREAMING_CAMPAIGN_ID,
} from './ssr-csp-fixtures'
import { E2E_LOCALES, type E2ELocale } from './helpers'
import { copy } from './i18n'

const WEB_ROOT = resolve(import.meta.dirname, '..')
const SERVER_LISTENING_PATTERN = /RumaQ SSR CSP server listening at (http:\/\/127\.0\.0\.1:\d+)/

interface BrowserErrors {
  consoleErrors: string[]
  pageErrors: string[]
  httpErrors: string[]
}

interface DomSnapshot {
  mainTextLength: number
  mainH1: string
  h1s: Array<{ text: string; hidden: boolean }>
  hiddenSuspenseContents: number
  pendingTemplates: number
  activeTab: string | null
  activeNavTab: string | null
  navTabCount: number
}

let serverProcess: ChildProcessWithoutNullStreams | null = null
let baseUrl = ''

async function startSsrCspServer(): Promise<{
  process: ChildProcessWithoutNullStreams
  url: string
}> {
  const child = spawn('bun', ['e2e/ssr-csp-server.ts'], {
    cwd: WEB_ROOT,
    env: { ...process.env, RUMAQ_SSR_CSP_PORT: '0' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')

  const url = await new Promise<string>((resolveUrl, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(
        new Error(`SSR CSP server did not start within 30s. stdout=${stdout} stderr=${stderr}`)
      )
    }, 30_000)
    const fail = (error: Error) => {
      clearTimeout(timer)
      reject(error)
    }
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
      const match = SERVER_LISTENING_PATTERN.exec(stdout)
      if (match?.[1]) {
        clearTimeout(timer)
        resolveUrl(match[1])
      }
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.once('error', (error) => fail(error))
    child.once('exit', (code, signal) => {
      fail(
        new Error(
          `SSR CSP server exited before listening (code=${code}, signal=${signal}). stderr=${stderr}`
        )
      )
    })
  })
  return { process: child, url }
}

async function stopSsrCspServer(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return
  }
  child.kill('SIGTERM')
  await Promise.race([
    new Promise<void>((resolveExit) => child.once('exit', () => resolveExit())),
    new Promise<void>((resolveWait) => setTimeout(resolveWait, 3_000)),
  ])
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL')
  }
}

test.beforeAll(async () => {
  const started = await startSsrCspServer()
  serverProcess = started.process
  baseUrl = started.url
})

test.afterAll(async () => {
  if (serverProcess !== null) {
    await stopSsrCspServer(serverProcess)
    serverProcess = null
  }
})

interface MonitorPageOptions {
  allowHttpError?: (response: Response) => boolean
  allowConsoleError?: (text: string) => boolean
}

function monitorPage(page: Page, options: MonitorPageOptions = {}): BrowserErrors {
  const errors: BrowserErrors = { consoleErrors: [], pageErrors: [], httpErrors: [] }
  page.on('pageerror', (error) => {
    errors.pageErrors.push(String(error?.message ?? error))
  })
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    // Playwright headless blocks service worker registration; keep that
    // tooling notice from masking real app/CSP errors.
    if (/Service Worker registration blocked by Playwright/i.test(text)) return
    if (options.allowConsoleError?.(text)) return
    errors.consoleErrors.push(text)
  })
  page.on('response', (response) => {
    if (response.status() >= 400 && !options.allowHttpError?.(response)) {
      errors.httpErrors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
}

// The #1122/#1249 unknown-route tests navigate directly to a page that must
// answer 404, so permit only that main-document 404 (never any other error
// response) and Chromium's matching generic failed-resource console line.
// Existing tests keep monitorPage's strict default.
function monitorExpectedDocument404(page: Page, expectedPath: string): BrowserErrors {
  return monitorPage(page, {
    allowHttpError: (response) =>
      response.status() === 404 &&
      response.request().resourceType() === 'document' &&
      new URL(response.url()).pathname === expectedPath,
    allowConsoleError: (text) =>
      /^Failed to load resource: the server responded with a status of 404 \(Not Found\)$/.test(
        text
      ),
  })
}

async function cspHeaderValues(response: Response | APIResponse): Promise<string[]> {
  const headers = await response.headersArray()
  return headers
    .filter((header) => header.name.toLowerCase() === 'content-security-policy')
    .map((header) => header.value)
}

function parseScriptNonce(csp: string): string | undefined {
  const scriptSrc = csp
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('script-src '))
  const match = /'nonce-([A-Za-z0-9+/=_-]+)'/.exec(scriptSrc ?? '')
  return match?.[1]
}

async function expectStrictProductionCsp(
  response: Response | APIResponse,
  options: { expectNonce: boolean; route: string }
): Promise<string | undefined> {
  const cspHeaders = await cspHeaderValues(response)
  expect(cspHeaders, options.route).toHaveLength(1)
  const csp = cspHeaders[0] ?? ''
  expect(csp.match(/default-src/g), options.route).toHaveLength(1)
  expect(csp.match(/script-src/g), options.route).toHaveLength(1)
  const directives = new Map(
    csp.split(';').flatMap((part) => {
      const trimmed = part.trim()
      if (trimmed === '') return []
      const [name, ...tokens] = trimmed.split(/\s+/)
      return name === undefined ? [] : [[name, tokens] as const]
    })
  )
  expect(directives.get('default-src'), options.route).toEqual(["'self'"])
  const scriptSrc = directives.get('script-src') ?? []
  expect(scriptSrc, options.route).toContain("'self'")
  expect(scriptSrc, options.route).toContain('https://static.cloudflareinsights.com')
  expect(scriptSrc, options.route).not.toContain("'unsafe-inline'")
  expect(directives.get('style-src'), options.route).toEqual(["'self'", "'unsafe-inline'"])
  expect(directives.get('img-src'), options.route).toEqual([
    "'self'",
    'data:',
    'blob:',
    'https://cdn.rumaq.example',
  ])
  expect(directives.get('font-src'), options.route).toEqual(["'self'", 'data:'])
  expect(directives.get('connect-src'), options.route).toEqual([
    "'self'",
    'https://cloudflareinsights.com',
  ])
  expect(directives.get('object-src'), options.route).toEqual(["'none'"])
  expect(directives.get('base-uri'), options.route).toEqual(["'self'"])
  expect(directives.get('form-action'), options.route).toEqual([
    "'self'",
    'https://auth.rumaq.example',
  ])
  expect(directives.get('frame-ancestors'), options.route).toEqual(["'none'"])
  const nonce = parseScriptNonce(csp)
  if (options.expectNonce) {
    expect(nonce, options.route).toMatch(/^[A-Za-z0-9_-]{22}$/)
  } else {
    expect(nonce, options.route).toBeUndefined()
  }
  return nonce
}

function executableInlineScriptNonces(html: string): string[] {
  const nonces: string[] = []
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = match[1] ?? ''
    if (/\bsrc\s*=/i.test(attrs)) continue
    if (/\btype\s*=\s*["']application\/json["']/i.test(attrs)) continue
    nonces.push(/\bnonce\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? '')
  }
  return nonces
}

// Text content of the server-rendered <main> before any browser JS runs, so
// the raw HTML itself proves the heading and body copy are in the shell (not
// only visible after client render).
function rawMainText(html: string): string {
  const start = html.search(/<main\b/i)
  if (start === -1) return ''
  const end = html.indexOf('</main>', start)
  const fragment = html.slice(start, end === -1 ? undefined : end)
  return fragment
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<template\b[\s\S]*?<\/template>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replace(/\s+/g, ' ')
    .trim()
}

async function snapshotDom(page: Page): Promise<DomSnapshot> {
  return page.evaluate(() => {
    const main = document.querySelector('main#main-content')
    const h1s = [...document.querySelectorAll('h1')].map((heading) => ({
      text: (heading.textContent ?? '').trim(),
      hidden: heading.closest('[hidden],template') !== null,
    }))
    const activeTab = document.querySelector('[role="tab"][aria-selected="true"]')
    const activeNavTab = document.querySelector('nav a[aria-current="page"]')
    return {
      mainTextLength: (main?.textContent ?? '').trim().length,
      mainH1: (main?.querySelector('h1')?.textContent ?? '').trim(),
      h1s,
      hiddenSuspenseContents: document.querySelectorAll('div[hidden][id^="S:"]').length,
      pendingTemplates: document.querySelectorAll('template[id^="B:"]').length,
      activeTab: activeTab?.textContent?.trim() ?? null,
      activeNavTab: activeNavTab?.textContent?.trim() ?? null,
      navTabCount: document.querySelectorAll('nav a').length,
    }
  })
}

async function waitForHydration(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {})
  await page.waitForFunction(
    () => {
      const root = document.getElementById('root')
      return root !== null && Object.keys(root).some((key) => key.startsWith('__reactContainer'))
    },
    undefined,
    { timeout: 15_000 }
  )
  await page.evaluate(
    () =>
      new Promise<void>((resolveFrame) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolveFrame()))
      })
  )
  await page.waitForTimeout(250)
}

function expectNoBrowserErrors(errors: BrowserErrors, label: string): void {
  expect(errors.pageErrors, `Page errors on ${label}: ${errors.pageErrors.join(' | ')}`).toEqual([])
  const cspOrReactErrors = errors.consoleErrors.filter((message) =>
    /Content Security Policy|#418|#419|#423|#425|hydration|hydrating|did not match/i.test(message)
  )
  expect(
    cspOrReactErrors,
    `CSP/React console errors on ${label}: ${cspOrReactErrors.join(' | ')}`
  ).toEqual([])
  expect(
    errors.consoleErrors,
    `Console errors on ${label}: ${errors.consoleErrors.join(' | ')}`
  ).toEqual([])
  expect(errors.httpErrors, `HTTP errors on ${label}: ${errors.httpErrors.join(' | ')}`).toEqual([])
}

const homeCountHeading = (locale: E2ELocale) =>
  new RegExp(`\\b\\d+ ${copy(locale, 'home.heroCountUnit')}\\b`)

const SSR_ROUTES = [
  {
    name: '/ (id)',
    path: '/',
    heading: homeCountHeading('id'),
    minMainTextLength: 200,
  },
  {
    name: '/?date=… (id)',
    path: '/?date=2026-12-26',
    heading: homeCountHeading('id'),
    minMainTextLength: 200,
  },
  {
    name: '/?lang=en',
    path: '/?lang=en',
    heading: homeCountHeading('en'),
    minMainTextLength: 200,
  },
  {
    name: '/campaigns',
    path: '/campaigns',
    heading: copy('id', 'campaigns.title'),
    minMainTextLength: 200,
  },
  // minMainTextLength proves the SSR <main> carries real rendered copy (not an
  // empty shell), so the value tracks the page's actual wording. Recalibrated
  // after the 2026-12-31 two-tab refinement retired the panel headings:
  // measured 204/286 raw HTML main chars; thresholds keep ≥20% headroom.
  {
    name: '/campaigns/:id',
    path: `/campaigns/${SSR_CSP_CAMPAIGN_ID}`,
    heading: /Katalog Mingguan Superindo/,
    minMainTextLength: 160,
  },
  {
    name: '/campaigns/:id?view=brochure&page=2',
    path: `/campaigns/${SSR_CSP_CAMPAIGN_ID}?view=brochure&page=2`,
    heading: /Katalog Mingguan Superindo/,
    minMainTextLength: 165,
    activeTab: /^Brosur/,
  },
  {
    name: '/pasar',
    path: '/pasar',
    heading: /\d+ bahan lagi turun/,
    minMainTextLength: 150,
  },
  {
    name: '/pasar/info',
    path: '/pasar/info',
    heading: /Cara Baca & Sumber Harga Pasar/,
    minMainTextLength: 300,
  },
  {
    name: '/pasar/:slug',
    path: '/pasar/cabai-merah-keriting',
    heading: /Cabai Merah Keriting/,
    minMainTextLength: 150,
  },
  {
    name: '/products/:id',
    path: `/products/${SSR_CSP_PRODUCT_ID}`,
    heading: /Minyak Goreng Pouch/,
    minMainTextLength: 200,
  },
] as const

test.describe('SSR responses under the production CSP (#1116)', () => {
  for (const route of SSR_ROUTES) {
    test(`${route.name} carries a matching nonce, renders real content at DOMContentLoaded and hydrates cleanly`, async ({
      page,
    }) => {
      const errors = monitorPage(page)
      const response = await page.goto(`${baseUrl}${route.path}`, {
        waitUntil: 'domcontentloaded',
      })
      expect(response?.status()).toBe(200)
      const nonce = await expectStrictProductionCsp(response!, {
        expectNonce: true,
        route: route.name,
      })
      const rawHtml = await response!.text()
      const inlineNonces = executableInlineScriptNonces(rawHtml)
      expect(
        inlineNonces.every((scriptNonce) => scriptNonce === nonce),
        `inline script nonces on ${route.name}: ${inlineNonces.join(', ')}`
      ).toBe(true)
      expect(rawHtml, route.name).not.toContain('id="S:0"')
      expect(rawHtml, route.name).not.toContain('<template id="B:0">')
      const serverMainText = rawMainText(rawHtml)
      expect(serverMainText, `${route.name} raw HTML <main> heading`).toMatch(route.heading)
      expect(
        serverMainText.length,
        `${route.name} raw HTML <main> text length`
      ).toBeGreaterThanOrEqual(route.minMainTextLength)

      const atDcl = await snapshotDom(page)
      expect(atDcl.hiddenSuspenseContents, route.name).toBe(0)
      expect(atDcl.pendingTemplates, route.name).toBe(0)
      expect(atDcl.h1s, route.name).toHaveLength(1)
      expect(atDcl.h1s[0]?.hidden, route.name).toBe(false)
      expect(atDcl.mainH1, route.name).toMatch(route.heading)
      expect(atDcl.mainTextLength, route.name).toBeGreaterThanOrEqual(route.minMainTextLength)

      await waitForHydration(page)
      const after = await snapshotDom(page)
      expect(after.hiddenSuspenseContents, route.name).toBe(0)
      expect(after.pendingTemplates, route.name).toBe(0)
      expect(after.h1s, route.name).toHaveLength(1)
      expect(after.h1s[0]?.hidden, route.name).toBe(false)
      expect(after.mainH1, route.name).toMatch(route.heading)
      if ('activeTab' in route) {
        expect(after.activeTab, route.name).toMatch(route.activeTab)
      }
      expectNoBrowserErrors(errors, route.name)
    })
  }

  test('React Fizz streaming reveal script executes under the per-response CSP nonce', async ({
    page,
  }) => {
    const errors = monitorPage(page)
    // The >1 MB streamed boundary is the products list; the brochure-first
    // default view streams the brochure tile instead, so pin the list view.
    const path = `/campaigns/${SSR_CSP_STREAMING_CAMPAIGN_ID}?view=products`
    const response = await page.goto(`${baseUrl}${path}`, { waitUntil: 'domcontentloaded' })
    expect(response?.status()).toBe(200)
    const nonce = await expectStrictProductionCsp(response!, {
      expectNonce: true,
      route: path,
    })
    const rawHtml = await response!.text()
    // The >1 MB fixture forces React's progressive boundary into hidden S:0
    // with an inline reveal script. Without a matching CSP nonce Chromium
    // blocks it and the boundary never reveals (#1116).
    expect(rawHtml).toContain('$RC("B:0","S:0")')
    expect(rawHtml).toContain('<template id="B:0">')
    expect(rawHtml).toContain('<div hidden id="S:0">')
    const inlineNonces = executableInlineScriptNonces(rawHtml)
    expect(inlineNonces.length).toBeGreaterThanOrEqual(2)
    expect(new Set(inlineNonces)).toEqual(new Set([nonce]))

    await page.waitForFunction(
      () => {
        const main = document.querySelector('main#main-content')
        return (
          document.querySelectorAll('div[hidden][id^="S:"]').length === 0 &&
          document.querySelectorAll('template[id^="B:"]').length === 0 &&
          main !== null &&
          (main.textContent?.trim().length ?? 0) > 1_000_000
        )
      },
      undefined,
      { timeout: 15_000 }
    )
    await waitForHydration(page)
    const after = await snapshotDom(page)
    expect(after.hiddenSuspenseContents).toBe(0)
    expect(after.pendingTemplates).toBe(0)
    expect(after.h1s).toHaveLength(1)
    expect(after.h1s[0]?.hidden).toBe(false)
    expect(after.mainH1).toBe('Katalog Streaming Uji CSP')
    expect(after.mainTextLength).toBeGreaterThan(1_000_000)
    expectNoBrowserErrors(errors, path)
  })

  test('campaign fullscreen/popup deep link renders closed overlays in SSR, hydrates cleanly, then adopts the URL state (A3/A4)', async ({
    page,
  }) => {
    const errors = monitorPage(page)
    const path = `/campaigns/${SSR_CSP_CAMPAIGN_ID}?view=brochure&bbox=0.08,0.25,0.92,0.57&fullscreen=1&popup=1`
    const response = await page.goto(`${baseUrl}${path}`, { waitUntil: 'domcontentloaded' })
    expect(response?.status()).toBe(200)
    await expectStrictProductionCsp(response!, { expectNonce: true, route: path })

    // SSR (and the hydration render) cannot portal; the URL overlay is adopted
    // only after useHydrated() flips true.
    const rawHtml = await response!.text()
    expect(rawHtml).not.toContain('data-testid="brochure-fullscreen"')

    await waitForHydration(page)
    await expect(page.getByTestId('brochure-fullscreen')).toBeVisible()
    await expect(page.getByTestId('brochure-zoom-popup')).toBeVisible()
    await expect(page.getByTestId('brochure-zoom-selected-product-panel')).toContainText(
      'Sania Minyak Goreng Pouch'
    )
    const hydratedUrl = new URL(page.url())
    expect(hydratedUrl.searchParams.get('view')).toBe('brochure')
    expect(hydratedUrl.searchParams.get('bbox')).toBe('0.08,0.25,0.92,0.57')
    expect(hydratedUrl.searchParams.get('fullscreen')).toBe('1')
    expect(hydratedUrl.searchParams.get('popup')).toBe('1')
    await expect(page.getByTestId('campaign-brochure-pager-page')).toHaveText('1/2')
    expectNoBrowserErrors(errors, path)
  })
})

const NAV_TAB_KEYS = [
  'nav.tabs.home',
  'nav.tabs.promos',
  'nav.tabs.catalog',
  'nav.tabs.shop',
  'nav.tabs.profile',
] as const

function notFoundCopy(locale: E2ELocale) {
  return {
    title: copy(locale, 'pageTitles.notFound'),
    heading: copy(locale, 'common.notFoundTitle'),
    body: copy(locale, 'common.notFoundBody'),
    backHome: copy(locale, 'common.backHome'),
    tabs: NAV_TAB_KEYS.map((key) => copy(locale, key)),
  }
}

const UNKNOWN_ROUTE_COPY: Record<E2ELocale, ReturnType<typeof notFoundCopy>> = {
  id: notFoundCopy('id'),
  en: notFoundCopy('en'),
}

const UNKNOWN_ROUTE_CASES = [
  { path: '/zzzz', activeTab: null },
  { path: '/foo/bar', activeTab: null },
  { path: '/promos/foo', activeTab: { index: 1, href: '/promos' } },
  { path: '/products/foo/bar', activeTab: { index: 1, href: '/promos' } },
  { path: '/watchlist/extra', activeTab: { index: 3, href: '/shopping' } },
  { path: '/login', activeTab: null },
] as const

const TRAILING_SLASH_PATHS = ['/promos/', '/profile/', '/campaigns/', '/zzzz/'] as const

function rawNavHtml(html: string): string {
  return /<nav\b[\s\S]*?<\/nav>/i.exec(html)?.[0] ?? ''
}

function expectRawNav(
  html: string,
  locale: 'id' | 'en',
  activeTab: { index: number; href: string } | null,
  label: string
): void {
  const navHtml = rawNavHtml(html)
  expect(navHtml, label).not.toBe('')
  expect(navHtml.match(/<a\b/g) ?? [], label).toHaveLength(5)
  const activeTags = [...navHtml.matchAll(/<a\b[^>]*aria-current="page"[^>]*>/g)].map(
    (match) => match[0]
  )
  if (activeTab === null) {
    expect(activeTags, label).toHaveLength(0)
    return
  }
  expect(activeTags, label).toHaveLength(1)
  expect(activeTags[0], label).toContain(`href="${activeTab.href}"`)
  expect(activeTags[0], label).toContain(
    `aria-label="${UNKNOWN_ROUTE_COPY[locale].tabs[activeTab.index]}"`
  )
}

// QA-F1 (#1292, #1129): a direct SSR load rendered the tabs with server-side
// useId() DOM ids, while the hydrated client component compared the keydown
// against its own client useId() values in `tabs[].id`, so the lookup returned
// -1 and Arrow/Home/End were no-ops. These tests navigate directly to the
// campaign route on the SSR server in a fresh context (never via SPA
// navigation from /campaigns) and assert the APG tab keyboard model works
// after hydration at the QA widths and locales.
const DIRECT_SSR_TAB_COPY: Record<E2ELocale, { products: RegExp; brochure: RegExp }> = {
  id: {
    products: /^Produk(?: \(\d+\))?$/,
    brochure: /^Brosur(?: \(\d+\))?$/,
  },
  en: {
    products: /^Products(?: \(\d+\))?$/,
    brochure: /^Brochure(?: \(\d+\))?$/,
  },
}

async function pressTabKeyAndExpectDefaultPrevented(
  page: Page,
  key: 'ArrowRight' | 'ArrowLeft' | 'Home' | 'End'
): Promise<void> {
  await page.evaluate(() => {
    const holder = window as Window & { __lastTabKeyDefaultPrevented?: boolean }
    holder.__lastTabKeyDefaultPrevented = undefined
    const record = (event: KeyboardEvent) => {
      holder.__lastTabKeyDefaultPrevented = event.defaultPrevented
      document.removeEventListener('keydown', record)
    }
    // Bubble phase on document runs after React's root-delegated handler, so
    // the flag reflects whether the tab keydown called preventDefault().
    document.addEventListener('keydown', record)
  })
  await page.keyboard.press(key)
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { __lastTabKeyDefaultPrevented?: boolean })
            .__lastTabKeyDefaultPrevented
      )
    )
    .toBe(true)
}

test.describe('direct SSR campaign tabs keyboard regression (QA-F1 #1129)', () => {
  test.use({ serviceWorkers: 'block' })

  for (const locale of E2E_LOCALES) {
    for (const width of [360, 390, 1440] as const) {
      test(`direct SSR campaign load activates tabs with Arrow/Home/End at ${width}px (${locale})`, async ({
        page,
      }) => {
        const errors = monitorPage(page)
        const label = `direct SSR campaign ${width}px (${locale})`
        const labels = DIRECT_SSR_TAB_COPY[locale]
        await page.setViewportSize({ width, height: width >= 1440 ? 900 : 844 })

        const search = locale === 'en' ? '?lang=en' : ''
        const url = `${baseUrl}/campaigns/${SSR_CSP_CAMPAIGN_ID}${search}`
        const response = await page.goto(url, { waitUntil: 'domcontentloaded' })
        expect(response?.status(), label).toBe(200)
        const rawHtml = await response!.text()
        expect(rawHtml, label).toMatch(/role="tab"/)

        await waitForHydration(page)

        // Owner refinement 2027-01-02: the brochure flip view is the default
        // and the first tab; the product list is one ArrowRight away via
        // ?view=products.
        const productsTab = page.getByRole('tab', { name: labels.products })
        const brochureTab = page.getByRole('tab', { name: labels.brochure })
        await expect(page.getByRole('tab'), label).toHaveCount(2)
        await expect(brochureTab, label).toHaveAttribute('aria-selected', 'true')
        await expect(brochureTab, label).toHaveAttribute('tabindex', '0')
        await expect(productsTab, label).toHaveAttribute('tabindex', '-1')
        await expect(page.getByRole('tabpanel', { name: labels.brochure }), label).toBeVisible()
        await expect(page, label).not.toHaveURL(/[?&]view=/)

        await productsTab.focus()
        await expect(productsTab, label).toBeFocused()
        // ArrowRight wraps from the last tab to the first.
        await pressTabKeyAndExpectDefaultPrevented(page, 'ArrowRight')
        await expect(brochureTab, label).toBeFocused()
        await expect(brochureTab, label).toHaveAttribute('aria-selected', 'true')
        await expect(brochureTab, label).toHaveAttribute('tabindex', '0')
        await expect(productsTab, label).toHaveAttribute('tabindex', '-1')
        await expect(page, label).not.toHaveURL(/[?&]view=/)
        await expect(page.getByRole('tabpanel', { name: labels.brochure }), label).toBeVisible()

        await brochureTab.focus()
        await pressTabKeyAndExpectDefaultPrevented(page, 'ArrowRight')
        await expect(productsTab, label).toBeFocused()
        await expect(productsTab, label).toHaveAttribute('aria-selected', 'true')
        await expect(page, label).toHaveURL(/[?&]view=products(?:&|$)/)
        await expect(page.getByRole('tabpanel', { name: labels.products }), label).toBeVisible()

        // Home jumps to the first tab, End to the last.
        await pressTabKeyAndExpectDefaultPrevented(page, 'Home')
        await expect(brochureTab, label).toBeFocused()
        await expect(brochureTab, label).toHaveAttribute('aria-selected', 'true')
        await expect(page, label).not.toHaveURL(/[?&]view=/)
        await expect(page.getByRole('tabpanel', { name: labels.brochure }), label).toBeVisible()

        await pressTabKeyAndExpectDefaultPrevented(page, 'End')
        await expect(productsTab, label).toBeFocused()
        await expect(productsTab, label).toHaveAttribute('aria-selected', 'true')
        await expect(page, label).toHaveURL(/[?&]view=products(?:&|$)/)

        // ArrowRight wraps from the last tab to the first; ArrowLeft wraps back
        // and steps to the previous tab.
        await pressTabKeyAndExpectDefaultPrevented(page, 'ArrowRight')
        await expect(brochureTab, label).toBeFocused()
        await expect(brochureTab, label).toHaveAttribute('aria-selected', 'true')

        await pressTabKeyAndExpectDefaultPrevented(page, 'ArrowLeft')
        await expect(productsTab, label).toBeFocused()
        await expect(productsTab, label).toHaveAttribute('aria-selected', 'true')
        await expect(page, label).toHaveURL(/[?&]view=products(?:&|$)/)

        await pressTabKeyAndExpectDefaultPrevented(page, 'ArrowLeft')
        await expect(brochureTab, label).toBeFocused()
        await expect(brochureTab, label).toHaveAttribute('aria-selected', 'true')
        await expect(page, label).not.toHaveURL(/[?&]view=/)
        await expect(page.getByRole('tabpanel', { name: labels.brochure }), label).toBeVisible()

        expectNoBrowserErrors(errors, label)
      })
    }
  }
})

test.describe('unknown-route 404 pages (#1122)', () => {
  for (const locale of E2E_LOCALES) {
    for (const route of UNKNOWN_ROUTE_CASES) {
      const expected = UNKNOWN_ROUTE_COPY[locale]
      const label = `${route.path} (${locale})`

      test(`${label} serves a localized SSR 404 and hydrates cleanly`, async ({ page }) => {
        const errors = monitorExpectedDocument404(page, route.path)
        const search = locale === 'en' ? '?lang=en' : ''
        const response = await page.goto(`${baseUrl}${route.path}${search}`, {
          waitUntil: 'domcontentloaded',
        })
        expect(response?.status(), label).toBe(404)
        const headers = await response!.allHeaders()
        expect(headers['content-type'] ?? '', label).toMatch(/text\/html;\s*charset=utf-8/i)
        expect(headers['cache-control'], label).toBe('no-store')
        expect(headers['set-cookie'], label).toBeUndefined()
        const nonce = await expectStrictProductionCsp(response!, {
          expectNonce: true,
          route: label,
        })
        const rawHtml = await response!.text()
        const inlineNonces = executableInlineScriptNonces(rawHtml)
        expect(
          inlineNonces.every((scriptNonce) => scriptNonce === nonce),
          `${label} inline script nonces: ${inlineNonces.join(', ')}`
        ).toBe(true)
        expect(rawHtml, label).toContain(`<html lang="${locale}">`)
        expect(rawHtml, label).toContain(`<title>${expected.title}</title>`)
        expect(rawHtml, label).not.toContain('id="S:0"')
        expect(rawHtml, label).not.toContain('<template id="B:0">')
        expectRawNav(rawHtml, locale, route.activeTab, label)
        const serverMainText = rawMainText(rawHtml)
        expect(serverMainText, label).toContain(expected.heading)
        expect(serverMainText, label).toContain(expected.body)
        expect(serverMainText, label).toContain(expected.backHome)

        const atDcl = await snapshotDom(page)
        expect(atDcl.hiddenSuspenseContents, label).toBe(0)
        expect(atDcl.pendingTemplates, label).toBe(0)
        expect(atDcl.h1s, label).toHaveLength(1)
        expect(atDcl.h1s[0]?.hidden, label).toBe(false)
        expect(atDcl.mainH1, label).toBe(expected.heading)
        expect(atDcl.navTabCount, label).toBe(5)
        expect(atDcl.activeNavTab, label).toBe(
          route.activeTab === null ? null : expected.tabs[route.activeTab.index]
        )

        await waitForHydration(page)
        const after = await snapshotDom(page)
        expect(after.hiddenSuspenseContents, label).toBe(0)
        expect(after.pendingTemplates, label).toBe(0)
        expect(after.h1s, label).toHaveLength(1)
        expect(after.h1s[0]?.hidden, label).toBe(false)
        expect(after.mainH1, label).toBe(expected.heading)
        expect(after.navTabCount, label).toBe(5)
        expect(after.activeNavTab, label).toBe(
          route.activeTab === null ? null : expected.tabs[route.activeTab.index]
        )

        const backHome = page.locator('main a', { hasText: expected.backHome })
        await expect(backHome, label).toHaveAttribute('href', locale === 'en' ? '/?lang=en' : '/')
        await backHome.click()
        await page.waitForURL(
          (url) =>
            url.pathname === '/' && (locale === 'id' || url.searchParams.get('lang') === 'en')
        )
        await waitForHydration(page)
        await expect
          .poll(async () => (await snapshotDom(page)).mainH1)
          .toMatch(locale === 'en' ? /\b\d+ promos\b/ : /\b\d+ promo\b/)
        expectNoBrowserErrors(errors, label)
      })
    }
  }

  test('reserved API, asset, probe and fixture account responses stay unchanged (#1122)', async ({
    request,
  }) => {
    for (const path of ['/api/v1/does-not-exist', '/api/does-not-exist']) {
      const api = await request.get(`${baseUrl}${path}`)
      expect(api.status(), path).toBe(404)
      expect(api.headers()['content-type'] ?? '', path).toContain('application/json')
      expect(api.headers()['cache-control'], path).toBe('no-store')
      expect(await api.json(), path).toEqual({ error: 'not_found' })
      await expectStrictProductionCsp(api, { expectNonce: false, route: path })
    }

    const asset = await request.get(`${baseUrl}/assets/missing-abc123.js`)
    expect(asset.status()).toBe(404)
    expect(asset.headers()['content-type'] ?? '').toContain('text/plain')
    expect(asset.headers()['cache-control']).toBe('no-store')
    expect(await asset.text()).toBe('Not Found')

    const health = await request.get(`${baseUrl}/healthz`)
    expect(health.status()).toBe(200)

    const account = await request.get(`${baseUrl}/account/does-not-exist`)
    expect(account.status()).toBe(401)
    expect(account.headers()['content-type'] ?? '').toContain('application/json')
    expect(await account.json()).toEqual({ error: 'unauthorized', message: 'Not authenticated' })
  })

  for (const locale of E2E_LOCALES) {
    for (const path of TRAILING_SLASH_PATHS) {
      const expected = UNKNOWN_ROUTE_COPY[locale]
      const label = `${path} (${locale})`

      test(`${label} keeps the trailing-slash 404 policy with the localized CSR shell`, async ({
        page,
      }) => {
        const errors = monitorExpectedDocument404(page, path)
        const search = locale === 'en' ? '?lang=en' : ''
        const response = await page.goto(`${baseUrl}${path}${search}`, {
          waitUntil: 'domcontentloaded',
        })
        expect(response?.status(), label).toBe(404)
        const headers = await response!.allHeaders()
        expect(headers['content-type'] ?? '', label).toMatch(/text\/html;\s*charset=utf-8/i)
        expect(headers['cache-control'], label).toBe('no-store')
        expect(headers['set-cookie'], label).toBeUndefined()
        await expectStrictProductionCsp(response!, { expectNonce: false, route: label })
        const rawHtml = await response!.text()
        expect(rawHtml, label).toContain(`<html lang="${locale}">`)
        expect(rawHtml, label).toContain('<div id="root"></div>')
        expect(executableInlineScriptNonces(rawHtml), label).toEqual([])
        // The trailing-slash CSR shell intentionally carries no SSR RootNotFound
        // markup; the client router resolves the matched route or renders 404.
        expect(rawHtml, label).not.toContain(expected.heading)

        await waitForHydration(page)
        const after = await snapshotDom(page)
        expect(after.hiddenSuspenseContents, label).toBe(0)
        expect(after.pendingTemplates, label).toBe(0)
        if (path === '/zzzz/') {
          expect(after.h1s, label).toHaveLength(1)
          expect(after.mainH1, label).toBe(expected.heading)
        } else {
          expect(after.mainH1.length, label).toBeGreaterThan(0)
          expect(after.mainH1, label).not.toBe(expected.heading)
        }
        expectNoBrowserErrors(errors, label)
      })
    }
  }
})

function detailNotFoundCopy(locale: E2ELocale) {
  return {
    product: {
      title: copy(locale, 'pageTitles.productNotFound'),
      heading: copy(locale, 'product.notFoundTitle'),
      body: copy(locale, 'product.notFoundBody'),
      backHome: copy(locale, 'common.backHome'),
    },
    campaign: {
      title: copy(locale, 'pageTitles.campaignNotFound'),
      heading: copy(locale, 'campaigns.notFoundTitle'),
      body: copy(locale, 'campaigns.notFoundBody'),
      backHome: copy(locale, 'common.backHome'),
    },
    pasar: {
      title: copy(locale, 'pageTitles.pasarNotFound'),
      heading: copy(locale, 'pasar.detail.notFoundTitle'),
      body: copy(locale, 'pasar.detail.notFoundBody'),
      backHome: copy(locale, 'common.backHome'),
    },
  }
}

const DETAIL_NOT_FOUND_COPY: Record<E2ELocale, ReturnType<typeof detailNotFoundCopy>> = {
  id: detailNotFoundCopy('id'),
  en: detailNotFoundCopy('en'),
}

const DETAIL_NOT_FOUND_CASES = [
  { kind: 'product', path: '/products/not-a-uuid' },
  { kind: 'product', path: '/products/11111111-1111-1111-1111-111111111111' },
  { kind: 'campaign', path: '/campaigns/not-a-uuid' },
  { kind: 'campaign', path: '/campaigns/11111111-1111-1111-1111-111111111111' },
  { kind: 'product', path: '/products/01a2ffff-ffff-7fff-bfff-ffffffffffff' },
  { kind: 'campaign', path: '/campaigns/01a2ffff-ffff-7fff-bfff-ffffffffffff' },
  { kind: 'pasar', path: '/pasar/BAD_SLUG!' },
  { kind: 'pasar', path: '/pasar/komoditas-tidak-ada' },
] as const

test.describe('malformed and missing detail IDs render localized 404s and hydrate cleanly (#1124)', () => {
  for (const locale of E2E_LOCALES) {
    for (const testCase of DETAIL_NOT_FOUND_CASES) {
      const expected = DETAIL_NOT_FOUND_COPY[locale][testCase.kind]
      const label = `${testCase.path} (${locale})`

      test(`${label} serves a localized SSR 404 with zero hydration errors`, async ({ page }) => {
        const errors = monitorExpectedDocument404(page, testCase.path)
        const search = locale === 'en' ? '?lang=en' : ''
        const response = await page.goto(`${baseUrl}${testCase.path}${search}`, {
          waitUntil: 'domcontentloaded',
        })
        expect(response?.status(), label).toBe(404)
        const headers = await response!.allHeaders()
        expect(headers['content-type'] ?? '', label).toMatch(/text\/html;\s*charset=utf-8/i)
        expect(headers['cache-control'], label).toBe('no-store')
        expect(headers['set-cookie'], label).toBeUndefined()
        const nonce = await expectStrictProductionCsp(response!, {
          expectNonce: true,
          route: label,
        })
        const rawHtml = await response!.text()
        const inlineNonces = executableInlineScriptNonces(rawHtml)
        expect(
          inlineNonces.every((scriptNonce) => scriptNonce === nonce),
          `${label} inline script nonces: ${inlineNonces.join(', ')}`
        ).toBe(true)
        expect(rawHtml, label).toContain(`<html lang="${locale}">`)
        expect(rawHtml, label).toContain(`<title>${expected.title}</title>`)
        expect(rawHtml, label).not.toContain('id="S:0"')
        expect(rawHtml, label).not.toContain('<template id="B:0">')
        const serverMainText = rawMainText(rawHtml)
        expect(serverMainText, label).toContain(expected.heading)
        expect(serverMainText, label).toContain(expected.body)
        expect(serverMainText, label).toContain(expected.backHome)
        expect(serverMainText, label).not.toContain(copy(locale, 'states.error5xx.title'))
        expect(serverMainText, label).not.toContain('01a2ffff-ffff-7fff-bfff-ffffffffffff')
        expect(serverMainText, label).not.toContain('11111111-1111-1111-1111-111111111111')
        expect(serverMainText, label).not.toContain('not-a-uuid')

        const atDcl = await snapshotDom(page)
        expect(atDcl.hiddenSuspenseContents, label).toBe(0)
        expect(atDcl.pendingTemplates, label).toBe(0)
        expect(atDcl.h1s, label).toHaveLength(1)
        expect(atDcl.h1s[0]?.hidden, label).toBe(false)
        expect(atDcl.mainH1, label).toBe(expected.heading)

        await waitForHydration(page)
        const after = await snapshotDom(page)
        expect(after.hiddenSuspenseContents, label).toBe(0)
        expect(after.pendingTemplates, label).toBe(0)
        expect(after.h1s, label).toHaveLength(1)
        expect(after.h1s[0]?.hidden, label).toBe(false)
        expect(after.mainH1, label).toBe(expected.heading)
        expect(await page.title(), label).toBe(expected.title)
        expectNoBrowserErrors(errors, label)
      })
    }
  }
})

const STATIC_ROUTES = [
  {
    path: '/promos',
    heading: copy('id', 'promos.title'),
    title: copy('id', 'pageTitles.promos'),
  },
  {
    path: '/privacy',
    heading: copy('id', 'privacy.title'),
    title: copy('id', 'pageTitles.privacy'),
  },
  {
    path: '/credits',
    heading: copy('id', 'credits.title'),
    title: copy('id', 'pageTitles.credits'),
  },
] as const

test.describe('static, CSR and API responses keep the nonce-less static CSP (#1116)', () => {
  for (const route of STATIC_ROUTES) {
    test(`${route.path} stays static and hydrates without CSP or React errors`, async ({
      page,
    }) => {
      const errors = monitorPage(page)
      const response = await page.goto(`${baseUrl}${route.path}`, {
        waitUntil: 'domcontentloaded',
      })
      expect(response?.status()).toBe(200)
      await expectStrictProductionCsp(response!, { expectNonce: false, route: route.path })
      const rawHtml = await response!.text()
      expect(executableInlineScriptNonces(rawHtml), route.path).toEqual([])
      expect(rawHtml, route.path).not.toContain('nonce=')
      expect(rawHtml, route.path).toContain(
        `<title>${route.title.replaceAll('&', '&amp;')}</title>`
      )

      const atDcl = await snapshotDom(page)
      expect(atDcl.hiddenSuspenseContents, route.path).toBe(0)
      expect(atDcl.pendingTemplates, route.path).toBe(0)
      expect(atDcl.h1s, route.path).toHaveLength(1)
      expect(atDcl.mainH1, route.path).toBe(route.heading)
      expect(atDcl.mainTextLength, route.path).toBeGreaterThan(100)

      await waitForHydration(page)
      const after = await snapshotDom(page)
      expect(after.mainH1, route.path).toBe(route.heading)
      expect(after.hiddenSuspenseContents, route.path).toBe(0)
      expect(await page.title(), route.path).toBe(route.title)
      expectNoBrowserErrors(errors, route.path)
    })
  }

  test('CSR shell (/watchlist) keeps the static CSP and hydrates cleanly', async ({ page }) => {
    const errors = monitorPage(page)
    const response = await page.goto(`${baseUrl}/watchlist`, { waitUntil: 'domcontentloaded' })
    expect(response?.status()).toBe(200)
    await expectStrictProductionCsp(response!, { expectNonce: false, route: '/watchlist' })
    const rawHtml = await response!.text()
    expect(executableInlineScriptNonces(rawHtml)).toEqual([])
    expect(rawHtml).not.toContain('nonce=')
    const watchlistTitle = copy('id', 'pageTitles.watchlist')
    expect(rawHtml).toContain(`<title>${watchlistTitle.replaceAll('&', '&amp;')}</title>`)

    await waitForHydration(page)
    const after = await snapshotDom(page)
    expect(after.mainH1).toBe(copy('id', 'watchlist.title'))
    expect(after.h1s).toHaveLength(1)
    expect(after.hiddenSuspenseContents).toBe(0)
    expect(await page.title()).toBe(watchlistTitle)
    expectNoBrowserErrors(errors, '/watchlist')
  })

  for (const locale of E2E_LOCALES) {
    for (const detail of [
      {
        path: `/products/${SSR_CSP_PRODUCT_ID}`,
        id: SSR_CSP_PRODUCT_ID,
        name: 'Minyak Goreng Pouch',
      },
      {
        path: `/campaigns/${SSR_CSP_CAMPAIGN_ID}`,
        id: SSR_CSP_CAMPAIGN_ID,
        name: 'Katalog Mingguan Superindo',
      },
    ] as const) {
      const title = copy(locale, 'pageTitles.withName', { name: detail.name })
      // Each detail case gets a fresh context so the previously registered PWA
      // service worker cannot answer the navigation from the CSR shell fallback
      // before the first SSR document is observed.
      test(`SSR detail page ${detail.path} (${locale}) carries the loaded name in <title> and keeps it after hydration (#1134)`, async ({
        page,
      }) => {
        const errors = monitorPage(page)
        const label = `${detail.path} (${locale})`
        const search = locale === 'en' ? '?lang=en' : ''
        const response = await page.goto(`${baseUrl}${detail.path}${search}`, {
          waitUntil: 'domcontentloaded',
        })
        expect(response?.status(), label).toBe(200)
        const rawHtml = await response!.text()
        expect(rawHtml, label).toContain(`<title>${title.replaceAll('&', '&amp;')}</title>`)
        expect(rawHtml, label).not.toContain(`<title>${detail.id}`)

        await waitForHydration(page)
        expect(await page.title(), label).toBe(title)
        expect(await page.title(), label).not.toContain(detail.id)
        expectNoBrowserErrors(errors, label)
      })
    }
  }

  test('JSON API responses carry the static CSP with no nonce', async ({ request }) => {
    const response = await request.get(`${baseUrl}/api/v1/meta`)
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toContain('application/json')
    await expectStrictProductionCsp(response, { expectNonce: false, route: '/api/v1/meta' })
  })
})
