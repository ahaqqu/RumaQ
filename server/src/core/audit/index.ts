// The audit feature's only importable surface (architecture rule R11):
// the append-only private audit ledger. R8 owns exactly one write path
// (source visibility changes); Phase 5 wires its admin mutations through
// the same repository. The actor columns are the insert trigger's — a
// caller never supplies them, and an insert outside a tenant session is
// refused with 42501.
export { insertAuditEvent } from './repository'
export type { AuditSql, AuditSqlOrTx, AuditTx, AuditEventInput } from './repository'
