import { useSyncExternalStore } from 'react'
import {
  recordPwaInstallDismissal,
  recordPwaVisit,
  resolveInstallState,
  usePwaInstallStorage,
  type PwaInstallState,
} from '../../lib/pwa-install'

/** Minimal shape of Chromium's non-standard `beforeinstallprompt` event. */
export interface BeforeInstallPromptEventLike extends Event {
  readonly platforms?: readonly string[]
  readonly userChoice?: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
  prompt: () => Promise<void> | void
}

export type PwaInstallPromptOutcome = 'accepted' | 'dismissed' | 'unavailable'

export interface InstallBrowserSnapshot {
  displayMode: string
  standalone: boolean
  referrer: string
  ua: string
  maxTouchPoints: number
  deferredAvailable: boolean
  installed: boolean
}

const DISPLAY_MODE_MEDIA = [
  { mode: 'standalone', query: '(display-mode: standalone)' },
  { mode: 'fullscreen', query: '(display-mode: fullscreen)' },
  { mode: 'minimal-ui', query: '(display-mode: minimal-ui)' },
] as const

const SSR_BROWSER_SNAPSHOT: InstallBrowserSnapshot = {
  displayMode: 'browser',
  standalone: false,
  referrer: '',
  ua: '',
  maxTouchPoints: 0,
  deferredAvailable: false,
  installed: false,
}

let deferredPrompt: BeforeInstallPromptEventLike | null = null
let promptInFlight: Promise<PwaInstallPromptOutcome> | null = null
let installedInSession = false
let initialized = false
let initializedWindow: Window | null = null
let browserRevision = 0
let cachedBrowserRevision = -1
let cachedBrowserSnapshot: InstallBrowserSnapshot = SSR_BROWSER_SNAPSHOT
const browserListeners = new Set<() => void>()
let mediaBindings: Array<{ list: MediaQueryList; handler: () => void }> = []

function safeMatchMedia(query: string): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return null
  }
  try {
    return window.matchMedia(query)
  } catch {
    return null
  }
}

function readDisplayMode(): string {
  for (const { mode, query } of DISPLAY_MODE_MEDIA) {
    if (safeMatchMedia(query)?.matches) {
      return mode
    }
  }
  return 'browser'
}

function readNavigatorStandalone(): boolean {
  if (typeof navigator === 'undefined') {
    return false
  }
  return (navigator as Navigator & { standalone?: boolean }).standalone === true
}

function readReferrer(): string {
  return typeof document !== 'undefined' ? (document.referrer ?? '') : ''
}

function readUserAgent(): string {
  return typeof navigator !== 'undefined' ? (navigator.userAgent ?? '') : ''
}

