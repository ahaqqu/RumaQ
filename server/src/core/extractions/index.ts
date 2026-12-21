// The extractions feature's only importable surface (architecture rule R11):
// transactional page extraction ingestion with raw R2 provenance, validation,
// pg_trgm matching, pending_review offer creation, and review task opening.
export {
  ExtractionHashMismatchError,
  ExtractionReleaseNotFoundError,
  PageAlreadyExtractedError,
  PageContextNotFoundError,
  ingestPageExtraction,
  ingestPageExtractionIdempotent,
} from './service'
export type {
  IngestPageExtractionIdempotentInput,
  IngestPageExtractionInput,
  IngestPageExtractionResult,
  IngestedTileSummary,
} from './service'
export {
  filterUncachedProductEnrichment,
  findBestRevisionValidityWindow,
  findExtractionItemById,
  findExtractionItemByPageAndTile,
  findPageIngestContext,
  insertExtractionItem,
  insertRawExtraction,
  listExtractedPageNos,
} from './repository'
export type {
  ExtractionItemRow,
  ExtractionsSql,
  ExtractionsSqlOrTx,
  ExtractionsTx,
  PageIngestContext,
  RawExtractionParseStatus,
  RawExtractionRow,
} from './repository'
