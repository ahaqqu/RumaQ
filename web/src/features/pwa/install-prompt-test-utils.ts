import { vi } from 'vite-plus/test'
import { PWA_VISITS_STORAGE_KEY } from '../../lib/pwa-install'

export const CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
export const CHROME_DESKTOP_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
export const IPHONE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
export const FIREFOX_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0'

const originalMatchMedia = window.matchMedia

interface MatchMediaStub {
  setMatches: (predicate: (query: string) => boolean) => void
  emitChange: () => void
  restore: () => void
}

/**
 * Stubs `window.matchMedia` with query listeners so display-mode changes can
 * be driven deterministically in jsdom.
 */
function stubMatchMedia(predicate: (query: string) => boolean): MatchMediaStub {
  let currentPredicate = predicate
  const entries = new Map<string, { mql: MediaQueryList; listeners: Set<() => void> }>()

  const getEntry = (query: string) => {
    let entry = entries.get(query)
    if (!entry) {
      const listeners = new Set<() => void>()
      const mql = {
        get matches() {
          return currentPredicate(query)
        },
        media: query,
        onchange: null,
        addEventListener: (type: string, callback: EventListenerOrEventListenerObject) => {
          if (type === 'change' && typeof callback === 'function') {
            listeners.add(callback as unknown as () => void)
          }
        },
        removeEventListener: (type: string, callback: EventListenerOrEventListenerObject) => {
          if (type === 'change' && typeof callback === 'function') {
            listeners.delete(callback as unknown as () => void)
          }
        },
        addListener: (callback: () => void) => {
          listeners.add(callback)
        },
        removeListener: (callback: () => void) => {
          listeners.delete(callback)
        },
        dispatchEvent: () => false,
      } as unknown as MediaQueryList
      entry = { mql, listeners }
      entries.set(query, entry)
    }
    return entry
  }

  const fakeMatchMedia = vi.fn((query: string) => getEntry(query).mql)
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: fakeMatchMedia,
  })

  return {
    setMatches(next) {
      currentPredicate = next
    },
    emitChange() {
      for (const entry of entries.values()) {
        for (const listener of entry.listeners) {
          listener()
        }
      }
    },
    restore() {
      if (originalMatchMedia === undefined) {
        delete (window as unknown as { matchMedia?: unknown }).matchMedia
      } else {
        Object.defineProperty(window, 'matchMedia', {
          configurable: true,
          writable: true,
          value: originalMatchMedia,
        })
      }
    },
  }
}

/** Stubs navigator userAgent/maxTouchPoints/standalone and returns a restore callback. */
function stubNavigator(props: {
  userAgent?: string
  maxTouchPoints?: number
  standalone?: boolean
}): () => void {
  const nav = window.navigator as unknown as Record<string, unknown>
  const restores: Array<() => void> = []
  const setProperty = (key: string, value: unknown) => {
    const descriptor = Object.getOwnPropertyDescriptor(nav, key)
    Object.defineProperty(nav, key, { configurable: true, get: () => value })
    restores.push(() => {
      if (descriptor) {
        Object.defineProperty(nav, key, descriptor)
      } else {
        delete nav[key]
      }
    })
  }
  if (props.userAgent !== undefined) setProperty('userAgent', props.userAgent)
  if (props.maxTouchPoints !== undefined) setProperty('maxTouchPoints', props.maxTouchPoints)
  if (props.standalone !== undefined) setProperty('standalone', props.standalone)
  return () => {
    for (const restore of restores.reverse()) {
      restore()
    }
  }
}

/** Stubs `document.referrer` and returns a restore callback. */
function stubReferrer(referrer: string): () => void {
  const doc = document as unknown as Record<string, unknown>
  const descriptor = Object.getOwnPropertyDescriptor(doc, 'referrer')
  Object.defineProperty(doc, 'referrer', { configurable: true, get: () => referrer })
  return () => {
    if (descriptor) {
      Object.defineProperty(doc, 'referrer', descriptor)
    } else {
      delete doc.referrer
    }
  }
}

export function seedVisits(count: number): void {
  window.localStorage.setItem(PWA_VISITS_STORAGE_KEY, String(count))
}

export interface InstallPromptEnvOptions {
  ua?: string
  standalone?: boolean
  maxTouchPoints?: number
  displayMode?: string
  referrer?: string
}

export interface InstallPromptTestEnv {
  setup: (options?: InstallPromptEnvOptions) => void
  resetMedia: () => void
  teardown: () => void
}

/**
 * Per-file harness that stubs display-mode, navigator and referrer together and
 * restores them after each test, so hook and component suites share one setup
 * path.
 */
export function createInstallPromptTestEnv(): InstallPromptTestEnv {
  let media: MatchMediaStub | null = null
  const restores: Array<() => void> = []

  const restoreStubs = () => {
    for (const restore of restores.splice(0).reverse()) {
      restore()
    }
  }
  const resetMedia = () => {
    media?.restore()
    media = null
  }

  return {
    setup(options = {}) {
      const {
        ua = CHROME_UA,
        standalone = false,
        maxTouchPoints = 0,
        displayMode = 'browser',
        referrer = '',
      } = options
      restoreStubs()
      resetMedia()
      media = stubMatchMedia((query) => query === `(display-mode: ${displayMode})`)
      restores.push(stubNavigator({ userAgent: ua, maxTouchPoints, standalone }))
      if (referrer) {
        restores.push(stubReferrer(referrer))
      }
    },
    resetMedia,
    teardown() {
      restoreStubs()
      resetMedia()
    },
  }
}

export interface BeforeInstallPromptEventStub extends Event {
  prompt: ReturnType<typeof vi.fn>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

export function createBeforeInstallPromptEvent(options?: {
  outcome?: 'accepted' | 'dismissed'
  prompt?: () => Promise<void> | void
  userChoice?: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}): BeforeInstallPromptEventStub {
  const event = new Event('beforeinstallprompt', {
    cancelable: true,
  }) as unknown as BeforeInstallPromptEventStub
  event.prompt = vi.fn(options?.prompt ?? (async () => {}))
  event.userChoice =
    options?.userChoice ?? Promise.resolve({ outcome: options?.outcome ?? 'accepted' })
  return event
}
