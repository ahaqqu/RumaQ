// The offers feature's only importable surface (architecture rule R11):
// the offer lineage, the reviewed versions and their child rows, and the
// submit/accept/reject flows. The current-offer read is R9's; R8 exposes
// tables and repository signatures only.
export {
  submitOfferVersionForReview,
  acceptOfferVersion,
  rejectOfferVersion,
  IllegalOfferTransitionError,
  AcceptanceIncompleteError,
  OfferVersionConflictError,
} from './service'
export {
  insertOffer,
  insertOfferVersion,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  insertOfferVersionEvidence,
  lockOfferVersion,
  updateOfferVersionState,
  findAcceptedVersion,
} from './repository'
export type {
  OffersSql,
  OffersSqlOrTx,
  OffersTx,
  OfferVersionState,
  PriceBasis,
  ReferenceBasis,
  ValidDuring,
  LockedOfferVersion,
} from './repository'
