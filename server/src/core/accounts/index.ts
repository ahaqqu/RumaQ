// The accounts feature's only importable surface (design §3.3): the
// session spine. Everything reaches these tables through this barrel,
// and only this feature's repository names them (architecture R13).
export {
  createSessionForIdentity,
  resolveSession,
  terminateSession,
  terminateAllSessionsForUser,
  listAccountsForRoleAdmin,
  grantAdminRole,
  revokeAdminRole,
  UserNotFoundError,
  LastAdminRevocationError,
  InvalidRoleOperationError,
  OPERATOR_SYSTEM_ACTOR_ID,
  IDLE_WINDOW_MS,
  ABSOLUTE_LIFETIME_MS,
} from './service'
export type {
  ResolvedSession,
  GrantAdminRoleInput,
  GrantAdminRoleResult,
  RevokeAdminRoleInput,
  RevokeAdminRoleResult,
} from './service'
export { grantPlatformRole, userOwnRow } from './repository'
export type {
  Sql,
  TransactionSql,
  SqlOrTx,
  AccountIdentitySummary,
  AccountRoleSummary,
  ListAccountsFilter,
  RoleAccountSelector,
  RoleAccountRecord,
} from './repository'
