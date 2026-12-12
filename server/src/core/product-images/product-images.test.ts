import { afterAll, beforeAll, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  makeProduct,
  syntheticActor,
  syntheticEvidenceBytes,
} from '../../../test-support/fixtures/registry'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import type { StoragePort } from '../../platform/storage/port'
import { findProductById } from '../products'
import {
  findSelectedImageCandidate,
  ingestProductImageCandidate,
  listImageCandidates,
  selectProductImageCandidate,
  setManualProductImage,
} from './index'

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

describePg(
  'product-images service: candidates, human selection, manual upload & evidence pinning',
  () => {
    test('selectProductImageCandidate and setManualProductImage update app.products and pin owner_type=product', async () => {
      const db = pgDb()
      const actor = syntheticActor('000000000071')
      const prod = await makeProduct(db, { name: 'Ultra Milk 1L', brand: 'Ultra' })

      const cand1 = await ingestProductImageCandidate(db.app, storage, {
        targetType: 'product',
        productId: prod.productId,
        bytes: syntheticEvidenceBytes(701),
        mimeType: 'image/webp',
        source: 'open_food_facts',
        sourceUrl: 'https://world.openfoodfacts.org/images/1.webp',
        attribution: 'Open Food Facts',
        sourceBrand: 'Ultra',
        brandMatchStatus: 'matched',
        imageKind: 'exact_packshot',
        width: 600,
        height: 600,
      })
      const cand2 = await ingestProductImageCandidate(db.app, storage, {
        targetType: 'product',
        productId: prod.productId,
        bytes: syntheticEvidenceBytes(702),
        mimeType: 'image/webp',
        source: 'gemini_search_grounding',
        sourceUrl: 'https://example.test/2.webp',
        attribution: 'Example Grounding',
        sourceBrand: null,
        brandMatchStatus: 'unbranded_illustrative',
        imageKind: 'illustrative_placeholder',
        width: 800,
        height: 800,
      })

      expect(
        (await listImageCandidates(db.readonly, { productId: prod.productId }, 'pending')).length
      ).toBe(2)

      const selected = await selectProductImageCandidate(db.app, {
        candidateId: cand1.id,
        actor,
      })
      expect(selected.candidate.status).toBe('selected')
      expect((await findSelectedImageCandidate(db.readonly, prod.productId))?.id).toBe(cand1.id)

      const updatedProd = await findProductById(db.readonly, prod.productId)
      expect(updatedProd?.imageSha256Hex).toBe(cand1.sha256Hex)
      expect(updatedProd?.imageKind).toBe('exact_packshot')

      const pins1 = await db.readonly`
      select owner_type, owner_id, encode(sha256, 'hex') as sha256_hex
      from app.evidence_pins
      where owner_type = 'product' and owner_id = ${prod.productId}::uuid`
      expect(pins1.length).toBe(1)

      const rejectedSibling = await listImageCandidates(
        db.readonly,
        { productId: prod.productId },
        'rejected'
      )
      expect(rejectedSibling.map((c) => c.id)).toEqual([cand2.id])

      // Manual override replaces image on approved product (products_guard allows image update)
      const manual = await setManualProductImage(db.app, storage, {
        productId: prod.productId,
        bytes: syntheticEvidenceBytes(703),
        mimeType: 'image/png',
        sourceUrl: 'https://example.test/manual.png',
        attribution: 'Curated Upload',
        imageKind: 'exact_packshot',
        width: 1024,
        height: 1024,
        actor,
      })
      const afterManual = await findProductById(db.readonly, prod.productId)
      expect(afterManual?.imageSha256Hex).toBe(manual.sha256Hex)

      const pins2 = await db.readonly`
      select encode(sha256, 'hex') as sha256_hex
      from app.evidence_pins
      where owner_type = 'product' and owner_id = ${prod.productId}::uuid`
      expect(pins2.length).toBe(2)
    })
  }
)
