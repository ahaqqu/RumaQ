import { describe, expect, it } from 'vite-plus/test'
import { OFFER_SANIA, type PublicOfferDto } from '../../fixtures/catalog-fixtures'
import { buildOffersDto, makeOffer } from '../../fixtures/catalog-fixture-data'
import type { AccountWatchlistsDto } from '../../lib/account-queries'
import type { GuestWatchItem } from '../../lib/guest-contract'
import {
  GUEST_WATCH_PREVIEW_QUERY_CAP,
  WATCH_KEYWORD_PREVIEW_LIMIT,
  WATCH_PRODUCT_PREVIEW_LIMIT,
  accountWatchItems,
  deriveAccountWatchPreview,
  deriveGuestWatchPreview,
  planGuestWatchPreviewQueries,
  resolveWatchContentState,
} from './watch-offer-preview'

type AccountWatchlistItem = AccountWatchlistsDto['watchlists'][number]['items'][number]

function offerFor(index: number, name = `Produk ${index}`): PublicOfferDto {
  const productId = `01930000-0000-7000-8000-0000000023${String(index).padStart(2, '0')}`
  return makeOffer({
    offerId: `01930000-0000-7000-8000-0000000013${String(index).padStart(2, '0')}`,
    productId,
    product: { ...OFFER_SANIA.product, id: productId, name },
  })
}

function productItem(
  options: { id?: string; productId?: string | null; offers?: PublicOfferDto[] } = {}
): AccountWatchlistItem {
  const offers = options.offers ?? []
  return {
    id: options.id ?? 'wli-prod-1',
    watchlistId: 'wl-acc-1',
    kind: 'product',
    productId: options.productId === undefined ? OFFER_SANIA.product.id : options.productId,
    keyword: null,
    keywordNormalized: null,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    productState: {
      exists: true,
      status: 'current',
      product: OFFER_SANIA.product,
      currentOfferCount: offers.length,
      currentOffers: offers,
    },
    keywordMatch: null,
  }
}

function keywordItem(
  keyword: string,
  options: { id?: string; examples?: PublicOfferDto[]; matchCount?: number } = {}
): AccountWatchlistItem {
  const examples = options.examples ?? []
  return {
    id: options.id ?? 'wli-kw-1',
    watchlistId: 'wl-acc-1',
    kind: 'keyword',
    productId: null,
    keyword,
    keywordNormalized: keyword.trim().toLowerCase(),
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    productState: null,
    keywordMatch: {
      matchCount: options.matchCount ?? examples.length,
      examples,
    },
  }
}

function watchlistsOf(...items: AccountWatchlistItem[]): AccountWatchlistsDto['watchlists'] {
  return [
    {
      id: 'wl-acc-1',
      name: 'Favorit Akun',
      isDefault: true,
      version: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      items,
    },
  ]
}

function guestKeyword(keyword: string, index: number): GuestWatchItem {
  return {
    localId: `kw-${index}`,
    kind: 'keyword',
    keyword,
    keywordNormalized: keyword.toLowerCase(),
    addedAt: `2026-12-01T00:00:0${index}.000Z`,
  }
}

function guestProduct(productId: string, index = 0): GuestWatchItem {
  return {
    localId: `prod-${index}`,
    kind: 'product',
    productId,
    addedAt: `2026-12-01T00:00:0${index}.000Z`,
  }
}

describe('resolveWatchContentState (#1165 A2)', () => {
  it('separates loading, offline, error and settled ok states', () => {
    expect(resolveWatchContentState({ offline: false, pending: true, failed: false })).toBe(
      'loading'
    )
    expect(resolveWatchContentState({ offline: false, pending: false, failed: true })).toBe('error')
    expect(resolveWatchContentState({ offline: false, pending: false, failed: false })).toBe('ok')
  })

  it('prefers offline over pending and error because offline queries stay pending', () => {
    expect(resolveWatchContentState({ offline: true, pending: true, failed: false })).toBe(
      'offline'
    )
    expect(resolveWatchContentState({ offline: true, pending: false, failed: true })).toBe(
      'offline'
    )
  })
})

