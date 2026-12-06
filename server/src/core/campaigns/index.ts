// The campaign feature's only importable surface (architecture rule R11):
// the campaign manifest, the page capture (verify-then-record, pins ride
// the insert), the tile review surface and the coverage flow.
export {
  registerCampaign,
  registerOrAdvanceCampaignRevision,
  startRevisionCapture,
  confirmRevisionCaptured,
  failRevisionCoverage,
  declareDiscoveredTiles,
  capturePage,
  completeCampaignRevision,
  CampaignRevisionNotFoundError,
  CoverageIncompleteError,
  DiscoveredTilesImmutableError,
  IllegalRevisionStateError,
  RevisionConflictError,
  SourceNotFoundError,
  SourceNotRunnableError,
} from './service'
export {
  acquireCampaignRevisionLock,
  countCampaignPages,
  findOrCreateCampaign,
  getCampaignRevision,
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
  CampaignRevisionRow,
  CampaignsSql,
  CampaignsSqlOrTx,
  CampaignsTx,
  CampaignValidDuring,
} from './repository'
