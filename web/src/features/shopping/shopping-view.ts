import type { PublicOfferDto, PublicOffersDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import type { AccountListsDto } from '../../lib/account-queries'
import type { GuestShoppingItem } from '../../lib/guest-store'
import {
  SHOPPING_OTHER_STORE_KEY,
  shoppingStoreGroupKey,
  type ShoppingItemStatus,
  type ShoppingSummaryInput,
} from '../../lib/shopping-summary'
import {
  formatProductDescriptor,
  formatProductTitle,
  formatSizeLabel,
} from '../../lib/truth-formatters'

export { SHOPPING_OTHER_STORE_KEY, shoppingStoreGroupKey }

export type AccountList = AccountListsDto['lists'][number]
export type AccountListItem = AccountList['items'][number]

/** UI cap for shopping-list names so tabs stay legible (the API allows longer legacy names). */
export const SHOPPING_LIST_NAME_MAX_LENGTH = 24

export function normalizeShoppingListName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').slice(0, SHOPPING_LIST_NAME_MAX_LENGTH).trim()
}

export interface ShoppingItemView {
  id: string
  kind: 'offer' | 'product' | 'custom'
  offerId: string | null
  productId: string | null
  name: string
  brand: string | null
  sizeLabel: string | null
  storeName: string | null
  quantity: number
  unitLabel: string | null
  checked: boolean
  note: string | null
  version?: number
  status: ShoppingItemStatus
  shelfAmount: string | null
  memberAmount: string | null
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  pwpMinSpendIdr: number | null
  lastSeenPrice: string | null
}

export interface ShoppingGroupView {
  key: string
  storeLabel: string
  hasUnchecked: boolean
  items: ShoppingItemView[]
}

export interface ProductOffersLookupState {
  isSuccess: boolean
  data?: PublicOffersDto
}

export function splitPrices(prices: ReadonlyArray<{ basis: 'shelf' | 'member'; amount: string }>): {
  shelfAmount: string | null
  memberAmount: string | null
} {
  return {
    shelfAmount: prices.find((p) => p.basis === 'shelf')?.amount ?? null,
    memberAmount: prices.find((p) => p.basis === 'member')?.amount ?? null,
  }
}

/** Builds the list row for a catalog offer added directly from the shopping add-item modal. */
export function shoppingItemViewFromOffer(
  offer: PublicOfferDto,
  id: string,
  locale: AppLocale = 'id'
): ShoppingItemView {
  const { shelfAmount, memberAmount } = splitPrices(offer.prices)
  return {
    id,
    kind: 'offer',
    offerId: offer.offerId,
    productId: offer.product.id,
    name: formatProductTitle(offer.product),
    brand: offer.product.brand,
    sizeLabel:
      formatProductDescriptor(
        {
          sizeLabel: offer.product.sizeLabel,
          packLabel: offer.product.packLabel,
        },
        locale
      ) || null,
    storeName: offer.storeName,
    quantity: 1,
    unitLabel: 'pcs',
    checked: false,
    note: null,
    status: 'current',
    shelfAmount,
    memberAmount,
    memberRequired: offer.memberRequired,
    multiBuyQuantity: offer.multiBuyQuantity,
    multiBuyTotal: offer.multiBuyTotal,
    quantityLimit: offer.quantityLimit,
    pwpMinSpendIdr: offer.pwpMinSpendIdr,
    lastSeenPrice: shelfAmount ?? memberAmount ?? null,
  }
}

export function mapFixtureShoppingItems(items: ShoppingSummaryInput[]): ShoppingItemView[] {
  return items.map((item) => ({
    id: item.id,
    kind: item.kind,
    offerId: null,
    productId: null,
    name: item.name,
    brand: null,
    sizeLabel: null,
    storeName: item.kind === 'custom' ? null : (item.storeName ?? 'Superindo'),
    quantity: item.quantity,
    unitLabel: item.unitLabel ?? null,
    checked: false,
    note: null,
    status: item.status,
    shelfAmount: item.shelfAmount,
    memberAmount: item.memberAmount,
    memberRequired: item.memberRequired,
    multiBuyQuantity: item.multiBuyQuantity,
    multiBuyTotal: item.multiBuyTotal,
    quantityLimit: item.quantityLimit,
    pwpMinSpendIdr: item.pwpMinSpendIdr ?? null,
    lastSeenPrice: item.shelfAmount ?? item.memberAmount ?? null,
  }))
}

