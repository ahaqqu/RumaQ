import { describe, expect, it } from 'vite-plus/test'
import { OFFER_MEMBER_DUAL, OFFER_NO_REFERENCE, OFFER_SANIA } from '../../fixtures/catalog-fixtures'
import type { GuestWatchItem } from '../../lib/guest-contract'
import { collectHomeOffers, dedupeOffers, matchWatchedOffers } from './catalog-utils'

function productWatch(productId: string, index = 0): GuestWatchItem {
  return {
    localId: `prod-${index}`,
    kind: 'product',
    productId,
    addedAt: `2026-12-01T00:00:0${index}.000Z`,
  }
}

function keywordWatch(keyword: string, index = 1): GuestWatchItem {
  return {
    localId: `kw-${index}`,
    kind: 'keyword',
    keyword,
    addedAt: `2026-12-01T00:00:0${index}.000Z`,
  }
}

describe('collectHomeOffers (#1120)', () => {
  it('collects the top-discount, ending-soon and newly-approved rails and dedupes by offerId', () => {
    const pool = collectHomeOffers({
      topDiscount: [OFFER_SANIA],
      endingSoon: [OFFER_NO_REFERENCE, OFFER_SANIA],
      newlyApproved: [OFFER_MEMBER_DUAL],
    })
    expect(pool.map((offer) => offer.offerId)).toEqual([
      OFFER_SANIA.offerId,
      OFFER_NO_REFERENCE.offerId,
      OFFER_MEMBER_DUAL.offerId,
    ])
  })

  it('keeps an offer that appears only in the top-discount rail', () => {
    const pool = collectHomeOffers({
      topDiscount: [OFFER_SANIA],
      endingSoon: [],
      newlyApproved: [],
    })
    expect(pool).toEqual([OFFER_SANIA])
  })

  it('returns an empty list before the Home payload loads', () => {
    expect(collectHomeOffers(undefined)).toEqual([])
  })
})

describe('dedupeOffers', () => {
  it('keeps first-occurrence order and drops repeated offer ids', () => {
    expect(dedupeOffers([OFFER_MEMBER_DUAL, OFFER_SANIA, OFFER_MEMBER_DUAL])).toEqual([
      OFFER_MEMBER_DUAL,
      OFFER_SANIA,
    ])
  })
})

describe('matchWatchedOffers (#1120)', () => {
  it('matches a watched product even when the offer sits outside endingSoon and newlyApproved', () => {
    const offers = [OFFER_MEMBER_DUAL, OFFER_NO_REFERENCE, OFFER_SANIA]
    expect(matchWatchedOffers(offers, [productWatch(OFFER_SANIA.product.id)])).toEqual([
      OFFER_SANIA,
    ])
  })

  it('matches a watched keyword with normalized case and collapsed whitespace', () => {
    const offers = [OFFER_SANIA, OFFER_NO_REFERENCE]
    expect(matchWatchedOffers(offers, [keywordWatch('  BERAS   setra ')])).toEqual([
      OFFER_NO_REFERENCE,
    ])
  })

  it('returns no offers only when neither product nor keyword watches match', () => {
    const offers = [OFFER_SANIA, OFFER_NO_REFERENCE]
    expect(
      matchWatchedOffers(offers, [
        productWatch(OFFER_MEMBER_DUAL.product.id, 1),
        keywordWatch('tidak-ada', 2),
      ])
    ).toEqual([])
  })

  it('dedupes the same offer matched by both product and keyword watches', () => {
    const offers = [OFFER_SANIA]
    expect(
      matchWatchedOffers(offers, [
        productWatch(OFFER_SANIA.product.id, 1),
        keywordWatch('minyak goreng', 2),
      ])
    ).toEqual([OFFER_SANIA])
  })
})
