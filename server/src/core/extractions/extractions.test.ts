import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeApprovedBatch,
  makeSource,
  syntheticActor,
  syntheticEvidenceBytes,
} from '../../../test-support/fixtures/registry'
import { newId } from '../../domain'
import { withTenant } from '../../platform/db'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import type { StoragePort } from '../../platform/storage/port'
import { capturePage, completeCampaignRevision, registerCampaign } from '../campaigns'
import { recordCategorySuggestion } from '../categorization'
import { summarizeRevisionCosts } from '../costs'
import { AcceptanceIncompleteError, acceptOfferVersion } from '../offers'
import { insertProduct } from '../products'
import { commitPublicationBatch, listCurrentOffers } from '../publication'
import { registerModelRelease, registerPipelineRelease, registerPromptVersion } from '../releases'
import { insertRun } from '../runs'
import { ingestPageExtraction, ingestPageExtractionIdempotent } from './index'

let fake: FakeS3
let storage: StoragePort

beforeAll(async () => {
  fake = await startFakeS3()
  const config = {
    endpoint: fake.url,
    publicBucket: 'evidence-public-test',
    privateBucket: 'evidence-private-test',
    accessKeyId: 'test-access-key-id',
    secretAccessKey: 'test-secret-access-key',
  }
  storage = createR2Storage(createR2Client(config), config)
})

afterAll(() => fake.stop())

async function setupExtractionFixtures(
  db: ReturnType<typeof pgDb>,
  opts: { discoveredTiles?: number } = {}
) {
  const source = await makeSource(db, {
    runMode: 'manual_only',
    publicVisibility: 'public',
  })
  const campaign = await registerCampaign(db.app, {
    storeSourceId: source.storeSourceId,
    sourceCampaignRef: `ext-camp-${newId()}`,
    revisionManifest: { source: 'test-fixture', pages: 1 },
    discoveredPages: 1,
    discoveredTiles: opts.discoveredTiles ?? 1,
    title: 'Fixture Extraction Campaign',
    validDuring: { lower: '2026-12-03', upper: '2026-12-10' },
  })
  const page = await capturePage(db.app, storage, {
    revisionId: campaign.revisionId,
    pageNo: 1,
    bytes: syntheticEvidenceBytes(9001),
    mimeType: 'image/webp',
    sourceUrl: 'https://example.test/page-1.webp',
    attribution: 'Fixture Source',
  })
  const promptVersion = await registerPromptVersion(db.app, {
    promptKey: 'superindo_extract',
    version: 'superindo-extract-v2-1',
    sha256Hex: createHash('sha256').update('prompt').digest('hex'),
    schemaVersion: 'v1',
    schemaSha256Hex: createHash('sha256').update('schema').digest('hex'),
  })
  const modelRelease = await registerModelRelease(db.app, {
    provider: 'google-ai-studio',
    model: 'gemini-4-hydrogen',
    thinkingLevel: 'high',
    pricingVersion: '2026-12-v1',
  })
  const pipelineRelease = await registerPipelineRelease(db.app, {
    releaseRef: 'pipeline-p5-2-test',
    gitSha: 'e4132fba',
  })
  const runId = newId()
  await insertRun(db.app, {
    id: runId,
    commandKind: 'extract',
    pipelineReleaseRef: pipelineRelease.releaseRef,
    config: { storeCode: 'superindo' },
  })
  return {
    source,
    campaign,
    page,
    promptVersion,
    modelRelease,
    pipelineRelease,
    runId,
  }
}

