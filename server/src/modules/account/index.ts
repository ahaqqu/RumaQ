import { Hono } from 'hono'
import type { MiddlewareHandler } from 'hono'
import { describeRoute, resolver, validator } from 'hono-openapi'
import * as v from 'valibot'
import {
  createSessionForIdentity,
  resolveSession,
  terminateSession,
  userOwnRow,
  type ResolvedSession,
  type Sql,
} from '../../core/accounts'
import { createHouseholdModuleRegistry, type HouseholdModuleRegistry } from '../../core/households'
import { pantryModuleHandler } from '../../core/pantry'
import { sanitizeReturnTo } from '../../domain'
import type { ProviderPort } from '../../platform/auth'
import { withTenant } from '../../platform/db'
import { noStoreJson, privateNoStore } from '../../platform/http'
import type { Logger } from '../../platform/log'
import {
  OIDC_TX_COOKIE,
  SESSION_COOKIE,
  actorFromSession,
  clearedOidcTxCookie,
  clearedSessionCookie,
  clearedSessionHintCookie,
  cookieValueFrom,
  decodeOidcTx,
  oidcTxCookie,
  pkceS256Challenge,
  randomB64u,
  sessionCookie,
  sessionHintCookie,
  validationHook,
  type AccountEnv,
  type OidcTx,
} from './helpers'
import { registerHouseholdRoutes } from './household-routes'
import { registerPantryRoutes } from './pantry-routes'
import { registerPersonalRoutes } from './personal-routes'
import { signinQuerySchema } from './schemas'

export {
  OIDC_TX_COOKIE,
  SESSION_COOKIE,
  SESSION_HINT_COOKIE,
  clearedOidcTxCookie,
  clearedSessionCookie,
  clearedSessionHintCookie,
  oidcTxCookie,
  sessionCookie,
  sessionHintCookie,
  type OidcTx,
} from './helpers'

export function accountRoutes({
  log,
  sql,
  provider,
  redirectUri,
  publicEvidenceBaseUrl,
  householdModuleRegistry,
}: {
  log: Logger
  sql: Sql
  provider: ProviderPort
  redirectUri: string
  publicEvidenceBaseUrl?: string
  householdModuleRegistry?: HouseholdModuleRegistry
}): Hono<AccountEnv> {
  const app = new Hono<AccountEnv>()
  const secureHintCookie =
    typeof redirectUri === 'string' ? redirectUri.startsWith('https://') : true

  // Authentication precedes tenant context (design §5.4 item 6): resolveSession's
  // UPDATE is the expiry check, answering 401 before any request tx opens.
  const requireSession: MiddlewareHandler<AccountEnv> = async (c, next) => {
    const token = cookieValueFrom(c.req.raw, SESSION_COOKIE)
    if (token === null) return noStoreJson(c, { error: 'unauthorized' }, 401)
    const session: ResolvedSession | null = await resolveSession(sql, token)
    if (session === null) return noStoreJson(c, { error: 'unauthorized' }, 401)
    c.set('session', { token, userId: session.userId, roles: [...session.roles] })
    return next()
  }

  // Widen no-store to every /account/* path (design §4.4).
  app.use('/account/*', privateNoStore())
  app.use('/account/*', async (c, next) => {
    if (c.req.path === '/account/signin' || c.req.path === '/account/callback') {
      return next()
    }
    return requireSession(c, next)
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
        withTenant(tx, actorFromSession(session), (tx2) => userOwnRow(tx2, session.userId))
      )
      if (row === null) return noStoreJson(c, { error: 'unauthorized' }, 401)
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
        withTenant(tx, actorFromSession(session), (tx2) => terminateSession(tx2, session.token))
      )
      c.header('set-cookie', clearedSessionCookie())
      c.header('set-cookie', clearedSessionHintCookie(secureHintCookie), { append: true })
      return c.body(null, 204)
    }
  )

  app.get(
    '/account/signin',
    describeRoute({
      description:
        "Begins the OIDC authorization-code flow: plants the short-lived transaction cookie (state, PKCE verifier, nonce, and optional sanitized returnTo) and redirects to the provider's authorization endpoint. The optional prompt=select_account (Profile's switch-account entry) asks the provider for its account picker over an existing SSO session. No session required.",
      responses: {
        302: { description: 'The redirect to the provider authorization endpoint.' },
      },
    }),
    validator('query', signinQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      const state = randomB64u(32)
      const nonce = randomB64u(32)
      const verifier = randomB64u(32)
      const returnTo = sanitizeReturnTo(query.return_to)
      const authorizationUrl = provider.authorizationUrl(
        redirectUri,
        state,
        nonce,
        await pkceS256Challenge(verifier),
        query.prompt
      )
      const tx: OidcTx =
        returnTo !== null ? { state, verifier, nonce, returnTo } : { state, verifier, nonce }
      c.header('set-cookie', oidcTxCookie(tx))
      return c.redirect(authorizationUrl, 302)
    }
  )

  app.get(
    '/account/callback',
    describeRoute({
      description:
        'Completes the authorization-code flow: echo-checks the state against the transaction cookie, exchanges the code through the provider port, creates the session and redirects to the validated return_to or /account/me. No session required.',
      responses: {
        303: {
          description: 'The session is set; redirected to validated return_to or /account/me.',
        },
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
        return noStoreJson(c, { error: 'state_mismatch' }, 403)
      }
      if (code === null) {
        return noStoreJson(c, { error: 'invalid_request' }, 400)
      }
      let identity
      try {
        identity = await provider.exchangeCode(
          code,
          redirectUri,
          tx.verifier,
          tx.nonce,
          c.req.query('iss') ?? undefined
        )
      } catch (error) {
        // The documented 400 is the whole HTTP contract; the swallowed
        // cause goes to the structured log as primitives only. openid-client
        // errors can carry the provider's token response on a body or cause
        // property — the error object is never serialized or spread here.
        const failure = error as { name?: unknown; code?: unknown; message?: unknown }
        log.warn('account sign-in: the provider rejected the code exchange', {
          event: 'account_oidc_code_exchange_failed',
          errorName: String(failure.name),
          errorCode: String(failure.code),
          errorMessage: String(failure.message),
        })
        return noStoreJson(c, { error: 'sign_in_failed' }, 400)
      }
      const meta = {
        createdIp: c.env?.server?.requestIP(c.req.raw)?.address ?? null,
        userAgent: c.req.header('user-agent') ?? null,
      }
      let session
      try {
        session = await createSessionForIdentity(sql, identity, meta)
      } catch (error) {
        if ((error as { code?: string }).code !== '23505') throw error
        session = await createSessionForIdentity(sql, identity, meta)
      }
      const { token } = session
      const target = sanitizeReturnTo(tx.returnTo) ?? '/account/me'
      c.header('set-cookie', sessionCookie(token))
      c.header('set-cookie', sessionHintCookie(secureHintCookie), { append: true })
      c.header('set-cookie', clearedOidcTxCookie(), { append: true })
      return c.redirect(target, 303)
    }
  )

  const effectiveRegistry =
    householdModuleRegistry ?? createHouseholdModuleRegistry([pantryModuleHandler])
  registerPersonalRoutes(app, { sql, publicEvidenceBaseUrl })
  registerHouseholdRoutes(app, { sql, householdModuleRegistry: effectiveRegistry })
  registerPantryRoutes(app, { sql, publicEvidenceBaseUrl })

  return app
}