describe('accountWatchItems', () => {
  it('flattens hydrated watchlists in watchlist and item order', () => {
    const first = productItem({ id: 'wli-1', productId: 'prod-a' })
    const second = keywordItem('goreng', { id: 'wli-2' })
    const watchlists = [
      ...watchlistsOf(first),
      {
        ...watchlistsOf(second)[0],
        id: 'wl-acc-2',
        name: 'Kedua',
        isDefault: false,
      },
    ]

    expect(accountWatchItems(watchlists)).toEqual([
      {
        localId: 'wli-1',
        kind: 'product',
        productId: 'prod-a',
        keyword: undefined,
        keywordNormalized: undefined,
        addedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        localId: 'wli-2',
        kind: 'keyword',
        productId: undefined,
        keyword: 'goreng',
        keywordNormalized: 'goreng',
        addedAt: '2026-12-01T00:00:00.000Z',
      },
    ])
    expect(accountWatchItems(undefined)).toEqual([])
  })
})

describe('deriveAccountWatchPreview (#1165 A1)', () => {
  it('slices product currentOffers to 4 and keyword examples to 3', () => {
    const productOffers = [
      offerFor(1, 'Sania Minyak Goreng Pouch'),
      offerFor(2),
      offerFor(3),
      offerFor(4),
      offerFor(5),
    ]
    const keywordExamples = [productOffers[0], offerFor(6), offerFor(7), offerFor(8)]
    const watchlists = watchlistsOf(
      productItem({ offers: productOffers }),
      keywordItem('goreng', { examples: keywordExamples, matchCount: 9 })
    )

    const preview = deriveAccountWatchPreview({
      watchlists,
      watchItems: accountWatchItems(watchlists),
      homeOffers: [],
    })

    expect(WATCH_PRODUCT_PREVIEW_LIMIT).toBe(4)
    expect(WATCH_KEYWORD_PREVIEW_LIMIT).toBe(3)
    expect(preview.offers.map((offer) => offer.offerId)).toEqual([
      productOffers[0].offerId,
      productOffers[1].offerId,
      productOffers[2].offerId,
      productOffers[3].offerId,
      keywordExamples[1].offerId,
      keywordExamples[2].offerId,
    ])
    expect(preview.offers).not.toContainEqual(productOffers[4])
    expect(preview.offers).not.toContainEqual(keywordExamples[3])
    expect(preview.skippedCount).toBe(0)
  })

  it('keeps first-occurrence order and dedupes an offer matched by both product and keyword watches', () => {
    const shared = offerFor(1, 'Minyak Goreng')
    const productFirst = deriveAccountWatchPreview({
      watchlists: watchlistsOf(
        productItem({ offers: [shared] }),
        keywordItem('goreng', { examples: [shared] })
      ),
      watchItems: [],
      homeOffers: [],
    })
    expect(productFirst.offers.map((offer) => offer.offerId)).toEqual([shared.offerId])

    const keywordFirst = deriveAccountWatchPreview({
      watchlists: watchlistsOf(
        keywordItem('goreng', { examples: [shared] }),
        productItem({ offers: [shared] })
      ),
      watchItems: [],
      homeOffers: [],
    })
    expect(keywordFirst.offers.map((offer) => offer.offerId)).toEqual([shared.offerId])
  })

  it('skips watch items without a product id or keyword and still adds local matches', () => {
    const localOffer = offerFor(10, 'Sania Minyak Goreng')
    const watchlist = watchlistsOf(
      productItem({ productId: '   ', offers: [offerFor(11)] }),
      keywordItem('  ', { examples: [offerFor(12)] }),
      keywordItem('goreng', { examples: [] })
    )
    const preview = deriveAccountWatchPreview({
      watchlists: watchlist,
      watchItems: accountWatchItems(watchlist),
      homeOffers: [localOffer],
    })

    expect(preview.offers.map((offer) => offer.offerId)).toEqual([localOffer.offerId])
    expect(preview.skippedCount).toBe(0)
  })

  it('previews product and keyword matches outside the Home rails from the account payload (#1120)', () => {
    const productOffer = offerFor(21, '365 Facial Tissue')
    const keywordOffer = offerFor(22, 'Beras Setra Ramos')
    const homeRailOffer = offerFor(23, 'Susu UHT Full Cream')
    const watchlist = watchlistsOf(
      productItem({
        id: 'wli-prod-outside',
        productId: productOffer.product.id,
        offers: [productOffer],
      }),
      keywordItem('beras', { id: 'wli-kw-outside', examples: [keywordOffer] })
    )

    const preview = deriveAccountWatchPreview({
      watchlists: watchlist,
      watchItems: accountWatchItems(watchlist),
      homeOffers: [homeRailOffer],
    })

    expect(preview.offers.map((offer) => offer.offerId)).toEqual([
      productOffer.offerId,
      keywordOffer.offerId,
    ])
    expect(preview.skippedCount).toBe(0)
  })
})