export function mapAccountItemToView(item: AccountListItem, locale: AppLocale): ShoppingItemView {
  if (item.kind === 'custom') {
    return {
      id: item.id,
      kind: 'custom',
      offerId: null,
      productId: null,
      name: item.customLabel ?? (locale === 'en' ? 'Custom item' : 'Barang sendiri'),
      brand: null,
      sizeLabel: null,
      storeName: null,
      quantity: item.quantity,
      unitLabel: item.unitLabel,
      checked: item.checked,
      note: item.note,
      version: item.version,
      status: 'current',
      shelfAmount: null,
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
      pwpMinSpendIdr: null,
      lastSeenPrice: null,
    }
  }

  const offer = item.offer
  const prod = offer?.product ?? item.productState?.product ?? null
  const displayName = prod ? formatProductTitle(prod) : (item.productId ?? item.offerId ?? '')
  const sizeLabel = prod
    ? formatProductDescriptor(
        {
          sizeLabel: prod.sizeLabel,
          packLabel: prod.packLabel,
        },
        locale
      ) || null
    : null

  const activePrices = item.currentPrices.length > 0 ? item.currentPrices : (offer?.prices ?? [])
  const { shelfAmount, memberAmount } = splitPrices(activePrices)

  const status: ShoppingItemStatus =
    item.kind === 'offer'
      ? (item.offerStatus ?? 'unknown')
      : (item.productState?.status ?? 'unknown')

  const firstProductOffer = item.productState?.currentOffers?.[0] ?? null
  const effectiveOffer = offer ?? firstProductOffer

  return {
    id: item.id,
    kind: item.kind,
    offerId: item.offerId,
    productId: item.productId ?? prod?.id ?? null,
    name: displayName,
    brand: prod?.brand ?? null,
    sizeLabel,
    storeName: effectiveOffer?.storeName ?? null,
    quantity: item.quantity,
    unitLabel: item.unitLabel,
    checked: item.checked,
    note: item.note,
    version: item.version,
    status,
    shelfAmount: status === 'current' ? shelfAmount : null,
    memberAmount: status === 'current' ? memberAmount : null,
    memberRequired: effectiveOffer?.memberRequired ?? false,
    multiBuyQuantity: effectiveOffer?.multiBuyQuantity ?? null,
    multiBuyTotal: effectiveOffer?.multiBuyTotal ?? null,
    quantityLimit: effectiveOffer?.quantityLimit ?? null,
    pwpMinSpendIdr: effectiveOffer?.pwpMinSpendIdr ?? null,
    lastSeenPrice: shelfAmount ?? memberAmount ?? null,
  }
}

