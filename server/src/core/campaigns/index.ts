// The campaign feature's only importable surface (architecture rule R11):
// the campaign manifest, the page capture (verify-then-record, pins ride
// the insert), the tile review surface and the coverage flow.
export {
  registerCampaign,
  capturePage,
  completeCampaignRevision,
  CoverageIncompleteError,
  RevisionConflictError,
} from './service'
export {
  insertCampaign,
  insertCampaignRevision,
  insertCampaignPage,
  insertSourceTile,
  setTileDisposition,
  setCoverageState,
} from './repository'
export type { CampaignsSql, CampaignsSqlOrTx, CampaignsTx, CampaignValidDuring } from './repository'
