import type { AccountWatchlistsDto } from '../../lib/account-queries'
import type { GuestWatchItem } from '../../lib/guest-contract'
import { publicOffersQueryOptions } from '../../lib/public-queries'
import type { PublicOfferDto, PublicOffersDto } from '../../fixtures/catalog-fixtures'
import { findMatchingWatchKeyword, matchWatchedOffers } from '../catalog/catalog-utils'

/**
 * Explicit watch-offer preview state shared by Home Favorit and the /watchlist
 * cards (#1165 A1/A2). `loading`, `offline` and `error` are distinct from a
 * settled empty result so the no-match copy can only render on `ok`.
 */
export type WatchContentState = 'ok' | 'loading' | 'error' | 'offline'

/** Home Favorit preview caps: product watches show up to 4 offers, keyword watches up to 3 examples. */
export const WATCH_PRODUCT_PREVIEW_LIMIT = 4
export const WATCH_KEYWORD_PREVIEW_LIMIT = 3

/**
 * Maximum remote `/api/v1/offers` preview queries a guest Home renders.
 * Product watches are selected before keyword watches; items beyond the cap are
 * reported as skipped so Home can link to Favorit instead of claiming a false
 * "no match" (#1165 A1).
 */
export const GUEST_WATCH_PREVIEW_QUERY_CAP = 6

export type AccountWatchlistItem = AccountWatchlistsDto['watchlists'][number]['items'][number]

export interface WatchPreviewEntry {
  offer: PublicOfferDto
  keyword: string | null
}

export interface WatchPreviewResult {
  entries: WatchPreviewEntry[]
  offers: PublicOfferDto[]
  keywordByOffer: Map<string, string>
  /** Watch items that were not queried because of the guest fan-out cap. */
  skippedCount: number
}

/** Flattens hydrated account watchlists into the guest watch-item shape in watchlist order. */
export function accountWatchItems(watchlists?: AccountWatchlistsDto['watchlists']) {
  if (!watchlists) {
    return []
  }
  const items: GuestWatchItem[] = []
  for (const watchlist of watchlists) {
    for (const item of watchlist.items) {
      items.push({
        localId: item.id,
        kind: item.kind,
        productId: item.productId ?? undefined,
        keyword: item.keyword ?? undefined,
        keywordNormalized: item.keywordNormalized ?? undefined,
        addedAt: item.createdAt,
      })
    }
  }
  return items
}

/**
 * Resolves the preview state from the enabled watch source(s). Offline wins
 * over pending (disabled offline queries stay pending forever), and errors win
 * over an empty result.
 */
export function resolveWatchContentState(source: {
  offline: boolean
  pending: boolean
  failed: boolean
}): WatchContentState {
  if (source.offline) {
    return 'offline'
  }
  if (source.pending) {
    return 'loading'
  }
  if (source.failed) {
    return 'error'
  }
  return 'ok'
}

interface PreviewCollector {
  add: (offer: PublicOfferDto, keyword: string | null) => void
  entries: () => WatchPreviewEntry[]
}

/**
 * Dedupe/keyword-tag merge matching the former Favorit fan-out: first
 * occurrence wins the position, and a product-watch entry (null keyword) is
 * refined by the first keyword watch that also returns the same offer.
 */
function createPreviewCollector(): PreviewCollector {
  const byOfferId = new Map<string, WatchPreviewEntry>()
  return {
    add(offer, keyword) {
      const existing = byOfferId.get(offer.offerId)
      if (existing) {
        if (existing.keyword === null && keyword !== null) {
          existing.keyword = keyword
        }
        return
      }
      byOfferId.set(offer.offerId, { offer, keyword })
    },
    entries: () => [...byOfferId.values()],
  }
}

function finalizePreview(
  collector: PreviewCollector,
  watchItems: readonly GuestWatchItem[],
  skippedCount: number
): WatchPreviewResult {
  const entries = collector.entries()
  const keywordByOffer = new Map<string, string>()
  for (const entry of entries) {
    const keyword = entry.keyword ?? findMatchingWatchKeyword(entry.offer, watchItems)
    if (keyword) {
      keywordByOffer.set(entry.offer.offerId, keyword)
    }
  }
  return {
    entries,
    offers: entries.map((entry) => entry.offer),
    keywordByOffer,
    skippedCount,
  }
}

/**
 * Signed-in Home Favorit preview derived directly from the hydrated
 * `/account/watchlists` payload (#1165 A1): product watches use
 * `productState.currentOffers` (sliced to the preview limit), keyword watches
 * use `keywordMatch.examples` (up to 3) tagged with the watched keyword. No
 * public `/api/v1/offers` requests are issued, so private watch terms never
 * appear in public URLs or search-term recording.
 */
