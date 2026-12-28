// The non-promo OCR flags feature's only importable surface (architecture rule R11).
// Zero imports from admin/campaigns/runs so both core/runs and core/admin can
// import it cleanly without an import cycle (R12).
export {
  campaignPageBelongsToRevision,
  countOpenNonPromoFlagsByStore,
  extractNonPromoManifestFields,
  findExistingNonPromoFlagByScope,
  findNonPromoFlagById,
  findRevisionMetaForNonPromoFlag,
  findSourceTileMetaForNonPromoFlag,
  insertNonPromoOcrFlag,
  listNonPromoOcrFlags,
  resolveNonPromoOcrFlagTx,
  sanitizeHttpsPermalink,
  sanitizeMatchedSignals,
  sanitizeNullableText,
} from './repository'
export type {
  AdminNonPromoOcrFlagRow,
  ExtractedManifestMeta,
  NonPromoDetectionSource,
  NonPromoFlagsSql,
  NonPromoFlagsSqlOrTx,
  NonPromoFlagsTx,
  NonPromoFlagStatus,
  NonPromoOcrFlagRow,
  RevisionMetaForNonPromoFlag,
  SourceTileMetaForNonPromoFlag,
} from './repository'
