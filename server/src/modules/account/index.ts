import { Hono } from 'hono'
import { describeRoute, resolver } from 'hono-openapi'
import * as v from 'valibot'
import {
  resolveSession,
  terminateSession,
  userOwnRow,
  type ResolvedSession,
  type Sql,
} from '../../core/accounts'
import { withTenant } from '../../platform/db'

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

type SessionContext = { token: string; userId: string; roles: string[] }
type Env = { Variables: { session: SessionContext } }

function sessionTokenFrom(request: Request): string | null {
  const header = request.headers.get('cookie')
  if (header === null) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === SESSION_COOKIE) return part.slice(eq + 1).trim()
  }
  return null
}

export function accountRoutes({ sql }: { sql: Sql }): Hono<Env> {
  const app = new Hono<Env>()

  // Authentication precedes tenant context (design §5.4 item 6: the
  // exempt tables' lookup comes first): resolveSession's UPDATE is the
  // check — one statement whose WHERE is the expiry contract — so an
  // anonymous, revoked or expired session answers 401 before any
  // request transaction opens. Roles resolve per request; nothing is
  // cached across requests.
  app.use('/account/*', async (c, next) => {
    const token = sessionTokenFrom(c.req.raw)
    if (token === null) return c.json({ error: 'unauthorized' }, 401)
    const session: ResolvedSession | null = await resolveSession(sql, token)
    if (session === null) return c.json({ error: 'unauthorized' }, 401)
    c.set('session', { token, userId: session.userId, roles: [...session.roles] })
    return next()
  })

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

  return app
}
