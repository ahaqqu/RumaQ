import { afterAll, beforeAll, expect, test } from 'bun:test'
import postgres from 'postgres'
import { buildWebApiApp } from '../../entrypoints/web-api/app'
import {
  createSessionForIdentity,
  resolveSession,
  terminateAllSessionsForUser,
  terminateSession,
} from './index'
import { insertUserWithIdentity } from './repository'
import {
  OIDC_TX_COOKIE,
  SESSION_COOKIE,
  SESSION_HINT_COOKIE,
  clearedOidcTxCookie,
  clearedSessionCookie,
  clearedSessionHintCookie,
  sessionCookie,
  sessionHintCookie,
} from '../../modules/account'
import { createOidcProvider } from '../../platform/auth/oidc'
import { createLogger } from '../../platform/log'
import { serveHttp } from '../../platform/http'
import { withTenant } from '../../platform/db'
import type { ReadinessReport } from '../../platform/db/migrate'
import type { ProviderPort } from '../../platform/auth'
import { newId } from '../../domain'
import {
  FAKE_ISSUER_CLIENT_ID,
  FAKE_ISSUER_EMAIL,
  FAKE_ISSUER_SUBJECT,
  startFakeOidcIssuer,
  type FakeOidcIssuer,
} from '../../../test-support/fake-oidc-issuer'
import { describePg, pgDb } from '../../../test-support/pg'

// The session matrix, lived (the R4b proof style): real sign-ins through
// createSessionForIdentity on the app-role connection, expiry and
// revocation by backdating rows as the migrator, and the route surface
// through the built web-api app. Nothing here goes through a browser: the
// cookie is asserted as a string and sent as a header, so `Secure` is
// never exercised locally (plan-R5, decided reading 11).
const ISSUER = 'https://autq-staging.test'
const i1 = { issuer: ISSUER, subject: 'subject-1', email: 'one@example.test' }
const i2 = { issuer: ISSUER, subject: 'subject-2', email: 'two@example.test' }

let i1UserId = ''

async function pgErrorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return 'ok'
  } catch (error) {
    const code = (error as { code?: string }).code
    return code ?? String(error)
  }
}

function decodeBase64url(token: string): Uint8Array<ArrayBuffer> {
  const binary = atob(token.replaceAll('-', '+').replaceAll('_', '/'))
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
}

async function storedHashFor(
  d: ReturnType<typeof pgDb>,
  userId: string,
  token: string
): Promise<Buffer> {
  const tokenHash = await sha256(decodeBase64url(token))
  const rows = await d.migrator`
    select token_hash from private.sessions
    where user_id = ${userId}::uuid and token_hash = ${tokenHash}::bytea
  `
  expect(rows.length).toBe(1)
  return rows[0].token_hash as Buffer
}

function readyReport(): ReadinessReport {
  return {
    ok: true,
    checks: {
      database: true,
      privileges: true,
      migrations: { artifactHead: 'x', databaseHead: 'x', ahead: false, behind: false },
    },
  }
}

