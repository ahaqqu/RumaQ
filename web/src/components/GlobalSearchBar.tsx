import { useState, type FormEvent } from 'react'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { ArrowRight, Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PromosSearchState } from '../features/catalog/PromosPage'
import { cn } from '../lib/cn'
import type { OfferSort } from '../lib/public-queries'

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
  const readString = (value: unknown): string | undefined =>
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
  const q = readString(search.q)
  const region = readString(search.region)
  const store = readString(search.store)
  const date = readString(search.date)
  const rawSort = readString(search.sort)
  const sort = VALID_SORTS.find((value) => value === rawSort)
  return {
    ...(q ? { q } : {}),
    ...(region ? { region } : {}),
    ...(store ? { store } : {}),
    ...(date ? { date } : {}),
    ...(sort ? { sort } : {}),
  }
}

/** Dark espresso search field; submits into the promo explorer's `q` filter. */
export function GlobalSearchBar({ className }: GlobalSearchBarProps) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  // Non-strict read: the committed query lives in the URL, so a link,
  // back/forward, or the other bar's submit re-seeds this draft. Only the
  // draft follows the keystrokes; typing alone never navigates.
  const location = useRouterState({ select: (s) => s.location })
  const committed = readCommittedSearch(location.search)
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
        search: {
          ...(committed.region ? { region: committed.region } : {}),
          ...(committed.store ? { store: committed.store } : {}),
          ...(committed.date ? { date: committed.date } : {}),
          // Pass every explicit sort through, including ending_soon under q:
          // the route validator (#1056) drops relevance without q and
          // canonicalises the rest, so an explicit choice survives a submit.
          ...(committed.sort ? { sort: committed.sort } : {}),
          ...(trimmed ? { q: trimmed } : {}),
        },
      })
    } else {
      void navigate({
        to: '/promos',
        search: trimmed ? { q: trimmed } : {},
      })
    }
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    commitQuery(searchDraft)
  }

  return (
    <form
      onSubmit={handleSubmit}
      className={cn(
        'flex h-12 items-center gap-2.5 rounded-2xl bg-dark pl-3.5 pr-1.5 shadow-[0_8px_20px_rgba(33,28,25,0.14)]',
        className
      )}
    >
      <Search className="h-[18px] w-[18px] shrink-0 text-placeholder-dark" aria-hidden="true" />
      <label htmlFor="global-search-input" className="sr-only">
        {t('nav.searchPlaceholder')}
      </label>
      <input
        id="global-search-input"
        type="search"
        value={searchDraft}
        onChange={(event) => setSearchDraft(event.target.value)}
        placeholder={t('nav.searchPlaceholder')}
        autoComplete="off"
        className="search-field min-h-[40px] min-w-0 flex-1 rounded-lg bg-transparent text-sm font-semibold text-white outline-none placeholder:text-ink-muted-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
      />
      {searchDraft || committedQ ? (
        <button
          type="button"
          onClick={() => {
            setSearchDraft('')
            // Only a committed query is committed away: with a draft alone
            // there is nothing to clear in the URL, and committing would
            // navigate away from the page the shopper is on.
            if (committedQ) commitQuery('')
          }}
          aria-label={t('nav.clearSearch')}
          className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] bg-dark-2 text-ink-muted-dark transition-colors hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      ) : null}
      <button
        type="submit"
        className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-berry text-white transition-colors hover:bg-berry-hi focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
      >
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
        <span className="sr-only">{t('nav.searchSubmit')}</span>
      </button>
    </form>
  )
}
