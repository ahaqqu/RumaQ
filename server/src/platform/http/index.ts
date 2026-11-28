import { Hono } from 'hono'
import { secureHeaders } from 'hono/secure-headers'
import type { Logger } from '../log'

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
