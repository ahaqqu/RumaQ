// The categorization feature's only importable surface (architecture rule R11):
// sealed taxonomy v0.4 reads, non-mutating category suggestions, permanent
// product-level caching, and human-only category decisions.
export {
  CategoryReleaseNotFoundError,
  CategoryTargetNotFoundError,
  InvalidCategorySlugError,
  InvalidTaxonomyError,
  LOW_CATEGORY_CONFIDENCE_THRESHOLD,
  ProductNotFoundForCategoryError,
  findCachedProductCategory,
  leaveUncategorizedDecision,
  recordCategorySuggestion,
  recordCategorySuggestionsIdempotent,
  setCategoryDecision,
} from './service'
export type {
  RecordCategorySuggestionsBatchResult,
  RecordCategorySuggestionsIdempotentInput,
  RecordedCategorySuggestionResult,
} from './service'
export {
  findProductCategoryState,
  findSuggestionByProduct,
  findTaxonomyVersion,
  listCategories,
} from './repository'
export type {
  CategorizationSql,
  CategorizationSqlOrTx,
  CategorizationTx,
  CategoryRow,
  CategorySuggestionRow,
  CategorySuggestionStatus,
  TaxonomyVersionRow,
} from './repository'
