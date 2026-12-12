// The campaign feature's only importable surface (architecture rule R11):
// the campaign manifest, the page capture (verify-then-record, pins ride
// the insert), the tile review surface and the coverage flow.
export {
  registerCampaign,
  registerOrAdvanceCampaignRevision,
  registerOrAdvanceCampaignRevisionTx,
  startRevisionCapture,
  confirmRevisionCaptured,
  confirmDiscoveryRevisionCoverage,
  failRevisionCoverage,
  blockDiscoveryRevisionCoverage,
  declareDiscoveredTiles,
  capturePage,
  captureDiscoveryPage,
  completeCampaignRevision,
  CampaignRevisionNotFoundError,
  CoverageIncompleteError,
  DiscoveredTilesImmutableError,
  IllegalRevisionStateError,
  PageOutOfRangeError,
  RevisionConflictError,
  SourceNotFoundError,
  SourceNotRunnableError,
} from './service'
export type {
  CaptureDiscoveryPageHooks,
  RegisteredRevisionResult,
  RegisterRevisionInput,
  RevisionCoverageResult,
} from './service'
export {
  acquireCampaignRevisionLock,
  countCampaignPages,
  findCampaignPage,
  findOrCreateCampaign,
  getCampaignRevision,
  getCampaignRevisionDetail,
  insertCampaign,
  insertCampaignRevision,
  insertCampaignPage,
  insertSourceTile,
  lockCampaignRevision,
  nextCampaignRevisionNo,
  setDiscoveredTiles,
  setTileDisposition,
  setCoverageState,
  updateCoverageState,
} from './repository'
export type {
  CampaignPageRecord,
  CampaignRevisionDetail,
  CampaignRevisionRow,
  CampaignsSql,
  CampaignsSqlOrTx,
  CampaignsTx,
  CampaignValidDuring,
} from './repository'
