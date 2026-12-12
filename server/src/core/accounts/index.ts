// The accounts feature's only importable surface (design §3.3): the
// session spine. Everything reaches these tables through this barrel,
// and only this feature's repository names them (architecture R13).
export {
  createSessionForIdentity,
  resolveSession,
  terminateSession,
  terminateAllSessionsForUser,
  IDLE_WINDOW_MS,
  ABSOLUTE_LIFETIME_MS,
} from './service'
export type { ResolvedSession } from './service'
export { grantPlatformRole, userOwnRow } from './repository'
export type { Sql, TransactionSql, SqlOrTx } from './repository'
