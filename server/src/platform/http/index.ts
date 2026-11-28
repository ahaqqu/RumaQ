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
  { port }: { port: number; log: Logger }
): { port: number; url: string; stop: () => Promise<void> } {
  let inFlight = 0
  let drained: (() => void) | undefined
  const drainedPromise = new Promise<void>((resolve) => {
    drained = resolve
  })
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    fetch: (request) => {
      inFlight += 1
      return Promise.resolve(app.fetch(request)).finally(() => {
        inFlight -= 1
        if (inFlight === 0) {
          drained?.()
        }
      })
    },
  })
  const boundPort = server.port ?? 0
  return {
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    stop: async () => {
      if (inFlight > 0) {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            drainedPromise,
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 10_000)
            }),
          ])
        } finally {
          if (timer !== undefined) {
            clearTimeout(timer)
          }
        }
      }
      await server.stop()
    },
  }
}
