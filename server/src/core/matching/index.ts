// The matching feature's only importable surface (architecture rule R11):
// exact active alias lookup, single-SQL pg_trgm candidate search, hard
// blocking persistence, and human-only alias creation/revocation.
export {
  AliasDecisionRequiredError,
  AliasRevocationError,
  createProductAlias,
  evaluateItemMatch,
  recordIdentityMatchCandidates,
  revokeProductAlias,
} from './service'
export type { EvaluateItemMatchInput, EvaluateItemMatchResult } from './service'
export {
  findExactActiveAlias,
  hasIdentityMatchCandidatesForStage,
  insertIdentityMatchCandidate,
  insertProductAlias,
  listActiveProductAliasesForUpdate,
  listIdentityMatchCandidates,
  listProductAliasesWithRetailer,
  markProductAliasRevoked,
  searchTrigramCandidates,
} from './repository'
export type {
  IdentityMatchCandidateRow,
  IdentityMatchStage,
  MatchingSql,
  MatchingSqlOrTx,
  MatchingTx,
  ProductAliasRow,
  ProductCandidateRow,
} from './repository'
