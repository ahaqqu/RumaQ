import type {
  PublicCampaignSummaryDto,
  PublicHomeDto,
  PublicMetaDto,
  PublicOfferDto,
} from '../../fixtures/catalog-fixtures'
import type { GuestWatchItem } from '../../lib/guest-contract'
import { ApiError } from '../../lib/api-client'
import { retailerShortName } from '../../lib/retailer-short-name'

/**
 * Backwards-compatible alias for the single shared hydration hook
 * (`useHydrated` in `web/src/lib/use-hydrated.ts`, #1165 B3).
 */
export { useHydrated as useIsClient } from '../../lib/use-hydrated'

export function getRetryAfterSeconds(error: unknown): number | null {
  if (error instanceof ApiError) {
    return error.retryAfterSeconds
  }
  return null
}

export function isNotFoundError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 404
  }
  // SSR not-found detail pages hydrate the API 404 as a plain serialized
  // query error (JSON drops the ApiError prototype); recognize the exact
  // `buildNotFoundQueryError` shape so the first client render matches the
  // server markup (#1124). Both fields are required so no other error shape
  // (e.g. a non-404 status carrying a `not_found`-like code) renders as
  // not-found.
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { status?: unknown; code?: unknown }
    return candidate.status === 404 && candidate.code === 'not_found'
  }
  return false
}

export function resolveRegionList(meta: PublicMetaDto | undefined) {
  return meta?.retailers.flatMap((retailer) => retailer.regions) ?? []
}

export function resolveStoreList(meta: PublicMetaDto | undefined, regionId: string | null) {
  const allStores = meta?.retailers.flatMap((retailer) => retailer.storeSources) ?? []
  if (!regionId) {
    return allStores
  }
  return allStores.filter((store) => store.regionId === null || store.regionId === regionId)
}

export function resolveEffectiveRegionId(
  meta: PublicMetaDto | undefined,
  selectedRegionId: string | null
): string | null {
  if (selectedRegionId) {
    return selectedRegionId
  }
  const regions = resolveRegionList(meta)
  return regions.length === 1 ? regions[0].id : null
}

export function resolveRegionName(
  meta: PublicMetaDto | undefined,
  regionId: string | null,
  fallbackName?: string | null
): string | null {
  if (fallbackName) {
    return fallbackName
  }
  const regions = resolveRegionList(meta)
  if (regionId) {
    return regions.find((r) => r.id === regionId)?.name ?? null
  }
  return regions.length === 1 ? regions[0].name : null
}

/**
 * The retailer short name the hero scope line falls back to (#996): the single
 * retailer with an enabled store source. Null when more than one retailer is
 * active, so the hero never names one retailer for every store (#1032 B2).
 */
export function resolveRetailerShortName(meta: PublicMetaDto | undefined): string | null {
  const activeRetailers =
    meta?.retailers.filter((retailer) => retailer.storeSources.length > 0) ?? []
  const retailer = activeRetailers.length === 1 ? activeRetailers[0] : null
  return retailer ? retailerShortName({ retailerSlug: retailer.slug, label: retailer.name }) : null
}

/**
 * Resolves the displayed region label for a campaign detail header.
 * Prefers the campaign's own store source region from `meta` so multi-region
 * catalogs never label a single-region campaign as "All regions"; falls back
 * to the selected region name, then a parenthetical region suffix in
 * `storeName` (e.g. "Hijrahfood Meatshop (Jabodetabek & Bandung)").
 */
