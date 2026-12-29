import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { QueryClientContext } from '@tanstack/react-query'
import type { RouterHistory } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { FixtureErrorSubMode, FixtureKey } from '../fixtures/types'
import type { AppLocale } from '../i18n'
import { parseFixtureErrorSubMode, parseFixtureFromSearch } from '../lib/fixture-mode'
import {
  GUEST_STORE_EVENT,
  GUEST_STORE_KEY,
  readGuestStoreSafe,
  writeGuestStoreSafe,
} from '../lib/guest-contract'
import { asOptionalUuid } from '../lib/search-params'
import { useHydrated } from '../lib/use-hydrated'

export interface ShellSlots {
  pwaPrompt?: ReactNode
  importPreviewHost?: ReactNode
}

export interface ShellPreferenceOptions {
  persistGuest?: boolean
}

/**
 * Signed-in account preferences resolved from `/account/settings`. They live
 * only in memory and are never written to the guest localStorage store.
 */
export interface AccountPreferences {
  locale: AppLocale
  regionId: string | null
}

/** Minimal router surface the shell needs for the explicit `?lang=` / `?regionId=` lifecycle. */
export interface AppShellRouter {
  history: Pick<RouterHistory, 'location' | 'subscribe'>
  navigate: (opts: {
    href: string
    replace: boolean
    resetScroll: boolean
    hashScrollIntoView: boolean
    state: true
  }) => Promise<unknown>
}

export interface AppShellContextValue {
  locale: AppLocale
  setLocale: (next: AppLocale, opts?: ShellPreferenceOptions) => void
  setLanguage: (next: AppLocale, opts?: ShellPreferenceOptions) => void
  regionId: string | null
  setRegionId: (next: string | null, opts?: ShellPreferenceOptions) => void
  /** Applies signed-in account preferences in memory; `null` clears them. */
  syncAccountPreferences: (next: AccountPreferences | null) => void
  uncheckedShoppingCount: number
  setUncheckedShoppingCount: (count: number | null) => void
  resetSessionState: () => void
  activeFixture: FixtureKey | null
  shellSlots: ShellSlots
  setShellSlots: (updater: (prev: ShellSlots) => ShellSlots) => void
}

const noop = () => {}

const DEFAULT_CONTEXT: AppShellContextValue = {
  locale: 'id',
  setLocale: noop,
  setLanguage: noop,
  regionId: null,
  setRegionId: noop,
  syncAccountPreferences: noop,
  uncheckedShoppingCount: 0,
  setUncheckedShoppingCount: noop,
  resetSessionState: noop,
  activeFixture: null,
  shellSlots: {},
  setShellSlots: noop,
}

const AppShellContext = createContext<AppShellContextValue>(DEFAULT_CONTEXT)

function subscribeGuestStore(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return noop
  }
  window.addEventListener(GUEST_STORE_EVENT, onStoreChange)
  window.addEventListener('storage', onStoreChange)
  return () => {
    window.removeEventListener(GUEST_STORE_EVENT, onStoreChange)
    window.removeEventListener('storage', onStoreChange)
  }
}

function getGuestUncheckedCount(): number {
  if (typeof window === 'undefined') {
    return 0
  }
  try {
    if (!window.localStorage.getItem(GUEST_STORE_KEY)) {
      return 0
    }
    const store = readGuestStoreSafe()
    return store.shoppingList.items.filter((item) => !item.checked).length
  } catch {
    return 0
  }
}

function getPersistedGuestLocale(): AppLocale | null {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    if (!window.localStorage.getItem(GUEST_STORE_KEY)) {
      return null
    }
    return readGuestStoreSafe().locale
  } catch {
    return null
  }
}

function getPersistedGuestRegionId(): string | null | undefined {
  if (typeof window === 'undefined') {
    return undefined
  }
  try {
    if (!window.localStorage.getItem(GUEST_STORE_KEY)) {
      return undefined
    }
    return readGuestStoreSafe().retailerRegionId
  } catch {
    return undefined
  }
}

const EXPLICIT_URL_PARAM_EVENT = 'rumaq:explicit-url-param-changed'

function parseExplicitLocale(search: string): AppLocale | null {
  const lang = new URLSearchParams(search).get('lang')
  return lang === 'en' || lang === 'id' ? lang : null
}

