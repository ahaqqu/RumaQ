import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  PWA_INSTALL_DISMISSED_STORAGE_KEY,
  PWA_VISITS_STORAGE_KEY,
  clearPwaInstallState,
  parsePwaInstallDismissal,
} from '../../lib/pwa-install'
import {
  CHROME_DESKTOP_UA,
  CHROME_UA,
  FIREFOX_UA,
  IPHONE_SAFARI_UA,
  createBeforeInstallPromptEvent,
  seedVisits,
  stubMatchMedia,
  stubNavigator,
  stubReferrer,
  type MatchMediaStub,
} from './install-prompt-test-utils'
import {
  initPwaInstallPrompt,
  resetPwaInstallPromptState,
  useInstallPrompt,
  type PwaInstallPromptOutcome,
} from './use-install-prompt'

let media: MatchMediaStub | null = null
let restores: Array<() => void> = []

function setupEnv(
  options: {
    ua?: string
    standalone?: boolean
    maxTouchPoints?: number
    displayMode?: string
    referrer?: string
  } = {}
) {
  const {
    ua = CHROME_UA,
    standalone = false,
    maxTouchPoints = 0,
    displayMode = 'browser',
    referrer = '',
  } = options
  media?.restore()
  media = stubMatchMedia((query) => query === `(display-mode: ${displayMode})`)
  restores.push(stubNavigator({ userAgent: ua, maxTouchPoints, standalone }))
  if (referrer) {
    restores.push(stubReferrer(referrer))
  }
}

function resetMediaStub() {
  media?.restore()
  media = null
}

