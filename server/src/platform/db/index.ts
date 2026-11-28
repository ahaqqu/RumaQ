import postgres, { type Sql, type TransactionSql } from 'postgres'

export function createDatabase(url: string, { max = 10 }: { max?: number } = {}): Sql {
  return postgres(url, {
    max,
    connect_timeout: 2,
    idle_timeout: 5,
    onnotice() {},
    connection: { statement_timeout: 30_000 },
  })
}

export async function databaseReady(sql: Sql, timeoutMs = 2000): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const query = sql`select 1`.then(
      () => true,
      () => false
    )
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs)
    })
    return await Promise.race([query, timeout])
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer)
    }
  }
}

export async function closeDatabase(sql: Sql): Promise<void> {
  await sql.end({ timeout: 5 })
}

// withTenant (design §5.4 item 6): the tenant context is transaction-
// local, so a pooled connection cannot leak it. The caller opens the
// transaction (one sql.begin per request, read-only for GETs) and hands
// it in; the GUCs are set first, inside that transaction, before the
// operation's SQL runs. An operation on a tenant-scoped table without an
// actor fails here, before any of it executes. A missing setting on the
// database side yields an empty session view: deny by default. The
// transaction is accepted as either connection kind: sql.begin hands its
// callback a TransactionSql, and the helper is generic over whichever the
// caller holds, so fn sees the same object it was handed.
export type TenantActor = { userId: string; role?: string; requestId?: string }

export async function withTenant<T, TX extends Sql | TransactionSql>(
  tx: TX,
  actor: TenantActor,
  fn: (tx: TX) => Promise<T>
): Promise<T> {
  if (actor.userId === '') {
    throw new Error('withTenant: an operation on a tenant-scoped table requires an actor')
  }
  await tx`select set_config('rumaq.user_id', ${actor.userId}, true)`
  await tx`select set_config('rumaq.actor_role', ${actor.role ?? ''}, true)`
  await tx`select set_config('rumaq.request_id', ${actor.requestId ?? ''}, true)`
  return fn(tx)
}