export function resolveCampaignRegionName(
  meta: PublicMetaDto | undefined,
  campaign: Pick<PublicCampaignSummaryDto, 'storeSourceId' | 'storeName' | 'retailerName'>,
  selectedRegionId: string | null
): string | null {
  if (meta) {
    const regionsById = new Map<string, string>()
    let matchedStoreRegionId: string | null | undefined
    for (const retailer of meta.retailers) {
      for (const region of retailer.regions) {
        regionsById.set(region.id, region.name)
      }
      if (matchedStoreRegionId === undefined) {
        const store = retailer.storeSources.find((s) => s.id === campaign.storeSourceId)
        if (store) {
          matchedStoreRegionId = store.regionId
        }
      }
    }
    if (matchedStoreRegionId !== undefined) {
      return matchedStoreRegionId !== null ? (regionsById.get(matchedStoreRegionId) ?? null) : null
    }
  }

  const fromSelection = resolveRegionName(meta, selectedRegionId)
  if (fromSelection) {
    return fromSelection
  }

  const storeName = campaign.storeName.trim()
  const retailerName = campaign.retailerName.trim()
  if (retailerName && storeName.startsWith(`${retailerName} (`) && storeName.endsWith(')')) {
    const suffix = storeName.slice(retailerName.length + 2, -1).trim()
    if (suffix.length > 0) {
      return suffix
    }
  }
  return null
}

export function resolveLastCheckedAt(
  meta: PublicMetaDto | undefined,
  regionId: string | null
): string | null {
  const stores = resolveStoreList(meta, regionId)
  const timestamps = stores
    .map((store) => store.lastCheckedAt)
    .filter((ts): ts is string => typeof ts === 'string' && ts.length > 0)
    .sort()
  return timestamps.length > 0 ? timestamps[timestamps.length - 1] : null
}

export function filterCampaignsByRegion(
  campaigns: readonly PublicCampaignSummaryDto[],
  meta: PublicMetaDto | undefined,
  regionId: string | null
): PublicCampaignSummaryDto[] {
  if (!regionId || !meta) {
    return [...campaigns]
  }
  const storeRegionMap = new Map<string, string | null>()
  for (const retailer of meta.retailers) {
    for (const store of retailer.storeSources) {
      storeRegionMap.set(store.id, store.regionId)
    }
  }
  return campaigns.filter((campaign) => {
    if (!storeRegionMap.has(campaign.storeSourceId)) {
      return true
    }
    const storeRegion = storeRegionMap.get(campaign.storeSourceId)
    return storeRegion === null || storeRegion === regionId
  })
}

function parseComparableShelfAmount(offer: PublicOfferDto): bigint | null {
  if (offer.memberRequired) {
    return null
  }
  const shelfPrice = offer.prices.find((p) => p.basis === 'shelf')
  if (!shelfPrice) {
    return null
  }
  const normalized = shelfPrice.amount.trim().replace(/\.0+$/, '')
  if (!/^\d+$/.test(normalized)) {
    return null
  }
  const value = BigInt(normalized)
  return value > 0n ? value : null
}

/**
 * Picks the cheapest comparable shelf offer for the product detail store chooser.
 * Member-only or unpriced rows have no comparable shelf amount, so they never win;
 * the first offer is the fallback when none carry a comparable shelf price.
 */
export function resolveCheapestOffer(offers: readonly PublicOfferDto[]): PublicOfferDto | null {
  let cheapest: PublicOfferDto | null = null
  let cheapestAmount: bigint | null = null
  for (const offer of offers) {
    const amount = parseComparableShelfAmount(offer)
    if (amount === null) {
      continue
    }
    if (cheapestAmount === null || amount < cheapestAmount) {
      cheapest = offer
      cheapestAmount = amount
    }
  }
  return cheapest ?? offers[0] ?? null
}

/**
 * Returns true only when:
 * 1) the target offer itself is a non-member offer with a valid shelf price,
 * 2) >= 2 distinct stores in `offers` carry comparable non-member shelf offers for the same product, and
 * 3) this offer's shelf price equals the minimum comparable shelf price across those stores.
 */
export function isCheapestComparableOffer(
  offers: readonly PublicOfferDto[],
  targetOffer: PublicOfferDto
): boolean {
  const targetAmount = parseComparableShelfAmount(targetOffer)
  if (targetAmount === null) {
    return false
  }

  const comparableStores = new Set<string>()
  let minAmount: bigint | null = null

  for (const candidate of offers) {
    if (candidate.product.id !== targetOffer.product.id) {
      continue
    }
    const candidateAmount = parseComparableShelfAmount(candidate)
    if (candidateAmount === null) {
      continue
    }
    comparableStores.add(candidate.storeSourceId)
    if (minAmount === null || candidateAmount < minAmount) {
      minAmount = candidateAmount
    }
  }

  return comparableStores.size >= 2 && minAmount !== null && targetAmount === minAmount
}

