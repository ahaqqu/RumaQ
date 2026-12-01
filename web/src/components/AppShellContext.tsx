import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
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

export interface AppShellContextValue {
  locale: AppLocale
  setLocale: (next: AppLocale) => void
  regionId: string | null
  setRegionId: (next: string | null) => void
  uncheckedShoppingCount: number
  setUncheckedShoppingCount: (count: number) => void
  activeFixture: FixtureKey | null
  shellSlots: ShellSlots
  setShellSlots: (updater: (prev: ShellSlots) => ShellSlots) => void
}

const noop = () => {}

const DEFAULT_CONTEXT: AppShellContextValue = {
  locale: 'id',
  setLocale: noop,
  regionId: null,
  setRegionId: noop,
  uncheckedShoppingCount: 0,
  setUncheckedShoppingCount: noop,
  activeFixture: null,
  shellSlots: {},
  setShellSlots: noop,
}

const AppShellContext = createContext<AppShellContextValue>(DEFAULT_CONTEXT)

function subscribeGuestCount(onStoreChange: () => void): () => void {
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
  children: ReactNode
}

export function AppShellProvider({
  initialLocale = 'id',
  initialRegionId = null,
  children,
}: AppShellProviderProps) {
  const { i18n } = useTranslation()
  const [locale, setLocaleState] = useState<AppLocale>(() => {
    if (typeof window === 'undefined') {
      return initialLocale
    }
    const store = readGuestStoreSafe(initialLocale)
    return store.locale ?? initialLocale
  })

  const [regionId, setRegionIdState] = useState<string | null>(() => {
    if (initialRegionId !== null) {
      return initialRegionId
    }
    if (typeof window === 'undefined') {
      return null
    }
    return readGuestStoreSafe(initialLocale).retailerRegionId
  })

  const [overrideCount, setOverrideCount] = useState<number | null>(null)
  const [shellSlots, setShellSlots] = useState<ShellSlots>({})

  const guestUncheckedCount = useSyncExternalStore(
    subscribeGuestCount,
    getGuestUncheckedCount,
    () => 0
  )

  const activeFixture = useSyncExternalStore(subscribePopState, readFixtureFromLocation, () => null)

  const setLocale = useCallback(
    (next: AppLocale) => {
      setLocaleState(next)
      void i18n.changeLanguage(next)
      if (typeof document !== 'undefined') {
        document.documentElement.lang = next
      }
      if (typeof window !== 'undefined') {
        const current = readGuestStoreSafe(next)
        writeGuestStoreSafe({ ...current, locale: next })
      }
    },
    [i18n]
  )

  const setRegionId = useCallback((next: string | null) => {
    setRegionIdState(next)
    if (typeof window !== 'undefined') {
      const current = readGuestStoreSafe()
      writeGuestStoreSafe({ ...current, retailerRegionId: next })
    }
  }, [])

  const setUncheckedShoppingCount = useCallback((count: number) => {
    setOverrideCount(Math.max(0, Math.floor(count)))
  }, [])

  const value = useMemo<AppShellContextValue>(
    () => ({
      locale,
      setLocale,
      regionId,
      setRegionId,
      uncheckedShoppingCount: overrideCount ?? guestUncheckedCount,
      setUncheckedShoppingCount,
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
