import { describe, expect, it } from 'vite-plus/test'
import type { PublicOffersDto } from '../../fixtures/catalog-fixtures'
import { buildOffersDto, makeOffer } from '../../fixtures/catalog-fixture-data'
import { resolveGuestKeywordMatchCount } from './keyword-match-count'

const OFFERS = [
  makeOffer({
    offerId: '01930000-0000-7000-8000-000000001101',
    productId: '01930000-0000-7000-8000-000000002101',
  }),
  makeOffer({
    offerId: '01930000-0000-7000-8000-000000001102',
    productId: '01930000-0000-7000-8000-000000002102',
  }),
  makeOffer({
    offerId: '01930000-0000-7000-8000-000000001103',
    productId: '01930000-0000-7000-8000-000000002103',
  }),
]

function basePayload(
  overrides: {
    items?: typeof OFFERS
    hasMore?: boolean
    meta?: unknown
  } = {}
): PublicOffersDto {
  const base = buildOffersDto(overrides.items ?? OFFERS)
  return {
    ...base,
    pageInfo: {
      hasMore: overrides.hasMore ?? false,
      nextCursor: overrides.hasMore ? 'cursor-2' : null,
      limit: 3,
    },
    ...('meta' in overrides ? { meta: overrides.meta } : {}),
  } as PublicOffersDto
}

describe('resolveGuestKeywordMatchCount', () => {
  it('uses the API total even when the 3-row preview page reports more', () => {
    const data = basePayload({
      hasMore: true,
      meta: { ...buildOffersDto(OFFERS).meta, totalVerifiedInScope: 7 },
    })
    expect(resolveGuestKeywordMatchCount(data)).toBe(7)
  })

  it('keeps zero as a real total and returns null while loading or absent', () => {
    expect(
      resolveGuestKeywordMatchCount(
        basePayload({
          hasMore: false,
          meta: { ...buildOffersDto(OFFERS).meta, totalVerifiedInScope: 0 },
        })
      )
    ).toBe(0)
    expect(resolveGuestKeywordMatchCount(undefined)).toBeNull()
  })

  it('falls back to loaded rows only for a complete page when the total is missing', () => {
    const base = buildOffersDto(OFFERS)
    const { totalVerifiedInScope: _omitted, ...metaWithoutTotal } = base.meta
    expect(
      resolveGuestKeywordMatchCount(basePayload({ hasMore: false, meta: metaWithoutTotal }))
    ).toBe(3)
    expect(
      resolveGuestKeywordMatchCount(basePayload({ hasMore: true, meta: metaWithoutTotal }))
    ).toBeNull()
  })

  it('ignores invalid totals instead of overclaiming', () => {
    const base = buildOffersDto(OFFERS)
    for (const invalid of [undefined, -1, Number.NaN, Number.POSITIVE_INFINITY, '7']) {
      expect(
        resolveGuestKeywordMatchCount(
          basePayload({
            hasMore: true,
            meta: { ...base.meta, totalVerifiedInScope: invalid },
          })
        )
      ).toBeNull()
      expect(
        resolveGuestKeywordMatchCount(
          basePayload({
            hasMore: false,
            meta: { ...base.meta, totalVerifiedInScope: invalid },
          })
        )
      ).toBe(3)
    }
    expect(
      resolveGuestKeywordMatchCount(basePayload({ hasMore: true, meta: undefined }))
    ).toBeNull()
    expect(resolveGuestKeywordMatchCount(basePayload({ hasMore: false, meta: null }))).toBe(3)
  })
})
