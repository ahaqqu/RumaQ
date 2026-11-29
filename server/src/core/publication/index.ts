// The publication feature's only importable surface (architecture rule
// R11): the batch state writes, the commit (one transaction per approved
// batch), the R8 pointer read and the R9 current-offer/as-of read (design
// §4.3 — the one current-offer primitive every later consumer inherits).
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
  listCurrentOffers,
} from './repository'
export type {
  PublicationSql,
  PublicationSqlOrTx,
  PublicationTx,
  PublicationAction,
  PublicationItemRow,
  PublishedPointer,
  LockedPublicationBatch,
  CurrentOfferRead,
  CurrentOfferSet,
  ListCurrentOffersInput,
} from './repository'
