import { expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { makeProduct, syntheticActor } from '../../../test-support/fixtures/registry'
import { findOpenReviewTask } from '../review'
import { findProductById } from '../products'
import {
  findCachedProductCategory,
  findTaxonomyVersion,
  leaveUncategorizedDecision,
  listCategories,
  recordCategorySuggestion,
  setCategoryDecision,
} from './index'

describePg(
  'categorization service: v0.4 taxonomy, permanent cache, and human-only decisions',
  () => {
    test('never self-approves category_slug on high confidence, auto-opens review task < 0.80, and supports human decisions', async () => {
      const db = pgDb()
      const actor = syntheticActor('000000000061')

      const taxo = await findTaxonomyVersion(db.readonly, 'v0.4')
      expect(taxo?.bucketCount).toBe(49)
      const cats = await listCategories(db.readonly, 'v0.4')
      expect(cats.length).toBe(49)

      // 1. High confidence suggestion (0.999) leaves app.products.category_slug = NULL and caches per (product_id, v0.4)
      const highProd = await makeProduct(db, { name: 'Sania Minyak Goreng 2L', categorySlug: null })
      const first = await recordCategorySuggestion(db.app, {
        productId: highProd.productId,
        suggestedSlug: 'minyak-goreng',
        confidence: 0.999,
      })
      expect(first.cached).toBe(false)
      expect(first.reviewTaskOpened).toBe(false)
      expect(first.suggestion.status).toBe('pending')
      expect(first.suggestion.lowConfidence).toBe(false)

      const prodRowAfterHigh = await findProductById(db.readonly, highProd.productId)
      expect(prodRowAfterHigh?.categorySlug).toBeNull()

      const cached = await findCachedProductCategory(db.readonly, { productId: highProd.productId })
      expect(cached.needsCategorization).toBe(false)
      expect(cached.suggestion?.id).toBe(first.suggestion.id)

      const second = await recordCategorySuggestion(db.app, {
        productId: highProd.productId,
        suggestedSlug: 'lainnya',
        confidence: 0.5,
      })
      expect(second.cached).toBe(true)
      expect(second.suggestion.id).toBe(first.suggestion.id)

      // Human override updates product.category_slug & marks suggestion 'overridden'
      const decisionRes = await setCategoryDecision(db.app, {
        productId: highProd.productId,
        categorySlug: 'bumbu-bahan-masak',
        actor,
      })
      expect(decisionRes.suggestionStatus).toBe('overridden')
      expect((await findProductById(db.readonly, highProd.productId))?.categorySlug).toBe(
        'bumbu-bahan-masak'
      )

      // 2. Low confidence (< 0.80) auto-opens review_tasks(queue='category') and supports leaveUncategorizedDecision
      const lowProd = await makeProduct(db, { name: 'Produk Misterius', categorySlug: null })
      const lowSug = await recordCategorySuggestion(db.app, {
        productId: lowProd.productId,
        suggestedSlug: 'lainnya',
        confidence: 0.65,
      })
      expect(lowSug.reviewTaskOpened).toBe(true)
      const openTask = await findOpenReviewTask(db.readonly, {
        queue: 'category',
        subjectType: 'product',
        subjectId: lowProd.productId,
      })
      expect(openTask).not.toBeNull()

      await leaveUncategorizedDecision(db.app, {
        productId: lowProd.productId,
        actor,
        taskId: openTask!.id,
        expectedVersion: openTask!.version,
      })
      expect((await findProductById(db.readonly, lowProd.productId))?.categorySlug).toBeNull()
      expect(
        await findOpenReviewTask(db.readonly, {
          queue: 'category',
          subjectType: 'product',
          subjectId: lowProd.productId,
        })
      ).toBeNull()
    })
  }
)
