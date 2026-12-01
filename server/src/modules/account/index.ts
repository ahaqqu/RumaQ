import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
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
import {
  CannotDeleteDefaultListError,
  InvalidKeywordError,
  InvalidListItemMutationError,
  InvalidReferenceError,
  LimitExceededError,
  PersonalNotFoundError,
  VersionConflictError,
  addShoppingListItem,
  addWatchlistItem,
  buildPersonalExport,
  commitGuestImport,
  createShoppingList,
  getUserSettings,
  listUserShoppingListsWithItems,
  listUserWatchlistsWithItems,
  patchUserSettings,
  previewGuestImport,
  removeShoppingList,
  removeShoppingListItem,
  removeWatchlistItem,
  renameShoppingList,
  updateShoppingListItem,
  type ShoppingListItemRow,
  type ShoppingListRow,
  type WatchlistItemRow,
} from '../../core/personal'
import {
  countCurrentKeywordMatches,
  resolvePublicOffersByIds,
  resolvePublicProductsByIds,
} from '../../core/publication'
import { sanitizeReturnTo } from '../../domain'
import { withTenant } from '../../platform/db'
import type { ProviderPort } from '../../platform/auth'
import { noStoreJson, privateNoStore, type ServeBindings } from '../../platform/http'
import {
  accountErrorSchema,
  addListItemBodySchema,
  addWatchlistItemBodySchema,
  addWatchlistItemResponseSchema,
  createListBodySchema,
  guestSnapshotSchema,
  hydrationQuerySchema,
  importCommitBodySchema,
  importCommitResponseSchema,
  importPreviewResponseSchema,
  itemIdParamSchema,
  listIdParamSchema,
  listItemMutationResponseSchema,
  listItemParamsSchema,
  listMutationResponseSchema,
  listsResponseSchema,
  patchListBodySchema,
  patchListItemBodySchema,
  patchUserSettingsSchema,
  personalExportResponseSchema,
  signinQuerySchema,
  userSettingsResponseSchema,
  watchlistsResponseSchema,
} from './schemas'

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

export type OidcTx = { state: string; verifier: string; nonce: string; returnTo?: string }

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
    const safeReturnTo =
      typeof parsed.returnTo === 'string' ? sanitizeReturnTo(parsed.returnTo) : null
    return safeReturnTo !== null
      ? {
          state: parsed.state,
          verifier: parsed.verifier,
          nonce: parsed.nonce,
          returnTo: safeReturnTo,
        }
      : { state: parsed.state, verifier: parsed.verifier, nonce: parsed.nonce }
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

function formatIssuePath(
  path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined
): string {
  if (!path || path.length === 0) return ''
  return path
    .map((segment) =>
      typeof segment === 'object' && segment !== null && 'key' in segment
        ? String(segment.key)
        : String(segment)
    )
    .filter(Boolean)
    .join('.')
}

function validationHook(
  result: {
    success: boolean
    error?: ReadonlyArray<{
      readonly message: string
      readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>
    }>
  },
  c: Context
): Response | undefined {
  if (result.success) return undefined
  const issues = (result.error ?? []).map((issue) => ({
    path: formatIssuePath(issue.path),
    message: issue.message,
  }))
  return noStoreJson(c, { error: 'bad_request', issues }, 400)
}

function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: resolver(accountErrorSchema) } },
  }
}

function mapPersonalError(c: Context, error: unknown): Response {
  if (error instanceof VersionConflictError) {
    return noStoreJson(c, { error: 'version_conflict', message: error.message }, 409)
  }
  if (error instanceof LimitExceededError) {
    return noStoreJson(c, { error: 'limit_exceeded', message: error.message }, 409)
  }
  if (error instanceof InvalidReferenceError) {
    return noStoreJson(
      c,
      {
        error: `invalid_${error.kind}`,
        kind: error.kind,
        referenceId: error.referenceId,
        message: error.message,
      },
      400
    )
  }
  if (error instanceof CannotDeleteDefaultListError) {
    return noStoreJson(c, { error: 'cannot_delete_default_list', message: error.message }, 400)
  }
  if (error instanceof InvalidListItemMutationError) {
    return noStoreJson(c, { error: 'invalid_list_item_mutation', message: error.message }, 400)
  }
  if (error instanceof InvalidKeywordError) {
    return noStoreJson(c, { error: 'bad_request', message: error.message }, 400)
  }
  if (error instanceof PersonalNotFoundError) {
    return noStoreJson(c, { error: 'not_found', message: error.message }, 404)
  }
  throw error
}

