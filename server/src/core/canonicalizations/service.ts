import type {
  CanonicalizedItemInput,
  ProviderCallTelemetry,
  RecordCanonicalizationItemResult,
  RecordCanonicalizationsResponse,
  SuggestedSplitSkuWire,
} from '../../contract'
import { formatCanonicalSizeLabel, isSafeToAutoSplit, newId, parseSizeTuple } from '../../domain'
import { canonicalJson, digestsEqual, sha256Hex } from '../../platform/crypto'
import { withTenant } from '../../platform/db'
import { insertAuditEvent } from '../audit'
import {
  CampaignRevisionNotFoundError,
  getCampaignRevision,
  updateSourceTileReview,
} from '../campaigns'
import { recordProviderCallWithCost } from '../costs'
import {
  CLIENT_ID_PIPELINE,
  IdempotencyConflictError,
  findIngestRequest,
  insertIngestRequest,
} from '../ingest'
import { evaluateItemMatch, recordIdentityMatchCandidates } from '../matching'
import {
  findLatestOfferVersionForTile,
  insertOffer,
  insertOfferVersion,
  insertOfferVersionEvidence,
  insertOfferVersionPrice,
  insertOfferVersionRegion,
  listPendingOfferVersionIdsForTile,
  nextSourceLine,
  rejectOfferVersion,
  submitOfferVersionForReview,
  type PriceBasis,
} from '../offers'
import { findModelReleaseById, findPipelineReleaseById, findPromptVersionById } from '../releases'
import {
  closeReviewTask,
  findOpenReviewTask,
  insertReviewDecision,
  insertReviewTask,
  type ReviewActor,
} from '../review'
import {
  RunNotFoundError,
  RunQuarantinedError,
  appendRunEvent,
  findRun,
  hasQuarantine,
  lockRun,
} from '../runs'
import {
  findTileSplitContext,
  insertExtractionItemCanonicalization,
  listCanonicalizationItemContexts,
  type CanonicalizationItemContextRow,
  type CanonicalizationsSql,
  type CanonicalizationsTx,
} from './repository'

export const PIPELINE_SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000001'
export const PIPELINE_SYSTEM_ACTOR: ReviewActor = {
  userId: PIPELINE_SYSTEM_ACTOR_ID,
  role: 'system',
  requestId: 'pipeline-auto',
}

function addOneDayIso(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y!, m! - 1, d! + 1))
  return dt.toISOString().slice(0, 10)
}

export interface AutoSplitCreatedOffer {
  offerId: string
  offerVersionId: string
  identityTaskId: string
  sourceLine: number
  identityDisposition: string
  matchedProductId: string | null
}

/**
 * Splits a multi-size source tile into concrete child offers/versions using
 * canonicalized `suggestedSplitSkus` (matching `split_tile` semantics so
 * `findSplitLineMetadata` resolves every child cleanly), runs `evaluateItemMatch`
 * per child, closes parent extraction/identity tasks, and marks the parent tile
 * accepted. Returns `null` if the tile is ineligible (complete revision or no
 * pending parent offer version).
 */
