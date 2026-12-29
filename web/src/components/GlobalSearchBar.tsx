import { useState } from 'react'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { ArrowRight, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { normalizePromoSearch, type PromosSearchState } from '../lib/promo-search'
import { withPreservedQueryParams } from '../lib/query-params'
import { useHydrated } from '../lib/use-hydrated'
import { InputBar } from './InputBar'

export interface GlobalSearchBarProps {
  className?: string
}

type CommittedSearch = PromosSearchState

/**
 * Reads the validated promos search fields from the URL through the shared
 * normalizer, so every filter (including `dateTo`, #1140) is carried through a
 * submit or clear without a duplicated field list drifting.
 */
function readCommittedSearch(search: Record<string, unknown>): CommittedSearch {
  return normalizePromoSearch(search)
}

/** A1 gold-edged search pill; submits into the promo explorer's `q` filter. */
export function GlobalSearchBar({ className }: GlobalSearchBarProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  // Non-strict read: the committed query lives in the URL, so a link,
  // back/forward, or the other bar's submit re-seeds this draft. Only the
  // draft follows the keystrokes; typing alone never navigates. The committed
  // query is ignored during hydration: the static prerender has no search
  // params, so seeding the input/clear button from the URL before hydration
  // would mismatch the server HTML (#1162).
  const hydrated = useHydrated()
  const location = useRouterState({ select: (s) => s.location })
  const committed: CommittedSearch = hydrated ? readCommittedSearch(location.search) : {}
  const committedQ = committed.q ?? ''

  const [searchDraft, setSearchDraft] = useState(committedQ)
  const [mirroredQ, setMirroredQ] = useState(committedQ)
  if (mirroredQ !== committedQ) {
    setMirroredQ(committedQ)
    setSearchDraft(committedQ)
  }

  const commitQuery = (draft: string) => {
    const trimmed = draft.trim()
    if (location.pathname === '/promos') {
      // Keep every other active filter; only q changes (an empty submit or
      // × removes it). `committed` is the normalized search, so `date`,
      // `dateTo`, region, store, sort and category all carry through (#1140).
      const committedFilters: PromosSearchState = { ...committed, q: undefined }
      void navigate({
        to: '/promos',
        search: (prev: PromosSearchState & Record<string, unknown>) =>
          withPreservedQueryParams(prev, {
            ...committedFilters,
            ...(trimmed ? { q: trimmed } : {}),
          }),
      })
    } else {
      void navigate({
        to: '/promos',
        search: (prev: PromosSearchState & Record<string, unknown>) =>
          withPreservedQueryParams(prev, trimmed ? { q: trimmed } : {}),
      })
    }
  }

  return (
    <InputBar
      id="global-search-input"
      type="search"
      value={searchDraft}
      onValueChange={setSearchDraft}
      onSubmit={() => commitQuery(searchDraft)}
      label={t('nav.searchPlaceholder')}
      placeholder={t('nav.searchPlaceholder')}
      icon={Search}
      submitIcon={ArrowRight}
      submitLabel={t('nav.searchSubmit')}
      autoComplete="off"
      clear={
        searchDraft || committedQ
          ? {
              label: t('nav.clearSearch'),
              onClick: () => {
                setSearchDraft('')
                // Only a committed query is committed away: with a draft alone
                // there is nothing to clear in the URL, and committing would
                // navigate away from the page the shopper is on.
                if (committedQ) commitQuery('')
              },
            }
          : null
      }
      className={className}
    />
  )
}
