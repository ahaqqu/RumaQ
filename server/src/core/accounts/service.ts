import { newId } from '../../domain'
import { withTenant } from '../../platform/db'
import type { OidcIdentity } from '../../platform/auth'
import * as repository from './repository'

// The session spine's knobs (plan-R5, decided reading 7): a weekly
// idle window, a monthly absolute bound. No env knob in Phase 2 —
// there is no host yet; R10/Phase 3 can add one additively.
export const IDLE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000
export const ABSOLUTE_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000

export type ResolvedSession = { readonly userId: string; readonly roles: readonly string[] }

function randomToken(): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return bytes
}

// The ArrayBuffer generic is load-bearing: subtle.digest's BufferSource
// does not accept the default Uint8Array<ArrayBufferLike> spelling.
async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
}

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function decodeBase64url(token: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(token.replaceAll('-', '+').replaceAll('_', '/'))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

// The sign-in core (used by PR-2's callback route; exercised here by
// tests): identity (issuer, subject) resolves to at most one user —
// email is display-only and never a key — and the session stores only
// the hash of a fresh 32-byte token.
export async function createSessionForIdentity(
  sql: repository.Sql,
  identity: OidcIdentity,
  meta: { createdIp: string | null; userAgent: string | null }
): Promise<{ token: string; userId: string }> {
  const token = randomToken()
  const tokenHash = await sha256(token)
  const absoluteExpiresAt = new Date(Date.now() + ABSOLUTE_LIFETIME_MS)
  // One transaction for the whole sign-in: identity upsert and session
  // insert commit together or not at all. The new user's row carries no
  // tenant key of its own beyond its id: private.users is RLS-scoped by
  // the owner policy, so the insert runs inside withTenant — without the
  // GUC the WITH CHECK evaluates to NULL and PostgreSQL raises 42501
  // (plan-R5 amendment A1). The session insert needs no GUC: sessions is
  // RLS-exempt.
  const userId = await sql.begin(async (tx) => {
    const existing = await repository.findUserByIdentity(tx, identity)
    const userId = existing ?? newId()
    if (existing === null) {
      await withTenant(tx, { userId }, async () => {
        await repository.insertUserWithIdentity(tx, { userId, identity })
      })
    }
    await repository.insertSession(tx, {
      tokenHash,
      userId,
      absoluteExpiresAt,
      createdIp: meta.createdIp,
      userAgent: meta.userAgent,
    })
    return userId
  })
  return { token: base64url(token), userId }
}

// Per-request resolution, cached nowhere (decided reading 10): the
// touch is the expiry check; roles are re-read every time, so a removal
// applies on the next request by construction.
export async function resolveSession(
  sql: repository.Sql,
  token: string
): Promise<ResolvedSession | null> {
  const bytes = decodeBase64url(token)
  if (bytes === null) return null
  const tokenHash = await sha256(bytes)
  const touched = await repository.touchSession(sql, {
    tokenHash,
    idleSeconds: IDLE_WINDOW_MS / 1000,
  })
  if (touched === null) return null
  const roles = await repository.rolesFor(sql, touched.userId)
  return { userId: touched.userId, roles }
}

export async function terminateSession(sql: repository.SqlOrTx, token: string): Promise<boolean> {
  const bytes = decodeBase64url(token)
  if (bytes === null) return false
  return repository.deleteSession(sql, await sha256(bytes))
}

export async function terminateAllSessionsForUser(
  sql: repository.SqlOrTx,
  userId: string
): Promise<number> {
  return repository.deleteSessionsForUser(sql, userId)
}
