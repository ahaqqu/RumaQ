// Pure; no IO.
// The one id generator (design §8 item 4): Bun.randomUUIDv7, because the
// standard randomUUID silently returns v4 on Bun 1.4.0 (banned by the
// architecture test's R8). This is the v7 spelling's only home.
export function newId(): string {
  return Bun.randomUUIDv7()
}

export { sanitizeReturnTo } from './return-to'
export {
  MAX_PRODUCT_IMAGE_ASPECT,
  MAX_PRODUCT_IMAGE_BYTES,
  MAX_PRODUCT_IMAGE_DIM,
  MIN_PRODUCT_IMAGE_ASPECT,
  MIN_PRODUCT_IMAGE_BYTES,
  MIN_PRODUCT_IMAGE_DIM,
  inspectImageBytes,
  validateEvidenceTileDimensions,
  validateManualProductImage,
  validateProductImageDimensions,
} from './image'
export type {
  InspectedImageInfo,
  InspectedImageMimeType,
  ManualImageValidationResult,
} from './image'
export {
  DEFAULT_HOUSEHOLD_NAME,
  KNOWN_HOUSEHOLD_MODULE_KEYS,
  SHIPPED_HOUSEHOLD_MODULE_KEYS,
  canManageHouseholdModules,
  isKnownHouseholdModuleKey,
  isShippedHouseholdModuleKey,
  isValidPurgeConfirmation,
} from './households'
export type {
  HouseholdMemberRole,
  KnownHouseholdModuleKey,
  ShippedHouseholdModuleKey,
} from './households'
export {
  MAX_PANTRY_ITEMS_PER_HOUSEHOLD,
  MAX_PANTRY_QUANTITY,
  MIN_ACTIVE_PANTRY_QUANTITY,
  PANTRY_EXPIRY_STATES,
  PANTRY_ITEM_STATUSES,
  PANTRY_SOON_DAYS,
  PANTRY_STORAGE_LOCATIONS,
  PANTRY_URGENT_DAYS,
  comparePantryItemsForDisplay,
  computePantryExpiry,
  currentWibDate,
} from './pantry'
export type {
  PantryExpiryInfo,
  PantryExpiryState,
  PantryItemStatus,
  PantrySortableItem,
  PantryStorageLocation,
} from './pantry'
export {
  MAX_ITEMS_PER_LIST,
  MAX_ITEMS_PER_WATCHLIST,
  MAX_LISTS_PER_USER,
  computeImportDiff,
  normalizeWatchKeyword,
} from './personal'
export type {
  ExistingShoppingKey,
  ExistingWatchKey,
  GuestShoppingItemInput,
  GuestSnapshotInput,
  GuestWatchItemInput,
  ImportDiffResult,
  PersonalLocale,
  ShoppingConflictStrategy,
  ShoppingDiffAdd,
  ShoppingItemKind,
  WatchDiffAdd,
  WatchItemKind,
} from './personal'
export { hasPwpCue, isPwpCondition, resolvePwpMinSpendIdr } from './pwp'
export type { PwpConditionSource } from './pwp'
export {
  HARD_SAFETY_BLOCKER_CODES,
  MAX_EXTRACTED_IDR,
  MIN_EXTRACTED_IDR,
  box2dToEvidenceBbox,
  isSafeToAutoSplit,
  isStrictCalendarDate,
  isValidIdrAmount,
  multiBuyExceedsQuantityLimit,
  parseExtractionResponse,
  resolveValidDates,
  validateEvidenceBbox,
  validateExtractedTile,
  validateExtractionPayloadStructure,
} from './extraction-validator'
export type {
  AutoSplitCanonicalizationInput,
  AutoSplitTileContextInput,
  CoverValidityFallback,
  EvidenceBbox,
  ExtractedDeliberateOmission,
  ExtractedMemberPrice,
  ExtractedMultiBuy,
  ExtractedNoPriceRegion,
  ExtractedOriginalPrice,
  ExtractedPagePayload,
  ExtractedPwp,
  ExtractionPageType,
  ExtractionPriceBasis,
  ExtractedPriceRole,
  ExtractedPricedTile,
  ExtractedPrintedPageValidity,
  ExtractedProductSize,
  ExtractedPromoConditions,
  ExtractedQuantityLimit,
  ExtractionValidDateSource,
  ExtractedValidDates,
  ExtractionDisposition,
  ExtractionParseResult,
  ValidatedTileResult,
} from './extraction-validator'
export {
  BRAND_ALIASES,
  canonicalTokens,
  evaluateHardBlockingGates,
  formatCanonicalSizeLabel,
  isMultiVariantItem,
  normalizeBrand,
  normalizeForm,
  normalizeName,
  normalizePack,
  normalizeVariant,
  parseSizeTuple,
  resolveIdentityMatch,
  tokenOverlap,
} from './matching'
export type {
  CanonicalSizeUnit,
  EvaluatedMatchCandidate,
  HardBlockReason,
  IdentityDisposition,
  IdentityMatchDecision,
  MatchCandidateInput,
  MatchItemInput,
  NormalizedSizeTuple,
} from './matching'
