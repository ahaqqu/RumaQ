// The publication feature's only importable surface (architecture rule
// R11): the batch state writes, the commit (one transaction per approved
// batch), the R8 pointer read and the R9 current-offer/as-of read (design
// §4.3 — the one current-offer primitive every later consumer inherits).
export {
  commitApprovedPublicationBatchIdempotent,
  commitPublicationBatch,
  getInternalPublicationBatchPreflight,
  BatchNotFoundError,
  BatchNotApprovedError,
  ManifestMismatchError,
  VersionNotAcceptableError,
  NothingToWithdrawError,
} from './service'
export type {
  InternalBatchPreflightSummary,
  PublicationItem,
  PublicationFaultHooks,
  PublicationCommitResult,
} from './service'
export {
  insertPublicationBatch,
  approvePublicationBatch,
  listVisiblePointersForSource,
  getPublishedPointer,
  listCurrentOffers,
  getPublicMeta,
  getPublicHome,
  queryPublicOffers,
  queryPublicCampaigns,
  getPublicCampaignById,
  getPublicProductById,
  resolvePublicOffersByIds,
  resolvePublicProductsByIds,
  countCurrentKeywordMatches,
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
export {
  isStrictIsoDate,
  isStrictIsoTimestamp,
  decodeOfferCursor,
  decodeCampaignCursor,
} from './public-helpers'
export { InvalidCursorError } from './public-types'
export type {
  OfferSort,
  CampaignStatusFilter,
  PublicCampaignStatus,
  PublicProductStatus,
  HydratedOfferStatus,
  HydratedProductStatus,
  PublicProductImageKind,
  PublicProductImage,
  PublicProductSummary,
  PublicPrice,
  PublicEvidenceRef,
  PublicOffer,
  PublicCampaignSummary,
  CampaignPageEvidence,
  PageInfo,
  PublicMetaResponse,
  PublicHomeResponse,
  PublicOffersResponse,
  PublicCampaignsResponse,
  PublicCampaignDetailResponse,
  PublicProductDetailResponse,
  PublicReadEnvelope,
  QueryPublicOffersInput,
  ResolvedPublicOfferState,
  ResolvedPublicProductState,
  KeywordMatchSummary,
} from './public-types'
