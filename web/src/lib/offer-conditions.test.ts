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
  pwpMinSpendIdr: null,
}

function chipsFor(
  offer: Parameters<typeof deriveOfferConditionFacts>[0],
  options: { isMember?: boolean } = {}
) {
  return deriveOfferConditionChips(deriveOfferConditionFacts(offer), {
    isMember: options.isMember ?? true,
  })
}

describe('offer-conditions', () => {
  it('derives a bundle-total basis without per-unit pricing', () => {
    const facts = deriveOfferConditionFacts(bundleTotalOffer)
    expect(facts).toEqual({
      bundle: { quantity: 2, basis: 'bundle-total' },
      memberRequired: false,
      quantityLimit: null,
      pwpMinSpendIdr: null,
    })
    expect(deriveOfferConditionChips(facts, { isMember: true })).toEqual([
      { kind: 'bundle', quantity: 2 },
    ])
  })

  it('uses Min. beli N for a per-unit-basis promo', () => {
    const facts = deriveOfferConditionFacts({ ...bundleTotalOffer, multiBuyTotal: false })
    expect(facts.bundle).toEqual({ quantity: 2, basis: 'per-unit' })
    expect(deriveOfferConditionChips(facts, { isMember: true })).toEqual([
      { kind: 'min-buy', quantity: 2 },
    ])
  })

  it('keeps the fixed order Khusus member, Min. beli N, Maks N when all apply', () => {
    const facts = deriveOfferConditionFacts({
      multiBuyQuantity: 2,
      multiBuyTotal: false,
      quantityLimit: 4,
      memberRequired: true,
      pwpMinSpendIdr: null,
    })
    expect(deriveOfferConditionChips(facts, { isMember: false })).toEqual([
      { kind: 'member-only' },
      { kind: 'min-buy', quantity: 2 },
      { kind: 'limit', limit: 4 },
    ])
  })

  it('keeps Beli N only when the bundle basis is unknown', () => {
    const facts = deriveOfferConditionFacts({ ...bundleTotalOffer, multiBuyTotal: null })
    expect(facts.bundle).toEqual({ quantity: 2, basis: 'unknown' })
    expect(deriveOfferConditionChips(facts, { isMember: true })).toEqual([
      { kind: 'bundle', quantity: 2 },
    ])
  })

  it('keeps Beli N next to Maks N for an unreachable bundle (detail page owns the nuance)', () => {
    const offer = {
      multiBuyQuantity: 5,
      multiBuyTotal: true,
      quantityLimit: 4,
      memberRequired: false,
      pwpMinSpendIdr: null,
    }
    const facts = deriveOfferConditionFacts(offer)
    expect(deriveOfferConditionChips(facts, { isMember: true })).toEqual([
      { kind: 'bundle', quantity: 5 },
      { kind: 'limit', limit: 4 },
    ])
  })

  it('is additive: Khusus member before Beli N for non-members', () => {
    const offer = {
      ...bundleTotalOffer,
      memberRequired: true,
    }
    expect(chipsFor(offer, { isMember: false })).toEqual([
      { kind: 'member-only' },
      { kind: 'bundle', quantity: 2 },
    ])
    expect(chipsFor(offer, { isMember: true })).toEqual([{ kind: 'bundle', quantity: 2 }])
  })

  it('emits a member-only chip without a bundle for non-members only', () => {
    const offer = {
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
      memberRequired: true,
      pwpMinSpendIdr: null,
    }
    expect(chipsFor(offer, { isMember: false })).toEqual([{ kind: 'member-only' }])
    expect(chipsFor(offer, { isMember: true })).toEqual([])
  })

  it('always emits the limit chip when the limit is valid — no surface opt-out', () => {
    const facts: OfferConditionFacts = {
      bundle: null,
      memberRequired: false,
      quantityLimit: 4,
      pwpMinSpendIdr: null,
    }
    expect(deriveOfferConditionChips(facts, { isMember: true })).toEqual([
      { kind: 'limit', limit: 4 },
    ])
    expect(deriveOfferConditionChips({ ...facts, quantityLimit: 0 }, { isMember: true })).toEqual(
      []
    )
    expect(
      deriveOfferConditionChips({ ...facts, quantityLimit: null }, { isMember: true })
    ).toEqual([])
  })

  it('replaces Maks N with a PWP chip on cards for PWP offers', () => {
    const facts = deriveOfferConditionFacts({
      ...bundleTotalOffer,
      quantityLimit: 14,
      pwpMinSpendIdr: 120000,
    })
    expect(facts.pwpMinSpendIdr).toBe(120000)
    expect(deriveOfferConditionChips(facts, { isMember: true })).toEqual([
      { kind: 'bundle', quantity: 2 },
      { kind: 'pwp' },
    ])
    expect(deriveOfferConditionChips({ ...facts, pwpMinSpendIdr: 0 }, { isMember: true })).toEqual([
      { kind: 'bundle', quantity: 2 },
      { kind: 'pwp' },
    ])
    expect(
      deriveOfferConditionChips({ ...facts, pwpMinSpendIdr: null }, { isMember: true })
    ).toEqual([
      { kind: 'bundle', quantity: 2 },
      { kind: 'limit', limit: 14 },
    ])
  })

  it('has no bundle UI when multiBuyQuantity is null or below 2', () => {
    for (const quantity of [null, 0, 1]) {
      const facts = deriveOfferConditionFacts({ ...bundleTotalOffer, multiBuyQuantity: quantity })
      expect(facts.bundle).toBeNull()
      expect(deriveOfferConditionChips(facts, { isMember: true })).toEqual([])
    }
  })
})
