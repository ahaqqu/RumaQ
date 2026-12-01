import { useSyncExternalStore } from 'react'
import type {
  PublicCampaignSummaryDto,
  PublicMetaDto,
  PublicOfferDto,
} from '../../fixtures/catalog-fixtures'
import type { GuestWatchItem } from '../../lib/guest-contract'
import { ApiError } from '../../lib/api-client'

const noopSubscribe = () => () => {}

/**
 * Hydration-safe client detector using useSyncExternalStore (zero setState-in-effect).
 */
export function useIsClient(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false
  )
}

export function getRetryAfterSeconds(error: unknown): number | null {
  if (error instanceof ApiError) {
    return error.retryAfterSeconds
  }
  return null
}

export function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404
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

export function hasComparableMultiStoreOffer(
  offers: readonly PublicOfferDto[],
  productId: string
): boolean {
  const matching = offers.filter((offer) => offer.product.id === productId)
  const storeIds = new Set(matching.map((offer) => offer.storeSourceId))
  if (storeIds.size < 2) {
    return false
  }
  const shelfStores = new Set(
    matching
      .filter((offer) => !offer.memberRequired && offer.prices.some((p) => p.basis === 'shelf'))
      .map((offer) => offer.storeSourceId)
  )
  return shelfStores.size >= 2
}

export function normalizeWatchSearchText(raw: string): string {
  return raw.normalize('NFKC').trim().toLocaleLowerCase('id-ID').replace(/\s+/g, ' ')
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
    const haystack = normalizeWatchSearchText(
      `${offer.product.brand ?? ''} ${offer.product.name} ${offer.product.variant ?? ''} ${offer.product.sizeLabel ?? ''}`
    )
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