export async function executeSafeSplitForTileTx(
  tx: CanonicalizationsTx,
  input: {
    tileId: string
    suggestedSplitSkus: SuggestedSplitSkuWire[]
    actor: ReviewActor
    actorKind?: 'user' | 'system'
    fallbackValidFrom?: string | null
    fallbackValidUntilInclusive?: string | null
  }
): Promise<{ decisionId: string; createdOffers: AutoSplitCreatedOffer[] } | null> {
  const ctx = await findTileSplitContext(tx, input.tileId)
  if (ctx === null || ctx.coverageState === 'complete') {
    return null
  }
  const pendingIds = await listPendingOfferVersionIdsForTile(tx, input.tileId)
  if (pendingIds.length === 0) {
    return null
  }

  const latestOffer = await findLatestOfferVersionForTile(tx, input.tileId)
  const validFrom =
    latestOffer?.validFrom ?? input.fallbackValidFrom ?? ctx.revisionValidFrom ?? null
  const validUntil =
    latestOffer?.validUntilInclusive ??
    input.fallbackValidUntilInclusive ??
    ctx.revisionValidUntilInclusive ??
    null
  const validDuring =
    validFrom !== null && validUntil !== null && validFrom <= validUntil
      ? { lower: validFrom, upper: addOneDayIso(validUntil) }
      : null

  const defaultRegions =
    latestOffer && latestOffer.regionIds.length > 0
      ? latestOffer.regionIds
      : ctx.defaultRegionId !== null
        ? [ctx.defaultRegionId]
        : []
  const defaultEvidence =
    latestOffer && latestOffer.evidenceSha256s.length > 0
      ? latestOffer.evidenceSha256s
      : [ctx.pageEvidenceSha256Hex]

  const decisionId = newId()
  let nextLine = await nextSourceLine(tx, input.tileId)

  const splitLinesMeta: Array<{
    offerId: string
    offerVersionId: string
    identityTaskId: string
    sourceLine: number
    name: string
    brand: string | null
    sizeRaw: string | null
    sizeValue: number | null
    sizeUnit: 'g' | 'ml' | 'pcs' | null
    packCount: number
    packLabel: string | null
    form: string | null
    variant: string | null
    prices: Array<{ basis: PriceBasis; amountIdr: number }>
  }> = []

  for (const sku of input.suggestedSplitSkus) {
    const prices: Array<{ basis: PriceBasis; amountIdr: number }> = []
    if (sku.shelfPriceIdr !== null) {
      prices.push({ basis: 'shelf', amountIdr: sku.shelfPriceIdr })
    }
    if (sku.memberPriceIdr !== null) {
      prices.push({ basis: 'member', amountIdr: sku.memberPriceIdr })
    }
    if (prices.length === 0) {
      continue
    }
    const parsedSize = parseSizeTuple(
      {
        raw: null,
        value: sku.sizeValue ?? null,
        unit: sku.sizeUnit ?? null,
        packCount: sku.packCount ?? 1,
      },
      sku.name
    )
    const finalSizeValue = sku.sizeValue ?? parsedSize?.sizeValue ?? null
    const finalSizeUnit = sku.sizeUnit ?? parsedSize?.sizeUnit ?? null
    const finalPackCount = sku.packCount ?? parsedSize?.packCount ?? 1
    splitLinesMeta.push({
      offerId: newId(),
      offerVersionId: newId(),
      identityTaskId: newId(),
      sourceLine: nextLine++,
      name: sku.name.trim(),
      brand: sku.brand?.trim() || null,
      sizeRaw: formatCanonicalSizeLabel(finalSizeValue, finalSizeUnit, finalPackCount),
      sizeValue: finalSizeValue,
      sizeUnit: finalSizeUnit,
      packCount: finalPackCount,
      packLabel: sku.packLabel?.trim() || null,
      form: sku.form?.trim() || null,
      variant: sku.variant?.trim() || null,
      prices,
    })
  }

  if (splitLinesMeta.length < 2) {
    return null
  }

  // Close/anchor split_tile decision on the source_tile extraction task so
  // findSplitLineMetadata always resolves child SKU metadata cleanly.
  const openTileTask = await findOpenReviewTask(tx, {
    queue: 'extraction',
    subjectType: 'source_tile',
    subjectId: input.tileId,
  })
  const storedSplitLines = splitLinesMeta.map(({ prices: _prices, ...rest }) => rest)
  if (openTileTask !== null) {
    await closeReviewTask(tx, {
      taskId: openTileTask.id,
      expectedVersion: openTileTask.version,
    })
    await insertReviewDecision(tx, {
      id: decisionId,
      taskId: openTileTask.id,
      decision: 'split_tile',
      actorUserId: input.actor.userId,
      expectedVersion: openTileTask.version,
      before: { disposition: ctx.disposition, reasonCode: ctx.reasonCode },
      after: { disposition: 'accepted', autoSplit: true, splitLines: storedSplitLines },
    })
  } else {
    const syntheticTileTaskId = newId()
    await insertReviewTask(tx, {
      id: syntheticTileTaskId,
      queue: 'extraction',
      subjectType: 'source_tile',
      subjectId: input.tileId,
      createdBy: input.actor.userId,
    })
    await closeReviewTask(tx, { taskId: syntheticTileTaskId, expectedVersion: 1 })
    await insertReviewDecision(tx, {
      id: decisionId,
      taskId: syntheticTileTaskId,
      decision: 'split_tile',
      actorUserId: input.actor.userId,
      expectedVersion: 1,
      before: { disposition: ctx.disposition, reasonCode: ctx.reasonCode },
      after: { disposition: 'accepted', autoSplit: true, splitLines: storedSplitLines },
    })
  }

  await updateSourceTileReview(tx, {
    tileId: input.tileId,
    disposition: 'accepted',
    reasonCode: null,
    decisionId,
    decidedBy: input.actor.userId,
  })

  for (const ovId of pendingIds) {
    await rejectOfferVersion(tx, {
      offerVersionId: ovId,
      decidedBy: input.actor.userId,
      decisionId,
    })
  }

  if (ctx.extractionItemId !== null) {
    const openIdentity = await findOpenReviewTask(tx, {
      queue: 'identity',
      subjectType: 'extraction_item',
      subjectId: ctx.extractionItemId,
    })
    if (openIdentity !== null) {
      const closed = await closeReviewTask(tx, {
        taskId: openIdentity.id,
        expectedVersion: openIdentity.version,
      })
      if (closed) {
        await insertReviewDecision(tx, {
          id: newId(),
          taskId: openIdentity.id,
          decision: 'superseded_by_tile_split',
          actorUserId: input.actor.userId,
          expectedVersion: openIdentity.version,
          before: { state: 'open' },
          after: { splitDecisionId: decisionId, autoSplit: true },
        })
      }
    }
    const openCategory = await findOpenReviewTask(tx, {
      queue: 'category',
      subjectType: 'extraction_item',
      subjectId: ctx.extractionItemId,
    })
    if (openCategory !== null) {
      const closed = await closeReviewTask(tx, {
        taskId: openCategory.id,
        expectedVersion: openCategory.version,
      })
      if (closed) {
        await insertReviewDecision(tx, {
          id: newId(),
          taskId: openCategory.id,
          decision: 'superseded_by_tile_split',
          actorUserId: input.actor.userId,
          expectedVersion: openCategory.version,
          before: { state: 'open' },
          after: { splitDecisionId: decisionId, autoSplit: true },
        })
      }
    }
  }

  const createdOffers: AutoSplitCreatedOffer[] = []
  for (const meta of splitLinesMeta) {
    const hasShelf = meta.prices.some((p) => p.basis === 'shelf')
    const hasMember = meta.prices.some((p) => p.basis === 'member')
    const memberRequired = hasMember && !hasShelf

    await insertOffer(tx, {
      id: meta.offerId,
      sourceTileId: input.tileId,
      sourceLine: meta.sourceLine,
    })
    await insertOfferVersion(tx, {
      id: meta.offerVersionId,
      offerId: meta.offerId,
      offerSeq: 1,
      campaignRevisionId: ctx.revisionId,
      productId: null,
      validDuring,
      memberRequired,
      promoLabels: latestOffer?.promoLabels ?? [],
      paymentOrChannelCondition: latestOffer?.paymentOrChannelCondition ?? null,
      regionalNote: latestOffer?.regionalNote ?? null,
      pwpMinSpendIdr: latestOffer?.pwpMinSpendIdr ?? null,
    })
    for (const p of meta.prices) {
      await insertOfferVersionPrice(tx, {
        offerVersionId: meta.offerVersionId,
        basis: p.basis,
        amount: p.amountIdr,
        perUnitBasis: null,
      })
    }
    for (const regionId of defaultRegions) {
      await insertOfferVersionRegion(tx, {
        offerVersionId: meta.offerVersionId,
        retailerRegionId: regionId,
      })
    }
    for (const sha of defaultEvidence) {
      await insertOfferVersionEvidence(tx, {
        offerVersionId: meta.offerVersionId,
        sha256: sha,
      })
    }
    await submitOfferVersionForReview(tx, {
      offerVersionId: meta.offerVersionId,
      expectedVersion: 1,
    })

    const matchResult = await evaluateItemMatch(tx, {
      rawName: meta.name,
      rawBrand: meta.brand,
      sizeRaw: meta.sizeRaw,
      sizeValue: meta.sizeValue,
      sizeUnit: meta.sizeUnit,
      packCount: meta.packCount,
      packLabel: meta.packLabel,
      form: meta.form,
      variant: meta.variant,
      retailerId: ctx.retailerId,
    })

    await insertReviewTask(tx, {
      id: meta.identityTaskId,
      queue: 'identity',
      subjectType: 'offer_version',
      subjectId: meta.offerVersionId,
      createdBy: input.actor.userId,
    })

    createdOffers.push({
      offerId: meta.offerId,
      offerVersionId: meta.offerVersionId,
      identityTaskId: meta.identityTaskId,
      sourceLine: meta.sourceLine,
      identityDisposition: matchResult.identityDisposition,
      matchedProductId: matchResult.matchedProductId,
    })
  }

  await insertAuditEvent(tx, {
    action: 'review.extraction_auto_split_tile',
    actorKind: input.actorKind ?? 'system',
    subjectType: 'source_tile',
    subjectId: input.tileId,
    requestId: input.actor.requestId,
    before: { disposition: ctx.disposition, reasonCode: ctx.reasonCode },
    after: {
      decisionId,
      autoSplit: true,
      createdOffers,
    },
  })

  return { decisionId, createdOffers }
}

