import {
  isValidIdrAmount,
  newId,
  normalizeBrand,
  normalizeForm,
  normalizeName,
  normalizeVariant,
  parseExtractionResponse,
  parseSizeTuple,
  validateExtractedTile,
  type CoverValidityFallback,
  type ExtractionDisposition,
  type IdentityDisposition,
} from '../../domain'
import type { StoragePort } from '../../platform/storage/port'
import { insertSourceTile } from '../campaigns'
import { recordCostLedgerEntry, recordProviderCall, type ProviderCallStatus } from '../costs'
import { registerVerifiedAsset } from '../evidence'
import { evaluateItemMatch, recordIdentityMatchCandidates } from '../matching'
import {
  insertOffer,
  insertOfferVersion,
  insertOfferVersionEvidence,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  submitOfferVersionForReview,
} from '../offers'
import { insertReviewTask } from '../review'
import {
  filterUncachedProductEnrichment,
  findPageIngestContext,
  insertExtractionItem,
  insertRawExtraction,
  type ExtractionsSql,
  type RawExtractionParseStatus,
} from './repository'

export class PageContextNotFoundError extends Error {
  readonly name = 'PageContextNotFoundError'

  constructor(revisionId: string, campaignPageId: string) {
    super(`campaign page ${campaignPageId} in revision ${revisionId} was not found`)
  }
}

export interface IngestPageExtractionInput {
  runId: string
  revisionId: string
  campaignPageId: string
  promptVersionId: string
  modelReleaseId: string
  pipelineReleaseId: string
  rawResponseBytes: Uint8Array | string
  mimeType?: string
  providerCall: {
    externalInteractionId?: string | null
    status: ProviderCallStatus
    inputTokens?: number
    outputTokens?: number
    thinkingTokens?: number
    cachedInputTokens?: number
    latencyMs?: number
    estimatedCostUsd: number | null
    pricingVersion: string
  }
  coverValidity?: CoverValidityFallback | null
  defaultRegionIds?: string[]
  taxonomyVersion?: string
}

export interface IngestedTileSummary {
  tileNo: number
  sourceTileId: string
  extractionItemId: string
  offerId: string
  offerVersionId: string
  disposition: ExtractionDisposition
  reasonCode: string | null
  warnings: string[]
  identityDisposition: IdentityDisposition
  matchedProductId: string | null
}

export interface IngestPageExtractionResult {
  rawExtractionId: string
  rawResponseSha256Hex: string
  providerCallId: string
  parseStatus: RawExtractionParseStatus
  parseError: string | null
  tilesProcessed: number
  items: IngestedTileSummary[]
  uncategorizedProductIds: string[]
  proposalItemIdsNeedingCategorization: string[]
  productIdsNeedingImageEnrichment: string[]
  proposalItemIdsNeedingImageEnrichment: string[]
}

function addOneDayIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y!, m! - 1, d! + 1))
  return dt.toISOString().slice(0, 10)
}

/**
 * Verifies/stores the raw OCR response in private R2 (`kind='raw_ocr_response'`,
 * pinned as `owner_type='raw_extraction'`), records `raw_extractions`,
 * `provider_calls`, and `cost_ledger` even on `invalid_json` or `schema_failed`,
 * and when parsed validates, matches via `pg_trgm`, writes offers (`pending_review`),
 * opens typed review tasks, and returns uncached enrichment work items.
 */