beforeEach(() => {
  clearPwaInstallState()
  resetPwaInstallPromptState()
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  resetPwaInstallPromptState()
  clearPwaInstallState()
  window.localStorage.clear()
  for (const restore of restores.reverse()) {
    restore()
  }
  restores = []
  resetMediaStub()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('useInstallPrompt capture + eligibility (#1142)', () => {
  it('records one visit per document load and stays hidden on the first visit', () => {
    setupEnv({ ua: CHROME_UA })
    initPwaInstallPrompt()
    initPwaInstallPrompt()
    expect(window.localStorage.getItem(PWA_VISITS_STORAGE_KEY)).toBe('1')

    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'first-visit' })

    // A new document load (reset + init) is the 2nd visit.
    resetPwaInstallPromptState()
    initPwaInstallPrompt()
    expect(window.localStorage.getItem(PWA_VISITS_STORAGE_KEY)).toBe('2')
  })

  it('captures beforeinstallprompt, calls preventDefault, and prompts exactly once', async () => {
    setupEnv({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()

    const event = createBeforeInstallPromptEvent({ outcome: 'accepted' })
    act(() => {
      window.dispatchEvent(event)
    })
    expect(event.defaultPrevented).toBe(true)

    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.state).toEqual({ state: 'chromium' })
    expect(event.prompt).not.toHaveBeenCalled()

    let outcome: PwaInstallPromptOutcome | undefined
    await act(async () => {
      outcome = await result.current.install()
    })
    expect(outcome).toBe('accepted')
    expect(event.prompt).toHaveBeenCalledTimes(1)
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'installed' })

    let secondOutcome: PwaInstallPromptOutcome | undefined
    await act(async () => {
      secondOutcome = await result.current.install()
    })
    expect(secondOutcome).toBe('unavailable')
    expect(event.prompt).toHaveBeenCalledTimes(1)
  })

  it('records a dismissal when the native prompt is dismissed', async () => {
    setupEnv({ ua: CHROME_DESKTOP_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    const event = createBeforeInstallPromptEvent({ outcome: 'dismissed' })
    act(() => {
      window.dispatchEvent(event)
    })

    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.state).toEqual({ state: 'chromium' })

    let outcome: PwaInstallPromptOutcome | undefined
    await act(async () => {
      outcome = await result.current.install()
    })
    expect(outcome).toBe('dismissed')
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'dismissed' })
    const stored = parsePwaInstallDismissal(
      window.localStorage.getItem(PWA_INSTALL_DISMISSED_STORAGE_KEY)
    )
    expect(stored?.count).toBe(1)
    expect(typeof stored?.at).toBe('number')
  })

  it('handles a throwing prompt and missing event as unavailable', async () => {
    setupEnv({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()

    const { result } = renderHook(() => useInstallPrompt())
    let outcome: PwaInstallPromptOutcome | undefined
    await act(async () => {
      outcome = await result.current.install()
    })
    expect(outcome).toBe('unavailable')

    const throwing = createBeforeInstallPromptEvent({
      prompt: () => {
        throw new Error('prompt blocked')
      },
    })
    act(() => {
      window.dispatchEvent(throwing)
    })
    expect(result.current.state).toEqual({ state: 'chromium' })
    await act(async () => {
      outcome = await result.current.install()
    })
    expect(outcome).toBe('unavailable')
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'prompt-unavailable' })
  })

  it('hides after appinstalled even while the window stays in browser mode', () => {
    setupEnv({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.state).toEqual({ state: 'chromium' })

    act(() => {
      window.dispatchEvent(new Event('appinstalled'))
    })
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'installed' })
  })

  it('hides in standalone display-mode, navigator.standalone and TWA referrer', () => {
    setupEnv({ ua: CHROME_UA, displayMode: 'standalone' })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })
    const displayMode = renderHook(() => useInstallPrompt())
    expect(displayMode.result.current.state).toEqual({
      state: 'hidden',
      reason: 'standalone',
    })
    displayMode.unmount()

    cleanup()
    resetPwaInstallPromptState()
    setupEnv({ ua: CHROME_UA, standalone: true })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })
    const iosStandalone = renderHook(() => useInstallPrompt())
    expect(iosStandalone.result.current.state).toEqual({
      state: 'hidden',
      reason: 'standalone',
    })
    iosStandalone.unmount()

    cleanup()
    resetPwaInstallPromptState()
    media?.restore()
    media = null
    setupEnv({ ua: CHROME_UA, referrer: 'https://localhost/' })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })
    const twa = renderHook(() => useInstallPrompt())
    expect(twa.result.current.state).toEqual({ state: 'hidden', reason: 'standalone' })
  })

  it('shows iOS Safari from the second visit without beforeinstallprompt', () => {
    setupEnv({ ua: IPHONE_SAFARI_UA, standalone: false })
    seedVisits(1)
    initPwaInstallPrompt()
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.state).toEqual({ state: 'ios' })
    expect(window.localStorage.getItem(PWA_VISITS_STORAGE_KEY)).toBe('2')
  })

  it('hides on the first iOS visit and in iOS standalone mode', () => {
    setupEnv({ ua: IPHONE_SAFARI_UA })
    const first = renderHook(() => useInstallPrompt())
    expect(first.result.current.state).toEqual({ state: 'hidden', reason: 'first-visit' })
    first.unmount()

    cleanup()
    resetPwaInstallPromptState()
    media?.restore()
    media = null
    setupEnv({ ua: IPHONE_SAFARI_UA, standalone: true })
    seedVisits(1)
    initPwaInstallPrompt()
    const standalone = renderHook(() => useInstallPrompt())
    expect(standalone.result.current.state).toEqual({
      state: 'hidden',
      reason: 'standalone',
    })
  })

  it('hides unsupported browsers (Firefox) even with visits and a synthetic event', () => {
    setupEnv({ ua: FIREFOX_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'unsupported' })
  })

  it('reacts to another tab writing a permanent dismissal and to local-data clear', () => {
    setupEnv({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.state).toEqual({ state: 'chromium' })

    const permanent = JSON.stringify({ count: 2, at: Date.now() })
    act(() => {
      window.localStorage.setItem(PWA_INSTALL_DISMISSED_STORAGE_KEY, permanent)
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: PWA_INSTALL_DISMISSED_STORAGE_KEY,
          newValue: permanent,
        })
      )
    })
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'dismissed' })

    act(() => {
      clearPwaInstallState()
    })
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'first-visit' })
  })
})
