import type { Context, MiddlewareHandler } from 'hono'
import { bodyLimit } from 'hono/body-limit'

// W5 §1.4 — explicit request-body ceilings. The listener-level caps go to
// Bun.serve through serveHttp (Bun's default is 128 MiB); the route-level
// JSON cap matches the proxy's 64k locations and returns the shared 413 body.

// nginx's largest body ceiling (`client_max_body_size 6m` on /api/admin/).
export const PUBLIC_MAX_REQUEST_BODY_BYTES = 6 * 1024 * 1024
export const INTERNAL_MAX_REQUEST_BODY_BYTES = 64 * 1024 * 1024
export const JSON_MAX_REQUEST_BODY_BYTES = 64 * 1024

export function payloadTooLarge(c: Context): Response {
  c.header('cache-control', 'no-store')
  return c.json({ error: 'payload_too_large' }, 413)
}

export function jsonBodyLimit(maxSize: number = JSON_MAX_REQUEST_BODY_BYTES): MiddlewareHandler {
  return bodyLimit({
    maxSize,
    onError: (c) => payloadTooLarge(c),
  })
}
