// The runs feature's only importable surface (architecture rule R11):
// everything reaches the runs tables and services through this barrel.
export {
  acceptArtifact,
  advanceRun,
  createRun,
  recordArtifactCorruption,
  recordRunEvent,
} from './service'
export {
  ArtifactCorruptionError,
  IllegalTransitionError,
  InvalidRunEventPayloadError,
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
  listLatestRunsByStoreCodes,
  lockRun,
  updateRunStatus,
} from './repository'
export type {
  CommandKind,
  HealthRunCommandKind,
  LatestRunHealthRow,
  RunRow,
  RunsSql,
  RunsSqlOrTx,
  RunsTx,
} from './repository'
