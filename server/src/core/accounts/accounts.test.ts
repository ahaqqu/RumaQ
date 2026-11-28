import { beforeAll, expect, test } from 'bun:test'
import { buildWebApiApp } from '../../entrypoints/web-api/app'
import {
  createSessionForIdentity,
  resolveSession,
  terminateAllSessionsForUser,
  terminateSession,
} from './index'
import { SESSION_COOKIE, clearedSessionCookie, sessionCookie } from '../../modules/account'
import { createLogger } from '../../platform/log'
import type { ReadinessReport } from '../../platform/db/migrate'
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

  beforeAll(async () => {
    app = buildWebApiApp({
      log: createLogger({ level: 'error', service: 'accounts-test' }),
      ready: async () => readyReport(),
      sql: db().app,
    })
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
    expect(logout.headers.get('set-cookie')).toBe(clearedSessionCookie())
    const replay = await app.request('http://rumaq.test/account/me', {
      headers: { cookie: `${SESSION_COOKIE}=${signed.token}` },
    })
    expect(replay.status).toBe(401)
  })
})