describe('planGuestWatchPreviewQueries (#1165 A1)', () => {
  it('caps remote queries at 6 and selects product watches before keyword watches', () => {
    const items = [
      guestKeyword('kw-1', 1),
      guestKeyword('kw-2', 2),
      guestKeyword('kw-3', 3),
      guestKeyword('kw-4', 4),
      guestKeyword('kw-5', 5),
      guestKeyword('kw-6', 6),
      guestProduct('prod-watch'),
    ]

    const plan = planGuestWatchPreviewQueries({
      items,
      regionId: 'region-1',
      asOf: '2026-12-01',
      offline: false,
    })

    expect(GUEST_WATCH_PREVIEW_QUERY_CAP).toBe(6)
    expect(plan.skippedCount).toBe(1)
    expect(plan.specs).toHaveLength(6)
    // Specs keep the original watch order for rendering/dedupe.
    expect(plan.specs.map((spec) => spec.keyword ?? spec.productId)).toEqual([
      'kw-1',
      'kw-2',
      'kw-3',
      'kw-4',
      'kw-5',
      'prod-watch',
    ])
    expect(plan.specs.some((spec) => spec.keyword === 'kw-6')).toBe(false)

    const productSpec = plan.specs.find((spec) => spec.productId === 'prod-watch')
    expect(productSpec?.keyword).toBeNull()
    expect(productSpec?.enabled).toBe(true)
    expect(productSpec?.options.queryKey).toEqual([
      'public',
      'offers',
      {
        regionId: 'region-1',
        storeSourceId: null,
        storeSourceIds: null,
        campaignId: null,
        productId: 'prod-watch',
        q: null,
        category: null,
        memberOnly: false,
        sort: 'ending_soon',
        asOf: '2026-12-01',
        asOfTo: null,
        limit: 4,
      },
      null,
    ])
    const keywordSpec = plan.specs.find((spec) => spec.keyword === 'kw-1')
    expect(keywordSpec?.productId).toBeNull()
    expect(keywordSpec).toBeDefined()
    const keywordParams = keywordSpec!.options.queryKey[2] as { q: string | null; limit: number }
    expect(keywordParams.q).toBe('kw-1')
    expect(keywordParams.limit).toBe(3)
  })

  it('disables every planned query while offline', () => {
    const plan = planGuestWatchPreviewQueries({
      items: [guestKeyword('goreng', 1), guestProduct('prod-watch')],
      regionId: null,
      offline: true,
    })
    expect(plan.skippedCount).toBe(0)
    expect(plan.specs).toHaveLength(2)
    expect(plan.specs.every((spec) => !spec.enabled)).toBe(true)
  })

  it('ignores empty candidates and counts only valid items past the cap as skipped', () => {
    const items = [
      guestProduct('   '),
      guestKeyword('', 1),
      ...Array.from({ length: 6 }, (_, index) => guestKeyword(`kw-${index + 1}`, index + 2)),
    ]
    const plan = planGuestWatchPreviewQueries({ items, offline: false })
    expect(plan.specs).toHaveLength(6)
    expect(plan.skippedCount).toBe(0)
  })
})

