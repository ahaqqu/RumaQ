// The source registry feature's only importable surface (architecture
// rule R11): retailers, their regions, the store sources, the audited
// state flows and the R8 kill-switch write path. The visibility read the
// publication commit composes lives in core/publication (the pointer is
// publication's table).
export {
  setSourceVisibility,
  setRunMode,
  ConcurrentSourceChangeError,
  SourceNotCertifiedError,
} from './service'
export type { SourceActor } from './service'
export {
  insertRetailer,
  insertRetailerRegion,
  insertStoreSource,
  getStoreSource,
  updateStoreSourceVisibility,
  updateStoreSourceRunMode,
  listSourceStateEvents,
} from './repository'
export type {
  SourcesSql,
  SourcesSqlOrTx,
  SourcesTx,
  SourceVisibility,
  SourceRunMode,
  CertificationState,
  SourceStateEventRow,
  StoreSourceState,
} from './repository'