export async function ingestPageExtraction(
  sql: ExtractionsSql,
  storage: StoragePort,
  input: IngestPageExtractionInput
): Promise<IngestPageExtractionResult> {
  const rawBytes =
    typeof input.rawResponseBytes === 'string'
      ? new TextEncoder().encode(input.rawResponseBytes)
      : input.rawResponseBytes
  const rawText = new TextDecoder().decode(rawBytes)

  // Always store and verify raw OCR bytes in private R2 BEFORE the DB write.
  const rawAsset = await registerVerifiedAsset(sql, storage, {
    bytes: rawBytes,
    mimeType: input.mimeType ?? 'application/json',
    kind: 'raw_ocr_response',
    visibility: 'private',
  })

  const parsed = parseExtractionResponse(rawText)
  const parseStatus: RawExtractionParseStatus = parsed.status
  const parseError = parsed.status === 'parsed' ? null : parsed.error

  const rawExtractionId = newId()
  let providerCallId = ''
  const tileSummaries: IngestedTileSummary[] = []
  const attachedProductIds: string[] = []
  const proposalItemIds: string[] = []

  await sql.begin(async (tx) => {
    const context = await findPageIngestContext(tx, {
      revisionId: input.revisionId,
      campaignPageId: input.campaignPageId,
    })
    if (context === null) {
      throw new PageContextNotFoundError(input.revisionId, input.campaignPageId)
    }

    await insertRawExtraction(tx, {
      id: rawExtractionId,
      campaignPageId: input.campaignPageId,
      revisionId: input.revisionId,
      runId: input.runId,
      promptVersionId: input.promptVersionId,
      modelReleaseId: input.modelReleaseId,
      pipelineReleaseId: input.pipelineReleaseId,
      rawResponseSha256Hex: rawAsset.sha256Hex,
      parseStatus,
      parseError,
    })

    const call = await recordProviderCall(tx, {
      runId: input.runId,
      capability: 'ocr_extract',
      modelReleaseId: input.modelReleaseId,
      rawExtractionId,
      externalInteractionId: input.providerCall.externalInteractionId ?? null,
      status: input.providerCall.status,
      inputTokens: input.providerCall.inputTokens,
      outputTokens: input.providerCall.outputTokens,
      thinkingTokens: input.providerCall.thinkingTokens,
      cachedInputTokens: input.providerCall.cachedInputTokens,
      latencyMs: input.providerCall.latencyMs,
      estimatedCostUsd: input.providerCall.estimatedCostUsd,
      pricingVersion: input.providerCall.pricingVersion,
    })
    providerCallId = call.id

    await recordCostLedgerEntry(tx, {
      runId: input.runId,
      revisionId: input.revisionId,
      providerCallId: call.id,
      amountUsd: call.estimatedCostUsd,
    })

    if (parsed.status !== 'parsed') {
      await insertReviewTask(tx, {
        id: newId(),
        queue: 'extraction',
        subjectType: 'raw_extraction',
        subjectId: rawExtractionId,
      })
      return
    }

    const regionIds =
      input.defaultRegionIds && input.defaultRegionIds.length > 0
        ? input.defaultRegionIds
        : context.defaultRegionId !== null
          ? [context.defaultRegionId]
          : []

    const payload = parsed.payload
    for (let i = 0; i < payload.regions.pricedTiles.length; i++) {
      const tile = payload.regions.pricedTiles[i]!
      const tileNo = i + 1
      const validation = validateExtractedTile(tile, {
        printedPageValidity: payload.printedPageValidity,
        coverValidity: input.coverValidity,
      })

      const normalizedName = normalizeName(tile.name)
      const normalizedBrand = normalizeBrand(tile.brand)
      const sizeTuple = parseSizeTuple(
        {
          raw: tile.size?.raw ?? null,
          value: tile.size?.value ?? null,
          unit: tile.size?.unit ?? null,
        },
        tile.name
      )
      const normalizedForm = normalizeForm(tile.form, tile.name)
      const normalizedVariant = normalizeVariant(tile.variant)

      const matchResult = await evaluateItemMatch(tx, {
        rawName: tile.name,
        rawBrand: tile.brand,
        sizeRaw: tile.size?.raw ?? null,
        sizeValue: tile.size?.value ?? null,
        sizeUnit: tile.size?.unit ?? null,
        packCount: sizeTuple?.packCount ?? 1,
        packLabel: tile.pack,
        form: tile.form,
        variant: tile.variant,
        expectedReasonCode: validation.reasonCode,
        retailerId: context.retailerId,
      })

      // source_tiles CHECK forbids 'rejected' without human decision_id; stage as 'quarantined'.
      const sourceTileDisposition =
        validation.disposition === 'rejected' ? 'quarantined' : validation.disposition
      const sourceTileReason =
        validation.reasonCode ??
        (validation.disposition === 'rejected' ? 'model_flagged_rejected' : null)

      const tileId = newId()
      await insertSourceTile(tx, {
        id: tileId,
        revisionId: input.revisionId,
        pageId: input.campaignPageId,
        tileNo,
        disposition: sourceTileDisposition,
        reasonCode: sourceTileReason,
        evidenceBbox: validation.evidenceBbox,
      })

      const extractionItemId = newId()
      await insertExtractionItem(tx, {
        id: extractionItemId,
        rawExtractionId,
        campaignPageId: input.campaignPageId,
        tileNo,
        rawName: tile.name,
        normalizedName,
        rawBrand: tile.brand,
        normalizedBrand,
        sizeRaw: tile.size?.raw ?? null,
        sizeValue: sizeTuple?.sizeValue ?? null,
        sizeUnit: sizeTuple?.sizeUnit ?? null,
        packCount: sizeTuple?.packCount ?? 1,
        packLabel: tile.pack,
        form: normalizedForm,
        variant: normalizedVariant,
        shelfPriceIdr: validation.shelfPriceIdr,
        originalPriceIdr: validation.originalPriceIdr,
        memberPriceIdr: validation.memberPriceIdr,
        validFrom: validation.resolvedValidDates?.validFrom ?? null,
        validUntil: validation.resolvedValidDates?.validUntilInclusive ?? null,
        expectedDisposition: validation.disposition,
        validatorWarnings: validation.warnings,
        identityDisposition: matchResult.identityDisposition,
        matchedProductId: matchResult.matchedProductId,
        evidenceBbox: validation.evidenceBbox,
        payloadJson: tile,
      })

      await recordIdentityMatchCandidates(tx, extractionItemId, matchResult.evaluatedCandidates)

      const offerId = newId()
      await insertOffer(tx, { id: offerId, sourceTileId: tileId, sourceLine: 1 })

      const hasShelfRole = tile.priceRoles.some((r) => r.basis === 'shelf')
      const hasMemberRole =
        tile.priceRoles.some((r) => r.basis === 'member') || tile.memberPrice !== null
      const multiBuy = tile.promoConditions.multiBuy
      const quantityLimit = tile.quantityLimit
      const safeMultiBuyQuantity =
        multiBuy &&
        Number.isInteger(multiBuy.quantity) &&
        multiBuy.quantity >= 2 &&
        multiBuy.quantity <= 2_147_483_647
          ? multiBuy.quantity
          : null
      const safeQuantityLimit =
        quantityLimit &&
        Number.isInteger(quantityLimit.maxQty) &&
        quantityLimit.maxQty >= 1 &&
        quantityLimit.maxQty <= 2_147_483_647
          ? quantityLimit.maxQty
          : null
      const safeReferenceAmount =
        tile.originalPrice &&
        Number.isSafeInteger(tile.originalPrice.amountIdr) &&
        tile.originalPrice.amountIdr >= 0
          ? tile.originalPrice.amountIdr
          : null

      const validDuring = validation.resolvedValidDates
        ? {
            lower: validation.resolvedValidDates.validFrom,
            upper: addOneDayIso(validation.resolvedValidDates.validUntilInclusive),
          }
        : null

      const offerVersionId = newId()
      await insertOfferVersion(tx, {
        id: offerVersionId,
        offerId,
        offerSeq: 1,
        campaignRevisionId: input.revisionId,
        productId: matchResult.matchedProductId,
        validDuring,
        memberRequired: hasMemberRole && !hasShelfRole,
        multiBuyQuantity: safeMultiBuyQuantity,
        multiBuyTotal: multiBuy ? multiBuy.basis === 'total' : null,
        quantityLimit: safeQuantityLimit,
        referenceBasis: safeReferenceAmount !== null ? 'printed_original' : null,
        referenceAmount: safeReferenceAmount,
        promoLabels: tile.promoConditions.promoLabels,
        multiBuy,
        paymentOrChannelCondition: tile.promoConditions.paymentOrChannelCondition,
        regionalNote: tile.promoConditions.regionalNote,
        quantityLimitDetail: quantityLimit,
      })

      const seenBases = new Set<'shelf' | 'member'>()
      for (const role of tile.priceRoles) {
        if (seenBases.has(role.basis)) continue
        if (
          !isValidIdrAmount(role.amountIdr) &&
          !(Number.isSafeInteger(role.amountIdr) && role.amountIdr >= 0)
        ) {
          continue
        }
        seenBases.add(role.basis)
        await insertOfferVersionPrice(tx, {
          offerVersionId,
          basis: role.basis,
          amount: role.amountIdr,
          perUnitBasis: role.perUnitBasis,
        })
      }

      for (const regionId of regionIds) {
        await insertOfferVersionRegion(tx, { offerVersionId, retailerRegionId: regionId })
      }

      await insertOfferVersionEvidence(tx, {
        offerVersionId,
        sha256: context.pageEvidenceSha256Hex,
      })

      await submitOfferVersionForReview(tx, { offerVersionId, expectedVersion: 1 })

      if (validation.disposition !== 'accepted') {
        await insertReviewTask(tx, {
          id: newId(),
          queue: 'extraction',
          subjectType: 'source_tile',
          subjectId: tileId,
        })
      }

      if (matchResult.identityDisposition !== 'attach_existing_approved') {
        await insertReviewTask(tx, {
          id: newId(),
          queue: 'identity',
          subjectType: 'extraction_item',
          subjectId: extractionItemId,
        })
      }

      if (matchResult.matchedProductId !== null) {
        attachedProductIds.push(matchResult.matchedProductId)
      } else if (matchResult.identityDisposition === 'new_product_requires_approval') {
        proposalItemIds.push(extractionItemId)
      }

      tileSummaries.push({
        tileNo,
        sourceTileId: tileId,
        extractionItemId,
        offerId,
        offerVersionId,
        disposition: validation.disposition,
        reasonCode: validation.reasonCode,
        warnings: validation.warnings,
        identityDisposition: matchResult.identityDisposition,
        matchedProductId: matchResult.matchedProductId,
      })
    }
  })

  const { uncategorizedProductIds, productIdsNeedingImageEnrichment } =
    await filterUncachedProductEnrichment(sql, attachedProductIds, input.taxonomyVersion ?? 'v0.4')

  return {
    rawExtractionId,
    rawResponseSha256Hex: rawAsset.sha256Hex,
    providerCallId,
    parseStatus,
    parseError,
    tilesProcessed: tileSummaries.length,
    items: tileSummaries,
    uncategorizedProductIds,
    proposalItemIdsNeedingCategorization: proposalItemIds,
    productIdsNeedingImageEnrichment,
    proposalItemIdsNeedingImageEnrichment: proposalItemIds,
  }
}
