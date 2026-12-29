import { describe, expect, it } from 'vite-plus/test'
import {
  deriveOfferConditionChips,
  deriveOfferConditionFacts,
  type OfferConditionFacts,
} from './offer-conditions'

const bundleTotalOffer = {
  multiBuyQuantity: 2,
  multiBuyTotal: true,
  quantityLimit: null,
  memberRequired: false,
}

function chipsFor(
  offer: Parameters<typeof deriveOfferConditionFacts>[0],
  displayedAmount: string | null,
  options: { isMember?: boolean; includeQuantityLimit?: boolean } = {}
) {
  return deriveOfferConditionChips(deriveOfferConditionFacts(offer, displayedAmount), {
    isMember: options.isMember ?? true,
    includeQuantityLimit: options.includeQuantityLimit ?? false,
  })
}

describe('offer-conditions', () => {
  it('derives a bundle-total basis and per-unit amount from the displayed amount', () => {
    const facts = deriveOfferConditionFacts(bundleTotalOffer, '36990')
    expect(facts).toEqual({
      bundle: { quantity: 2, basis: 'bundle-total' },
      perUnitAmount: '18495',
      memberRequired: false,
      quantityLimit: null,
      unreachableBundle: false,
    })
    expect(
      deriveOfferConditionChips(facts, { isMember: true, includeQuantityLimit: false })
    ).toEqual([
      { kind: 'bundle', quantity: 2 },
      { kind: 'per-unit', amount: '18495' },
    ])
  })

  it('rounds the per-unit amount like product detail (10000 / 3 -> 3333)', () => {
    expect(chipsFor({ ...bundleTotalOffer, multiBuyQuantity: 3 }, '10000')).toEqual([
      { kind: 'bundle', quantity: 3 },
      { kind: 'per-unit', amount: '3333' },
    ])
  })

  it('uses Min. beli N with no per-unit for a per-unit-basis promo', () => {
    const facts = deriveOfferConditionFacts({ ...bundleTotalOffer, multiBuyTotal: false }, '15000')
    expect(facts.bundle).toEqual({ quantity: 2, basis: 'per-unit' })
    expect(facts.perUnitAmount).toBeNull()
    expect(
      deriveOfferConditionChips(facts, { isMember: true, includeQuantityLimit: false })
    ).toEqual([{ kind: 'min-buy', quantity: 2 }])
  })

  it('keeps the fixed additive order Min. beli N, Khusus member, Maks. N when all apply', () => {
    const facts = deriveOfferConditionFacts(
      { multiBuyQuantity: 2, multiBuyTotal: false, quantityLimit: 4, memberRequired: true },
      '15000'
    )
    expect(
      deriveOfferConditionChips(facts, { isMember: false, includeQuantityLimit: true })
    ).toEqual([
      { kind: 'min-buy', quantity: 2 },
      { kind: 'member-only' },
      { kind: 'limit', limit: 4 },
    ])
  })

  it('keeps Beli N only when the bundle basis is unknown', () => {
    const facts = deriveOfferConditionFacts({ ...bundleTotalOffer, multiBuyTotal: null }, '30000')
    expect(facts.bundle).toEqual({ quantity: 2, basis: 'unknown' })
    expect(facts.perUnitAmount).toBeNull()
    expect(
      deriveOfferConditionChips(facts, { isMember: true, includeQuantityLimit: false })
    ).toEqual([{ kind: 'bundle', quantity: 2 }])
  })

  it('suppresses per-unit for an unreachable bundle and flags it', () => {
    const offer = {
      multiBuyQuantity: 5,
      multiBuyTotal: true,
      quantityLimit: 4,
      memberRequired: false,
    }
    const facts = deriveOfferConditionFacts(offer, '15000')
    expect(facts.unreachableBundle).toBe(true)
    expect(facts.perUnitAmount).toBeNull()
    expect(
      deriveOfferConditionChips(facts, { isMember: true, includeQuantityLimit: false })
    ).toEqual([{ kind: 'bundle', quantity: 5 }])
    expect(
      deriveOfferConditionChips(facts, { isMember: true, includeQuantityLimit: true })
    ).toEqual([
      { kind: 'bundle', quantity: 5 },
      { kind: 'limit', limit: 4 },
    ])
  })

  it('is additive: bundle + per-unit and Khusus member together for non-members', () => {
    const offer = {
      ...bundleTotalOffer,
      memberRequired: true,
    }
    expect(chipsFor(offer, '36990', { isMember: false })).toEqual([
      { kind: 'bundle', quantity: 2 },
      { kind: 'per-unit', amount: '18495' },
      { kind: 'member-only' },
    ])
    expect(chipsFor(offer, '36990', { isMember: true })).toEqual([
      { kind: 'bundle', quantity: 2 },
      { kind: 'per-unit', amount: '18495' },
    ])
  })

  it('emits a member-only chip without a bundle for non-members only', () => {
    const offer = {
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
      memberRequired: true,
    }
    expect(chipsFor(offer, '29900', { isMember: false })).toEqual([{ kind: 'member-only' }])
    expect(chipsFor(offer, '29900', { isMember: true })).toEqual([])
  })

  it('emits the limit chip only when includeQuantityLimit is true and the limit is valid', () => {
    const facts: OfferConditionFacts = {
      bundle: null,
      perUnitAmount: null,
      memberRequired: false,
      quantityLimit: 4,
      unreachableBundle: false,
    }
    expect(
      deriveOfferConditionChips(facts, { isMember: true, includeQuantityLimit: false })
    ).toEqual([])
    expect(
      deriveOfferConditionChips(facts, { isMember: true, includeQuantityLimit: true })
    ).toEqual([{ kind: 'limit', limit: 4 }])
    expect(
      deriveOfferConditionChips(
        { ...facts, quantityLimit: 0 },
        { isMember: true, includeQuantityLimit: true }
      )
    ).toEqual([])
    expect(
      deriveOfferConditionChips(
        { ...facts, quantityLimit: null },
        { isMember: true, includeQuantityLimit: true }
      )
    ).toEqual([])
  })

  it('has no bundle UI when multiBuyQuantity is null or below 2', () => {
    for (const quantity of [null, 0, 1]) {
      const facts = deriveOfferConditionFacts(
        { ...bundleTotalOffer, multiBuyQuantity: quantity },
        '30000'
      )
      expect(facts.bundle).toBeNull()
      expect(facts.perUnitAmount).toBeNull()
      expect(
        deriveOfferConditionChips(facts, { isMember: true, includeQuantityLimit: false })
      ).toEqual([])
    }
  })

  it('never invents a per-unit amount when the displayed amount is null', () => {
    const facts = deriveOfferConditionFacts(bundleTotalOffer, null)
    expect(facts.perUnitAmount).toBeNull()
    expect(
      deriveOfferConditionChips(facts, { isMember: true, includeQuantityLimit: false })
    ).toEqual([{ kind: 'bundle', quantity: 2 }])
  })

  it('derives the per-unit from the member amount when the member headline is displayed', () => {
    const facts = deriveOfferConditionFacts(bundleTotalOffer, '36000')
    expect(facts.perUnitAmount).toBe('18000')
  })
})
