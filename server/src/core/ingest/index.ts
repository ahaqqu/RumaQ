// The ingest feature's only importable surface (architecture rule R11):
// the idempotency ledger, the transactional outbox, and the sink port.
// R8's publication transaction writes its outbox events through
// appendOutboxEvent from this barrel.
export {
  claimOutboxBatch,
  completeOutboxDelivery,
  appendOutboxEvent,
  deadLetterPoisonedEvents,
} from './repository'
export {
  LostLeaseError,
  type ClaimedOutboxEvent,
  type DeadLetteredEvent,
  type IngestRequestRow,
} from './repository'
export {
  insertIngestRequest,
  findIngestRequest,
  type IngestSql,
  type IngestSqlOrTx,
  type IngestTx,
} from './repository'
export {
  CLIENT_ID_PIPELINE,
  IdempotencyConflictError,
  ingestCampaignRevisionRequest,
  ingestRunRequest,
  type IngestCampaignRevisionInput,
  type IngestCampaignRevisionResult,
  type IngestFaultHooks,
  type IngestResult,
  type IngestRunInput,
  type OutboxDelivery,
  type OutboxSink,
} from './service'
