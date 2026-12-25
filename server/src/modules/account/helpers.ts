import type { Context } from 'hono'
import { resolver } from 'hono-openapi'
import {
  HouseholdForbiddenRoleError,
  HouseholdModuleDisabledError,
  HouseholdModuleNotFoundError,
  HouseholdPurgeConfirmationError,
  HouseholdVersionConflictError,
} from '../../core/households'
import {
  PantryInvalidInputError,
  PantryInvalidReferenceError,
  PantryItemNotFoundError,
  PantryLimitExceededError,
  PantryVersionConflictError,
} from '../../core/pantry'
import {
  CannotDeleteDefaultListError,
  InvalidKeywordError,
  InvalidListItemMutationError,
  InvalidReferenceError,
  LimitExceededError,
  PersonalNotFoundError,
  VersionConflictError,
  type ShoppingListItemRow,
  type ShoppingListRow,
  type WatchlistItemRow,
} from '../../core/personal'
import { sanitizeReturnTo } from '../../domain'
import { noStoreJson, type ServeBindings } from '../../platform/http'
import { accountErrorSchema } from './schemas'

export const SESSION_COOKIE = '__Host-rumaq_v2_session'
export const SESSION_HINT_COOKIE = 'rumaq_session_hint'
export const OIDC_TX_COOKIE = '__Host-rumaq_v2_oidc_tx'

export type OidcTx = { state: string; verifier: string; nonce: string; returnTo?: string }
export type SessionContext = { token: string; userId: string; roles: string[] }
export type AccountEnv = { Variables: { session: SessionContext }; Bindings: ServeBindings }

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax`
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
}

// Non-secret client-readable presence hint so cold catalog pages know whether to
// query /account/me without firing 401 noise for guests (never HttpOnly).
export function sessionHintCookie(secure = true): string {
  return `${SESSION_HINT_COOKIE}=1; Path=/;${secure ? ' Secure;' : ''} SameSite=Lax`
}

export function clearedSessionHintCookie(secure = true): string {
  return `${SESSION_HINT_COOKIE}=; Path=/;${secure ? ' Secure;' : ''} SameSite=Lax; Max-Age=0`
}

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

export function encodeOidcTx(tx: OidcTx): string {
  return base64url(new TextEncoder().encode(JSON.stringify(tx)))
}

export function decodeOidcTx(value: string): OidcTx | null {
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

export function cookieValueFrom(request: Request, name: string): string | null {
  const header = request.headers.get('cookie')
  if (header === null) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return null
}

export function randomB64u(byteLength: number): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return base64url(bytes)
}

// S256 (RFC 7636): the challenge is the base64url sha256 of the verifier.
export async function pkceS256Challenge(verifier: string): Promise<string> {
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

export function validationHook(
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

export function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: resolver(accountErrorSchema) } },
  }
}

export function mapPersonalError(c: Context, error: unknown): Response {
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

export function mapHouseholdError(c: Context, error: unknown): Response {
  if (error instanceof HouseholdModuleDisabledError) {
    return noStoreJson(
      c,
      { error: 'module_disabled', moduleKey: error.moduleKey, message: error.message },
      403
    )
  }
  if (error instanceof HouseholdForbiddenRoleError) {
    return noStoreJson(c, { error: 'forbidden_role', message: error.message }, 403)
  }
  if (error instanceof HouseholdVersionConflictError) {
    return noStoreJson(c, { error: 'version_conflict', message: error.message }, 409)
  }
  if (error instanceof HouseholdModuleNotFoundError) {
    return noStoreJson(
      c,
      { error: 'module_not_found', moduleKey: error.moduleKey, message: error.message },
      404
    )
  }
  if (error instanceof HouseholdPurgeConfirmationError) {
    return noStoreJson(c, { error: 'invalid_purge_confirmation', message: error.message }, 400)
  }
  throw error
}

export function mapPantryError(c: Context, error: unknown): Response {
  if (error instanceof HouseholdModuleDisabledError) {
    return noStoreJson(
      c,
      { error: 'module_disabled', moduleKey: error.moduleKey, message: error.message },
      403
    )
  }
  if (error instanceof PantryItemNotFoundError) {
    return noStoreJson(c, { error: 'not_found', message: error.message }, 404)
  }
  if (error instanceof PantryVersionConflictError) {
    return noStoreJson(c, { error: 'version_conflict', message: error.message }, 409)
  }
  if (error instanceof PantryLimitExceededError) {
    return noStoreJson(c, { error: 'limit_exceeded', message: error.message }, 409)
  }
  if (error instanceof PantryInvalidReferenceError) {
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
  if (error instanceof PantryInvalidInputError) {
    return noStoreJson(c, { error: 'bad_request', message: error.message }, 400)
  }
  throw error
}

export function actorFromSession(session: SessionContext) {
  return { userId: session.userId, role: session.roles[0] ?? '', requestId: '' }
}

export function toWatchlistItemDto(row: WatchlistItemRow) {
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

export function toListSummaryDto(row: ShoppingListRow) {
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

export function toListItemDto(row: ShoppingListItemRow) {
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
