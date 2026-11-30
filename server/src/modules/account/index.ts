import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { describeRoute, resolver } from 'hono-openapi'
import * as v from 'valibot'
import {
  createSessionForIdentity,
  resolveSession,
  terminateSession,
  userOwnRow,
  type ResolvedSession,
  type Sql,
} from '../../core/accounts'
import { withTenant } from '../../platform/db'
import type { ProviderPort } from '../../platform/auth'
import { privateNoStore, type ServeBindings } from '../../platform/http'

// The v2 session cookie (addendum §7: the name differs from v1's
// rumaq_session — returning browsers will carry v1 cookies to the
// canonical host after the Phase 6 cutover). __Host- pins host-only (no
// Domain attribute, Path=/) and requires Secure — the strictest form
// of the design's "host-only" (§8 item 7). No Max-Age: a browser-session
// cookie; the server's idle and absolute windows still bound it.
export const SESSION_COOKIE = '__Host-rumaq_v2_session'

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax`
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
}

// The OIDC transaction cookie (plan-R5 PR-2): state, PKCE verifier and
// nonce hide in a short-lived HttpOnly cookie — Max-Age 600 — so the
// callback can bind the browser round-trip with no server state and no
// database table. __Host- pins host-only and requires Secure, like the
// session cookie; SameSite=Lax lets the provider's redirect return.
export const OIDC_TX_COOKIE = '__Host-rumaq_v2_oidc_tx'

export type OidcTx = { state: string; verifier: string; nonce: string }

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function decodeBase64url(value: string): Uint8Array | null {
  try {
    const binary = atob(value.replaceAll('-', '+').replaceAll('_', '/'))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

function encodeOidcTx(tx: OidcTx): string {
  return base64url(new TextEncoder().encode(JSON.stringify(tx)))
}

function decodeOidcTx(value: string): OidcTx | null {
  const bytes = decodeBase64url(value)
  if (bytes === null) return null
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<OidcTx>
    if (
      typeof parsed.state !== 'string' ||
      typeof parsed.verifier !== 'string' ||
      typeof parsed.nonce !== 'string'
    ) {
      return null
    }
    return { state: parsed.state, verifier: parsed.verifier, nonce: parsed.nonce }
  } catch {
    return null
  }
}

export function oidcTxCookie(tx: OidcTx): string {
  return `${OIDC_TX_COOKIE}=${encodeOidcTx(tx)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`
}

export function clearedOidcTxCookie(): string {
  return `${OIDC_TX_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
}

function cookieValueFrom(request: Request, name: string): string | null {
  const header = request.headers.get('cookie')
  if (header === null) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return null
}

function randomB64u(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return base64url(bytes)
}

// S256 (RFC 7636): the challenge is the base64url sha256 of the verifier.
async function pkceS256Challenge(verifier: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  )
  return base64url(digest)
}

type SessionContext = { token: string; userId: string; roles: string[] }
type Env = { Variables: { session: SessionContext }; Bindings: ServeBindings }

