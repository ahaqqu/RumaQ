import { Hono } from 'hono'

// R7 adds the ingest routes; the bearer scheme lives on the document (Step 8).
export function internalRoutes(): Hono {
  return new Hono()
}