describePg('the session spine, lived as rumaq_app', () => {
  const db = () => pgDb()
  let app: ReturnType<typeof buildWebApiApp>
  let issuer: FakeOidcIssuer
  let provider: ProviderPort

  beforeAll(async () => {
    // The route tests drive the real openid-client adapter against the
    // loopback fake issuer (the graduated spike): the full sign-in flow,
    // PKCE S256 and the nonce included, through the built app.
    issuer = await startFakeOidcIssuer()
    provider = await createOidcProvider({ issuer: issuer.url, clientId: FAKE_ISSUER_CLIENT_ID })
    app = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'accounts-test' }),
      ready: async () => readyReport(),
      sql: db().app,
      provider,
      redirectUri: 'http://rumaq.test/account/callback',
    })
  })

  afterAll(() => {
    issuer.stop()
  })

  test('the new tables are exempt from RLS, migrator-owned, and closed to the readonly role', async () => {
    const d = db()
    const tables = await d.migrator`
      select c.relname as name, c.relrowsecurity as rls, ro.rolname as owner
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_roles ro on ro.oid = c.relowner
      where n.nspname = 'private' and c.relname in ('sessions', 'user_roles')
    `
    expect(tables.length).toBe(2)
    for (const row of tables) {
      expect(row.rls).toBe(false)
      expect(String(row.owner)).toBe('rumaq_migrator')
    }
    const read = await pgErrorCode(() => d.readonly`select 1 from private.sessions limit 1`)
    expect(read).toBe('42501')
  })

  test('a sign-in resolves the identity to one user and stores only a hash', async () => {
    const d = db()
    const first = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    i1UserId = first.userId
    const users = await d.migrator`select id, email from private.users`
    expect(users.length).toBe(1)
    expect(String(users[0].id)).toBe(first.userId)
    expect(users[0].email).toBe(i1.email)
    const identities = await d.migrator`
      select issuer, subject, user_id from private.auth_identities
      where issuer = ${i1.issuer} and subject = ${i1.subject}
    `
    expect(identities.length).toBe(1)
    expect(String(identities[0].user_id)).toBe(first.userId)
    const stored = await storedHashFor(d, first.userId, first.token)
    const rows = await d.migrator`
      select octet_length(token_hash) as len,
             token_hash <> ${decodeBase64url(first.token)}::bytea as differs_from_token,
             absolute_expires_at between now() + interval '29 days' and now() + interval '31 days' as in_window,
             last_seen_at is not null as touched
      from private.sessions where token_hash = ${stored}::bytea
    `
    expect(Number(rows[0].len)).toBe(32)
    expect(rows[0].differs_from_token).toBe(true)
    expect(rows[0].in_window).toBe(true)
    expect(rows[0].touched).toBe(true)
    // The same identity resolves to the same user: no duplicate row.
    const second = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    expect(second.userId).toBe(first.userId)
    const again = await d.migrator`select count(*) as n from private.users`
    expect(Number(again[0].n)).toBe(1)
  })

  test('the stored bytes do not authenticate', async () => {
    const d = db()
    const signed = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    const stored = await storedHashFor(d, signed.userId, signed.token)
    expect(await resolveSession(d.app, base64url(new Uint8Array(stored)))).toBeNull()
  })

  test('an idle-expired session is rejected', async () => {
    const d = db()
    const signed = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    const stored = await storedHashFor(d, signed.userId, signed.token)
    await d.migrator`update private.sessions set last_seen_at = now() - interval '8 days' where token_hash = ${stored}::bytea`
    expect(await resolveSession(d.app, signed.token)).toBeNull()
  })

  test('an absolutely-expired session is rejected', async () => {
    const d = db()
    const signed = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    const stored = await storedHashFor(d, signed.userId, signed.token)
    await d.migrator`update private.sessions set absolute_expires_at = now() - interval '1 second' where token_hash = ${stored}::bytea`
    expect(await resolveSession(d.app, signed.token)).toBeNull()
  })

  test('a terminated session is rejected on replay', async () => {
    const d = db()
    const signed = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    expect(await terminateSession(d.app, signed.token)).toBe(true)
    expect(await resolveSession(d.app, signed.token)).toBeNull()
    expect(await terminateSession(d.app, signed.token)).toBe(false)
  })

  test('every session of a user dies with terminateAllSessionsForUser', async () => {
    const d = db()
    // The suite shares one database: earlier tests left sessions for
    // i1's user, so the sweep runs on a clean slate for the count to
    // mean exactly two.
    await d.migrator`delete from private.sessions where user_id = ${i1UserId}::uuid`
    const a = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    const b = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    expect(await terminateAllSessionsForUser(d.app, i1UserId)).toBe(2)
    expect(await resolveSession(d.app, a.token)).toBeNull()
    expect(await resolveSession(d.app, b.token)).toBeNull()
  })

  test('a role removal applies on the next request', async () => {
    const d = db()
    const signed = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    await d.migrator`insert into private.user_roles (user_id, role) values (${i1UserId}::uuid, 'admin')`
    const withRole = await resolveSession(d.app, signed.token)
    expect(withRole?.roles).toEqual(['admin'])
    await d.migrator`delete from private.user_roles where user_id = ${i1UserId}::uuid and role = 'admin'`
    const afterRemoval = await resolveSession(d.app, signed.token)
    expect(afterRemoval?.roles).toEqual([])
    expect(afterRemoval?.userId).toBe(i1UserId)
  })

  test('two accounts never share resolved session state', async () => {
    const d = db()
    const forI2 = await createSessionForIdentity(d.app, i2, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    await d.migrator`insert into private.user_roles (user_id, role) values (${forI2.userId}::uuid, 'admin')`
    const forI1 = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    const one = await resolveSession(d.app, forI1.token)
    const two = await resolveSession(d.app, forI2.token)
    const oneAgain = await resolveSession(d.app, forI1.token)
    const twoAgain = await resolveSession(d.app, forI2.token)
    for (const resolved of [one, oneAgain]) {
      expect(resolved?.userId).toBe(i1UserId)
      expect(resolved?.roles).toEqual([])
    }
    for (const resolved of [two, twoAgain]) {
      expect(resolved?.userId).toBe(forI2.userId)
      expect(resolved?.roles).toEqual(['admin'])
    }
    expect(i1UserId).not.toBe(forI2.userId)
    await d.migrator`delete from private.user_roles where user_id = ${forI2.userId}::uuid and role = 'admin'`
  })

  test('the cookie attributes are exact and the name differs from v1', () => {
    expect(sessionCookie('t')).toBe(
      '__Host-rumaq_v2_session=t; Path=/; HttpOnly; Secure; SameSite=Lax'
    )
    expect(SESSION_COOKIE).not.toBe('rumaq_session')
    expect(SESSION_COOKIE.endsWith('rumaq_session')).toBe(false)
    const cleared = clearedSessionCookie()
    expect(cleared.startsWith(`${SESSION_COOKIE}=; `)).toBe(true)
    expect(cleared.endsWith('Max-Age=0')).toBe(true)
    expect(cleared).toContain('HttpOnly; Secure; SameSite=Lax')
  })

  test('the routes: an anonymous request is 401 and a foreign-origin mutation is 403', async () => {
    const me = await app.request('http://rumaq.test/account/me')
    expect(me.status).toBe(401)
    expect(await me.json()).toEqual({ error: 'unauthorized' })
    const foreign = await app.request('http://rumaq.test/account/logout', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    })
    expect(foreign.status).toBe(403)
    expect(await foreign.json()).toEqual({ error: 'cross_origin' })
  })

  test('the routes: me answers with the account', async () => {
    const d = db()
    const signed = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    const response = await app.request('http://rumaq.test/account/me', {
      headers: { cookie: `${SESSION_COOKIE}=${signed.token}` },
    })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toEqual({ user_id: signed.userId, email: i1.email, roles: [] })
  })

  test('the routes: logout clears the cookie and the replay is 401', async () => {
    const d = db()
    const signed = await createSessionForIdentity(d.app, i1, {
      createdIp: '127.0.0.1',
      userAgent: 'test',
    })
    const logout = await app.request('http://rumaq.test/account/logout', {
      method: 'POST',
      headers: { origin: 'http://rumaq.test', cookie: `${SESSION_COOKIE}=${signed.token}` },
    })
    expect(logout.status).toBe(204)
    expect(logout.headers.get('cache-control')).toBe('no-store')
    const logoutCookies = logout.headers.getSetCookie()
    expect(logoutCookies).toContain(clearedSessionCookie())
    expect(logoutCookies).toContain(clearedSessionHintCookie(false))
    const replay = await app.request('http://rumaq.test/account/me', {
      headers: { cookie: `${SESSION_COOKIE}=${signed.token}` },
    })
    expect(replay.status).toBe(401)
  })

  test('the routes: signin plants the tx cookie and redirects to the issuer', async () => {
    const response = await app.request('http://rumaq.test/account/signin')
    expect(response.status).toBe(302)
    const txCookie = response.headers.get('set-cookie') ?? ''
    expect(txCookie.startsWith(`${OIDC_TX_COOKIE}=`)).toBe(true)
    expect(txCookie.endsWith('; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600')).toBe(true)
    const location = new URL(response.headers.get('location') ?? '')
    expect(location.origin + location.pathname).toBe(`${issuer.url}/authorize`)
    expect(location.searchParams.get('client_id')).toBe(FAKE_ISSUER_CLIENT_ID)
    expect(location.searchParams.get('response_type')).toBe('code')
    expect(location.searchParams.get('scope')).toBe('openid')
    expect(location.searchParams.get('redirect_uri')).toBe('http://rumaq.test/account/callback')
    expect(location.searchParams.get('code_challenge_method')).toBe('S256')
    expect(location.searchParams.get('code_challenge') ?? '').not.toBe('')
    expect(location.searchParams.get('state') ?? '').not.toBe('')
    expect(location.searchParams.get('nonce') ?? '').not.toBe('')
  })

  test('the routes: a state mismatch — or a missing tx cookie — is 403', async () => {
    const signin = await app.request('http://rumaq.test/account/signin')
    const txCookie = signin.headers.get('set-cookie') ?? ''
    const mismatch = await app.request(
      'http://rumaq.test/account/callback?code=the-code&state=other-state',
      { headers: { cookie: txCookie } }
    )
    expect(mismatch.status).toBe(403)
    expect(await mismatch.json()).toEqual({ error: 'state_mismatch' })
    const noCookie = await app.request(
      'http://rumaq.test/account/callback?code=the-code&state=anything'
    )
    expect(noCookie.status).toBe(403)
    expect(await noCookie.json()).toEqual({ error: 'state_mismatch' })
  })

  test('the routes: a code the issuer rejects is a documented 400, not a 500', async () => {
    const signin = await app.request('http://rumaq.test/account/signin')
    const txCookie = signin.headers.get('set-cookie') ?? ''
    const authorize = new URL(signin.headers.get('location') ?? '')
    const state = authorize.searchParams.get('state') ?? ''
    // The state check passes, but the fake issuer answers invalid_grant
    // for a code it never issued — the route answers the documented
    // sign-in failure, not a generic 500.
    const rejected = await app.request(
      `http://rumaq.test/account/callback?code=issuer-rejects-this-code&state=${state}`,
      { headers: { cookie: txCookie } }
    )
    expect(rejected.status).toBe(400)
    expect(await rejected.json()).toEqual({ error: 'sign_in_failed' })
  })

  test('the routes: a dropped or forged iss is a documented 400 (RFC 9207)', async () => {
    const signin = await app.request('http://rumaq.test/account/signin')
    const txCookie = signin.headers.get('set-cookie') ?? ''
    const authorize = new URL(signin.headers.get('location') ?? '')
    const browserHop = await fetch(authorize.href, { redirect: 'manual' })
    const callbackUrl = new URL(browserHop.headers.get('location') as string)
    const code = callbackUrl.searchParams.get('code') as string
    const state = callbackUrl.searchParams.get('state') as string
    // The issuer advertises the iss response parameter and its redirect
    // carried it (the happy path asserts that): a callback URL that drops
    // the parameter fail-closes in the exchange — the AA3 defect's exact
    // shape — and the route answers the documented sign-in failure.
    const omitted = await app.request(
      `http://rumaq.test/account/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
      { headers: { cookie: txCookie } }
    )
    expect(omitted.status).toBe(400)
    expect(await omitted.json()).toEqual({ error: 'sign_in_failed' })
    // A forged iss mismatches the advertised issuer — the same documented
    // failure, on a fresh code (the first one was never consumed: the
    // library fail-closes before any token request).
    const secondHop = await fetch(authorize.href, { redirect: 'manual' })
    const freshCode = new URL(secondHop.headers.get('location') as string).searchParams.get(
      'code'
    ) as string
    const forged = await app.request(
      `http://rumaq.test/account/callback?code=${encodeURIComponent(freshCode)}&state=${encodeURIComponent(state)}&iss=${encodeURIComponent('https://not-the-issuer.test')}`,
      { headers: { cookie: txCookie } }
    )
    expect(forged.status).toBe(400)
    expect(await forged.json()).toEqual({ error: 'sign_in_failed' })
  })

  test('the routes: a failed exchange logs the cause once, as primitives only', async () => {
    const lines: string[] = []
    const loggingApp = buildWebApiApp({
      log: createLogger({
        level: 'info',
        service: 'accounts-test',
        write: (line) => lines.push(line),
      }),
      ready: async () => readyReport(),
      sql: db().app,
      provider,
      redirectUri: 'http://rumaq.test/account/callback',
    })
    const signin = await loggingApp.request('http://rumaq.test/account/signin')
    const txCookie = signin.headers.get('set-cookie') ?? ''
    const authorize = new URL(signin.headers.get('location') ?? '')
    // The provider's token-endpoint rejection, not the library's own
    // fail-closed validation (the neighbouring iss test covers that): the
    // browser hop yields a real code with the original iss parameter, the
    // code is tampered before the callback, so the exchange reaches the
    // token endpoint and the fake issuer answers invalid_grant (RFC 6749)
    // for the code it never bound to this PKCE verifier. The response
    // stays the documented byte-identical 400, and the swallowed cause is
    // logged exactly once — the stable event name plus the error's name,
    // code and message, nothing else from the object.
    const browserHop = await fetch(authorize.href, { redirect: 'manual' })
    const callbackUrl = new URL(browserHop.headers.get('location') as string)
    const tamperedCode = `${callbackUrl.searchParams.get('code') ?? ''}-tampered`
    callbackUrl.searchParams.set('code', tamperedCode)
    const rejected = await loggingApp.request(
      `http://rumaq.test/account/callback${callbackUrl.search}`,
      { headers: { cookie: txCookie } }
    )
    expect(rejected.status).toBe(400)
    expect(rejected.headers.get('cache-control')).toBe('no-store')
    expect(await rejected.json()).toEqual({ error: 'sign_in_failed' })
    const warns = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.level === 'warn')
    expect(warns).toHaveLength(1)
    expect(warns[0].msg).toBe('account sign-in: the provider rejected the code exchange')
    expect(warns[0].event).toBe('account_oidc_code_exchange_failed')
    expect(warns[0].errorName).toBe('ResponseBodyError')
    expect(warns[0].errorCode).toBe('OAUTH_RESPONSE_BODY_ERROR')
    expect(typeof warns[0].errorMessage).toBe('string')
    expect((warns[0].errorMessage as string).length).toBeGreaterThan(0)
    // The error object is never serialized or spread: no body, no cause,
    // no status, no provider error code — and neither the authorization
    // code sent to the token endpoint, nor a token string, nor the
    // provider's invalid_grant body ever reach the log line.
    expect(warns[0]).not.toHaveProperty('body')
    expect(warns[0]).not.toHaveProperty('cause')
    expect(warns[0]).not.toHaveProperty('status')
    expect(warns[0]).not.toHaveProperty('error')
    const logged = lines.join('\n')
    expect(logged).not.toContain(tamperedCode)
    expect(logged).not.toContain('fake-issuer-access-token')
    expect(logged).not.toContain('invalid_grant')
  })

  test('the routes: the happy path sets exactly the session cookie and the account answers', async () => {
    const d = db()
    const signin = await app.request('http://rumaq.test/account/signin')
    const txCookie = signin.headers.get('set-cookie') ?? ''
    const authorize = new URL(signin.headers.get('location') ?? '')
    // The fake issuer answers the authorization request with the 302 a
    // browser would receive; its code is single-use and PKCE-bound.
    const browserHop = await fetch(authorize.href, { redirect: 'manual' })
    const callbackUrl = new URL(browserHop.headers.get('location') as string)
    expect(callbackUrl.searchParams.get('state')).toBe(authorize.searchParams.get('state'))
    // RFC 9207 end to end (the AA3 live-pass defect): the issuer's
    // redirect carries iss and the callback passes it into the exchange —
    // without the pass-through this flow fails closed before any token
    // request and the sign-in 400s.
    expect(callbackUrl.searchParams.get('iss')).toBe(issuer.url)
    const callback = await app.request(`http://rumaq.test/account/callback${callbackUrl.search}`, {
      headers: { cookie: txCookie },
    })
    expect(callback.status).toBe(303)
    expect(callback.headers.get('location')).toBe('/account/me')
    const setCookies = (callback.headers.get('set-cookie') ?? '').split(', ')
    // Exactly three cookies: the session cookie — the 43-char base64url
    // token and the exact attribute tail — the non-HttpOnly session presence
    // hint cookie, and the tx cookie cleared (Max-Age=0); nothing else rides along.
    expect(setCookies.length).toBe(3)
    const session = setCookies.find((value) => value.startsWith(`${SESSION_COOKIE}=`)) ?? ''
    expect(session).toMatch(
      /^__Host-rumaq_v2_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax$/
    )
    const hint = setCookies.find((value) => value.startsWith(`${SESSION_HINT_COOKIE}=`)) ?? ''
    expect(hint).toBe(sessionHintCookie(false))
    expect(hint).not.toContain('HttpOnly')
    const tx = setCookies.find((value) => value.startsWith(`${OIDC_TX_COOKIE}=`)) ?? ''
    expect(tx).toBe(clearedOidcTxCookie())
    const token = session.slice(SESSION_COOKIE.length + 1, session.indexOf(';'))
    const me = await app.request('http://rumaq.test/account/me', {
      headers: { cookie: `${SESSION_COOKIE}=${token}` },
    })
    expect(me.status).toBe(200)
    expect(await me.json()).toEqual({
      user_id: expect.any(String),
      email: FAKE_ISSUER_EMAIL,
      roles: [],
    })
    // The identity is the (issuer, subject) pair of the fake issuer,
    // scoped to its subject — the suite shares one database and earlier
    // tests signed in other identities.
    const rows = await d.migrator`
      select i.issuer, i.subject, u.email from private.auth_identities i
      join private.users u on u.id = i.user_id
      where i.subject = ${FAKE_ISSUER_SUBJECT}
    `
    expect(rows.length).toBe(1)
    expect(rows[0].issuer).toBe(issuer.url)
    expect(rows[0].email).toBe(FAKE_ISSUER_EMAIL)
  })

  test('created_ip is the live server request IP and user_agent rides along', async () => {
    const d = db()
    const server = serveHttp(app, { port: 0 })
    try {
      // redirect: 'manual' on every hop — Bun's fetch would otherwise
      // follow the 302s into the configured redirect URI's host.
      const signin = await fetch(`${server.url}/account/signin`, { redirect: 'manual' })
      const txCookie = signin.headers.get('set-cookie') ?? ''
      const authorize = new URL(signin.headers.get('location') ?? '')
      const browserHop = await fetch(authorize.href, { redirect: 'manual' })
      const callbackUrl = new URL(browserHop.headers.get('location') as string)
      const callback = await fetch(`${server.url}/account/callback${callbackUrl.search}`, {
        redirect: 'manual',
        headers: { cookie: txCookie, 'user-agent': 'r5-live-server-test' },
      })
      expect(callback.status).toBe(303)
      const rows = await d.migrator`
        select created_ip, user_agent from private.sessions
        where user_agent = 'r5-live-server-test'
      `
      expect(rows.length).toBe(1)
      expect(rows[0].created_ip).toBe('127.0.0.1')
    } finally {
      await server.stop()
    }
  })

  // I6: the concurrent-first-sign-in race, made deterministic. A winner
  // transaction holds the same identity's row uncommitted; the callback's
  // insert blocks on the unique key and, once the winner commits, sees
  // 23505 — the route's one retry must then find the winner and create the
  // session instead of surfacing the conflict.
  test('the first-sign-in race: a concurrent winner surfaces as a retried sign-in, not an error (I6)', async () => {
    const d = db()
    const raceIdentity = { issuer: ISSUER, subject: 'race-subject', email: 'race@example.test' }
    const stubProvider: ProviderPort = {
      authorizationUrl: (_redirectUri, state) =>
        `https://issuer.test/authorize?state=${encodeURIComponent(state)}`,
      exchangeCode: async () => raceIdentity,
    }
    const raceApp = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'accounts-test' }),
      ready: async () => readyReport(),
      sql: d.app,
      provider: stubProvider,
      redirectUri: 'http://rumaq.test/account/callback',
    })
    const other = postgres(d.urls.app, {
      max: 1,
      connect_timeout: 5,
      idle_timeout: 5,
      onnotice() {},
    })
    let releaseWinner!: () => void
    const winnerHold = new Promise<void>((resolve) => {
      releaseWinner = () => resolve()
    })
    let winnerInserted!: () => void
    const inserted = new Promise<void>((resolve) => {
      winnerInserted = () => resolve()
    })
    const winnerId = newId()
    const winnerTx = other.begin(async (tx) => {
      await withTenant(tx, { userId: winnerId }, async () => {
        await insertUserWithIdentity(tx, { userId: winnerId, identity: raceIdentity })
      })
      winnerInserted()
      await winnerHold
    })
    await inserted
    try {
      const signin = await raceApp.request('http://rumaq.test/account/signin')
      const txCookie = signin.headers.get('set-cookie') ?? ''
      const authorize = new URL(signin.headers.get('location') ?? '')
      const state = authorize.searchParams.get('state') as string
      const callbackPromise = raceApp.request(
        `http://rumaq.test/account/callback?code=race-code&state=${encodeURIComponent(state)}`,
        { headers: { cookie: txCookie } }
      )
      // The callback's identity insert must be genuinely waiting on the
      // winner's uncommitted unique-key lock before the release: poll the
      // lock table (visible to every role) rather than sleep-and-hope.
      const deadline = Date.now() + 5000
      let waiting = 0
      while (Date.now() < deadline) {
        const locks = await d.migrator`select count(*)::int as n from pg_locks where not granted`
        waiting = (locks[0] as { n: number }).n
        if (waiting > 0) break
        await Bun.sleep(10)
      }
      expect(waiting).toBeGreaterThan(0)
      releaseWinner()
      const callback = await callbackPromise
      // The retry found the winner's committed row and created this
      // browser's session: a 303 with the session cookie, not a 500.
      expect(callback.status).toBe(303)
      expect(callback.headers.get('set-cookie') ?? '').toContain(`${SESSION_COOKIE}=`)
      const identities = await d.migrator`
        select count(*)::int as n from private.auth_identities
        where issuer = ${raceIdentity.issuer} and subject = ${raceIdentity.subject}`
      expect((identities[0] as { n: number }).n).toBe(1)
      const sessions = await d.migrator`
        select count(*)::int as n from private.sessions where user_id = ${winnerId}::uuid`
      expect((sessions[0] as { n: number }).n).toBe(1)
    } finally {
      releaseWinner()
      await winnerTx.catch(() => {})
      await other.end({ timeout: 5 })
    }
  })
})