export function deriveAccountWatchPreview(params: {
  watchlists?: AccountWatchlistsDto['watchlists']
  watchItems: readonly GuestWatchItem[]
  homeOffers: readonly PublicOfferDto[]
}): WatchPreviewResult {
  const collector = createPreviewCollector()
  for (const watchlist of params.watchlists ?? []) {
    for (const item of watchlist.items) {
      if (item.kind === 'product') {
        if (!item.productId?.trim()) {
          continue
        }
        const offers = item.productState?.currentOffers ?? []
        for (const offer of offers.slice(0, WATCH_PRODUCT_PREVIEW_LIMIT)) {
          collector.add(offer, null)
        }
        continue
      }
      const keyword = item.keyword?.trim()
      if (!keyword) {
        continue
      }
      const examples = item.keywordMatch?.examples ?? []
      for (const offer of examples.slice(0, WATCH_KEYWORD_PREVIEW_LIMIT)) {
        collector.add(offer, keyword)
      }
    }
  }
  for (const offer of matchWatchedOffers(params.homeOffers, params.watchItems)) {
    collector.add(offer, null)
  }
  return finalizePreview(collector, params.watchItems, 0)
}

export interface GuestWatchPreviewQuerySpec {
  keyword: string | null
  productId: string | null
  enabled: boolean
  options: ReturnType<typeof publicOffersQueryOptions>
}

export interface GuestWatchPreviewPlan {
  specs: GuestWatchPreviewQuerySpec[]
  skippedCount: number
}

/**
 * Bounds the guest Home preview fan-out (#1165 A1): at most
 * `GUEST_WATCH_PREVIEW_QUERY_CAP` remote offers queries, selecting product
 * watches before keyword watches while keeping the original watch order for
 * rendering/dedupe. Items past the cap are counted as skipped.
 */
export function planGuestWatchPreviewQueries(params: {
  items: readonly GuestWatchItem[]
  regionId?: string | null
  asOf?: string
  offline: boolean
}): GuestWatchPreviewPlan {
  interface Candidate {
    index: number
    kind: 'product' | 'keyword'
    value: string
  }
  const candidates: Candidate[] = []
  params.items.forEach((item, index) => {
    if (item.kind === 'product') {
      const productId = item.productId?.trim()
      if (productId) {
        candidates.push({ index, kind: 'product', value: productId })
      }
    } else {
      const keyword = item.keyword?.trim()
      if (keyword) {
        candidates.push({ index, kind: 'keyword', value: keyword })
      }
    }
  })

  const prioritized = [
    ...candidates.filter((candidate) => candidate.kind === 'product'),
    ...candidates.filter((candidate) => candidate.kind === 'keyword'),
  ]
  const selectedIndexes = new Set(
    prioritized.slice(0, GUEST_WATCH_PREVIEW_QUERY_CAP).map((candidate) => candidate.index)
  )
  const specs = candidates
    .filter((candidate) => selectedIndexes.has(candidate.index))
    .map((candidate): GuestWatchPreviewQuerySpec => ({
      keyword: candidate.kind === 'keyword' ? candidate.value : null,
      productId: candidate.kind === 'product' ? candidate.value : null,
      enabled: !params.offline,
      options:
        candidate.kind === 'product'
          ? publicOffersQueryOptions({
              regionId: params.regionId,
              productId: candidate.value,
              limit: WATCH_PRODUCT_PREVIEW_LIMIT,
              asOf: params.asOf,
            })
          : publicOffersQueryOptions({
              regionId: params.regionId,
              q: candidate.value,
              limit: WATCH_KEYWORD_PREVIEW_LIMIT,
              asOf: params.asOf,
            }),
    }))

  return { specs, skippedCount: candidates.length - specs.length }
}

/**
 * Merges the bounded guest query results (in the same order as `specs`) with
 * local matches from the Home payload, preserving the former Favorit ordering,
 * dedupe and keyword-tag behavior.
 */
export function deriveGuestWatchPreview(params: {
  watchItems: readonly GuestWatchItem[]
  specs: readonly GuestWatchPreviewQuerySpec[]
  results: readonly (PublicOffersDto | undefined)[]
  homeOffers: readonly PublicOfferDto[]
  skippedCount: number
}): WatchPreviewResult {
  const collector = createPreviewCollector()
  params.specs.forEach((spec, index) => {
    for (const offer of params.results[index]?.items ?? []) {
      collector.add(offer, spec.keyword)
    }
  })
  for (const offer of matchWatchedOffers(params.homeOffers, params.watchItems)) {
    collector.add(offer, null)
  }
  return finalizePreview(collector, params.watchItems, params.skippedCount)
}
