import type {
  CanonicalizedItemInput,
  ProviderCallTelemetry,
  RecordCanonicalizationItemResult,
  RecordCanonicalizationsResponse,
} from '../../contract'
import { formatCanonicalSizeLabel, newId } from '../../domain'
import { canonicalJson, digestsEqual, sha256Hex } from '../../platform/crypto'
import { CampaignRevisionNotFoundError, getCampaignRevision } from '../campaigns'
import { recordProviderCallWithCost } from '../costs'
import {
  CLIENT_ID_PIPELINE,
  IdempotencyConflictError,
  findIngestRequest,
  insertIngestRequest,
} from '../ingest'
import { evaluateItemMatch, recordIdentityMatchCandidates } from '../matching'
import { findModelReleaseById, findPipelineReleaseById, findPromptVersionById } from '../releases'
import { findOpenReviewTask, insertReviewTask } from '../review'
import {
  RunNotFoundError,
  RunQuarantinedError,
  appendRunEvent,
  findRun,
  hasQuarantine,
  lockRun,
} from '../runs'
import {
  insertExtractionItemCanonicalization,
  listCanonicalizationItemContexts,
  type CanonicalizationItemContextRow,
  type CanonicalizationsSql,
} from './repository'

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
