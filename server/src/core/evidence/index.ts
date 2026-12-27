// The evidence feature's only importable surface (architecture rule R11):
// everything reaches the evidence tables and storage through this barrel.
export { registerVerifiedAsset, getVerifiedAsset, verifyRegisteredAsset, pinAsset } from './service'
export {
  findAsset,
  listRetentionCandidates,
  isPinned,
  listPinnedAssets,
  verifyEvidenceAssetIntegrity,
} from './repository'
export type {
  EvidenceAsset,
  EvidenceAssetIntegrityReport,
  EvidenceSql,
  EvidenceSqlOrTx,
} from './repository'
