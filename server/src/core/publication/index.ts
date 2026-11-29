// The publication feature's only importable surface (architecture rule
// R11): the batch state writes, the commit (one transaction per approved
// batch), and the R8 pointer read. The current-offer/as-of query of
// design §4.3 is R9's — R8 exposes tables, pointer columns and repository
// signatures only.
export {
  commitPublicationBatch,
  BatchNotFoundError,
  BatchNotApprovedError,
  ManifestMismatchError,
  VersionNotAcceptableError,
  NothingToWithdrawError,
} from './service'
export type { PublicationItem, PublicationFaultHooks, PublicationCommitResult } from './service'
export {
  insertPublicationBatch,
  approvePublicationBatch,
  listVisiblePointersForSource,
  getPublishedPointer,
} from './repository'
export type {
  PublicationSql,
  PublicationSqlOrTx,
  PublicationTx,
  PublicationAction,
  PublicationItemRow,
  PublishedPointer,
  LockedPublicationBatch,
} from './repository'
