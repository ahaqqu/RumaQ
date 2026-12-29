import { useMemo, type ComponentType } from 'react'
import {
  Link as RouterLink,
  useRouterState,
  type AnyRouter,
  type LinkComponent,
  type LinkComponentProps,
} from '@tanstack/react-router'
import { pickPreservedQueryParams, withPreservedQueryParams } from '../lib/query-params'
import { useHydrated } from '../lib/use-hydrated'

type AnyRouterLinkProps = LinkComponentProps<'a', AnyRouter, string, string, string, string>

const UntypedRouterLink = RouterLink as unknown as ComponentType<Record<string, unknown>>

/**
 * Resolves the `search` prop a Link should render with. During SSR and the
 * hydration render the original prop is returned untouched so static/SSR HTML
 * hrefs stay canonical and match the first client render (#1247). After
 * hydration, ambient query params from the current location are merged in:
 * - `undefined` → preserved params only
 * - object → preserved params + object (destination-owned keys win)
 * - function → call it with `prev`, then merge over preserved params
 * - `true` → keep the current search unchanged
 */
function resolveLinkSearch(
  search: unknown,
  currentSearch: Record<string, unknown>,
  hydrated: boolean
): unknown {
  if (!hydrated) {
    return search
  }
  if (search === true) {
    return true
  }
  if (typeof search === 'function') {
    const searchFn = search as (
      prev: Record<string, unknown>
    ) => Record<string, unknown> | undefined
    return (prev: Record<string, unknown>) => withPreservedQueryParams(prev, searchFn(prev) ?? {})
  }
  if (search === undefined || search === null) {
    return pickPreservedQueryParams(currentSearch)
  }
  return withPreservedQueryParams(currentSearch, search as Record<string, unknown>)
}

function SearchPreservingLinkImpl({ search, ...rest }: AnyRouterLinkProps) {
  const hydrated = useHydrated()
  const currentSearch = useRouterState({
    select: (state) => state.location.search as Record<string, unknown>,
  })
  const mergedSearch = useMemo(
    () => resolveLinkSearch(search, currentSearch, hydrated),
    [search, currentSearch, hydrated]
  )

  return <UntypedRouterLink {...(rest as Record<string, unknown>)} search={mergedSearch} />
}

/**
 * TanStack Router `Link` that preserves non-route-owned query params
 * (`lang`, `fixture`, `regionId`, unknown extras) across internal navigation.
 * Typed like the built-in `Link`, so it is a drop-in replacement.
 */
export const SearchPreservingLink = SearchPreservingLinkImpl as unknown as LinkComponent<'a'>
