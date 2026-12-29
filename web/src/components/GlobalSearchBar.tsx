import { useState } from 'react'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { ArrowRight, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { resolveCategoryGroup } from '../features/catalog/category-groups'
import type { PromosSearchState } from '../lib/promo-search'
import type { OfferSort } from '../lib/public-queries'
import { withPreservedQueryParams } from '../lib/query-params'
import {
  asOptionalSearchString,
  asOptionalStrictIsoDate,
  asOptionalUuid,
} from '../lib/search-params'
import { useHydrated } from '../lib/use-hydrated'
import { InputBar } from './InputBar'

export interface GlobalSearchBarProps {
  className?: string
}

type CommittedSearch = PromosSearchState

const VALID_SORTS: readonly OfferSort[] = [
  'ending_soon',
  'relevance',
  'newest',
  'price_asc',
  'price_desc',
]

/** Reads only the validated promos search fields from the URL search object. */
function readCommittedSearch(search: Record<string, unknown>): CommittedSearch {
  const q = asOptionalSearchString(search.q)
  const region = asOptionalUuid(search.region)
  const store = asOptionalUuid(search.store)
  const date = asOptionalStrictIsoDate(search.date)
  const rawSort = asOptionalSearchString(search.sort)
  const sort = VALID_SORTS.find((value) => value === rawSort)
  const category = resolveCategoryGroup(search.category)
  return {
    ...(q ? { q } : {}),
    ...(region ? { region } : {}),
    ...(store ? { store } : {}),
    ...(date ? { date } : {}),
    ...(sort ? { sort } : {}),
    ...(category ? { category } : {}),
  }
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
      // × removes it).
      void navigate({
        to: '/promos',
        search: (prev: PromosSearchState & Record<string, unknown>) =>
          withPreservedQueryParams(prev, {
            ...(committed.region ? { region: committed.region } : {}),
            ...(committed.store ? { store: committed.store } : {}),
            ...(committed.date ? { date: committed.date } : {}),
            // Pass every explicit sort through, including ending_soon under q:
            // the route validator (#1056) drops relevance without q and
            // canonicalises the rest, so an explicit choice survives a submit.
            ...(committed.sort ? { sort: committed.sort } : {}),
            ...(committed.category ? { category: committed.category } : {}),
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
