// The product-images feature's only importable surface (architecture rule R11):
// product image candidate recording/lookup and human-only selection/manual upload
// with automatic evidence pinning on app.products.
export {
  ImageCandidateAlreadyDecidedError,
  ImageCandidateNotFoundError,
  ProductImageCandidateMismatchError,
  ProductNotFoundForImageError,
  ingestProductImageCandidate,
  recordProductImageCandidate,
  selectProductImageCandidate,
  setManualProductImage,
} from './service'
export type { RecordImageCandidateInput } from './service'
export {
  findImageCandidateById,
  findSelectedImageCandidate,
  listImageCandidates,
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
