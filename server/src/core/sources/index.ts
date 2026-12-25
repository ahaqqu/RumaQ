// The source registry feature's only importable surface (architecture
// rule R11): retailers, their regions, the store sources, the audited
// state flows and the R8 kill-switch write path. The visibility read the
// publication commit composes lives in core/publication (the pointer is
// publication's table).
export {
  certifySource,
  getStoreSourceByCode,
  isSourceRunnable,
  listSources,
  setSourceVisibility,
  setRunMode,
  ConcurrentSourceChangeError,
  SourceNotCertifiedError,
  SourceRegistryNotFoundError,
} from './service'
export type { SourceActor, StoreSourceDetails, StoreSourceListItem } from './service'
export {
  findStoreSourceByCode,
  insertRetailer,
  insertRetailerRegion,
  insertStoreCertification,
  insertStoreSource,
  getStoreSource,
  listStoreSources,
  lockStoreSource,
  updateStoreSourceCertificationState,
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
  StoreCertificationRecord,
  StoreSourceRecord,
  StoreSourceState,
  StoreSourceWithCertificationRecord,
} from './repository'