export class CanonicalizationReleaseNotFoundError extends Error {
  readonly name = 'CanonicalizationReleaseNotFoundError'

  constructor(kind: string, id: string) {
    super(`${kind} ${id} was not found`)
  }
}

export class CanonicalizationItemNotFoundError extends Error {
  readonly name = 'CanonicalizationItemNotFoundError'

  constructor(extractionItemId: string, revisionId: string) {
    super(`extraction item ${extractionItemId} was not found in revision ${revisionId}`)
  }
}

export class InvalidCanonicalizationInputError extends Error {
  readonly name = 'InvalidCanonicalizationInputError'

  constructor(message: string) {
    super(message)
  }
}

export interface RecordCanonicalizationsIdempotentInput {
  idempotencyKey: string
  route: string
  requestBody: unknown
  runId: string
  revisionId: string
  promptVersionId: string
  modelReleaseId: string
  pipelineReleaseId: string
  providerCall: ProviderCallTelemetry
  items: CanonicalizedItemInput[]
}

/**
 * Idempotency-keyed ingestion of post-OCR canonicalized SKU drafts:
 * records `provider_calls` (`capability = 'canonicalize_sku'`) + `cost_ledger`,
 * appends rows to immutable `app.extraction_item_canonicalizations`, re-runs
 * `evaluateItemMatch` on non-split items (preserving verbatim alias lookup against
 * `extraction_items.raw_name`) into `match_stage = 'canonicalized'`, opens
 * `'extraction'` review tasks on newly detected multi-size bundles if needed,
 * and emits `'enrichment.canonicalized'` on the run.
 */
