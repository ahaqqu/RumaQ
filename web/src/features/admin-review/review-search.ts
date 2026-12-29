import { asOptionalUuid } from '../../lib/search-params'

export interface AdminReviewSearch {
  revisionId?: string
}

/**
 * Validates `/admin/review` search params. Returns the owned key explicitly
 * (`undefined` included) so the router's validated-over-raw merge replaces a
 * rejected raw value instead of leaving it in the URL (#1248).
 */
export function validateAdminReviewSearch(raw: Record<string, unknown>): AdminReviewSearch {
  return { revisionId: asOptionalUuid(raw.revisionId) }
}
