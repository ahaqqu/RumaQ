import { describe, expect, test } from 'bun:test'
import {
  SESSION_COOKIE,
  SESSION_HINT_COOKIE,
  sessionHintCookie,
} from '../../modules/account/helpers'
import type { ProviderPort } from '../../platform/auth'
import { noopLogger } from '../../platform/log'
import { buildWebApiApp } from './app'

const ORIGIN = 'http://rumaq.test'

const stubProvider: ProviderPort = {
  authorizationUrl: () => 'https://issuer.example.invalid/auth',
  exchangeCode: async () => {
    throw new Error('not exercised in web-api app middleware tests')
  },
}

function makeApp(redirectUri = `${ORIGIN}/account/callback`) {
  return buildWebApiApp({
    log: noopLogger,
    ready: async () => ({
      ok: true,
      checks: {
        database: true,
        privileges: true,
        migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
      },
    }),
    sql: undefined as unknown as Parameters<typeof buildWebApiApp>[0]['sql'],
    provider: stubProvider,
    redirectUri,
  })
}

describe('web-api legacy session hint re-plant (#1048 B1)', () => {
  test('request with the session cookie and no hint re-plants the hint cookie', async () => {
    const res = await makeApp().request(`${ORIGIN}/healthz`, {
      headers: { cookie: `${SESSION_COOKIE}=legacy-session-token` },
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
    expect(res.headers.getSetCookie()).toEqual([sessionHintCookie(false)])
  })

  test('request with both the session cookie and the hint adds no hint cookie', async () => {
    const res = await makeApp().request(`${ORIGIN}/healthz`, {
      headers: { cookie: `${SESSION_COOKIE}=legacy-session-token; ${SESSION_HINT_COOKIE}=1` },
    })

    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie()).toEqual([])
  })

  test('request without the session cookie (guest or hint only) adds no hint cookie', async () => {
    const app = makeApp()
    const guest = await app.request(`${ORIGIN}/healthz`)
    expect(guest.status).toBe(200)
    expect(guest.headers.getSetCookie()).toEqual([])

    const hintOnly = await app.request(`${ORIGIN}/healthz`, {
      headers: { cookie: `${SESSION_HINT_COOKIE}=1` },
    })
    expect(hintOnly.status).toBe(200)
    expect(hintOnly.headers.getSetCookie()).toEqual([])
  })

  test('error responses do not re-plant the hint cookie', async () => {
    const res = await makeApp().request(`${ORIGIN}/does-not-exist`, {
      headers: { cookie: `${SESSION_COOKIE}=legacy-session-token` },
    })

    expect(res.status).toBe(404)
    expect(res.headers.getSetCookie()).toEqual([])
  })

  test('an https redirectUri plants the Secure hint cookie attribute', async () => {
    const res = await makeApp('https://rumaq.test/account/callback').request(`${ORIGIN}/healthz`, {
      headers: { cookie: `${SESSION_COOKIE}=legacy-session-token` },
    })

    expect(res.status).toBe(200)
    expect(res.headers.getSetCookie()).toEqual([sessionHintCookie(true)])
    expect(sessionHintCookie(true)).toContain('Secure')
  })
})