export function accountRoutes({
  sql,
  provider,
  redirectUri,
}: {
  sql: Sql
  provider: ProviderPort
  redirectUri: string
}): Hono<Env> {
  const app = new Hono<Env>()

  // Authentication precedes tenant context (design §5.4 item 6: the
  // exempt tables' lookup comes first): resolveSession's UPDATE is the
  // check — one statement whose WHERE is the expiry contract — so an
  // anonymous, revoked or expired session answers 401 before any
  // request transaction opens. Roles resolve per request; nothing is
  // cached across requests.
  const requireSession: MiddlewareHandler<Env> = async (c, next) => {
    const token = cookieValueFrom(c.req.raw, SESSION_COOKIE)
    if (token === null) return c.json({ error: 'unauthorized' }, 401)
    const session: ResolvedSession | null = await resolveSession(sql, token)
    if (session === null) return c.json({ error: 'unauthorized' }, 401)
    c.set('session', { token, userId: session.userId, roles: [...session.roles] })
    return next()
  }

  // The two authenticated paths (A3): no-store on every response — the
  // account data and the session semantics must not sit in any cache.
  app.use('/account/me', privateNoStore(), requireSession)
  app.use('/account/logout', privateNoStore(), requireSession)

  app.get(
    '/account/me',
    describeRoute({
      description:
        'The authenticated account: its id, display email and platform roles. 401 without a live session.',
      responses: {
        200: {
          description: 'The account.',
          content: {
            'application/json': {
              schema: resolver(
                v.object({
                  user_id: v.string(),
                  email: v.nullable(v.string()),
                  roles: v.array(v.string()),
                })
              ),
            },
          },
        },
        401: {
          description: 'No cookie, or the session is expired or revoked.',
          content: { 'application/json': { schema: resolver(v.object({ error: v.string() })) } },
        },
      },
    }),
    async (c) => {
      const session = c.get('session')
      const row = await sql.begin('read only', (tx) =>
        withTenant(
          tx,
          { userId: session.userId, role: session.roles[0] ?? '', requestId: '' },
          (tx2) => userOwnRow(tx2, session.userId)
        )
      )
      if (row === null) return c.json({ error: 'unauthorized' }, 401)
      return c.json({ user_id: row.id, email: row.email, roles: session.roles })
    }
  )

  app.post(
    '/account/logout',
    describeRoute({
      description:
        'Deletes the session row and clears the cookie. Revocation is deletion: there is no revoked state.',
      responses: {
        204: { description: 'The session is gone; the cookie is cleared.' },
        401: {
          description: 'No cookie, or the session is expired or revoked.',
          content: { 'application/json': { schema: resolver(v.object({ error: v.string() })) } },
        },
      },
    }),
    async (c) => {
      const session = c.get('session')
      await sql.begin((tx) =>
        withTenant(
          tx,
          { userId: session.userId, role: session.roles[0] ?? '', requestId: '' },
          (tx2) => terminateSession(tx2, session.token)
        )
      )
      c.header('set-cookie', clearedSessionCookie())
      return c.body(null, 204)
    }
  )

  app.get(
    '/account/signin',
    describeRoute({
      description:
        "Begins the OIDC authorization-code flow: plants the short-lived transaction cookie (state, PKCE verifier, nonce) and redirects to the provider's authorization endpoint. No session required.",
      responses: {
        302: { description: 'The redirect to the provider authorization endpoint.' },
      },
    }),
    async (c) => {
      const state = randomB64u(32)
      const nonce = randomB64u(32)
      const verifier = randomB64u(32)
      const authorizationUrl = provider.authorizationUrl(
        redirectUri,
        state,
        nonce,
        await pkceS256Challenge(verifier)
      )
      c.header('set-cookie', oidcTxCookie({ state, verifier, nonce }))
      return c.redirect(authorizationUrl, 302)
    }
  )

  app.get(
    '/account/callback',
    describeRoute({
      description:
        'Completes the authorization-code flow: echo-checks the state against the transaction cookie, exchanges the code through the provider port, creates the session and redirects to /account/me. No session required.',
      responses: {
        303: { description: 'The session is set; the redirect to /account/me.' },
        400: {
          description:
            'The provider response carried no code, or the provider rejected the code exchange (a replayed, unknown or tampered code), or the provider could not be reached.',
          content: { 'application/json': { schema: resolver(v.object({ error: v.string() })) } },
        },
        403: {
          description: 'The state does not match the transaction cookie, or the cookie is gone.',
          content: { 'application/json': { schema: resolver(v.object({ error: v.string() })) } },
        },
      },
    }),
    async (c) => {
      const url = new URL(c.req.url)
      const state = url.searchParams.get('state')
      const code = url.searchParams.get('code')
      const txValue = cookieValueFrom(c.req.raw, OIDC_TX_COOKIE)
      const tx = txValue === null ? null : decodeOidcTx(txValue)
      if (tx === null || state === null || state !== tx.state) {
        return c.json({ error: 'state_mismatch' }, 403)
      }
      if (code === null) {
        return c.json({ error: 'invalid_request' }, 400)
      }
      // The provider can reject the exchange (unknown, replayed or
      // tampered code; PKCE or nonce mismatch): a documented 400, not a
      // generic 500 — the sign-in attempt simply failed.
      let identity
      try {
        identity = await provider.exchangeCode(
          code,
          redirectUri,
          tx.verifier,
          tx.nonce,
          // RFC 9207: an issuer advertising the iss response parameter
          // echoes it here; an issuer that does not sends none.
          c.req.query('iss') ?? undefined
        )
      } catch {
        return c.json({ error: 'sign_in_failed' }, 400)
      }
      const meta = {
        // The binding exists only when the request came through
        // serveHttp; app.request() (tests, generation) has none.
        createdIp: c.env?.server?.requestIP(c.req.raw)?.address ?? null,
        userAgent: c.req.header('user-agent') ?? null,
      }
      // The first-sign-in race (I6): two concurrent callbacks for the same
      // identity both find no user and both insert — the loser's identity
      // insert fails on the unique key (23505). The loser only ever sees
      // 23505 after the winner committed, so one retry re-reads the winner
      // and inserts only this browser's session.
      let session
      try {
        session = await createSessionForIdentity(sql, identity, meta)
      } catch (error) {
        if ((error as { code?: string }).code !== '23505') throw error
        session = await createSessionForIdentity(sql, identity, meta)
      }
      const { token } = session
      c.header('set-cookie', sessionCookie(token))
      c.header('set-cookie', clearedOidcTxCookie(), { append: true })
      return c.redirect('/account/me', 303)
    }
  )

  return app
}
