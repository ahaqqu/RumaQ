import type { Sql, TransactionSql } from 'postgres'

export type SqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

// The only home of the three exempt tables (design §5.4 item 6):
// auth_identities, sessions, user_roles. Their lookup precedes any
// tenant context, so RLS cannot protect them; the R13 architecture pin
// and the grants are their protection. Every non-string parameter is
// cast explicitly — the v4 discipline (design §8 item 1).

export async function findUserByIdentity(
  tx: SqlOrTx,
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

export async function rolesFor(sql: SqlOrTx, userId: string): Promise<string[]> {
  const rows =
    await sql`select role from private.user_roles where user_id = ${userId}::uuid order by role`
  return rows.map((row) => (row as { role: string }).role)
}

export interface AccountIdentitySummary {
  readonly issuer: string
  readonly subject: string
}

export interface AccountRoleSummary {
  readonly userId: string
  readonly email: string | null
  readonly createdAt: Date
  readonly identities: readonly AccountIdentitySummary[]
  readonly roles: readonly string[]
  readonly activeSessionCount: number
}

export interface ListAccountsFilter {
  readonly issuer?: string
  readonly role?: 'admin'
  readonly idleSeconds?: number
}

export type RoleAccountSelector =
  | { readonly userId: string }
  | { readonly issuer: string; readonly subject: string }

export interface RoleAccountRecord {
  readonly userId: string
  readonly email: string | null
  readonly createdAt: Date
  readonly identities: readonly AccountIdentitySummary[]
  readonly roles: readonly string[]
}

function parseIdentities(raw: unknown): AccountIdentitySummary[] {
  const list = typeof raw === 'string' ? (JSON.parse(raw) as unknown) : raw
  if (!Array.isArray(list)) return []
  return list.map((item) => {
    const entry = item as { issuer: unknown; subject: unknown }
    return { issuer: String(entry.issuer), subject: String(entry.subject) }
  })
}

function parseRoles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.map((role) => String(role))
}

const DEFAULT_IDLE_SECONDS = 7 * 24 * 60 * 60

export async function listAccountsWithRoles(
  sql: SqlOrTx,
  filter?: ListAccountsFilter
): Promise<AccountRoleSummary[]> {
  const issuer = filter?.issuer ?? null
  const role = filter?.role ?? null
  const idleSeconds = filter?.idleSeconds ?? DEFAULT_IDLE_SECONDS
  const rows = await sql`
    select
      u.id as user_id,
      u.email,
      u.created_at,
      coalesce(
        (
          select json_agg(
            json_build_object('issuer', ai.issuer, 'subject', ai.subject)
            order by ai.issuer, ai.subject
          )
          from private.auth_identities ai
          where ai.user_id = u.id
        ),
        '[]'::json
      ) as identities,
      coalesce(
        (
          select array_agg(ur.role order by ur.role)
          from private.user_roles ur
          where ur.user_id = u.id
        ),
        array[]::text[]
      ) as roles,
      (
        select count(*)::int
        from private.sessions s
        where s.user_id = u.id
          and s.absolute_expires_at > now()
          and s.last_seen_at > now() - make_interval(secs => ${idleSeconds}::int)
      ) as active_session_count
    from private.users u
    where (${issuer}::text is null or exists (
      select 1 from private.auth_identities ai
      where ai.user_id = u.id and ai.issuer = ${issuer}
    ))
    and (${role}::text is null or exists (
      select 1 from private.user_roles ur
      where ur.user_id = u.id and ur.role = ${role}
    ))
    order by u.created_at asc, u.id asc`
  return rows.map((row) => {
    const r = row as {
      user_id: string
      email: string | null
      created_at: Date
      identities: unknown
      roles: unknown
      active_session_count: number
    }
    return {
      userId: String(r.user_id),
      email: r.email === null ? null : String(r.email),
      createdAt: new Date(r.created_at),
      identities: parseIdentities(r.identities),
      roles: parseRoles(r.roles),
      activeSessionCount: Number(r.active_session_count),
    }
  })
}

export async function findAccountForRoleOp(
  tx: SqlOrTx,
  selector: RoleAccountSelector
): Promise<RoleAccountRecord | null> {
  const targetUserId =
    'userId' in selector ? selector.userId : await findUserByIdentity(tx, selector)
  if (targetUserId === null) {
    return null
  }
  const rows = await tx`
    select
      u.id as user_id,
      u.email,
      u.created_at,
      coalesce(
        (
          select json_agg(
            json_build_object('issuer', ai.issuer, 'subject', ai.subject)
            order by ai.issuer, ai.subject
          )
          from private.auth_identities ai
          where ai.user_id = u.id
        ),
        '[]'::json
      ) as identities,
      coalesce(
        (
          select array_agg(ur.role order by ur.role)
          from private.user_roles ur
          where ur.user_id = u.id
        ),
        array[]::text[]
      ) as roles
    from private.users u
    where u.id = ${targetUserId}::uuid`
  const row = rows[0] as
    | {
        user_id: string
        email: string | null
        created_at: Date
        identities: unknown
        roles: unknown
      }
    | undefined
  if (row === undefined) {
    return null
  }
  return {
    userId: String(row.user_id),
    email: row.email === null ? null : String(row.email),
    createdAt: new Date(row.created_at),
    identities: parseIdentities(row.identities),
    roles: parseRoles(row.roles),
  }
}

export async function lockAdminRoleRows(tx: TransactionSql): Promise<string[]> {
  const rows = await tx`
    select user_id from private.user_roles
    where role = 'admin'
    order by user_id
    for update`
  return rows.map((row) => String((row as { user_id: string }).user_id))
}

export async function insertPlatformRole(
  tx: SqlOrTx,
  userId: string,
  role: 'admin'
): Promise<boolean> {
  const rows = await tx`
    insert into private.user_roles (user_id, role)
    values (${userId}::uuid, ${role})
    on conflict do nothing
    returning user_id`
  return rows.length > 0
}

export async function deletePlatformRole(
  tx: SqlOrTx,
  userId: string,
  role: 'admin'
): Promise<boolean> {
  const rows = await tx`
    delete from private.user_roles
    where user_id = ${userId}::uuid and role = ${role}
    returning user_id`
  return rows.length > 0
}

/** Out-of-band / test helper: requires migrator (or owner) SQL handle; rumaq_app has SELECT only. */
export async function grantPlatformRole(
  sql: SqlOrTx,
  userId: string,
  role: 'admin'
): Promise<void> {
  await insertPlatformRole(sql, userId, role)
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
