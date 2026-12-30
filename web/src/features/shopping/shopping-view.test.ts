import { describe, expect, it } from 'vite-plus/test'
import { buildOffersDto, makeOffer } from '../../fixtures/catalog-fixture-data'
import type { GuestShoppingItem } from '../../lib/guest-store'
import {
  buildGuestShoppingViews,
  mapAccountItemToView,
  mapFixtureShoppingItems,
  shoppingItemViewFromOffer,
  type AccountListItem,
  type ProductOffersLookupState,
} from './shopping-view'

function rawProduct(overrides: {
  id: string
  name: string
  brand: string | null
  sizeLabel: string | null
  packLabel: string | null
  variant?: string | null
}): NonNullable<AccountListItem['offer']>['product'] {
  return {
    id: overrides.id,
    name: overrides.name,
    brand: overrides.brand,
    sizeLabel: overrides.sizeLabel,
    packLabel: overrides.packLabel,
    variant: overrides.variant ?? null,
    categorySlug: 'kategori',
    image: null,
  }
}

function accountItem(overrides: {
  id: string
  kind: AccountListItem['kind']
  product?: ReturnType<typeof rawProduct> | null
  offerId?: string | null
  productId?: string | null
  customLabel?: string | null
  pwpMinSpendIdr?: number | null
}): AccountListItem {
  const product = overrides.product ?? null
  const offer = product
    ? makeOffer({
        offerId: overrides.offerId ?? `offer-${overrides.id}`,
        productId: product.id,
        product,
        prices: [{ basis: 'shelf', amount: '19900' }],
        pwpMinSpendIdr: overrides.pwpMinSpendIdr ?? null,
      })
    : null
  return {
    id: overrides.id,
    listId: 'list-default',
    kind: overrides.kind,
    offerId: overrides.offerId ?? offer?.offerId ?? null,
    productId: overrides.productId ?? product?.id ?? null,
    customLabel: overrides.customLabel ?? null,
    quantity: 1,
    unitLabel: 'pcs',
    checked: false,
    note: null,
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    offerStatus: overrides.kind === 'offer' ? 'current' : null,
    offer,
    currentPrices: offer?.prices ?? [],
    productState: product
      ? {
          exists: true,
          status: 'current',
          product,
          currentOfferCount: offer ? 1 : 0,
          currentOffers: offer ? [offer] : [],
        }
      : null,
  }
}