describe('deriveGuestWatchPreview (#1165 A1)', () => {
  it('merges bounded query results in spec order, dedupes, and appends local matches', () => {
    const keywordOffer = offerFor(1, 'Minyak Goreng')
    const productOffer = offerFor(2, 'Susu UHT')
    const localOffer = makeOffer({
      offerId: '01930000-0000-7000-8000-000000001399',
      productId: productOffer.product.id,
      product: productOffer.product,
    })
    const watchItems = [guestKeyword('goreng', 1), guestProduct(productOffer.product.id, 2)]
    const specs = planGuestWatchPreviewQueries({ items: watchItems, offline: false }).specs

    const preview = deriveGuestWatchPreview({
      watchItems,
      specs,
      results: [buildOffersDto([keywordOffer]), buildOffersDto([productOffer])],
      homeOffers: [localOffer],
      skippedCount: 2,
    })

    expect(preview.offers.map((offer) => offer.offerId)).toEqual([
      keywordOffer.offerId,
      productOffer.offerId,
      localOffer.offerId,
    ])
    expect(preview.skippedCount).toBe(2)
  })

  it('dedupes the same offer returned by product and keyword queries', () => {
    const shared = offerFor(1, 'Minyak Goreng')
    const watchItems = [guestProduct('prod-watch', 1), guestKeyword('goreng', 2)]
    const plan = planGuestWatchPreviewQueries({ items: watchItems, offline: false })
    const productSpec = plan.specs.find((spec) => spec.productId === 'prod-watch')!
    const keywordSpec = plan.specs.find((spec) => spec.keyword === 'goreng')!

    const preview = deriveGuestWatchPreview({
      watchItems,
      specs: [productSpec, keywordSpec],
      results: [buildOffersDto([shared]), buildOffersDto([shared])],
      homeOffers: [],
      skippedCount: 0,
    })

    expect(preview.offers.map((offer) => offer.offerId)).toEqual([shared.offerId])
  })

  it('ignores missing query results instead of throwing', () => {
    const watchItems = [guestKeyword('goreng', 1)]
    const plan = planGuestWatchPreviewQueries({ items: watchItems, offline: false })
    const preview = deriveGuestWatchPreview({
      watchItems,
      specs: plan.specs,
      results: [undefined],
      homeOffers: [],
      skippedCount: 0,
    })
    expect(preview.offers).toEqual([])
    expect(preview.skippedCount).toBe(0)
  })

  it('keeps a watched keyword and product match from the offer queries when Home rails carry neither (#1120)', () => {
    const keywordOffer = offerFor(31, '365 Facial Tissue')
    const productOffer = offerFor(32, 'Beras Setra Ramos')
    const homeRailOffer = offerFor(33, 'Susu UHT Full Cream')
    const watchItems = [guestKeyword('tisue', 1), guestProduct(productOffer.product.id, 2)]
    const specs = planGuestWatchPreviewQueries({ items: watchItems, offline: false }).specs

    const preview = deriveGuestWatchPreview({
      watchItems,
      specs,
      results: [buildOffersDto([keywordOffer]), buildOffersDto([productOffer])],
      homeOffers: [homeRailOffer],
      skippedCount: 0,
    })

    expect(preview.offers.map((offer) => offer.offerId)).toEqual([
      keywordOffer.offerId,
      productOffer.offerId,
    ])
  })

  it('returns no offers when every checked watch misses and the Home rails carry no match (#1120)', () => {
    const homeRailOffer = offerFor(41, 'Susu UHT Full Cream')
    const watchItems = [guestKeyword('tidak-ada', 1), guestProduct('prod-missing', 2)]
    const specs = planGuestWatchPreviewQueries({ items: watchItems, offline: false }).specs

    const preview = deriveGuestWatchPreview({
      watchItems,
      specs,
      results: [buildOffersDto([]), buildOffersDto([])],
      homeOffers: [homeRailOffer],
      skippedCount: 0,
    })

    expect(preview.offers).toEqual([])
    expect(preview.skippedCount).toBe(0)
  })
})
