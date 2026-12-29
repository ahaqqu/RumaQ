// The product-images feature's only importable surface (architecture rule R11):
// product image candidate recording/lookup and human-only selection/manual upload
// with automatic evidence pinning on app.products.
export {
  ImageCandidateAlreadyDecidedError,
  ImageCandidateNotFoundError,
  ImageReleaseNotFoundError,
  ImageTargetNotFoundError,
  InvalidImageCandidateRuleError,
  ProductImageCandidateMismatchError,
  ProductMergedForImageError,
  ProductNotFoundForImageError,
  ProductVersionConflictError,
  clearProductImageForProduct,
  ingestProductImageCandidate,
  recordProductImageCandidate,
  selectProductImageCandidate,
  selectProductImageCandidateTx,
  setManualProductImage,
  uploadProductImageCandidate,
} from './service'
export type { RecordImageCandidateInput, UploadProductImageCandidateInput } from './service'
export {
  findImageCandidateById,
  findImageCandidateByTargetSha,
  findSelectedImageCandidate,
  insertImageCandidate,
  listImageCandidates,
  rejectPendingCandidatesForProductTx,
} from './repository'
export type {
  BrandMatchStatus,
  ImageCandidateStatus,
  ImageSource,
  ImageTargetType,
  ProductImageCandidateRow,
  ProductImageKind,
  ProductImagesSql,
  ProductImagesSqlOrTx,
  ProductImagesTx,
} from './repository'
