// The runs feature's only importable surface (architecture rule R11):
// everything reaches the runs tables and services through this barrel.
export {
  acceptArtifact,
  advanceRun,
  createRun,
  recordArtifactCorruption,
  recordRunEvent,
  recordScheduledTickStatus,
  sanitizeScheduledTickErrorMessage,
} from './service'
export {
  ArtifactCorruptionError,
  IllegalTransitionError,
  InvalidRunEventPayloadError,
  InvalidScheduledTickTimestampError,
  NonPromoRevisionNotFoundError,
  RunNotCapturingError,
  RunNotFoundError,
  RunQuarantinedError,
} from './service'
export {
  appendRunEvent,
  findRun,
  hasQuarantine,
  insertRun,
  insertScheduledTickEvent,
  listLatestRunsByStoreCodes,
  listLatestScheduledTicksByStoreIds,
  lockRun,
  updateRunStatus,
} from './repository'
export type {
  CommandKind,
  HealthRunCommandKind,
  InsertScheduledTickEventInput,
  LatestRunHealthRow,
  LatestScheduledTickRow,
  RunRow,
  RunsSql,
  RunsSqlOrTx,
  RunsTx,
} from './repository'