function readMaxTouchPoints(): number {
  if (typeof navigator === 'undefined') {
    return 0
  }
  const value = navigator.maxTouchPoints
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function buildBrowserSnapshot(): InstallBrowserSnapshot {
  if (typeof window === 'undefined') {
    return SSR_BROWSER_SNAPSHOT
  }
  return {
    displayMode: readDisplayMode(),
    standalone: readNavigatorStandalone(),
    referrer: readReferrer(),
    ua: readUserAgent(),
    maxTouchPoints: readMaxTouchPoints(),
    deferredAvailable: deferredPrompt !== null,
    installed: installedInSession,
  }
}

function getBrowserSnapshot(): InstallBrowserSnapshot {
  if (cachedBrowserRevision !== browserRevision) {
    cachedBrowserRevision = browserRevision
    cachedBrowserSnapshot = buildBrowserSnapshot()
  }
  return cachedBrowserSnapshot
}

function emitBrowser(): void {
  for (const listener of browserListeners) {
    listener()
  }
}

function bumpBrowserSnapshot(): void {
  browserRevision += 1
  emitBrowser()
}

function attachDisplayModeListeners(): void {
  for (const { query } of DISPLAY_MODE_MEDIA) {
    const list = safeMatchMedia(query)
    if (!list || typeof list.addEventListener !== 'function') {
      continue
    }
    const handler = () => bumpBrowserSnapshot()
    try {
      list.addEventListener('change', handler)
      mediaBindings.push({ list, handler })
    } catch {
      // Older WebKit may reject listener registration for display-mode queries.
    }
  }
}

function detachDisplayModeListeners(): void {
  for (const { list, handler } of mediaBindings) {
    try {
      list.removeEventListener('change', handler)
    } catch {
      // Best-effort listener cleanup.
    }
  }
  mediaBindings = []
}

function handleBeforeInstallPrompt(event: Event): void {
  // Suppress Chromium's own mini-infobar so the in-flow card is the single
  // install trigger ("one trigger per job") regardless of cool-off.
  event.preventDefault()
  deferredPrompt = event as BeforeInstallPromptEventLike
  bumpBrowserSnapshot()
}

function handleAppInstalled(): void {
  installedInSession = true
  deferredPrompt = null
  bumpBrowserSnapshot()
}

/**
 * Starts install-hint capture and records one visit for this document load.
 * Idempotent; called from `entry-client.tsx` before hydration and lazily when
 * the first consumer subscribes (unit tests / isolated renders).
 */
export function initPwaInstallPrompt(): void {
  if (initialized || typeof window === 'undefined') {
    return
  }
  initialized = true
  initializedWindow = window
  recordPwaVisit()
  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
  window.addEventListener('appinstalled', handleAppInstalled)
  attachDisplayModeListeners()
  bumpBrowserSnapshot()
}

/** Resets capture listeners and in-memory state; used between unit tests. */
export function resetPwaInstallPromptState(): void {
  if (initializedWindow) {
    initializedWindow.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    initializedWindow.removeEventListener('appinstalled', handleAppInstalled)
  }
  detachDisplayModeListeners()
  initialized = false
  initializedWindow = null
  deferredPrompt = null
  promptInFlight = null
  installedInSession = false
  browserRevision += 1
  cachedBrowserRevision = -1
  emitBrowser()
}

function subscribeBrowserState(listener: () => void): () => void {
  initPwaInstallPrompt()
  browserListeners.add(listener)
  return () => {
    browserListeners.delete(listener)
  }
}

/**
 * Calls the stored `beforeinstallprompt` event exactly once and resolves with
 * its `userChoice` outcome. Accepted hides via the installed flag; dismissed
 * records a device-local dismissal that is permanent on the first close
 * (owner refinement 2026-12-30).
 *
 * A synchronous `prompt()` throw keeps the stored event so the user can retry;
 * an accepted prompt call consumes it once settled, including when Chromium
 * rejects it as invalidated, so the caller can announce `unavailable` instead
 * of silently hiding the card.
 */
export function promptPwaInstall(): Promise<PwaInstallPromptOutcome> {
  if (promptInFlight) {
    return promptInFlight
  }
  const event = deferredPrompt
  if (!event || typeof event.prompt !== 'function') {
    return Promise.resolve('unavailable')
  }

  let promptResult: Promise<void> | void
  try {
    promptResult = event.prompt()
  } catch {
    // The event was never accepted for display; preserve it for a retry.
    return Promise.resolve('unavailable')
  }

  const settleEvent = (): void => {
    if (deferredPrompt === event) {
      deferredPrompt = null
      bumpBrowserSnapshot()
    }
  }

  promptInFlight = Promise.resolve(promptResult)
    .then(async (): Promise<PwaInstallPromptOutcome> => {
      settleEvent()
      if (!event.userChoice) {
        return 'unavailable'
      }
      let outcome: 'accepted' | 'dismissed'
      try {
        const choice = await event.userChoice
        outcome = choice?.outcome === 'accepted' ? 'accepted' : 'dismissed'
      } catch {
        return 'unavailable'
      }
      if (outcome === 'accepted') {
        installedInSession = true
      } else {
        recordPwaInstallDismissal()
      }
      bumpBrowserSnapshot()
      return outcome
    })
    .catch((): PwaInstallPromptOutcome => {
      settleEvent()
      return 'unavailable'
    })
    .finally(() => {
      promptInFlight = null
    })
  return promptInFlight
}

export interface UseInstallPromptResult {
  state: PwaInstallState
  install: () => Promise<PwaInstallPromptOutcome>
  dismiss: () => void
}

/**
 * PWA install-hint controller (#1142): combines the device-local visit /
 * dismissal store with live browser capture (`beforeinstallprompt`,
 * `appinstalled`, display-mode) through `useSyncExternalStore`.
 */
export function useInstallPrompt(): UseInstallPromptResult {
  const storage = usePwaInstallStorage()
  const browser = useSyncExternalStore(
    subscribeBrowserState,
    getBrowserSnapshot,
    () => SSR_BROWSER_SNAPSHOT
  )
  const state = resolveInstallState({
    displayMode: browser.displayMode,
    standalone: browser.standalone,
    referrer: browser.referrer,
    ua: browser.ua,
    visits: storage.visits,
    dismissal: storage.dismissal,
    deferred: browser.deferredAvailable,
    installed: browser.installed,
    maxTouchPoints: browser.maxTouchPoints,
  })
  return {
    state,
    install: promptPwaInstall,
    dismiss: () => {
      recordPwaInstallDismissal()
    },
  }
}
