// The categorization feature's only importable surface (architecture rule R11):
// sealed taxonomy v0.4 reads, non-mutating category suggestions, permanent
// product-level caching, and human-only category decisions.
export {
  CategoryReleaseNotFoundError,
  CategoryTargetNotFoundError,
  InvalidCategorySlugError,
  InvalidTaxonomyError,
  LOW_CATEGORY_CONFIDENCE_THRESHOLD,
  ProductMergedForCategoryError,
  ProductNotFoundForCategoryError,
  findCachedProductCategory,
  leaveUncategorizedDecision,
  leaveUncategorizedDecisionTx,
  recordCategorySuggestion,
  recordCategorySuggestionsIdempotent,
  setCategoryDecision,
  setCategoryDecisionTx,
} from './service'
export type {
  CategoryProviderCallTelemetryInput,
  RecordCategorySuggestionsBatchResult,
  RecordCategorySuggestionsIdempotentInput,
  RecordedCategorySuggestionResult,
} from './service'
export {
  attachSuggestionToProduct,
  decideSuggestionRow,
  findCategoryBySlug,
  findProductCategoryState,
  findSuggestionByExtractionItem,
  findSuggestionByProduct,
  findTaxonomyVersion,
  listCategories,
  rejectPendingSuggestionsForProductTx,
} from './repository'
export type {
  CategorizationSql,
  CategorizationSqlOrTx,
  CategorizationTx,
  CategoryInputModality,
  CategoryRow,
  CategorySuggestionRow,
  CategorySuggestionStatus,
  TaxonomyVersionRow,
} from './repository'