describePg('#766 real-PG17 offline proofs & extraction ingestion', () => {
  test('Proof 1 (No auto-solo): brand-new product keeps app.products count 0 and offer_version cannot accept (23514)', async () => {
    const db = pgDb()
    const fx = await setupExtractionFixtures(db)
    const actor = syntheticActor('000000000101')

    const payload = {
      printedPageValidity: {
        rawText: 'Berlaku 3 - 9 Des 2026',
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: 'BIMOLI MINYAK GORENG PCH 2L',
            brand: 'BIMOLI',
            size: { raw: '2L', value: 2, unit: 'L' },
            pack: 'pch',
            form: 'liquid',
            variant: null,
            priceRoles: [
              {
                basis: 'shelf',
                amountIdr: 36900,
                literalPriceText: 'Rp/pch 36.900',
                perUnitBasis: null,
              },
            ],
            memberPrice: null,
            originalPrice: {
              amountIdr: 45900,
              literalPriceText: '45.900',
              referenceBasis: 'printed_original',
            },
            promoConditions: {
              promoLabels: ['SUPER HEMAT'],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
            evidenceBbox: [0.1, 0.2, 0.4, 0.5],
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const res = await ingestPageExtraction(db.app, storage, {
      runId: fx.runId,
      revisionId: fx.campaign.revisionId,
      campaignPageId: fx.page.pageId,
      promptVersionId: fx.promptVersion.id,
      modelReleaseId: fx.modelRelease.id,
      pipelineReleaseId: fx.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(payload),
      providerCall: {
        status: 'succeeded',
        inputTokens: 1000,
        outputTokens: 300,
        latencyMs: 900,
        estimatedCostUsd: 0.12,
        pricingVersion: '2026-12-v1',
      },
    })

    expect(res.parseStatus).toBe('parsed')
    expect(res.tilesProcessed).toBe(1)
    expect(res.items[0]!.identityDisposition).toBe('new_product_requires_approval')
    expect(res.items[0]!.matchedProductId).toBeNull()
    expect(res.proposalItemIdsNeedingCategorization).toEqual([res.items[0]!.extractionItemId])
    expect(res.proposalItemIdsNeedingImageEnrichment).toEqual([res.items[0]!.extractionItemId])

    // app.products must stay strictly 0 — zero auto-created solo products!
    const [prodCount] = await db.readonly`select count(*)::int as cnt from app.products`
    expect((prodCount as { cnt: number }).cnt).toBe(0)

    // offer_version is pending_review with product_id = NULL, so accept fails with 23514
    const acceptErr = await db.app
      .begin((tx) =>
        withTenant(tx, actor, (tx2) =>
          acceptOfferVersion(tx2, {
            offerVersionId: res.items[0]!.offerVersionId,
            decidedBy: actor.userId,
          })
        )
      )
      .catch((e) => e)
    expect(acceptErr).toBeInstanceOf(AcceptanceIncompleteError)
    expect((acceptErr as { sqlstate?: string }).sqlstate).toBe('23514')
  })

  test('Proof 2 (No unresolved attach): ambiguous_requires_review & multi_variant_quarantine leave product_id=NULL and fail accept', async () => {
    const db = pgDb()
    const fx = await setupExtractionFixtures(db, { discoveredTiles: 2 })
    const actor = syntheticActor('000000000102')

    // Insert 2 similar approved products so "Ultra Milk 1 L" without flavor is ambiguous
    await insertProduct(db.app, {
      id: newId(),
      name: 'Ultra Milk Susu UHT Full Cream 1 L',
      brand: 'Ultra',
      normalizedName: 'ultra milk susu uht',
      normalizedBrand: 'ultra',
      sizeLabel: '1 L',
      sizeValue: 1000,
      sizeUnit: 'ml',
      packCount: 1,
      packLabel: 'tetrapak',
      form: 'liquid',
      variant: 'full cream',
      approvedBy: actor.userId,
      approvedAt: new Date(),
    })
    await insertProduct(db.app, {
      id: newId(),
      name: 'Ultra Milk Susu UHT Low Fat 1 L',
      brand: 'Ultra',
      normalizedName: 'ultra milk susu uht',
      normalizedBrand: 'ultra',
      sizeLabel: '1 L',
      sizeValue: 1000,
      sizeUnit: 'ml',
      packCount: 1,
      packLabel: 'tetrapak',
      form: 'liquid',
      variant: 'low fat',
      approvedBy: actor.userId,
      approvedAt: new Date(),
    })

    const payload = {
      printedPageValidity: {
        rawText: 'Berlaku 3 - 9 Des 2026',
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: 'ULTRA MILK SUSU UHT TPK 1L',
            brand: 'ULTRA',
            size: { raw: '1L', value: 1, unit: 'L' },
            pack: 'tpk',
            form: 'liquid',
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 18900, literalPriceText: '18.900', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
          {
            name: 'RICHEESE FACTORY CHICKEN NUGGET PCK 400GR, 450GR',
            brand: 'RICHEESE FACTORY',
            size: { raw: '400GR, 450GR', value: null, unit: 'g' },
            pack: 'pck',
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 39900, literalPriceText: '39.900', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'quarantined',
            expectedReasonCode: 'multi_variant_requires_split',
            notes: null,
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const res = await ingestPageExtraction(db.app, storage, {
      runId: fx.runId,
      revisionId: fx.campaign.revisionId,
      campaignPageId: fx.page.pageId,
      promptVersionId: fx.promptVersion.id,
      modelReleaseId: fx.modelRelease.id,
      pipelineReleaseId: fx.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(payload),
      providerCall: {
        status: 'succeeded',
        estimatedCostUsd: 0.15,
        pricingVersion: '2026-12-v1',
      },
    })

    expect(res.items[0]!.identityDisposition).toBe('ambiguous_requires_review')
    expect(res.items[0]!.matchedProductId).toBeNull()
    expect(res.items[1]!.identityDisposition).toBe('multi_variant_quarantine')
    expect(res.items[1]!.matchedProductId).toBeNull()

    for (const item of res.items) {
      const err = await db.app
        .begin((tx) =>
          withTenant(tx, actor, (tx2) =>
            acceptOfferVersion(tx2, {
              offerVersionId: item.offerVersionId,
              decidedBy: actor.userId,
            })
          )
        )
        .catch((e) => e)
      expect(err).toBeInstanceOf(AcceptanceIncompleteError)
      expect((err as { sqlstate?: string }).sqlstate).toBe('23514')
    }
  })

  test('Proof 3 (No self-approved category): confidence=0.999 leaves category_slug=NULL; uncategorized accepted offers publish cleanly', async () => {
    const db = pgDb()
    const fx = await setupExtractionFixtures(db, { discoveredTiles: 1 })
    const actor = syntheticActor('000000000103')

    const prodId = newId()
    await insertProduct(db.app, {
      id: prodId,
      name: 'Indomie Goreng Special 85g',
      brand: 'Indomie',
      normalizedName: 'indomie goreng special',
      normalizedBrand: 'indomie',
      sizeLabel: '85 g',
      sizeValue: 85,
      sizeUnit: 'g',
      packCount: 1,
      packLabel: 'bag',
      categorySlug: null,
      approvedBy: actor.userId,
      approvedAt: new Date(),
    })

    const payload = {
      printedPageValidity: {
        rawText: 'Berlaku 3 - 9 Des 2026',
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
      },
      pageType: 'product_grid',
      regions: {
        pricedTiles: [
          {
            name: 'INDOMIE GORENG SPECIAL PCK 85G',
            brand: 'INDOMIE',
            size: { raw: '85G', value: 85, unit: 'g' },
            pack: 'pck',
            form: null,
            variant: null,
            priceRoles: [
              { basis: 'shelf', amountIdr: 3100, literalPriceText: '3.100', perUnitBasis: null },
            ],
            memberPrice: null,
            originalPrice: null,
            promoConditions: {
              promoLabels: [],
              multiBuy: null,
              paymentOrChannelCondition: null,
              regionalNote: null,
            },
            quantityLimit: null,
            validDates: null,
            expectedDisposition: 'accepted',
            expectedReasonCode: null,
            notes: null,
          },
        ],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }

    const res = await ingestPageExtraction(db.app, storage, {
      runId: fx.runId,
      revisionId: fx.campaign.revisionId,
      campaignPageId: fx.page.pageId,
      promptVersionId: fx.promptVersion.id,
      modelReleaseId: fx.modelRelease.id,
      pipelineReleaseId: fx.pipelineRelease.id,
      rawResponseBytes: JSON.stringify(payload),
      providerCall: {
        status: 'succeeded',
        estimatedCostUsd: 0.1,
        pricingVersion: '2026-12-v1',
      },
    })

    expect(res.items[0]!.identityDisposition).toBe('attach_existing_approved')
    expect(res.items[0]!.matchedProductId).toBe(prodId)
    expect(res.uncategorizedProductIds).toEqual([prodId])

    // Record high-confidence suggestion (0.999) — category_slug MUST remain NULL!
    await recordCategorySuggestion(db.app, {
      productId: prodId,
      suggestedSlug: 'mi-instan-pasta',
      confidence: 0.999,
    })
    const [prodRow] = await db.readonly`
      select category_slug from app.products where id = ${prodId}::uuid`
    expect((prodRow as { category_slug: string | null }).category_slug).toBeNull()

    // Complete campaign revision & accept + publish the uncategorized offer cleanly
    await completeCampaignRevision(db.app, {
      revisionId: fx.campaign.revisionId,
      expectedVersion: 1,
      actor,
    })
    await db.app.begin((tx) =>
      withTenant(tx, actor, (tx2) =>
        acceptOfferVersion(tx2, {
          offerVersionId: res.items[0]!.offerVersionId,
          decidedBy: actor.userId,
        })
      )
    )
    const { batchId, manifestHashHex } = await makeApprovedBatch(db, {
      items: [
        {
          offerId: res.items[0]!.offerId,
          offerVersionId: res.items[0]!.offerVersionId,
          action: 'publish',
        },
      ],
      actor,
    })
    await commitPublicationBatch(db.app, { batchId, expectedManifestHashHex: manifestHashHex })

    const live = await listCurrentOffers(db.readonly, { asOf: '2026-12-05' })
    const published = live.rows.find((r) => r.offerId === res.items[0]!.offerId)
    expect(published).toBeDefined()
    expect(published?.priceAmount).toBe('3100')
  })

  test('Proof 4 (Raw persistence on failure): invalid_json & schema_failed persist R2 bytes, raw_extractions, provider_calls, cost_ledger', async () => {
    const db = pgDb()
    const fx = await setupExtractionFixtures(db)

    // 1. invalid_json
    const badJsonBytes = new TextEncoder().encode('{truncated-json-response')
    const badJson = await ingestPageExtraction(db.app, storage, {
      runId: fx.runId,
      revisionId: fx.campaign.revisionId,
      campaignPageId: fx.page.pageId,
      promptVersionId: fx.promptVersion.id,
      modelReleaseId: fx.modelRelease.id,
      pipelineReleaseId: fx.pipelineRelease.id,
      rawResponseBytes: badJsonBytes,
      providerCall: {
        status: 'succeeded',
        inputTokens: 800,
        outputTokens: 120,
        latencyMs: 500,
        estimatedCostUsd: 0.04,
        pricingVersion: '2026-12-v1',
      },
    })
    expect(badJson.parseStatus).toBe('invalid_json')
    expect(badJson.tilesProcessed).toBe(0)
    const r2Bytes = await storage.getVerified({
      visibility: 'private',
      sha256Hex: badJson.rawResponseSha256Hex,
    })
    expect(new TextDecoder().decode(r2Bytes!)).toBe('{truncated-json-response')

    const pins = await db.readonly`
      select owner_type, owner_id from app.evidence_pins
      where owner_type = 'raw_extraction' and owner_id = ${badJson.rawExtractionId}::uuid`
    expect(pins.length).toBe(1)

    // 2. schema_failed (with null cost -> summary totalCostUsd must become null)
    const badSchema = await ingestPageExtraction(db.app, storage, {
      runId: fx.runId,
      revisionId: fx.campaign.revisionId,
      campaignPageId: fx.page.pageId,
      promptVersionId: fx.promptVersion.id,
      modelReleaseId: fx.modelRelease.id,
      pipelineReleaseId: fx.pipelineRelease.id,
      rawResponseBytes: JSON.stringify({ pageType: 'product_grid', unexpected: true }),
      providerCall: {
        status: 'failed',
        latencyMs: 250,
        estimatedCostUsd: null,
        pricingVersion: '2026-12-v1',
      },
    })
    expect(badSchema.parseStatus).toBe('schema_failed')
    expect(badSchema.tilesProcessed).toBe(0)

    const summary = await summarizeRevisionCosts(db.readonly, fx.campaign.revisionId)
    expect(summary.callCount).toBe(2)
    expect(summary.totalCostUsd).toBeNull()
  })

  test('Proof 5 (Gate C2 edge cases): Page 8 Tile #14 & Page 13 Tile #45 quarantine deterministically ($0 LLM calls)', async () => {
    const db = pgDb()
    const fx = await setupExtractionFixtures(db, { discoveredTiles: 2 })

    const page8Tile14 = {
      name: 'IKAN FILLET PANGASIUS/DORI PCS',
      brand: null,
      size: { raw: '100g', value: 100, unit: 'g' },
      pack: null,
      form: 'fillet',
      variant: 'PANGASIUS/DORI',
      priceRoles: [
        {
          basis: 'member',
          amountIdr: 12500,
          literalPriceText: 'Rp/100gr 12.500 Member',
          perUnitBasis: '100g',
        },
      ],
      memberPrice: {
        amountIdr: 12500,
        literalPriceText: 'Rp/100gr 12.500 Member',
        program: 'My Super Indo',
      },
      originalPrice: {
        amountIdr: 17500,
        literalPriceText: '17.500',
        referenceBasis: 'printed_original',
      },
      promoConditions: {
        promoLabels: ['SUPER FRESH', 'DISKON 25%'],
        multiBuy: null,
        paymentOrChannelCondition: null,
        regionalNote: null,
      },
      quantityLimit: null,
      validDates: {
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
        literalText: 'Ed. 49',
        source: 'page_header',
      },
      expectedDisposition: 'accepted',
      expectedReasonCode: null,
      notes: 'Replay of Page 8 Tile #14',
      box2d: [250, 100, 450, 300],
    }

    const page13Tile45 = {
      name: "MAMY POKO BABY DIAPERS PANTS EXTRA KERING M48'S, L42, XL 38, XXL34",
      brand: 'MAMY POKO',
      size: { raw: "M48'S, L42, XL 38, XXL34", value: null, unit: 'pcs' },
      pack: 'bag',
      form: 'baby diapers pants',
      variant: 'EXTRA KERING',
      priceRoles: [
        {
          basis: 'member',
          amountIdr: 71900,
          literalPriceText: 'Rp/bag HARGA MULAI 71.900',
          perUnitBasis: null,
        },
      ],
      memberPrice: {
        amountIdr: 71900,
        literalPriceText: 'Rp/bag HARGA MULAI 71.900',
        program: 'My Super Indo',
      },
      originalPrice: {
        amountIdr: 94990,
        literalPriceText: '94.990',
        referenceBasis: 'printed_original',
      },
      promoConditions: {
        promoLabels: ['DISKON 20%', 'HARGA MULAI'],
        multiBuy: null,
        paymentOrChannelCondition: 'My Super Indo',
        regionalNote: null,
      },
      quantityLimit: {
        maxQty: 6,
        unit: 'bag',
        scope: 'unspecified',
        literalText: 'maks. 6 bag',
      },
      validDates: {
        validFrom: '2026-12-07',
        validUntilInclusive: '2026-12-10',
        literalText: 'Berlaku 07 - 10 DES 2026',
        source: 'page_header',
      },
      expectedDisposition: 'accepted',
      expectedReasonCode: null,
      notes: 'Member-only price (My Super Indo badge) with HARGA MULAI across multiple sizes.',
    }

    const res = await ingestPageExtraction(db.app, storage, {
      runId: fx.runId,
      revisionId: fx.campaign.revisionId,
      campaignPageId: fx.page.pageId,
      promptVersionId: fx.promptVersion.id,
      modelReleaseId: fx.modelRelease.id,
      pipelineReleaseId: fx.pipelineRelease.id,
      rawResponseBytes: JSON.stringify({
        printedPageValidity: null,
        pageType: 'promo_koran',
        regions: {
          pricedTiles: [page8Tile14, page13Tile45],
          noPriceRegions: [],
          deliberateOmissions: [],
        },
      }),
      providerCall: {
        status: 'succeeded',
        estimatedCostUsd: 0,
        pricingVersion: '2026-12-v1',
      },
    })

    expect(res.tilesProcessed).toBe(2)

    const t14 = res.items[0]!
    expect(t14.disposition).toBe('quarantined')
    expect(t14.reasonCode).toBe('unit_basis_conflict')
    expect(t14.warnings).toContain('member_only_no_shelf_price')

    const t45 = res.items[1]!
    expect(t45.disposition).toBe('quarantined')
    expect(t45.reasonCode).toBe('harga_mulai_unresolved_variant')
    expect(t45.warnings).toContain('member_basis_unverified')
    expect(t45.identityDisposition).toBe('multi_variant_quarantine')

    const persistedTiles = await db.readonly`
      select tile_no, disposition::text as disposition, reason_code, evidence_bbox
      from app.source_tiles
      where page_id = ${fx.page.pageId}::uuid
      order by tile_no asc`
    expect(persistedTiles.length).toBe(2)
    expect((persistedTiles[0] as { reason_code: string }).reason_code).toBe('unit_basis_conflict')
    expect((persistedTiles[0] as { evidence_bbox: number[] }).evidence_bbox).toEqual([
      0.1, 0.25, 0.3, 0.45,
    ])
    expect((persistedTiles[1] as { reason_code: string }).reason_code).toBe(
      'harga_mulai_unresolved_variant'
    )

    const perUnitRows = await db.readonly`
      select per_unit_basis from app.offer_version_prices
      where offer_version_id = ${t14.offerVersionId}::uuid`
    expect((perUnitRows[0] as { per_unit_basis: string | null }).per_unit_basis).toBe('100g')
  })

  test('Regression: invalid numeric tile values sanitize DB columns without rolling back raw_extractions/costs', async () => {
    const db = pgDb()
    const fx = await setupExtractionFixtures(db, { discoveredTiles: 1 })

    const invalidNumericTile = {
      name: 'INDOMIE GORENG SPECIAL 85G',
      brand: 'Indomie',
      size: { raw: '85g', value: 85, unit: 'g' },
      pack: 'pck',
      form: null,
      variant: 'special',
      priceRoles: [
        {
          basis: 'shelf',
          amountIdr: -500,
          literalPriceText: 'Rp -500',
          perUnitBasis: null,
        },
      ],
      memberPrice: {
        amountIdr: 12.5,
        literalPriceText: 'Rp 12.5',
        program: 'My Super Indo',
      },
      originalPrice: {
        amountIdr: -100,
        literalPriceText: 'Rp -100',
        referenceBasis: 'printed_original',
      },
      promoConditions: {
        promoLabels: [],
        multiBuy: {
          quantity: 1,
          amountIdr: 3000,
          basis: 'per_unit',
          literalText: 'Beli 1 Rp 3.000',
        },
        paymentOrChannelCondition: null,
        regionalNote: null,
      },
      quantityLimit: {
        maxQty: 0,
        unit: 'pck',
        scope: 'unspecified',
        literalText: 'maks 0 pck',
      },
      validDates: {
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
        literalText: '3 - 9 Des 2026',
        source: 'page_header',
      },
      expectedDisposition: 'accepted',
      expectedReasonCode: null,
      notes: 'Regression fixture with DB-check-violating numeric outputs',
    }

    const res = await ingestPageExtraction(db.app, storage, {
      runId: fx.runId,
      revisionId: fx.campaign.revisionId,
      campaignPageId: fx.page.pageId,
      promptVersionId: fx.promptVersion.id,
      modelReleaseId: fx.modelRelease.id,
      pipelineReleaseId: fx.pipelineRelease.id,
      rawResponseBytes: JSON.stringify({
        printedPageValidity: null,
        pageType: 'product_grid',
        regions: {
          pricedTiles: [invalidNumericTile],
          noPriceRegions: [],
          deliberateOmissions: [],
        },
      }),
      providerCall: {
        status: 'succeeded',
        inputTokens: 400,
        outputTokens: 200,
        latencyMs: 320,
        estimatedCostUsd: 0.02,
        pricingVersion: '2026-12-v1',
      },
    })

    expect(res.parseStatus).toBe('parsed')
    expect(res.tilesProcessed).toBe(1)
    expect(res.items[0]?.disposition).toBe('quarantined')

    const costSummary = await summarizeRevisionCosts(db.readonly, fx.campaign.revisionId)
    expect(costSummary.callCount).toBe(1)
    expect(costSummary.totalCostUsd).toBe(0.02)

    const items = await db.readonly`
      select shelf_price_idr, original_price_idr, member_price_idr, payload_json
      from app.extraction_items
      where id = ${res.items[0]!.extractionItemId}::uuid`
    const item = items[0] as {
      shelf_price_idr: number | null
      original_price_idr: number | null
      member_price_idr: number | null
      payload_json: { priceRoles: Array<{ amountIdr: number }> }
    }
    expect(item.shelf_price_idr).toBeNull()
    expect(item.original_price_idr).toBeNull()
    expect(item.member_price_idr).toBeNull()
    expect(item.payload_json.priceRoles[0]?.amountIdr).toBe(-500)

    const versions = await db.readonly`
      select multi_buy_quantity, quantity_limit, reference_basis, reference_amount, multi_buy, quantity_limit_detail
      from app.offer_versions
      where id = ${res.items[0]!.offerVersionId}::uuid`
    const ov = versions[0] as {
      multi_buy_quantity: number | null
      quantity_limit: number | null
      reference_basis: string | null
      reference_amount: string | null
      multi_buy: { quantity: number } | null
      quantity_limit_detail: { maxQty: number } | null
    }
    expect(ov.multi_buy_quantity).toBeNull()
    expect(ov.quantity_limit).toBeNull()
    expect(ov.reference_basis).toBeNull()
    expect(ov.reference_amount).toBeNull()
    expect(ov.multi_buy?.quantity).toBe(1)
    expect(ov.quantity_limit_detail?.maxQty).toBe(0)
  })

  test('Regression (box_2d): ingesting rawText with snake_case box_2d persists evidence_bbox on app.source_tiles even when parsedPayload differs or is omitted', async () => {
    const db = pgDb()
    const rawTile = {
      name: 'SANIA MINYAK GORENG PCH 2L',
      brand: 'SANIA',
      size: { raw: '2L', value: 2, unit: 'L' },
      pack: 'pch',
      form: 'liquid',
      variant: null,
      priceRoles: [
        {
          basis: 'shelf',
          amountIdr: 34900,
          literalPriceText: 'Rp/pch 34.900',
          perUnitBasis: null,
        },
      ],
      memberPrice: null,
      originalPrice: {
        amountIdr: 48900,
        literalPriceText: '48.900',
        referenceBasis: 'printed_original',
      },
      promoConditions: {
        promoLabels: ['SUPER PROMO'],
        multiBuy: null,
        paymentOrChannelCondition: null,
        regionalNote: null,
      },
      quantityLimit: null,
      validDates: {
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
        literalText: '3 - 9 Desember 2026',
        source: 'page_header',
      },
      expectedDisposition: 'accepted',
      expectedReasonCode: null,
      notes: null,
      box_2d: [100, 200, 300, 400],
    }
    const rawPayload = {
      printedPageValidity: null,
      pageType: 'product_grid',
      regions: {
        pricedTiles: [rawTile],
        noPriceRegions: [],
        deliberateOmissions: [],
      },
    }
    const rawText = JSON.stringify(rawPayload)
    const rawBytes = new TextEncoder().encode(rawText)

    // Case 1: parsedPayload omitted
    const fxOmitted = await setupExtractionFixtures(db, { discoveredTiles: 1 })
    const resOmitted = await ingestPageExtractionIdempotent(db.app, storage, {
      idempotencyKey: `box2d-omitted-${newId()}`,
      route: `/internal/v1/campaigns/revisions/${fxOmitted.campaign.revisionId}/pages/1/extractions`,
      requestBody: { rawText, parseStatus: 'parsed' },
      runId: fxOmitted.runId,
      revisionId: fxOmitted.campaign.revisionId,
      pageNo: 1,
      promptVersionId: fxOmitted.promptVersion.id,
      modelReleaseId: fxOmitted.modelRelease.id,
      pipelineReleaseId: fxOmitted.pipelineRelease.id,
      rawResponseBytes: rawBytes,
      clientParseStatus: 'parsed',
      providerCall: {
        status: 'succeeded',
        estimatedCostUsd: 0.01,
        pricingVersion: '2026-12-v1',
      },
    })
    expect(resOmitted.status).toBe(201)
    expect(resOmitted.body.parseStatus).toBe('parsed')
    expect(resOmitted.body.tilesProcessed).toBe(1)

    const [omittedTile] = await db.readonly`
      select evidence_bbox
      from app.source_tiles
      where id = ${resOmitted.body.items[0]!.sourceTileId}::uuid`
    expect((omittedTile as { evidence_bbox: number[] | null }).evidence_bbox).toEqual([
      0.2, 0.1, 0.4, 0.3,
    ])

    // Case 2: parsedPayload provided with differing bbox (authoritative rawText still wins)
    const fxDiffering = await setupExtractionFixtures(db, { discoveredTiles: 1 })
    const differingPayload = {
      ...rawPayload,
      regions: {
        ...rawPayload.regions,
        pricedTiles: [{ ...rawTile, box_2d: undefined, evidenceBbox: [0.5, 0.5, 0.9, 0.9] }],
      },
    }
    const resDiffering = await ingestPageExtractionIdempotent(db.app, storage, {
      idempotencyKey: `box2d-differing-${newId()}`,
      route: `/internal/v1/campaigns/revisions/${fxDiffering.campaign.revisionId}/pages/1/extractions`,
      requestBody: { rawText, parseStatus: 'parsed', parsedPayload: differingPayload },
      runId: fxDiffering.runId,
      revisionId: fxDiffering.campaign.revisionId,
      pageNo: 1,
      promptVersionId: fxDiffering.promptVersion.id,
      modelReleaseId: fxDiffering.modelRelease.id,
      pipelineReleaseId: fxDiffering.pipelineRelease.id,
      rawResponseBytes: rawBytes,
      clientParseStatus: 'parsed',
      parsedPayload: differingPayload,
      providerCall: {
        status: 'succeeded',
        estimatedCostUsd: 0.01,
        pricingVersion: '2026-12-v1',
      },
    })
    expect(resDiffering.status).toBe(201)
    expect(resDiffering.body.parseStatus).toBe('parsed')
    expect(resDiffering.body.tilesProcessed).toBe(1)

    const [differingTile] = await db.readonly`
      select evidence_bbox
      from app.source_tiles
      where id = ${resDiffering.body.items[0]!.sourceTileId}::uuid`
    expect((differingTile as { evidence_bbox: number[] | null }).evidence_bbox).toEqual([
      0.2, 0.1, 0.4, 0.3,
    ])
  })
})