function guestItem(
  overrides: Partial<GuestShoppingItem> & { localId: string; kind: GuestShoppingItem['kind'] }
): GuestShoppingItem {
  return {
    quantity: 1,
    unitLabel: 'pcs',
    checked: false,
    note: null,
    addedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('shopping-view display name and descriptor formatting (#1092)', () => {
  it('formats raw account product names and descriptors through the shared helpers', () => {
    const cases = [
      {
        product: rawProduct({
          id: 'prod-shisamo',
          name: 'ikan shisamo pck',
          brand: null,
          sizeLabel: '150GR',
          packLabel: 'pck',
        }),
        expectedName: 'Ikan Shisamo',
        expectedSize: '150 g',
      },
      {
        product: rawProduct({
          id: 'prod-santan',
          name: 'santan pck',
          brand: 'Mama Koko',
          sizeLabel: '65ML',
          packLabel: 'pck',
        }),
        expectedName: 'Mama Koko Santan',
        expectedSize: '65 ml',
      },
      {
        product: rawProduct({
          id: 'prod-fries',
          name: 'french fries pck',
          brand: 'Just Fry',
          sizeLabel: '900GR',
          packLabel: 'pck',
        }),
        expectedName: 'Just Fry French Fries',
        expectedSize: '900 g',
      },
      {
        product: rawProduct({
          id: 'prod-steak',
          name: 'sirloin steak pck',
          brand: 'Bap',
          sizeLabel: '200GR',
          packLabel: 'pck',
        }),
        expectedName: 'Bap Sirloin Steak',
        expectedSize: '200 g',
      },
    ]

    for (const [index, { product, expectedName, expectedSize }] of cases.entries()) {
      const view = mapAccountItemToView(
        accountItem({ id: `item-account-${index}`, kind: 'offer', product }),
        'id'
      )
      expect(view.name).toBe(expectedName)
      expect(view.sizeLabel).toBe(expectedSize)
      expect(view.name).not.toMatch(/pck/i)
      expect(view.sizeLabel).not.toMatch(/pck/i)
    }
  })

  it('drops a variant repeated by the product title from the size label', () => {
    const view = mapAccountItemToView(
      accountItem({
        id: 'item-meltique',
        kind: 'offer',
        product: rawProduct({
          id: 'prod-meltique',
          name: 'sirloin meltique',
          brand: null,
          sizeLabel: '200GR',
          packLabel: null,
          variant: 'meltique',
        }),
      }),
      'id'
    )
    expect(view.name).toBe('Sirloin Meltique')
    expect(view.sizeLabel).toBe('200 g')
    expect(view.sizeLabel).not.toMatch(/meltique/i)
  })

  it('keeps custom account item labels verbatim', () => {
    const view = mapAccountItemToView(
      accountItem({ id: 'item-custom', kind: 'custom', customLabel: 'garam dapur pck' }),
      'id'
    )
    expect(view.name).toBe('garam dapur pck')
    expect(view.sizeLabel).toBeNull()
  })

  it('keeps the account id fallback and null descriptor when no product is hydrated', () => {
    const offerFallback = mapAccountItemToView(
      accountItem({
        id: 'item-offer-fallback',
        kind: 'offer',
        offerId: 'offer-fallback',
        productId: null,
      }),
      'id'
    )
    expect(offerFallback.name).toBe('offer-fallback')
    expect(offerFallback.sizeLabel).toBeNull()

    const productFallback = mapAccountItemToView(
      accountItem({
        id: 'item-product-fallback',
        kind: 'product',
        offerId: null,
        productId: 'product-fallback',
      }),
      'id'
    )
    expect(productFallback.name).toBe('product-fallback')
    expect(productFallback.sizeLabel).toBeNull()
  })

  it('formats raw guest snapshots and matched live offers cleanly', () => {
    const liveOffer = makeOffer({
      offerId: 'offer-guest-shisamo',
      productId: 'prod-guest-shisamo',
      product: rawProduct({
        id: 'prod-guest-shisamo',
        name: 'ikan shisamo pck',
        brand: null,
        sizeLabel: '150GR',
        packLabel: 'pck',
      }),
      prices: [{ basis: 'shelf', amount: '25900' }],
    })
    const offersByProductId = new Map<string, ProductOffersLookupState>([
      ['prod-guest-shisamo', { isSuccess: true, data: buildOffersDto([liveOffer]) }],
    ])
    const [view] = buildGuestShoppingViews({
      items: [
        guestItem({
          localId: 'guest-live-raw',
          kind: 'offer',
          offerId: liveOffer.offerId,
          productId: liveOffer.product.id,
          displaySnapshot: {
            brand: null,
            name: 'ikan shisamo pck',
            storeName: 'Superindo',
            sizeLabel: '150GR',
            lastSeenPrice: '25900',
          },
        }),
      ],
      locale: 'id',
      isOffline: false,
      isStaleFixture: false,
      offersByProductId,
      fallbackOffersState: null,
    })

    expect(view.name).toBe('Ikan Shisamo')
    expect(view.sizeLabel).toBe('150 g')
    expect(view.status).toBe('current')
    expect(view.shelfAmount).toBe('25900')
    expect(view.name).not.toMatch(/pck/i)
    expect(view.sizeLabel).not.toMatch(/pck/i)
  })

  it('formats raw guest snapshots cleanly when no live offer matched', () => {
    const views = buildGuestShoppingViews({
      items: [
        guestItem({
          localId: 'guest-fallback-raw',
          kind: 'offer',
          offerId: 'offer-missing',
          productId: null,
          displaySnapshot: {
            brand: 'Mama Koko',
            name: 'santan pck',
            storeName: 'Superindo',
            sizeLabel: '65ML',
            lastSeenPrice: '5000',
          },
        }),
        guestItem({
          localId: 'guest-product-fallback-raw',
          kind: 'product',
          productId: 'prod-missing',
          displaySnapshot: {
            brand: null,
            name: 'ikan shisamo pck',
            storeName: 'Superindo',
            sizeLabel: '150GR',
            lastSeenPrice: '25900',
          },
        }),
      ],
      locale: 'id',
      isOffline: false,
      isStaleFixture: false,
      offersByProductId: new Map([['prod-missing', { isSuccess: true, data: buildOffersDto([]) }]]),
      fallbackOffersState: { isSuccess: true, data: buildOffersDto([]) },
    })

    expect(views[0].name).toBe('Mama Koko Santan')
    expect(views[0].sizeLabel).toBe('65 ml')
    expect(views[0].lastSeenPrice).toBe('5000')
    expect(views[0].name).not.toMatch(/pck/i)
    expect(views[0].sizeLabel).not.toMatch(/pck/i)

    expect(views[1].name).toBe('Ikan Shisamo')
    expect(views[1].sizeLabel).toBe('150 g')
    expect(views[1].name).not.toMatch(/pck/i)
    expect(views[1].sizeLabel).not.toMatch(/pck/i)
  })

  it('keeps custom guest item labels verbatim', () => {
    const [view] = buildGuestShoppingViews({
      items: [
        guestItem({
          localId: 'guest-custom-raw',
          kind: 'custom',
          customLabel: 'garam dapur pck',
        }),
      ],
      locale: 'id',
      isOffline: false,
      isStaleFixture: false,
      offersByProductId: new Map(),
      fallbackOffersState: null,
    })
    expect(view.name).toBe('garam dapur pck')
    expect(view.sizeLabel).toBeNull()
  })

  it('renders generic pcs size labels as barang in Indonesian and keeps pcs in English', () => {
    const product = rawProduct({
      id: 'prod-pcs',
      name: 'pants boy girl',
      brand: 'MamyPoko',
      sizeLabel: '52 pcs',
      packLabel: 'Bag',
    })
    const offer = makeOffer({
      offerId: 'offer-pcs',
      productId: product.id,
      product,
      prices: [{ basis: 'shelf', amount: '129900' }],
    })

    const idView = shoppingItemViewFromOffer(offer, 'row-id', 'id')
    expect(idView.sizeLabel).toBe('52 barang · Bag')
    expect(idView.unitLabel).toBe('pcs')

    const enView = shoppingItemViewFromOffer(offer, 'row-en', 'en')
    expect(enView.sizeLabel).toBe('52 pcs · Bag')
    expect(enView.unitLabel).toBe('pcs')
  })

  it('propagates pwpMinSpendIdr for offer views, account rows, and matched guest offers', () => {
    const product = rawProduct({
      id: 'prod-pwp',
      name: 'head shoulders shampoo',
      brand: 'head & shoulders',
      sizeLabel: '680ML',
      packLabel: 'btl',
    })
    const offer = makeOffer({
      offerId: 'offer-pwp',
      productId: product.id,
      product,
      prices: [{ basis: 'shelf', amount: '94900' }],
      pwpMinSpendIdr: 120000,
    })

    expect(shoppingItemViewFromOffer(offer, 'row-pwp', 'id').pwpMinSpendIdr).toBe(120000)
    expect(shoppingItemViewFromOffer(offer, 'row-pwp', 'id').unitLabel).toBe('pcs')
    expect(
      mapAccountItemToView(
        accountItem({
          id: 'account-pwp',
          kind: 'offer',
          product,
          pwpMinSpendIdr: 120000,
        }),
        'id'
      ).pwpMinSpendIdr
    ).toBe(120000)

    const [guestView] = buildGuestShoppingViews({
      items: [
        guestItem({
          localId: 'guest-pwp',
          kind: 'offer',
          offerId: offer.offerId,
          productId: offer.product.id,
        }),
      ],
      locale: 'id',
      isOffline: false,
      isStaleFixture: false,
      offersByProductId: new Map([
        [offer.product.id, { isSuccess: true, data: buildOffersDto([offer]) }],
      ]),
      fallbackOffersState: null,
    })
    expect(guestView.pwpMinSpendIdr).toBe(120000)
  })

  it('uses the fixture storeName with a Superindo fallback for non-custom rows', () => {
    const base = {
      id: 'fixture-1',
      name: 'Sania 2L',
      kind: 'offer' as const,
      quantity: 1,
      status: 'current' as const,
      shelfAmount: '34900',
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
    }
    const [explicit, fallback, custom] = mapFixtureShoppingItems([
      { ...base, storeName: 'Indomaret' },
      base,
      { ...base, id: 'custom-1', kind: 'custom' },
    ])
    expect(explicit?.storeName).toBe('Indomaret')
    expect(fallback?.storeName).toBe('Superindo')
    expect(custom?.storeName).toBeNull()
  })
})
