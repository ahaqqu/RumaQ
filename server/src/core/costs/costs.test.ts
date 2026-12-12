import { afterAll, beforeAll, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeCompleteCampaign,
  makeSource,
  syntheticActor,
} from '../../../test-support/fixtures/registry'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import type { StoragePort } from '../../platform/storage/port'
import { newId } from '../../domain'
import { registerModelRelease } from '../releases'
import { insertRun } from '../runs'
import { recordProviderCallWithCost, recordReviewTimeEntry, summarizeRevisionCosts } from './index'

let fake: FakeS3
let storage: StoragePort

beforeAll(async () => {
  fake = await startFakeS3()
  storage = createR2Storage(
    createR2Client({
      endpoint: fake.url,
      publicBucket: 'evidence-public-test',
      privateBucket: 'evidence-private-test',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
    }),
    {
      endpoint: fake.url,
      publicBucket: 'evidence-public-test',
      privateBucket: 'evidence-private-test',
      accessKeyId: 'test-access-key-id',
      secretAccessKey: 'test-secret-access-key',
    }
  )
})

afterAll(() => fake.stop())

describePg('costs ledger, provider calls & review time', () => {
  test('sums known costs and forces totalCostUsd=null ("Unknown", never $0.00) when any call has null estimated_cost_usd', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    const campaign = await makeCompleteCampaign(db, storage, {
      storeSourceId: source.storeSourceId,
    })
    const model = await registerModelRelease(db.app, {
      provider: 'google-ai-studio',
      model: 'gemini-4-hydrogen',
      thinkingLevel: 'high',
      pricingVersion: '2026-12-v1',
    })
    const runId = newId()
    await insertRun(db.app, {
      id: runId,
      commandKind: 'extract',
      pipelineReleaseRef: 'pipeline-costs-test',
      config: { storeCode: 'superindo' },
    })

    // 1. Known cost calls sum cleanly
    await recordProviderCallWithCost(db.app, {
      runId,
      revisionId: campaign.revisionId,
      capability: 'ocr_extract',
      modelReleaseId: model.id,
      status: 'succeeded',
      inputTokens: 1200,
      outputTokens: 450,
      thinkingTokens: 300,
      cachedInputTokens: 100,
      latencyMs: 1234,
      estimatedCostUsd: 0.15973,
      pricingVersion: '2026-12-v1',
    })
    await recordProviderCallWithCost(db.app, {
      runId,
      revisionId: campaign.revisionId,
      capability: 'categorize_decision',
      modelReleaseId: model.id,
      status: 'succeeded',
      inputTokens: 200,
      outputTokens: 10,
      latencyMs: 380,
      estimatedCostUsd: 0.00027,
      pricingVersion: '2026-12-v1',
    })
    await recordReviewTimeEntry(db.app, {
      revisionId: campaign.revisionId,
      reviewerUserId: syntheticActor().userId,
      queue: 'extraction',
      durationSeconds: 45,
    })
    await recordReviewTimeEntry(db.app, {
      revisionId: campaign.revisionId,
      reviewerUserId: syntheticActor().userId,
      queue: 'identity',
      durationSeconds: 15,
    })

    const knownSummary = await summarizeRevisionCosts(db.readonly, campaign.revisionId)
    expect(knownSummary.callCount).toBe(2)
    expect(knownSummary.unknownCostCallCount).toBe(0)
    expect(knownSummary.totalCostUsd).toBeCloseTo(0.16, 6)
    expect(knownSummary.inputTokens).toBe(1400)
    expect(knownSummary.outputTokens).toBe(460)
    expect(knownSummary.thinkingTokens).toBe(300)
    expect(knownSummary.cachedInputTokens).toBe(100)
    expect(knownSummary.reviewTimeSeconds).toBe(60)
    expect(knownSummary.reviewTimeByQueue).toEqual({ extraction: 45, identity: 15 })

    // 2. Adding ONE call with estimatedCostUsd: null forces totalCostUsd: null (never $0.00)
    await recordProviderCallWithCost(db.app, {
      runId,
      revisionId: campaign.revisionId,
      capability: 'image_search_grounding',
      modelReleaseId: model.id,
      status: 'failed',
      latencyMs: 500,
      estimatedCostUsd: null,
      pricingVersion: '2026-12-v1',
    })

    const unknownSummary = await summarizeRevisionCosts(db.readonly, campaign.revisionId)
    expect(unknownSummary.callCount).toBe(3)
    expect(unknownSummary.failedCalls).toBe(1)
    expect(unknownSummary.unknownCostCallCount).toBe(1)
    expect(unknownSummary.totalCostUsd).toBeNull()
  })
})