function toWatchlistItemDto(row: WatchlistItemRow) {
  return {
    id: row.id,
    watchlistId: row.watchlistId,
    kind: row.kind,
    productId: row.productId,
    keyword: row.keyword,
    keywordNormalized: row.keywordNormalized,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function toListSummaryDto(row: ShoppingListRow) {
  return {
    id: row.id,
    name: row.name,
    isDefault: row.isDefault,
    source: row.source,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function toListItemDto(row: ShoppingListItemRow) {
  return {
    id: row.id,
    listId: row.listId,
    kind: row.kind,
    offerId: row.offerId,
    productId: row.productId,
    customLabel: row.customLabel,
    quantity: row.quantity,
    unitLabel: row.unitLabel,
    checked: row.checked,
    note: row.note,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

type SessionContext = { token: string; userId: string; roles: string[] }
type Env = { Variables: { session: SessionContext }; Bindings: ServeBindings }

function actorFromSession(session: SessionContext) {
  return { userId: session.userId, role: session.roles[0] ?? '', requestId: '' }
}

export function accountRoutes({
  sql,
  provider,
  redirectUri,
  publicEvidenceBaseUrl,
}: {
  sql: Sql
  provider: ProviderPort
  redirectUri: string
  publicEvidenceBaseUrl?: string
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
    if (token === null) return noStoreJson(c, { error: 'unauthorized' }, 401)
    const session: ResolvedSession | null = await resolveSession(sql, token)
    if (session === null) return noStoreJson(c, { error: 'unauthorized' }, 401)
    c.set('session', { token, userId: session.userId, roles: [...session.roles] })
    return next()
  }

  // Widen no-store to every /account/* path (design §4.4): auth callbacks,
  // sessions, and Option B personal sync responses must never sit in any cache.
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
      return c.body(null, 204)
    }
  )

  app.get(
    '/account/signin',
    describeRoute({
      description:
        "Begins the OIDC authorization-code flow: plants the short-lived transaction cookie (state, PKCE verifier, nonce, and optional sanitized returnTo) and redirects to the provider's authorization endpoint. No session required.",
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
        await pkceS256Challenge(verifier)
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
        return noStoreJson(c, { error: 'sign_in_failed' }, 400)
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
      const target = sanitizeReturnTo(tx.returnTo) ?? '/account/me'
      c.header('set-cookie', sessionCookie(token))
      c.header('set-cookie', clearedOidcTxCookie(), { append: true })
      return c.redirect(target, 303)
    }
  )

  // --- Option B Personal Settings ---

  app.get(
    '/account/settings',
    describeRoute({
      description:
        'Reads the authenticated account preferences (locale and preferred retailer region).',
      responses: {
        200: {
          description: 'Current user settings or defaults when none saved yet.',
          content: { 'application/json': { schema: resolver(userSettingsResponseSchema) } },
        },
        401: errorResponse('Unauthenticated.'),
      },
    }),
    async (c) => {
      const session = c.get('session')
      const settings = await getUserSettings(sql, actorFromSession(session))
      return c.json(settings)
    }
  )

  app.patch(
    '/account/settings',
    describeRoute({
      description:
        'Upserts or updates user preferences (locale and retailerRegionId) with optional expectedVersion concurrency check.',
      responses: {
        200: {
          description: 'Updated user settings.',
          content: { 'application/json': { schema: resolver(userSettingsResponseSchema) } },
        },
        400: errorResponse('Invalid request body or unknown retailerRegionId.'),
        401: errorResponse('Unauthenticated.'),
        409: errorResponse('Optimistic concurrency version conflict.'),
      },
    }),
    validator('json', patchUserSettingsSchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const body = c.req.valid('json')
      try {
        const settings = await patchUserSettings(sql, actorFromSession(session), body)
        return c.json(settings)
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  // --- Option B Personal Watchlists ---

  app.get(
    '/account/watchlists',
    describeRoute({
      description:
        'Returns personal watchlists and items hydrated with live canonical product status and current keyword match counts/examples.',
      responses: {
        200: {
          description: 'Personal watchlists with hydrated items.',
          content: { 'application/json': { schema: resolver(watchlistsResponseSchema) } },
        },
        400: errorResponse('Invalid query parameters.'),
        401: errorResponse('Unauthenticated.'),
      },
    }),
    validator('query', hydrationQuerySchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const query = c.req.valid('query')
      const { watchlists, settingsRegionId } = await listUserWatchlistsWithItems(
        sql,
        actorFromSession(session)
      )
      const effectiveRegionId = query.regionId ?? settingsRegionId ?? undefined
      const productIds: string[] = []
      const keywords: string[] = []
      for (const entry of watchlists) {
        for (const item of entry.items) {
          if (item.kind === 'product' && item.productId !== null) productIds.push(item.productId)
          if (item.kind === 'keyword' && item.keyword !== null) keywords.push(item.keyword.trim())
        }
      }
      const [productStates, keywordMatches] = await Promise.all([
        resolvePublicProductsByIds(sql, {
          productIds,
          retailerRegionId: effectiveRegionId,
          asOf: query.asOf,
          publicEvidenceBaseUrl,
        }),
        countCurrentKeywordMatches(sql, {
          keywords,
          retailerRegionId: effectiveRegionId,
          asOf: query.asOf,
          exampleLimit: 3,
          publicEvidenceBaseUrl,
        }),
      ])

      return c.json({
        watchlists: watchlists.map(({ watchlist, items }) => ({
          id: watchlist.id,
          name: watchlist.name,
          isDefault: watchlist.isDefault,
          version: watchlist.version,
          createdAt: watchlist.createdAt.toISOString(),
          updatedAt: watchlist.updatedAt.toISOString(),
          items: items.map((item) => {
            const productState =
              item.kind === 'product' && item.productId !== null
                ? (productStates.get(item.productId) ?? null)
                : null
            const kwSummary =
              item.kind === 'keyword' && item.keyword !== null
                ? (keywordMatches.get(item.keyword.trim()) ?? null)
                : null
            return {
              ...toWatchlistItemDto(item),
              productState: productState
                ? {
                    exists: productState.exists,
                    status: productState.status,
                    product: productState.product,
                    currentOfferCount: productState.currentOfferCount,
                    currentOffers: productState.currentOffers,
                  }
                : null,
              keywordMatch:
                item.kind === 'keyword'
                  ? {
                      matchCount: kwSummary?.matchCount ?? 0,
                      examples: kwSummary?.examples ?? [],
                    }
                  : null,
            }
          }),
        })),
      })
    }
  )

  app.post(
    '/account/watchlists/items',
    describeRoute({
      description:
        'Idempotently adds a product or keyword item to the default (or specified) personal watchlist (max 200 items/watchlist).',
      responses: {
        200: {
          description: 'Item already existed in watchlist (idempotent return).',
          content: { 'application/json': { schema: resolver(addWatchlistItemResponseSchema) } },
        },
        201: {
          description: 'Item added to watchlist.',
          content: { 'application/json': { schema: resolver(addWatchlistItemResponseSchema) } },
        },
        400: errorResponse('Invalid request body or unknown productId.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('Target watchlist not found.'),
        409: errorResponse('Watchlist item limit (200) exceeded.'),
      },
    }),
    validator('json', addWatchlistItemBodySchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const body = c.req.valid('json')
      try {
        const result = await addWatchlistItem(sql, actorFromSession(session), body)
        return c.json(
          { item: toWatchlistItemDto(result.item), created: result.created },
          result.created ? 201 : 200
        )
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.delete(
    '/account/watchlists/items/:itemId',
    describeRoute({
      description: 'Deletes a personal watchlist item owned by the user.',
      responses: {
        204: { description: 'Watchlist item deleted.' },
        400: errorResponse('Invalid itemId.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('Watchlist item not found.'),
      },
    }),
    validator('param', itemIdParamSchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const { itemId } = c.req.valid('param')
      const deleted = await removeWatchlistItem(sql, actorFromSession(session), itemId)
      if (!deleted) return noStoreJson(c, { error: 'not_found' }, 404)
      return c.body(null, 204)
    }
  )

  // --- Option B Personal Shopping Lists ---

  app.get(
    '/account/lists',
    describeRoute({
      description:
        'Returns all personal shopping lists and items hydrated with live offer truth status (current/expired/withdrawn/hidden; non-current offers return empty currentPrices) and product status.',
      responses: {
        200: {
          description: 'Personal shopping lists with hydrated items.',
          content: { 'application/json': { schema: resolver(listsResponseSchema) } },
        },
        400: errorResponse('Invalid query parameters.'),
        401: errorResponse('Unauthenticated.'),
      },
    }),
    validator('query', hydrationQuerySchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const query = c.req.valid('query')
      const { lists, settingsRegionId } = await listUserShoppingListsWithItems(
        sql,
        actorFromSession(session)
      )
      const effectiveRegionId = query.regionId ?? settingsRegionId ?? undefined
      const offerIds: string[] = []
      const productIds: string[] = []
      for (const entry of lists) {
        for (const item of entry.items) {
          if (item.kind === 'offer' && item.offerId !== null) offerIds.push(item.offerId)
          if (item.kind === 'product' && item.productId !== null) productIds.push(item.productId)
        }
      }
      const [offerStates, productStates] = await Promise.all([
        resolvePublicOffersByIds(sql, {
          offerIds,
          retailerRegionId: effectiveRegionId,
          asOf: query.asOf,
          publicEvidenceBaseUrl,
        }),
        resolvePublicProductsByIds(sql, {
          productIds,
          retailerRegionId: effectiveRegionId,
          asOf: query.asOf,
          publicEvidenceBaseUrl,
        }),
      ])

      return c.json({
        lists: lists.map(({ list, items }) => ({
          ...toListSummaryDto(list),
          items: items.map((item) => {
            const offerState =
              item.kind === 'offer' && item.offerId !== null
                ? (offerStates.get(item.offerId) ?? null)
                : null
            const productState =
              item.kind === 'product' && item.productId !== null
                ? (productStates.get(item.productId) ?? null)
                : null
            return {
              ...toListItemDto(item),
              offerStatus: offerState ? offerState.offerStatus : null,
              offer: offerState ? offerState.offer : null,
              currentPrices: offerState ? offerState.currentPrices : [],
              productState: productState
                ? {
                    exists: productState.exists,
                    status: productState.status,
                    product: productState.product,
                    currentOfferCount: productState.currentOfferCount,
                    currentOffers: productState.currentOffers,
                  }
                : null,
            }
          }),
        })),
      })
    }
  )

  app.post(
    '/account/lists',
    describeRoute({
      description: 'Creates a non-default personal shopping list (max 20 lists per user).',
      responses: {
        201: {
          description: 'List created.',
          content: { 'application/json': { schema: resolver(listMutationResponseSchema) } },
        },
        400: errorResponse('Invalid request body.'),
        401: errorResponse('Unauthenticated.'),
        409: errorResponse('User shopping list limit (20) exceeded.'),
      },
    }),
    validator('json', createListBodySchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const body = c.req.valid('json')
      try {
        const list = await createShoppingList(sql, actorFromSession(session), body)
        return c.json({ list: toListSummaryDto(list) }, 201)
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.patch(
    '/account/lists/:listId',
    describeRoute({
      description:
        'Renames a personal shopping list with optional expectedVersion concurrency check.',
      responses: {
        200: {
          description: 'List updated.',
          content: { 'application/json': { schema: resolver(listMutationResponseSchema) } },
        },
        400: errorResponse('Invalid path or body.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('List not found.'),
        409: errorResponse('Optimistic concurrency version conflict.'),
      },
    }),
    validator('param', listIdParamSchema, validationHook),
    validator('json', patchListBodySchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const { listId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const list = await renameShoppingList(sql, actorFromSession(session), { listId, ...body })
        return c.json({ list: toListSummaryDto(list) })
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.delete(
    '/account/lists/:listId',
    describeRoute({
      description: 'Deletes a non-default personal shopping list (400 if targeting default list).',
      responses: {
        204: { description: 'List deleted.' },
        400: errorResponse('Invalid listId or cannot delete default list.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('List not found.'),
      },
    }),
    validator('param', listIdParamSchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const { listId } = c.req.valid('param')
      try {
        await removeShoppingList(sql, actorFromSession(session), listId)
        return c.body(null, 204)
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.post(
    '/account/lists/:listId/items',
    describeRoute({
      description:
        'Adds an offer, product, or custom item to a personal shopping list (max 200 items/list).',
      responses: {
        201: {
          description: 'Item added.',
          content: { 'application/json': { schema: resolver(listItemMutationResponseSchema) } },
        },
        400: errorResponse('Invalid payload or unknown offerId/productId.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('List not found.'),
        409: errorResponse('Shopping list item limit (200) exceeded.'),
      },
    }),
    validator('param', listIdParamSchema, validationHook),
    validator('json', addListItemBodySchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const { listId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const item = await addShoppingListItem(sql, actorFromSession(session), { listId, ...body })
        return c.json({ item: toListItemDto(item) }, 201)
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.patch(
    '/account/lists/:listId/items/:itemId',
    describeRoute({
      description:
        'Updates quantity, unitLabel, checked, note, or customLabel (custom items only) with optional expectedVersion check.',
      responses: {
        200: {
          description: 'Item updated.',
          content: { 'application/json': { schema: resolver(listItemMutationResponseSchema) } },
        },
        400: errorResponse('Invalid params, body, or customLabel update on non-custom item.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('List item not found.'),
        409: errorResponse('Optimistic concurrency version conflict.'),
      },
    }),
    validator('param', listItemParamsSchema, validationHook),
    validator('json', patchListItemBodySchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const { listId, itemId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const item = await updateShoppingListItem(sql, actorFromSession(session), {
          listId,
          itemId,
          ...body,
        })
        return c.json({ item: toListItemDto(item) })
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.delete(
    '/account/lists/:listId/items/:itemId',
    describeRoute({
      description: 'Deletes an item from a personal shopping list.',
      responses: {
        204: { description: 'Item deleted.' },
        400: errorResponse('Invalid listId or itemId.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('List item not found.'),
      },
    }),
    validator('param', listItemParamsSchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const { listId, itemId } = c.req.valid('param')
      const deleted = await removeShoppingListItem(sql, actorFromSession(session), listId, itemId)
      if (!deleted) return noStoreJson(c, { error: 'not_found' }, 404)
      return c.body(null, 204)
    }
  )

  // --- Option B Guest Import & Account Export ---

  app.post(
    '/account/import/preview',
    describeRoute({
      description:
        'Read-only dry run comparing a schemaVersion=1 guest snapshot against the signed-in account (zero DB writes).',
      responses: {
        200: {
          description: 'Deduplication diff and material-conflict recommendation.',
          content: { 'application/json': { schema: resolver(importPreviewResponseSchema) } },
        },
        400: errorResponse('Invalid guest snapshot.'),
        401: errorResponse('Unauthenticated.'),
      },
    }),
    validator('json', guestSnapshotSchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const snapshot = c.req.valid('json')
      const diff = await previewGuestImport(sql, actorFromSession(session), snapshot)
      return c.json(diff)
    }
  )

  app.post(
    '/account/import',
    describeRoute({
      description:
        'Atomically imports selected guest state into the signed-in account in one transaction without overwriting existing account rows.',
      responses: {
        200: {
          description: 'Import receipt.',
          content: { 'application/json': { schema: resolver(importCommitResponseSchema) } },
        },
        400: errorResponse('Invalid import request.'),
        401: errorResponse('Unauthenticated.'),
        409: errorResponse('List or item capacity limit exceeded.'),
      },
    }),
    validator('json', importCommitBodySchema, validationHook),
    async (c) => {
      const session = c.get('session')
      const body = c.req.valid('json')
      try {
        const receipt = await commitGuestImport(sql, actorFromSession(session), body)
        return c.json(receipt)
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.get(
    '/account/export',
    describeRoute({
      description:
        'Downloads a JSON export of the authenticated account profile, settings, watchlists, and shopping lists.',
      responses: {
        200: {
          description: 'Downloadable JSON export of personal account state.',
          content: { 'application/json': { schema: resolver(personalExportResponseSchema) } },
        },
        401: errorResponse('Unauthenticated.'),
      },
    }),
    async (c) => {
      const session = c.get('session')
      const payload = await buildPersonalExport(sql, actorFromSession(session), session.roles)
      if (payload === null) return noStoreJson(c, { error: 'unauthorized' }, 401)
      c.header('content-disposition', 'attachment; filename="rumaq-account-export.json"')
      c.header('cache-control', 'no-store')
      return c.json(payload)
    }
  )

  return app
}
