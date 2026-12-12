import { expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { makeSource, syntheticActor } from '../../../test-support/fixtures/registry'
import { newId } from '../../domain'
import { insertProduct } from '../products'
import { openReviewTask, decideReviewTask } from '../review'
import {
  AliasDecisionRequiredError,
  createProductAlias,
  evaluateItemMatch,
  revokeProductAlias,
} from './index'

describePg('matching service: pg_trgm, hard blocking, and human-only aliases', () => {
  test('pg_trgm search across products & aliases, hard blocking, and alias create/revoke lifecycle', async () => {
    const db = pgDb()
    const source = await makeSource(db)
    const actor = syntheticActor('000000000051')

    const prodA = newId()
    const prodB = newId()
    await insertProduct(db.app, {
      id: prodA,
      name: 'Sania Minyak Goreng Pouch 2L',
      brand: 'Sania',
      normalizedName: 'sania minyak goreng',
      normalizedBrand: 'sania',
      sizeLabel: '2 L',
      sizeValue: 2000,
      sizeUnit: 'ml',
      packCount: 1,
      packLabel: 'pouch',
      form: 'liquid',
      approvedBy: actor.userId,
      approvedAt: new Date(),
    })
    await insertProduct(db.app, {
      id: prodB,
      name: 'Sania Minyak Goreng Pouch 1L',
      brand: 'Sania',
      normalizedName: 'sania minyak goreng',
      normalizedBrand: 'sania',
      sizeLabel: '1 L',
      sizeValue: 1000,
      sizeUnit: 'ml',
      packCount: 1,
      packLabel: 'pouch',
      form: 'liquid',
      approvedBy: actor.userId,
      approvedAt: new Date(),
    })

    // Exact match attaches to 2L approved product while 1L is blocked by B3_SIZE_OR_PACK_MISMATCH
    const exactMatch = await evaluateItemMatch(db.app, {
      rawName: 'SANIA MINYAK GORENG PCH 2L',
      rawBrand: 'SANIA',
      sizeRaw: '2L',
      sizeValue: 2,
      sizeUnit: 'L',
      packLabel: 'pch',
      retailerId: source.retailerId,
    })
    expect(exactMatch.identityDisposition).toBe('attach_existing_approved')
    expect(exactMatch.matchedProductId).toBe(prodA)
    const candB = exactMatch.evaluatedCandidates.find((c) => c.productId === prodB)
    expect(candB?.blockingPassed).toBe(false)
    expect(candB?.blockingReasons).toContain('B3_SIZE_OR_PACK_MISMATCH')

    // Missing human decisionId is refused
    const badAlias = await createProductAlias(db.app, {
      productId: prodA,
      retailerId: source.retailerId,
      rawAlias: 'Minyak Sawit Sania Refill 2L',
      sizeValue: 2000,
      sizeUnit: 'ml',
      packCount: 1,
      form: 'liquid',
      approvedBy: actor.userId,
      decisionId: '',
    }).catch((e) => e)
    expect(badAlias).toBeInstanceOf(AliasDecisionRequiredError)

    // Create decision-backed alias for alternate wording
    const { taskId } = await openReviewTask(db.app, {
      queue: 'identity',
      subjectType: 'product',
      subjectId: prodA,
    })
    const { decisionId } = await decideReviewTask(db.app, {
      taskId,
      decision: 'approve_alias',
      expectedVersion: 1,
      actor,
    })
    const alias = await createProductAlias(db.app, {
      productId: prodA,
      retailerId: source.retailerId,
      rawAlias: 'Minyak Sawit Sania Refill 2L',
      sizeValue: 2000,
      sizeUnit: 'ml',
      packCount: 1,
      form: 'liquid',
      approvedBy: actor.userId,
      decisionId,
    })

    const aliasHit = await evaluateItemMatch(db.app, {
      rawName: 'Minyak Sawit Sania Refill 2L',
      rawBrand: 'Sania',
      sizeRaw: '2L',
      form: 'liquid',
      retailerId: source.retailerId,
    })
    expect(aliasHit.exactAliasMatched).toBe(true)
    expect(aliasHit.identityDisposition).toBe('attach_existing_approved')
    expect(aliasHit.matchedProductId).toBe(prodA)

    // Revoking the alias stops exact alias attachment
    const revoked = await revokeProductAlias(db.app, {
      aliasId: alias.id,
      revokedBy: actor.userId,
    })
    expect(revoked.revokedAt).not.toBeNull()

    const afterRevoke = await evaluateItemMatch(db.app, {
      rawName: 'Minyak Sawit Sania Refill 2L',
      rawBrand: 'Sania',
      sizeRaw: '2L',
      form: 'liquid',
      retailerId: source.retailerId,
    })
    expect(afterRevoke.exactAliasMatched).toBe(false)
    expect(afterRevoke.identityDisposition).toBe('new_product_requires_approval')
    expect(afterRevoke.matchedProductId).toBeNull()
  })
})
