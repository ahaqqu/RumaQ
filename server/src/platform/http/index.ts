import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import type { Logger } from '../log'

const SAFE_METHOD_RE = /^(GET|HEAD|OPTIONS)$/

// R5's Origin rule (issue #786). Design §8 item 7 names hono/csrf, but
// hono 4.13.22's csrf only inspects form/multipart/text content types
// (dist/middleware/csrf/index.js:98-101) — a JSON mutation with a
// foreign Origin passes it, which fails R5's acceptance — so the rule
// is written here, against every mutation regardless of content type
// (plan-R5, decided reading 13). Same-origin evidence means either
// Sec-Fetch-Site: same-origin, or an Origin header equal to the
// request's own origin. A mutation with no origin evidence is
// rejected: fail closed.
export function sameOriginMutations(): MiddlewareHandler {
  return async (c, next) => {
    if (SAFE_METHOD_RE.test(c.req.method)) return next()
    const origin = c.req.header('origin')
    if (origin === undefined && c.req.header('sec-fetch-site') === 'same-origin') return next()
    if (origin !== undefined && origin === new URL(c.req.url).origin) return next()
    return c.json({ error: 'cross_origin' }, 403)
  }
}

export function createBaseApp({ log }: { log: Logger }): Hono {
  const app = new Hono()
  app.use(secureHeaders())
  app.onError((error, c) => {
    log.error('request failed', { error })
    return c.json({ error: 'internal' }, 500)
  })
  app.notFound((c) => c.json({ error: 'not_found' }, 404))
  return app
}

export function serveHttp(
  app: { fetch: (request: Request) => Response | Promise<Response> },
  { port }: { port: number }
): { port: number; url: string; stop: () => Promise<void> } {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    fetch: (request) => app.fetch(request),
  })
  const boundPort = server.port ?? 0
  return {
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    // Bun's stop() resolves once every connection is closed; it does not
    // cancel in-flight requests (bun-types/serve.d.ts). An earlier local drain
    // duplicated that and could not work: its promise resolved after the first
    // completed request, not when stop() was called.
    stop: () => server.stop(),
  }
}
