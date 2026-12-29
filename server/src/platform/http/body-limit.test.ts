import { describe, expect, it } from 'bun:test'
import { Hono } from 'hono'
import {
  INTERNAL_MAX_REQUEST_BODY_BYTES,
  JSON_MAX_REQUEST_BODY_BYTES,
  PUBLIC_MAX_REQUEST_BODY_BYTES,
  jsonBodyLimit,
} from './body-limit'

function limitedApp(maxSize?: number): Hono {
  const app = new Hono()
  app.use('/json', jsonBodyLimit(maxSize))
  app.post('/json', async (c) => {
    const body = (await c.req.json()) as { value: string }
    return c.json({ length: body.value.length })
  })
  app.get('/json', (c) => c.json({ ok: true }))
  return app
}

function jsonBodyOfByteLength(byteLength: number): string {
  const prefix = '{"value":"'
  const suffix = '"}'
  return `${prefix}${'a'.repeat(byteLength - prefix.length - suffix.length)}${suffix}`
}

describe('request body limit constants', () => {
  it('matches the proxy ceiling, the internal listener cap and the 64 KiB JSON cap', () => {
    expect(PUBLIC_MAX_REQUEST_BODY_BYTES).toBe(6 * 1024 * 1024)
    expect(INTERNAL_MAX_REQUEST_BODY_BYTES).toBe(64 * 1024 * 1024)
    expect(JSON_MAX_REQUEST_BODY_BYTES).toBe(64 * 1024)
  })
})

describe('jsonBodyLimit', () => {
  it('accepts a 64 KiB JSON body and rejects 64 KiB + 1 with 413 and no-store', async () => {
    const app = limitedApp()
    const atLimit = jsonBodyOfByteLength(JSON_MAX_REQUEST_BODY_BYTES)
    expect(atLimit.length).toBe(JSON_MAX_REQUEST_BODY_BYTES)
    const accepted = await app.request('http://rumaq.test/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: atLimit,
    })
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ length: JSON_MAX_REQUEST_BODY_BYTES - 12 })

    const overLimit = jsonBodyOfByteLength(JSON_MAX_REQUEST_BODY_BYTES + 1)
    const rejected = await app.request('http://rumaq.test/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: overLimit,
    })
    expect(rejected.status).toBe(413)
    expect(rejected.headers.get('cache-control')).toBe('no-store')
    expect(await rejected.json()).toEqual({ error: 'payload_too_large' })
  })

  it('honours a custom maxSize and rejects on the declared Content-Length', async () => {
    const app = limitedApp(1_024)
    const accepted = await app.request('http://rumaq.test/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: jsonBodyOfByteLength(1_024),
    })
    expect(accepted.status).toBe(200)

    const rejected = await app.request('http://rumaq.test/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '2048' },
      body: jsonBodyOfByteLength(2_048),
    })
    expect(rejected.status).toBe(413)
    expect(rejected.headers.get('cache-control')).toBe('no-store')
    expect(await rejected.json()).toEqual({ error: 'payload_too_large' })
  })

  it('counts a streamed body without Content-Length and still rejects over the cap', async () => {
    const app = limitedApp(1_024)
    const payload = new TextEncoder().encode(jsonBodyOfByteLength(2_048))
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(payload)
        controller.close()
      },
    })
    const request = new Request('http://rumaq.test/json', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit)
    expect(request.headers.has('content-length')).toBe(false)
    const rejected = await app.fetch(request)
    expect(rejected.status).toBe(413)
    expect(rejected.headers.get('cache-control')).toBe('no-store')
    expect(await rejected.json()).toEqual({ error: 'payload_too_large' })
  })

  it('leaves GET requests untouched', async () => {
    const response = await limitedApp(1_024).request('http://rumaq.test/json')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
  })
})
