import postgres, { type Sql, type TransactionSql } from 'postgres'
import { newId } from '../../domain'

// The audit ledger's only SQL home (architecture rule R3). The table lives
// in private (system-driven access, no tenant key — the auth_identities
// precedent), so no withTenant of its own: the caller runs inside its own
// withTenant and the actor arrives through the session GUCs.
// `AuditSql` is a re-exported `Sql` type so the service needs no `postgres`
// import (only SQL homes may name it).
export type AuditSql = Sql
export type AuditTx = TransactionSql
export type AuditSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export interface AuditEventInput {
  action: string
  subjectType: string
  subjectId?: string
  actorKind?: 'user' | 'system'
  requestId?: string
  idempotencyKey?: string
  before?: unknown
  after?: unknown
  ip?: string | null
}

// The actor columns are never supplied by the writer: the BEFORE INSERT
// trigger owns them, reading rumaq.user_id / rumaq.actor_role (the R4b
// GUCs) and raising 42501 when the session names none — an audit row is a
// receipt, and a receipt without an actor is a bug. The id is generated
// here (newId(), the only generator).
export async function insertAuditEvent(sql: AuditSqlOrTx, row: AuditEventInput): Promise<void> {
  await sql`
    insert into private.audit_events
      (id, actor_kind, action, subject_type, subject_id, request_id, idempotency_key, before, after, ip)
    values (
      ${newId()}::uuid,
      ${row.actorKind ?? 'user'},
      ${row.action},
      ${row.subjectType},
      ${row.subjectId ?? null}::uuid,
      ${row.requestId ?? null},
      ${row.idempotencyKey ?? null},
      ${row.before === undefined ? null : sql.json(row.before as postgres.JSONValue)}::jsonb,
      ${row.after === undefined ? null : sql.json(row.after as postgres.JSONValue)}::jsonb,
      ${row.ip ?? null}
    )`
}
