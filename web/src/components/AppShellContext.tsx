import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import type { RouterHistory } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { FixtureKey } from '../fixtures/types'
import type { AppLocale } from '../i18n'
import { readFixtureFromLocation } from '../lib/fixture-mode'
import {
  GUEST_STORE_EVENT,
  GUEST_STORE_KEY,
  readGuestStoreSafe,
  writeGuestStoreSafe,
} from '../lib/guest-contract'

export interface ShellSlots {
  pwaPrompt?: ReactNode
  importPreviewHost?: ReactNode
}

export interface ShellPreferenceOptions {
  persistGuest?: boolean
}

export interface AppShellContextValue {
  locale: AppLocale
  setLocale: (next: AppLocale, opts?: ShellPreferenceOptions) => void
  setLanguage: (next: AppLocale, opts?: ShellPreferenceOptions) => void
  regionId: string | null
  setRegionId: (next: string | null, opts?: ShellPreferenceOptions) => void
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

const URL_LOCALE_EVENT = 'rumaq:url-locale-changed'

function parseExplicitLocale(search: string): AppLocale | null {
  const lang = new URLSearchParams(search).get('lang')
  return lang === 'en' || lang === 'id' ? lang : null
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
 * Drops the `lang` query parameter from the current URL without navigating,
 * preserving path, other query params, hash, and history state, then notifies
 * explicit-locale subscribers.
 */
function clearExplicitUrlLocaleParam(): void {
  if (typeof window === 'undefined') {
    return
  }
  const url = new URL(window.location.href)
  if (!url.searchParams.has('lang')) {
    return
  }
  url.searchParams.delete('lang')
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  window.dispatchEvent(new Event(URL_LOCALE_EVENT))
}

function subscribePopState(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return noop
  }
  window.addEventListener('popstate', onStoreChange)
  return () => {
    window.removeEventListener('popstate', onStoreChange)
  }
}

export interface AppShellProviderProps {
  initialLocale?: AppLocale
  initialRegionId?: string | null
  /** Router history used to re-derive an explicit `?lang=` override after client navigations. */
  routerHistory?: Pick<RouterHistory, 'location' | 'subscribe'>
  children: ReactNode
}

export function AppShellProvider({
  initialLocale = 'id',
  initialRegionId = null,
  routerHistory,
  children,
}: AppShellProviderProps) {
  const { i18n } = useTranslation()

  // Session-local override when a caller opts out of guest localStorage persistence
  // (e.g. signed-in /profile updates) without causing hydration mismatch.
  const [ephemeralLocale, setEphemeralLocale] = useState<AppLocale | undefined>(undefined)
  const [ephemeralRegionId, setEphemeralRegionId] = useState<string | null | undefined>(undefined)

  const [overrideCount, setOverrideCount] = useState<number | null>(null)
  const [shellSlots, setShellSlots] = useState<ShellSlots>({})

  const subscribeExplicitUrlLocale = useCallback(
    (onStoreChange: () => void) => {
      if (typeof window === 'undefined') {
        return noop
      }
      const handleLocationChange = () => {
        onStoreChange()
      }
      window.addEventListener('popstate', handleLocationChange)
      window.addEventListener(URL_LOCALE_EVENT, handleLocationChange)
      const unsubscribeRouterHistory = routerHistory?.subscribe(handleLocationChange)
      return () => {
        window.removeEventListener('popstate', handleLocationChange)
        window.removeEventListener(URL_LOCALE_EVENT, handleLocationChange)
        unsubscribeRouterHistory?.()
      }
    },
    [routerHistory]
  )

  const readExplicitLocaleSnapshot = useCallback((): AppLocale | null => {
    if (typeof window === 'undefined') {
      return null
    }
    // Prefer the router's history location when available: it updates synchronously on
    // client-side navigation, before the browser URL microtask flush.
    return routerHistory
      ? parseExplicitLocale(routerHistory.location.search)
      : readExplicitUrlLocale()
  }, [routerHistory])

  // Returns `null` during SSR/hydration so the first client render matches the server,
  // which already resolved `initialLocale` from the URL param. Post-hydration it tracks
  // the live URL, so an explicit `?lang=` keeps winning over the persisted guest locale,
  // survives resetSessionState/sign-out, and follows navigations adding or removing it.
  const explicitUrlLocale = useSyncExternalStore(
    subscribeExplicitUrlLocale,
    readExplicitLocaleSnapshot,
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

  const locale: AppLocale = ephemeralLocale ?? explicitUrlLocale ?? persistedLocale ?? initialLocale
  const regionId: string | null =
    ephemeralRegionId !== undefined
      ? ephemeralRegionId
      : initialRegionId !== null
        ? initialRegionId
        : persistedRegionId !== undefined
          ? persistedRegionId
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

  const activeFixture = useSyncExternalStore(subscribePopState, readFixtureFromLocation, () => null)

  const setLocale = useCallback(
    (next: AppLocale, opts?: ShellPreferenceOptions) => {
      // An explicit language choice supersedes the URL override: drop a stale
      // `?lang=` so a reload keeps the chosen locale instead of re-applying it.
      clearExplicitUrlLocaleParam()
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
    [i18n]
  )

  const setRegionId = useCallback((next: string | null, opts?: ShellPreferenceOptions) => {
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
  }, [])

  const setUncheckedShoppingCount = useCallback((count: number | null) => {
    setOverrideCount(count === null ? null : Math.max(0, Math.floor(count)))
  }, [])

  const resetSessionState = useCallback(() => {
    // Clear only the session-local overrides: an explicit `?lang=` still on the URL
    // is derived from the live location and keeps taking precedence after sign-out.
    setEphemeralLocale(undefined)
    setEphemeralRegionId(undefined)
    setOverrideCount(null)
  }, [])

  const value = useMemo<AppShellContextValue>(
    () => ({
      locale,
      setLocale,
      setLanguage: setLocale,
      regionId,
      setRegionId,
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
      setUncheckedShoppingCount,
      shellSlots,
    ]
  )

  return <AppShellContext.Provider value={value}>{children}</AppShellContext.Provider>
}

export function useAppShell(): AppShellContextValue {
  return useContext(AppShellContext)
}