export async function recordCanonicalizationsIdempotent(
  sql: CanonicalizationsSql,
  input: RecordCanonicalizationsIdempotentInput
): Promise<{ status: number; body: RecordCanonicalizationsResponse }> {
  const requestHash = Buffer.from(
    sha256Hex(input.route + '\n' + canonicalJson(input.requestBody)),
    'hex'
  )
  const requestHashHex = requestHash.toString('hex')

  const prior = await findIngestRequest(sql, {
    clientId: CLIENT_ID_PIPELINE,
    idempotencyKey: input.idempotencyKey,
  })
  if (prior !== null) {
    if (!digestsEqual(prior.requestHashHex, requestHashHex)) {
      throw new IdempotencyConflictError(input.idempotencyKey)
    }
    return {
      status: prior.responseStatus,
      body: prior.responseBody as RecordCanonicalizationsResponse,
    }
  }

  const seenItemIds = new Set<string>()
  for (const item of input.items) {
    if (seenItemIds.has(item.extractionItemId)) {
      throw new InvalidCanonicalizationInputError(
        `duplicate extractionItemId ${item.extractionItemId} in canonicalization batch`
      )
    }
    seenItemIds.add(item.extractionItemId)
  }

  const itemIds = [...seenItemIds]
  const [run, quarantined, revision, promptVer, modelRel, pipelineRel, itemContexts] =
    await Promise.all([
      findRun(sql, input.runId),
      hasQuarantine(sql, input.runId),
      getCampaignRevision(sql, input.revisionId),
      findPromptVersionById(sql, input.promptVersionId),
      findModelReleaseById(sql, input.modelReleaseId),
      findPipelineReleaseById(sql, input.pipelineReleaseId),
      listCanonicalizationItemContexts(sql, itemIds),
    ])

  if (run === null) {
    throw new RunNotFoundError(input.runId)
  }
  if (quarantined) {
    throw new RunQuarantinedError(input.runId)
  }
  if (revision === null) {
    throw new CampaignRevisionNotFoundError(input.revisionId)
  }
  if (promptVer === null) {
    throw new CanonicalizationReleaseNotFoundError('promptVersion', input.promptVersionId)
  }
  if (modelRel === null) {
    throw new CanonicalizationReleaseNotFoundError('modelRelease', input.modelReleaseId)
  }
  if (pipelineRel === null) {
    throw new CanonicalizationReleaseNotFoundError('pipelineRelease', input.pipelineReleaseId)
  }

  const contextByItemId = new Map<string, CanonicalizationItemContextRow>()
  for (const ctx of itemContexts) {
    contextByItemId.set(ctx.extractionItemId, ctx)
  }
  for (const itemId of itemIds) {
    const ctx = contextByItemId.get(itemId)
    if (ctx === undefined || ctx.revisionId !== input.revisionId) {
      throw new CanonicalizationItemNotFoundError(itemId, input.revisionId)
    }
  }

  try {
    return await sql.begin(async (tx) => {
      const lockedRun = await lockRun(tx, input.runId)
      if (lockedRun === null) {
        throw new RunNotFoundError(input.runId)
      }
      if (await hasQuarantine(tx, input.runId)) {
        throw new RunQuarantinedError(input.runId)
      }

      const { call } = await recordProviderCallWithCost(tx, {
        runId: input.runId,
        revisionId: input.revisionId,
        capability: 'canonicalize_sku',
        modelReleaseId: input.modelReleaseId,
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

      const results: RecordCanonicalizationItemResult[] = []
      let multiSizeCount = 0

      for (const item of input.items) {
        const ctx = contextByItemId.get(item.extractionItemId)!
        const cleanBrand = item.brand?.trim() || null
        const cleanName = item.name.trim()
        const cleanVariant = item.variant?.trim() || null
        const cleanForm = item.form?.trim() || null
        const derivedSizeLabel =
          item.sizeLabel?.trim() ||
          formatCanonicalSizeLabel(item.sizeValue, item.sizeUnit, item.packCount)

        const canonRow = await insertExtractionItemCanonicalization(tx, {
          id: newId(),
          extractionItemId: item.extractionItemId,
          providerCallId: call.id,
          promptVersionId: input.promptVersionId,
          canonicalBrand: cleanBrand,
          canonicalName: cleanName,
          canonicalVariant: cleanVariant,
          sizeValue: item.sizeValue,
          sizeUnit: item.sizeUnit,
          packCount: item.packCount,
          sizeLabel: derivedSizeLabel,
          packLabel: item.packLabel,
          form: cleanForm,
          isMultiSizeBundle: item.isMultiSizeBundle,
          suggestedSplitSkus: item.suggestedSplitSkus,
          notes: item.notes,
        })

        if (item.isMultiSizeBundle) {
          multiSizeCount += 1
          let extractionTaskOpened = false
          if (ctx.sourceTileId !== null) {
            const safeSplit = isSafeToAutoSplit(item, {
              reasonCode: ctx.sourceTileReasonCode,
              warnings: ctx.validatorWarnings,
              rawName: ctx.rawName,
              notes: ctx.itemNotes,
            })
            let autoSplitDone = false
            if (safeSplit && ctx.coverageState !== 'complete') {
              const splitResult = await tx.savepoint(async (sp) =>
                withTenant(sp, PIPELINE_SYSTEM_ACTOR, (sptx) =>
                  executeSafeSplitForTileTx(sptx, {
                    tileId: ctx.sourceTileId!,
                    suggestedSplitSkus: item.suggestedSplitSkus,
                    actor: PIPELINE_SYSTEM_ACTOR,
                    actorKind: 'system',
                  })
                )
              )
              autoSplitDone = splitResult !== null
            }

            if (!autoSplitDone) {
              const existingExtTask = await findOpenReviewTask(tx, {
                queue: 'extraction',
                subjectType: 'source_tile',
                subjectId: ctx.sourceTileId,
              })
              if (existingExtTask === null) {
                try {
                  await tx.savepoint(async (sp) => {
                    await insertReviewTask(sp, {
                      id: newId(),
                      queue: 'extraction',
                      subjectType: 'source_tile',
                      subjectId: ctx.sourceTileId!,
                    })
                  })
                  extractionTaskOpened = true
                } catch (error) {
                  if ((error as { code?: string }).code !== '23505') {
                    throw error
                  }
                }
              }
            }
          }
          results.push({
            canonicalizationId: canonRow.id,
            extractionItemId: item.extractionItemId,
            reMatchedIdentityDisposition: 'multi_variant_quarantine',
            reMatchedProductId: null,
            topCandidateSimilarity: null,
            splitSuggestionCount: item.suggestedSplitSkus.length,
            extractionTaskOpened,
          })
          continue
        }

        const matchResult = await evaluateItemMatch(tx, {
          rawName: cleanName,
          rawBrand: cleanBrand,
          sizeRaw: derivedSizeLabel,
          sizeValue: item.sizeValue,
          sizeUnit: item.sizeUnit,
          packCount: item.packCount,
          packLabel: item.packLabel,
          form: cleanForm,
          variant: cleanVariant,
          aliasRawName: ctx.rawName,
          retailerId: ctx.retailerId,
        })

        await recordIdentityMatchCandidates(
          tx,
          item.extractionItemId,
          matchResult.evaluatedCandidates,
          'canonicalized'
        )

        const topCandidate = matchResult.evaluatedCandidates[0]
        const topCandidateSimilarity = topCandidate
          ? Number(
              Math.max(topCandidate.trgmSimilarity, topCandidate.aliasSimilarity ?? 0).toFixed(6)
            )
          : null

        results.push({
          canonicalizationId: canonRow.id,
          extractionItemId: item.extractionItemId,
          reMatchedIdentityDisposition: matchResult.identityDisposition,
          reMatchedProductId: matchResult.matchedProductId,
          topCandidateSimilarity,
          splitSuggestionCount: 0,
          extractionTaskOpened: false,
        })
      }

      await appendRunEvent(tx, {
        runId: input.runId,
        eventType: 'enrichment.canonicalized',
        payload: {
          revisionId: input.revisionId,
          providerCallId: call.id,
          itemCount: results.length,
          multiSizeCount,
        },
      })

      const body: RecordCanonicalizationsResponse = {
        providerCallId: call.id,
        results,
      }
      await insertIngestRequest(tx, {
        clientId: CLIENT_ID_PIPELINE,
        idempotencyKey: input.idempotencyKey,
        requestHash,
        route: input.route,
        body: input.requestBody,
        responseStatus: 201,
        responseBody: body,
        runId: input.runId,
      })

      return { status: 201, body }
    })
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      const stored = await findIngestRequest(sql, {
        clientId: CLIENT_ID_PIPELINE,
        idempotencyKey: input.idempotencyKey,
      })
      if (stored !== null) {
        if (!digestsEqual(stored.requestHashHex, requestHashHex)) {
          throw new IdempotencyConflictError(input.idempotencyKey)
        }
        return {
          status: stored.responseStatus,
          body: stored.responseBody as RecordCanonicalizationsResponse,
        }
      }
    }
    throw error
  }
}
