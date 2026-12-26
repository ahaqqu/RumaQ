import type { PublicOffersDto } from '../../fixtures/catalog-fixtures'

/**
 * Guest keyword watches request a 3-row preview. The API's `meta.totalVerifiedInScope`
 * counts every offer in the same filtered scope (q included), so it stays the real
 * match total even when only 3 rows come back. Without a usable total, trust the
 * loaded rows only when the page is known complete — never claim the 3-row cap.
 */
export function resolveGuestKeywordMatchCount(data: PublicOffersDto | undefined): number | null {
  if (!data) {
    return null
  }
  const total = data.meta?.totalVerifiedInScope
  if (typeof total === 'number' && Number.isFinite(total) && total >= 0) {
    return total
  }
  return data.pageInfo?.hasMore === false ? data.items.length : null
}
