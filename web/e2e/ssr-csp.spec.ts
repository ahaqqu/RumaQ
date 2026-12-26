import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { resolve } from 'node:path'
import { expect, test, type APIResponse, type Page, type Response } from '@playwright/test'
import {
  SSR_CSP_CAMPAIGN_ID,
  SSR_CSP_PRODUCT_ID,
  SSR_CSP_STREAMING_CAMPAIGN_ID,
} from './ssr-csp-fixtures'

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

function monitorPage(page: Page): BrowserErrors {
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
    errors.consoleErrors.push(text)
  })
  page.on('response', (response) => {
    if (response.status() >= 400) {
      errors.httpErrors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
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
    return {
      mainTextLength: (main?.textContent ?? '').trim().length,
      mainH1: (main?.querySelector('h1')?.textContent ?? '').trim(),
      h1s,
      hiddenSuspenseContents: document.querySelectorAll('div[hidden][id^="S:"]').length,
      pendingTemplates: document.querySelectorAll('template[id^="B:"]').length,
      activeTab: activeTab?.textContent?.trim() ?? null,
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

const SSR_ROUTES = [
  {
    name: '/ (id)',
    path: '/',
    heading: /promo terverifikasi/,
    minMainTextLength: 200,
  },
  {
    name: '/?date=… (id)',
    path: '/?date=2026-12-26',
    heading: /promo terverifikasi/,
    minMainTextLength: 200,
  },
  {
    name: '/?lang=en',
    path: '/?lang=en',
    heading: /verified promos/,
    minMainTextLength: 200,
  },
  {
    name: '/campaigns',
    path: '/campaigns',
    heading: /Kampanye & Brosur/,
    minMainTextLength: 200,
  },
  {
    name: '/campaigns/:id',
    path: `/campaigns/${SSR_CSP_CAMPAIGN_ID}`,
    heading: /Katalog Mingguan Superindo/,
    minMainTextLength: 400,
  },
  {
    name: '/campaigns/:id?view=brochure&page=2',
    path: `/campaigns/${SSR_CSP_CAMPAIGN_ID}?view=brochure&page=2`,
    heading: /Katalog Mingguan Superindo/,
    minMainTextLength: 400,
    activeTab: /Brosur asli/,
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
    const path = `/campaigns/${SSR_CSP_STREAMING_CAMPAIGN_ID}`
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
})

const STATIC_ROUTES = [
  { path: '/promos', heading: /Cari & Filter Promo/ },
  { path: '/privacy', heading: /Kebijakan Privasi & Transparansi Data/ },
  { path: '/credits', heading: /Kredit & Atribusi/ },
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

      const atDcl = await snapshotDom(page)
      expect(atDcl.hiddenSuspenseContents, route.path).toBe(0)
      expect(atDcl.pendingTemplates, route.path).toBe(0)
      expect(atDcl.h1s, route.path).toHaveLength(1)
      expect(atDcl.mainH1, route.path).toMatch(route.heading)
      expect(atDcl.mainTextLength, route.path).toBeGreaterThan(100)

      await waitForHydration(page)
      const after = await snapshotDom(page)
      expect(after.mainH1, route.path).toMatch(route.heading)
      expect(after.hiddenSuspenseContents, route.path).toBe(0)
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

    await waitForHydration(page)
    const after = await snapshotDom(page)
    expect(after.mainH1).toBe('Favorit & Pantauan')
    expect(after.h1s).toHaveLength(1)
    expect(after.hiddenSuspenseContents).toBe(0)
    expectNoBrowserErrors(errors, '/watchlist')
  })

  test('JSON API responses carry the static CSP with no nonce', async ({ request }) => {
    const response = await request.get(`${baseUrl}/api/v1/meta`)
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toContain('application/json')
    await expectStrictProductionCsp(response, { expectNonce: false, route: '/api/v1/meta' })
  })
})