function parseExplicitRegionId(search: string): string | null {
  return asOptionalUuid(new URLSearchParams(search).get('regionId')) ?? null
}

/**
 * Returns the locale explicitly requested by the URL `?lang=` parameter, if any.
 * The server only serves valid `en` / `id` values (invalid values are rejected with 400).
 */
export function readExplicitUrlLocale(): AppLocale | null {
  if (typeof window === 'undefined') {
    return null
  }
  return parseExplicitLocale(window.location.search)
}

/**
 * Returns the current path/query/hash with the given query param removed,
 * or `null` when the location has none. Preserves the other query params and hash.
 */
function withoutQueryParam(
  location: Pick<Location, 'pathname' | 'search' | 'hash'>,
  key: string
): string | null {
  const searchParams = new URLSearchParams(location.search)
  if (!searchParams.has(key)) {
    return null
  }
  searchParams.delete(key)
  const search = searchParams.toString()
  return `${location.pathname}${search ? `?${search}` : ''}${location.hash}`
}

/**
 * Clears an explicit URL query parameter through the router when one was supplied
 * (so its in-memory search stays coherent) with scroll reset and hash scrolling
 * suppressed; otherwise falls back to `history.replaceState` for isolated renders.
 */
function clearExplicitUrlParam(router: AppShellRouter | undefined, key: string): void {
  if (typeof window === 'undefined') {
    return
  }
  const href = withoutQueryParam(router ? router.history.location : window.location, key)
  if (href === null) {
    return
  }
  if (router) {
    void router.navigate({
      href,
      replace: true,
      resetScroll: false,
      hashScrollIntoView: false,
      state: true,
    })
  } else {
    window.history.replaceState(window.history.state, '', href)
  }
  window.dispatchEvent(new Event(EXPLICIT_URL_PARAM_EVENT))
}

export interface AppShellProviderProps {
  initialLocale?: AppLocale
  initialRegionId?: string | null
  /**
   * Router used to derive the live `?lang=` override and clear it through the
   * router; omit only for isolated renders where the shell has no router.
   */
  router?: AppShellRouter
  children: ReactNode
}

