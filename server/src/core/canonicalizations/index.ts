// The canonicalizations feature's only importable surface (architecture rule R11):
// post-OCR canonicalized SKU ingestion, pg_trgm re-matching under
// match_stage='canonicalized', and batched canonicalization lookup.
export {
  CanonicalizationItemNotFoundError,
  CanonicalizationReleaseNotFoundError,
  InvalidCanonicalizationInputError,
  recordCanonicalizationsIdempotent,
} from './service'
export type { RecordCanonicalizationsIdempotentInput } from './service'
export {
  findLatestCanonicalizationByExtractionItem,
  insertExtractionItemCanonicalization,
  listCanonicalizationItemContexts,
  listLatestCanonicalizationsByExtractionItems,
} from './repository'
export type {
  CanonicalizationItemContextRow,
  CanonicalizationsSql,
  CanonicalizationsSqlOrTx,
  CanonicalizationsTx,
  ExtractionItemCanonicalizationRow,
} from './repository'
