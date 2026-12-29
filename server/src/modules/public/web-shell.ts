import { existsSync, readFileSync } from 'node:fs'
import type { Context } from 'hono'
import * as v from 'valibot'
import { markSessionHintPrivate } from '../../platform/http'

const localeSchema = v.optional(v.picklist(['id', 'en']), 'id')

export function parseLocaleQuery(c: Context): { ok: true; locale: 'id' | 'en' } | { ok: false } {
  const langParsed = v.safeParse(localeSchema, c.req.query('lang'))
  if (!langParsed.success) {
    return { ok: false }
  }
  return { ok: true, locale: langParsed.output }
}

// Namespaces owned by API, auth, probe, well-known and static surfaces. A
// boundary check keeps a web path such as `/apiary` out of the reserved set
// while `/api` and `/api/...` fall through to their existing handlers (#1122).
// Callers pass Hono's decoded request path so percent-encoded prefixes route
// and classify the same way.
const RESERVED_NON_WEB_PREFIXES = [
  '/api',
  '/internal',
  '/account',
  '/healthz',
  '/readyz',
  '/.well-known',
  '/assets',
] as const

export function isReservedNonWebPath(pathname: string): boolean {
  return RESERVED_NON_WEB_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  )
}

/**
 * CSR app shell — no-store; never read cookies for SSR. /index.html is the
 * build artifact the generated Workbox manifest precaches for every
 * navigation fallback; a 404 there fails install() just like the prerender
 * aliases above. The client reads <html lang> at startup, so the shell is
 * localized per request to carry ?lang=en into the first client render.
 *
 * The 200 shell is a private surface and lets the legacy session-hint bridge
 * re-plant the presence cookie on the response (#1048, #1150). The 404 shell
 * (trailing-slash unknown paths, #1122) stays plain `no-store` with no cookie.
 */
export function createCsrShellResponder({ csrShellPath }: { csrShellPath: string }) {
  return (c: Context, opts: { status?: 200 | 404 } = {}): Response => {
    const status = opts.status ?? 200
    const markPrivate = status === 200
    const localeParsed = parseLocaleQuery(c)
    if (!localeParsed.ok) {
      return c.text('Bad Request', 400, { 'cache-control': 'no-store' })
    }
    if (!existsSync(csrShellPath)) {
      return c.text('Not Found', 404, { 'cache-control': 'no-store' })
    }
    const html = readFileSync(csrShellPath, 'utf8').replace(
      /<html\s+lang="[^"]*"/i,
      `<html lang="${localeParsed.locale}"`
    )
    if (markPrivate) {
      // The CSR shell is a private surface: allow the legacy session-hint
      // bridge to re-plant the presence cookie on this response (#1048, #1150).
      markSessionHintPrivate(c)
    }
    return new Response(html, {
      status,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': markPrivate ? 'private, no-store' : 'no-store',
      },
    })
  }
}