/** Dedupes offers by `offerId`, keeping first-occurrence order. */
export function dedupeOffers(offers: readonly PublicOfferDto[]): PublicOfferDto[] {
  const seen = new Set<string>()
  return offers.filter((offer) => {
    if (seen.has(offer.offerId)) {
      return false
    }
    seen.add(offer.offerId)
    return true
  })
}

/**
 * Every offer carried by the Home payload — the "Diskon terbesar" top-discount
 * rail plus the ending-soon and newly-approved rails, deduped by offer id.
 * Home's local watch matching and Termurah comparison must see the whole
 * payload, not only the two rails (#1120).
 */
export function collectHomeOffers(
  home: Pick<PublicHomeDto, 'topDiscount' | 'endingSoon' | 'newlyApproved'> | undefined
): PublicOfferDto[] {
  if (!home) {
    return []
  }
  return dedupeOffers([...home.topDiscount, ...home.endingSoon, ...home.newlyApproved])
}

export function normalizeWatchSearchText(raw: string): string {
  return raw.normalize('NFKC').trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ')
}

function watchOfferSearchText(offer: PublicOfferDto): string {
  return normalizeWatchSearchText(
    `${offer.product.brand ?? ''} ${offer.product.name} ${offer.product.variant ?? ''} ${offer.product.sizeLabel ?? ''}`
  )
}

/**
 * Returns the first keyword watch in `watchlistItems` order whose normalized
 * keyword matches the offer, or null. Product-only watches have no keyword tag.
 */
export function findMatchingWatchKeyword(
  offer: PublicOfferDto,
  watchlistItems: readonly GuestWatchItem[]
): string | null {
  const haystack = watchOfferSearchText(offer)
  for (const item of watchlistItems) {
    if (item.kind !== 'keyword') {
      continue
    }
    const keyword = (item.keyword ?? '').trim().replace(/\s+/g, ' ')
    if (!keyword) {
      continue
    }
    const normalized = item.keywordNormalized ?? normalizeWatchSearchText(keyword)
    if (normalized.length > 0 && haystack.includes(normalized)) {
      return keyword
    }
  }
  return null
}

export function matchWatchedOffers(
  offers: readonly PublicOfferDto[],
  watchlistItems: readonly GuestWatchItem[]
): PublicOfferDto[] {
  if (watchlistItems.length === 0 || offers.length === 0) {
    return []
  }
  const watchedProductIds = new Set(
    watchlistItems
      .filter((item) => item.kind === 'product' && typeof item.productId === 'string')
      .map((item) => item.productId as string)
  )
  const watchedKeywords = watchlistItems
    .filter((item) => item.kind === 'keyword')
    .map((item) => item.keywordNormalized ?? normalizeWatchSearchText(item.keyword ?? ''))
    .filter((kw) => kw.length > 0)

  const seenOfferIds = new Set<string>()
  const matches: PublicOfferDto[] = []

  for (const offer of offers) {
    if (seenOfferIds.has(offer.offerId)) {
      continue
    }
    const matchesProduct = watchedProductIds.has(offer.product.id)
    const haystack = watchOfferSearchText(offer)
    const matchesKeyword = watchedKeywords.some((kw) => haystack.includes(kw))
    if (matchesProduct || matchesKeyword) {
      seenOfferIds.add(offer.offerId)
      matches.push(offer)
    }
  }

  return matches
}

export function getPrimaryOfferPriceNumber(offer: PublicOfferDto): number {
  const shelf = offer.prices.find((p) => p.basis === 'shelf')
  const member = offer.prices.find((p) => p.basis === 'member')
  const raw = shelf?.amount ?? member?.amount ?? null
  if (!raw) {
    return Number.POSITIVE_INFINITY
  }
  const num = Number(raw)
  return Number.isFinite(num) ? num : Number.POSITIVE_INFINITY
}
