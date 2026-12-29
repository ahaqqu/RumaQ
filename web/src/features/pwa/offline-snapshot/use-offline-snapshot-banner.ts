import {
  snapshotProvenanceKey,
  usePublicSnapshotProvenance,
  type PublicSnapshotSliceName,
} from '../../../lib/pwa/public-snapshot'
import { useOfflineStatus } from '../../../lib/pwa/use-online-status'
import { readOfflineSnapshotSavedAt } from '../../../lib/pwa/with-snapshot-fallback'

export interface UseOfflineSnapshotBannerOptions {
  slice: PublicSnapshotSliceName
  /** Query key of the owning public query; also the provenance key. */
  queryKey: readonly unknown[] | string
  /** Request region for home/offers matching; ignored for the meta slice. */
  regionId?: string | null
  /** Request date anchor; must match the snapshot slice's persisted identity. */
  asOf?: string
  /** Inclusive request range end; combined with `asOf` for identity matching. */
  asOfTo?: string
  /** Owning query payload; undefined while pending or errored. */
  data: unknown
  /** TanStack Query `dataUpdatedAt` timestamp of the owning query. */
  dataUpdatedAt: number
  /** Owning query error while in error state, otherwise undefined. */
  error?: unknown
  /** True while the owning query or its shared meta query is refetching. */
  isFetching: boolean
  /** Whether this view may serve/show a snapshot (default true). */
  allowSnapshot?: boolean
  refetch: () => unknown
  metaRefetch: () => unknown
}

export interface OfflineSnapshotBannerState {
  /** Device save time driving the banner, or null when no data is available. */
  bannerSavedAt: string | null
  /** Whether the banner should mount for the current provenance/connectivity. */
  showBanner: boolean
  /** Matching stored slice `savedAt` (even aged) for the offline panel line. */
  offlineSavedAt: string | null
  /** Offline with a non-snapshot-eligible filtered view: show the offline panel. */
  offlineFilteredView: boolean
  /** Hide cursor load-more while serving a snapshot or offline. */
  hideLoadMore: boolean
  /** True while retry refetches are in flight. */
  retrying: boolean
  /** Refetch the owning public query and the shared meta query. */
  retry: () => void
}

/**
 * Shared offline snapshot banner-state wiring for Home and Promos (#1130,
 * #1141). Keeps provenance, connectivity, retry state and last-saved lookup
 * identical across both public pages while each page owns its own layout.
 */
export function useOfflineSnapshotBanner({
  slice,
  queryKey,
  regionId,
  asOf,
  asOfTo,
  data,
  dataUpdatedAt,
  error,
  isFetching,
  allowSnapshot = true,
  refetch,
  metaRefetch,
}: UseOfflineSnapshotBannerOptions): OfflineSnapshotBannerState {
  const provenance = usePublicSnapshotProvenance(snapshotProvenanceKey(queryKey))
  const isOfflineConnectivity = useOfflineStatus(error)
  const servingSnapshot = provenance.provenance === 'snapshot'
  const bannerSavedAt =
    data !== undefined
      ? (provenance.servedSavedAt ??
        (dataUpdatedAt > 0 ? new Date(dataUpdatedAt).toISOString() : null))
      : null
  const offlineFilteredView = isOfflineConnectivity && !allowSnapshot
  const showBanner =
    bannerSavedAt !== null && !offlineFilteredView && (servingSnapshot || isOfflineConnectivity)
  const offlineSavedAt = readOfflineSnapshotSavedAt(slice, { regionId, asOf, asOfTo })
  const hideLoadMore = servingSnapshot || isOfflineConnectivity
  const retry = () => {
    void refetch()
    void metaRefetch()
  }

  return {
    bannerSavedAt,
    showBanner,
    offlineSavedAt,
    offlineFilteredView,
    hideLoadMore,
    retrying: isFetching,
    retry,
  }
}
