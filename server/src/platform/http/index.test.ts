import { describe, expect, it } from 'bun:test'
import { createBaseApp, sameOriginMutations } from './index'
import { createLogger } from '../log'

// R5's Origin rule, pure: the base app plus the guard, no PG, no cookie
// work — every request goes through app.request directly.

function guardedApp(): ReturnType<typeof createBaseApp> {
  const log = createLogger({ level: 'error', service: 'http-test' })
  const app = createBaseApp({ log })
  app.use(sameOriginMutations())
  app.post('/mutate', (c) => c.json({ ok: true }))
  app.get('/read', (c) => c.json({ ok: true }))
  return app
}

describe('the same-origin guard on mutations', () => {
  it('a cross-origin mutation is rejected with 403', async () => {
    const response = await guardedApp().request('http://rumaq.test/mutate', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'cross_origin' })
  })

  it('a same-origin mutation passes', async () => {
    const response = await guardedApp().request('http://rumaq.test/mutate', {
      method: 'POST',
      headers: { origin: 'http://rumaq.test' },
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
  })

  it('a JSON mutation with a foreign Origin is rejected', async () => {
    const response = await guardedApp().request('http://rumaq.test/mutate', {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: '{}',
    })
    expect(response.status).toBe(403)
  })

  it('a mutation with no origin evidence is rejected; Sec-Fetch-Site alone passes', async () => {
    const bare = await guardedApp().request('http://rumaq.test/mutate', { method: 'POST' })
    expect(bare.status).toBe(403)
    const fetchSite = await guardedApp().request('http://rumaq.test/mutate', {
      method: 'POST',
      headers: { 'sec-fetch-site': 'same-origin' },
    })
    expect(fetchSite.status).toBe(200)
  })

  it('a GET passes without any Origin header', async () => {
    const response = await guardedApp().request('http://rumaq.test/read')
    expect(response.status).toBe(200)
  })
})