export function AppShellProvider({
  initialLocale = 'id',
  initialRegionId = null,
  router,
  children,
}: AppShellProviderProps) {
  const { i18n } = useTranslation()

  // Session-local override when a caller opts out of guest localStorage persistence
  // (e.g. signed-in /profile updates) without causing hydration mismatch.
  const [ephemeralLocale, setEphemeralLocale] = useState<AppLocale | undefined>(undefined)
  const [ephemeralRegionId, setEphemeralRegionId] = useState<string | null | undefined>(undefined)
  const [accountPreferences, setAccountPreferences] = useState<AccountPreferences | null>(null)
  // Once the shopper explicitly picks a region, a stale initial URL fallback
  // must not shadow that choice (including an explicit "all regions" null).
  const [hasExplicitRegionChoice, setHasExplicitRegionChoice] = useState(false)

  const [overrideCount, setOverrideCount] = useState<number | null>(null)
  const [shellSlots, setShellSlots] = useState<ShellSlots>({})

  // Shared by the explicit URL-param snapshots and the fixture snapshot: updates on
  // browser popstate, the explicit-param clear event (history.replaceState fallback),
  // and every router history commit (push/replace/back).
  const subscribeUrlParams = useCallback(
    (onStoreChange: () => void) => {
      if (typeof window === 'undefined') {
        return noop
      }
      const handleLocationChange = () => {
        onStoreChange()
      }
      window.addEventListener('popstate', handleLocationChange)
      window.addEventListener(EXPLICIT_URL_PARAM_EVENT, handleLocationChange)
      const unsubscribeRouterHistory = router?.history.subscribe(handleLocationChange)
      return () => {
        window.removeEventListener('popstate', handleLocationChange)
        window.removeEventListener(EXPLICIT_URL_PARAM_EVENT, handleLocationChange)
        unsubscribeRouterHistory?.()
      }
    },
    [router]
  )

  const readExplicitLocaleSnapshot = useCallback((): AppLocale | null => {
    if (typeof window === 'undefined') {
      return null
    }
    // Prefer the router's history location when available: it updates synchronously on
    // client-side navigation, before the browser URL microtask flush.
    return router ? parseExplicitLocale(router.history.location.search) : readExplicitUrlLocale()
  }, [router])

  const readExplicitRegionSnapshot = useCallback((): string | null => {
    if (typeof window === 'undefined') {
      return null
    }
    return router
      ? parseExplicitRegionId(router.history.location.search)
      : parseExplicitRegionId(window.location.search)
  }, [router])

  const readFixtureSnapshot = useCallback((): FixtureKey | null => {
    if (typeof window === 'undefined') {
      return null
    }
    return parseFixtureFromSearch(router ? router.history.location.search : window.location.search)
  }, [router])

  const readFixtureErrorSubModeSnapshot = useCallback((): FixtureErrorSubMode => {
    if (typeof window === 'undefined') {
      return '500'
    }
    return parseFixtureErrorSubMode(
      router ? router.history.location.search : window.location.search
    )
  }, [router])

  // Returns `null` during SSR/hydration so the first client render matches the server,
  // which already resolved `initialLocale` / `initialRegionId` from the URL params.
  // Post-hydration these track the live URL, so an explicit `?lang=` / `?regionId=` keeps
  // winning over account and persisted guest preferences, survives
  // resetSessionState/sign-out, and follows navigations adding or removing it.
  const explicitUrlLocale = useSyncExternalStore(
    subscribeUrlParams,
    readExplicitLocaleSnapshot,
    () => null
  )
  const explicitUrlRegionId = useSyncExternalStore(
    subscribeUrlParams,
    readExplicitRegionSnapshot,
    () => null
  )

  // useSyncExternalStore returns initialLocale / initialRegionId during SSR and hydration,
  // then reads persisted guest preferences post-hydration with zero hydration mismatch.
  const persistedLocale = useSyncExternalStore(
    subscribeGuestStore,
    getPersistedGuestLocale,
    () => null
  )
  const persistedRegionId = useSyncExternalStore(
    subscribeGuestStore,
    getPersistedGuestRegionId,
    () => undefined
  )

  // Precedence: session override → explicit URL → account preference →
  // persisted guest preference (including an explicit all-regions null) →
  // SSR/initial fallback. The initial fallback only applies before the shopper
  // has made a region choice or when no guest store exists.
  const locale: AppLocale =
    ephemeralLocale ??
    explicitUrlLocale ??
    accountPreferences?.locale ??
    persistedLocale ??
    initialLocale
  const regionId: string | null =
    ephemeralRegionId !== undefined
      ? ephemeralRegionId
      : explicitUrlRegionId !== null
        ? explicitUrlRegionId
        : accountPreferences !== null
          ? accountPreferences.regionId
          : persistedRegionId !== undefined
            ? persistedRegionId
            : !hasExplicitRegionChoice && initialRegionId !== null
              ? initialRegionId
              : null

  // Sync external i18next & <html lang> side effects whenever resolved locale changes.
  useEffect(() => {
    if (i18n.language !== locale) {
      void i18n.changeLanguage(locale)
    }
    if (typeof document !== 'undefined' && document.documentElement.lang !== locale) {
      document.documentElement.lang = locale
    }
  }, [i18n, locale])

  const guestUncheckedCount = useSyncExternalStore(
    subscribeGuestStore,
    getGuestUncheckedCount,
    () => 0
  )

  // Derived from the current router location (not only popstate) so push/replace
  // navigation updates fixture mode; the server snapshot keeps SSR/hydration
  // first paint stable.
  const activeFixture = useSyncExternalStore(subscribeUrlParams, readFixtureSnapshot, () => null)
  // `error-429`, `error-500` and `fixtureError`/`errorMode` all normalize to the
  // `error` fixture key, so track the error submode separately to invalidate
  // queries when the simulated error changes on the same route.
  const activeFixtureErrorSubMode = useSyncExternalStore(
    subscribeUrlParams,
    readFixtureErrorSubModeSnapshot,
    () => '500'
  )

  // Every public/account query resolves fixture data (or the fixture error)
  // from the live URL at fetch time, while cache keys stay region/asOf-scoped.
  // Invalidate active public and account queries when the fixture or its error
  // submode switches after hydration so same-route push/replace navigation
  // refetches instead of serving the old cache. The first hydrated render
  // records the baseline without invalidating SSR data.
  const queryClient = useContext(QueryClientContext)
  const hydrated = useHydrated()
  const fixtureEffectKey =
    activeFixture === 'error' ? `error:${activeFixtureErrorSubMode}` : activeFixture
  const fixtureBaselineRef = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!hydrated) {
      return
    }
    if (fixtureBaselineRef.current === undefined) {
      fixtureBaselineRef.current = fixtureEffectKey
      return
    }
    if (fixtureBaselineRef.current === fixtureEffectKey) {
      return
    }
    fixtureBaselineRef.current = fixtureEffectKey
    // Browser history commits to `window.location` in a microtask queued before
    // this effect; yield once so fixture-aware query functions read the new
    // `?fixture=` value when they refetch.
    queueMicrotask(() => {
      void queryClient?.invalidateQueries({ queryKey: ['public'] })
      void queryClient?.invalidateQueries({ queryKey: ['account'] })
    })
  }, [fixtureEffectKey, hydrated, queryClient])

  const setLocale = useCallback(
    (next: AppLocale, opts?: ShellPreferenceOptions) => {
      // An explicit language choice supersedes the URL override: drop a stale
      // `?lang=` so a reload keeps the chosen locale instead of re-applying it.
      clearExplicitUrlParam(router, 'lang')
      const persistGuest = opts?.persistGuest !== false
      if (persistGuest) {
        setEphemeralLocale(undefined)
        if (typeof window !== 'undefined') {
          const current = readGuestStoreSafe(next)
          writeGuestStoreSafe({ ...current, locale: next })
        }
      } else {
        setEphemeralLocale(next)
      }
      if (i18n.language !== next) {
        void i18n.changeLanguage(next)
      }
      if (typeof document !== 'undefined') {
        document.documentElement.lang = next
      }
    },
    [i18n, router]
  )

  const setRegionId = useCallback(
    (next: string | null, opts?: ShellPreferenceOptions) => {
      // An explicit region choice supersedes the URL override: drop a stale
      // `?regionId=` so a reload keeps the chosen region instead of re-applying it.
      clearExplicitUrlParam(router, 'regionId')
      setHasExplicitRegionChoice(true)
      const persistGuest = opts?.persistGuest !== false
      if (persistGuest) {
        setEphemeralRegionId(undefined)
        if (typeof window !== 'undefined') {
          const current = readGuestStoreSafe()
          writeGuestStoreSafe({ ...current, retailerRegionId: next })
        }
      } else {
        setEphemeralRegionId(next)
      }
    },
    [router]
  )

  const syncAccountPreferences = useCallback((next: AccountPreferences | null) => {
    setAccountPreferences((prev) => {
      if (next === null) {
        return prev === null ? prev : null
      }
      if (prev !== null && prev.locale === next.locale && prev.regionId === next.regionId) {
        return prev
      }
      return next
    })
  }, [])

  const setUncheckedShoppingCount = useCallback((count: number | null) => {
    setOverrideCount(count === null ? null : Math.max(0, Math.floor(count)))
  }, [])

  const resetSessionState = useCallback(() => {
    // Clear only the session-local overrides: an explicit `?lang=` / `?regionId=`
    // still on the URL is derived from the live location and keeps taking
    // precedence after sign-out.
    setEphemeralLocale(undefined)
    setEphemeralRegionId(undefined)
    setAccountPreferences(null)
    setOverrideCount(null)
  }, [])

  const value = useMemo<AppShellContextValue>(
    () => ({
      locale,
      setLocale,
      setLanguage: setLocale,
      regionId,
      setRegionId,
      syncAccountPreferences,
      uncheckedShoppingCount: overrideCount ?? guestUncheckedCount,
      setUncheckedShoppingCount,
      resetSessionState,
      activeFixture,
      shellSlots,
      setShellSlots,
    }),
    [
      activeFixture,
      guestUncheckedCount,
      locale,
      overrideCount,
      regionId,
      resetSessionState,
      setLocale,
      setRegionId,
      syncAccountPreferences,
      setUncheckedShoppingCount,
      shellSlots,
    ]
  )

  return <AppShellContext.Provider value={value}>{children}</AppShellContext.Provider>
}

export function useAppShell(): AppShellContextValue {
  return useContext(AppShellContext)
}
