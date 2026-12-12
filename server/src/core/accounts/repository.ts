import type { Sql, TransactionSql } from 'postgres'

export type SqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

// The only home of the three exempt tables (design §5.4 item 6):
// auth_identities, sessions, user_roles. Their lookup precedes any
// tenant context, so RLS cannot protect them; the R13 architecture pin
// and the grants are their protection. Every non-string parameter is
// cast explicitly — the v4 discipline (design §8 item 1).

export async function findUserByIdentity(
  tx: TransactionSql,
  identity: { issuer: string; subject: string }
): Promise<string | null> {
  const rows = await tx`select user_id from private.auth_identities
    where issuer = ${identity.issuer} and subject = ${identity.subject}`
  const row = rows[0] as { user_id: string } | undefined
  return row?.user_id ?? null
}

export async function insertUserWithIdentity(
  tx: TransactionSql,
  {
    userId,
    identity,
  }: {
    userId: string
    identity: { issuer: string; subject: string; email: string | null }
  }
): Promise<void> {
  await tx`insert into private.users (id, email) values (${userId}::uuid, ${identity.email})`
  await tx`insert into private.auth_identities (issuer, subject, user_id)
    values (${identity.issuer}, ${identity.subject}, ${userId}::uuid)`
}

export async function insertSession(
  tx: TransactionSql,
  {
    tokenHash,
    userId,
    absoluteExpiresAt,
    createdIp,
    userAgent,
  }: {
    tokenHash: Uint8Array
    userId: string
    absoluteExpiresAt: Date
    createdIp: string | null
    userAgent: string | null
  }
): Promise<void> {
  await tx`insert into private.sessions
    (token_hash, user_id, absolute_expires_at, created_ip, user_agent)
    values (${tokenHash}::bytea, ${userId}::uuid, ${absoluteExpiresAt}::timestamptz, ${createdIp}, ${userAgent})`
}

// Authentication is the touch: one statement whose WHERE clause is the
// whole expiry contract (existence, absolute window, idle window —
// measured against the pre-update last_seen_at) and whose SET advances
// the idle clock atomically. Zero rows: anonymous, revoked or expired.
export async function touchSession(
  sql: Sql,
  { tokenHash, idleSeconds }: { tokenHash: Uint8Array; idleSeconds: number }
): Promise<{ userId: string } | null> {
  const rows = await sql`update private.sessions set last_seen_at = now()
    where token_hash = ${tokenHash}::bytea
      and absolute_expires_at > now()
      and last_seen_at > now() - make_interval(secs => ${idleSeconds}::int)
    returning user_id`
  const row = rows[0] as { user_id: string } | undefined
  return row === undefined ? null : { userId: row.user_id }
}

export async function rolesFor(sql: Sql, userId: string): Promise<string[]> {
  const rows =
    await sql`select role from private.user_roles where user_id = ${userId}::uuid order by role`
  return rows.map((row) => (row as { role: string }).role)
}

/** Out-of-band / test helper: requires migrator (or owner) SQL handle; rumaq_app has SELECT only. */
export async function grantPlatformRole(
  sql: SqlOrTx,
  userId: string,
  role: 'admin'
): Promise<void> {
  await sql`
    insert into private.user_roles (user_id, role)
    values (${userId}::uuid, ${role})
    on conflict do nothing`
}

export async function deleteSession(sql: SqlOrTx, tokenHash: Uint8Array): Promise<boolean> {
  const rows = await sql`delete from private.sessions
    where token_hash = ${tokenHash}::bytea returning user_id`
  return rows.length > 0
}

export async function deleteSessionsForUser(sql: SqlOrTx, userId: string): Promise<number> {
  const rows = await sql`delete from private.sessions where user_id = ${userId}::uuid`
  return rows.count
}

// Runs inside withTenant (private.users is RLS-scoped by the owner
// policy; the GUC is what makes the row visible).
export async function userOwnRow(
  tx: TransactionSql,
  userId: string
): Promise<{ id: string; email: string | null } | null> {
  const rows = await tx`select id, email from private.users where id = ${userId}::uuid`
  const row = rows[0] as { id: string; email: string | null } | undefined
  return row ?? null
}
