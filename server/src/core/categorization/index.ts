// The categorization feature's only importable surface (architecture rule R11):
// sealed taxonomy v0.4 reads, non-mutating category suggestions, permanent
// product-level caching, and human-only category decisions.
export {
  LOW_CATEGORY_CONFIDENCE_THRESHOLD,
  ProductNotFoundForCategoryError,
  findCachedProductCategory,
  leaveUncategorizedDecision,
  recordCategorySuggestion,
  setCategoryDecision,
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