export function buildGuestShoppingViews(opts: {
  items: GuestShoppingItem[]
  locale: AppLocale
  isOffline: boolean
  isStaleFixture: boolean
  offersByProductId: Map<string, ProductOffersLookupState>
  fallbackOffersState: ProductOffersLookupState | null
}): ShoppingItemView[] {
  const { items, locale, isOffline, isStaleFixture, offersByProductId, fallbackOffersState } = opts

  return items.map((item) => {
    if (item.kind === 'custom') {
      return {
        id: item.localId,
        kind: 'custom',
        offerId: null,
        productId: null,
        name: item.customLabel ?? (locale === 'en' ? 'Custom item' : 'Barang sendiri'),
        brand: null,
        sizeLabel: null,
        storeName: null,
        quantity: item.quantity,
        unitLabel: item.unitLabel,
        checked: item.checked,
        note: item.note,
        status: 'current',
        shelfAmount: null,
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
        pwpMinSpendIdr: null,
        lastSeenPrice: null,
      }
    }

    const lookupState = item.productId
      ? (offersByProductId.get(item.productId) ?? null)
      : fallbackOffersState

    const liveOffers: PublicOfferDto[] = lookupState?.data?.items ?? []
    const matchedOffer =
      (item.offerId ? liveOffers.find((o) => o.offerId === item.offerId) : undefined) ??
      (item.kind === 'product' && item.productId
        ? liveOffers.find((o) => o.product.id === item.productId)
        : undefined)

    const snap = item.displaySnapshot
    const prod = matchedOffer?.product
    const brand = prod?.brand ?? snap?.brand ?? null
    const baseName = prod?.name ?? snap?.name ?? item.productId ?? item.offerId ?? ''
    const displayName = formatProductTitle({ brand, name: baseName })
    const sizeLabel = prod
      ? formatProductDescriptor(
          {
            sizeLabel: prod.sizeLabel,
            packLabel: prod.packLabel,
          },
          locale
        ) || null
      : formatSizeLabel(snap?.sizeLabel, locale) || null

    if (matchedOffer && !isOffline) {
      const { shelfAmount, memberAmount } = splitPrices(matchedOffer.prices)
      const status: ShoppingItemStatus = isStaleFixture ? 'stale' : 'current'
      return {
        id: item.localId,
        kind: item.kind,
        offerId: matchedOffer.offerId,
        productId: matchedOffer.product.id,
        name: displayName,
        brand,
        sizeLabel,
        storeName: matchedOffer.storeName,
        quantity: item.quantity,
        unitLabel: item.unitLabel,
        checked: item.checked,
        note: item.note,
        status,
        shelfAmount: status === 'current' ? shelfAmount : null,
        memberAmount: status === 'current' ? memberAmount : null,
        memberRequired: matchedOffer.memberRequired,
        multiBuyQuantity: matchedOffer.multiBuyQuantity,
        multiBuyTotal: matchedOffer.multiBuyTotal,
        quantityLimit: matchedOffer.quantityLimit,
        pwpMinSpendIdr: matchedOffer.pwpMinSpendIdr,
        lastSeenPrice: shelfAmount ?? memberAmount ?? snap?.lastSeenPrice ?? null,
      }
    }

    // Only infer 'expired' when online lookup completed with complete results (hasMore === false)
    const lookupComplete = Boolean(
      !isOffline && lookupState?.isSuccess && lookupState.data?.pageInfo.hasMore === false
    )
    const inferredStatus: ShoppingItemStatus =
      lookupComplete && item.kind === 'offer' ? 'expired' : 'unknown'

    return {
      id: item.localId,
      kind: item.kind,
      offerId: item.offerId ?? null,
      productId: item.productId ?? null,
      name: displayName,
      brand,
      sizeLabel,
      storeName: snap?.storeName ?? null,
      quantity: item.quantity,
      unitLabel: item.unitLabel,
      checked: item.checked,
      note: item.note,
      status: inferredStatus,
      shelfAmount: null,
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: null,
      multiBuyTotal: null,
      quantityLimit: null,
      pwpMinSpendIdr: null,
      lastSeenPrice: snap?.lastSeenPrice ?? null,
    }
  })
}

export function toSummaryInput(item: ShoppingItemView): ShoppingSummaryInput {
  return {
    id: item.id,
    name: item.name,
    kind: item.kind,
    quantity: item.quantity,
    unitLabel: item.unitLabel,
    status: item.status,
    shelfAmount: item.shelfAmount,
    memberAmount: item.memberAmount,
    memberRequired: item.memberRequired,
    multiBuyQuantity: item.multiBuyQuantity,
    multiBuyTotal: item.multiBuyTotal,
    quantityLimit: item.quantityLimit,
    storeName: item.storeName,
    pwpMinSpendIdr: item.pwpMinSpendIdr,
  }
}

export function groupShoppingItems(
  items: ShoppingItemView[],
  otherLabel: string
): ShoppingGroupView[] {
  const grouped = new Map<string, ShoppingItemView[]>()
  for (const item of items) {
    const storeKey = shoppingStoreGroupKey(item)
    const bucket = grouped.get(storeKey)
    if (bucket) {
      bucket.push(item)
    } else {
      grouped.set(storeKey, [item])
    }
  }

  const groups: ShoppingGroupView[] = []
  for (const [key, groupItems] of grouped.entries()) {
    const sortedItems = [...groupItems].sort((a, b) => Number(a.checked) - Number(b.checked))
    groups.push({
      key,
      storeLabel: key === SHOPPING_OTHER_STORE_KEY ? otherLabel : key,
      hasUnchecked: sortedItems.some((item) => !item.checked),
      items: sortedItems,
    })
  }

  return groups.sort((a, b) => {
    if (a.hasUnchecked !== b.hasUnchecked) {
      return a.hasUnchecked ? -1 : 1
    }
    if (a.key === SHOPPING_OTHER_STORE_KEY && b.key !== SHOPPING_OTHER_STORE_KEY) return 1
    if (b.key === SHOPPING_OTHER_STORE_KEY && a.key !== SHOPPING_OTHER_STORE_KEY) return -1
    return 0
  })
}
