// The canonicalizations feature's only importable surface (architecture rule R11):
// post-OCR canonicalized SKU ingestion, pg_trgm re-matching under
// match_stage='canonicalized', and batched canonicalization lookup.
export {
  CanonicalizationItemNotFoundError,
  CanonicalizationReleaseNotFoundError,
  InvalidCanonicalizationInputError,
  PIPELINE_SYSTEM_ACTOR,
  PIPELINE_SYSTEM_ACTOR_ID,
  executeSafeSplitForTileTx,
  recordCanonicalizationsIdempotent,
} from './service'
export type { AutoSplitCreatedOffer, RecordCanonicalizationsIdempotentInput } from './service'
export {
  findLatestCanonicalizationByExtractionItem,
  findTileSplitContext,
  insertExtractionItemCanonicalization,
  listCanonicalizationItemContexts,
  listLatestCanonicalizationsByExtractionItems,
  listMultiSizeCanonicalizationCandidatesForRevision,
} from './repository'
export type {
  CanonicalizationItemContextRow,
  CanonicalizationsSql,
  CanonicalizationsSqlOrTx,
  CanonicalizationsTx,
  ExtractionItemCanonicalizationRow,
  MultiSizeCanonicalizationCandidateRow,
  TileSplitContextRow,
} from './repository'
