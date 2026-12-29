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
  createInstallPromptTestEnv,
  seedVisits,
} from './install-prompt-test-utils'
import {
  initPwaInstallPrompt,
  resetPwaInstallPromptState,
  useInstallPrompt,
  type PwaInstallPromptOutcome,
} from './use-install-prompt'

const env = createInstallPromptTestEnv()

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
  env.teardown()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('useInstallPrompt capture + eligibility (#1142)', () => {
  it('records one visit per document load and stays hidden on the first visit', () => {
    env.setup({ ua: CHROME_UA })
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
    env.setup({ ua: CHROME_UA })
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
    env.setup({ ua: CHROME_DESKTOP_UA })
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

  it('handles a missing event and a synchronous prompt failure as retryable unavailable', async () => {
    env.setup({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()

    const { result } = renderHook(() => useInstallPrompt())
    let outcome: PwaInstallPromptOutcome | undefined
    await act(async () => {
      outcome = await result.current.install()
    })
    expect(outcome).toBe('unavailable')
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'prompt-unavailable' })

    let failOnce = true
    const retryable = createBeforeInstallPromptEvent({
      outcome: 'accepted',
      prompt: () => {
        if (failOnce) {
          failOnce = false
          throw new Error('prompt blocked')
        }
      },
    })
    act(() => {
      window.dispatchEvent(retryable)
    })
    expect(result.current.state).toEqual({ state: 'chromium' })

    await act(async () => {
      outcome = await result.current.install()
    })
    expect(outcome).toBe('unavailable')
    expect(retryable.prompt).toHaveBeenCalledTimes(1)
    // A synchronous throw never consumed the event, so the card stays retryable.
    expect(result.current.state).toEqual({ state: 'chromium' })

    await act(async () => {
      outcome = await result.current.install()
    })
    expect(outcome).toBe('accepted')
    expect(retryable.prompt).toHaveBeenCalledTimes(2)
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'installed' })
  })

  it('consumes an invalidated prompt as unavailable without a dismissal record', async () => {
    env.setup({ ua: CHROME_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    const invalidated = createBeforeInstallPromptEvent({
      prompt: () => Promise.reject(new Error('InvalidStateError')),
    })
    act(() => {
      window.dispatchEvent(invalidated)
    })

    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.state).toEqual({ state: 'chromium' })

    let outcome: PwaInstallPromptOutcome | undefined
    await act(async () => {
      outcome = await result.current.install()
    })
    expect(outcome).toBe('unavailable')
    expect(invalidated.prompt).toHaveBeenCalledTimes(1)
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'prompt-unavailable' })
    expect(
      parsePwaInstallDismissal(window.localStorage.getItem(PWA_INSTALL_DISMISSED_STORAGE_KEY))
    ).toBeNull()

    await act(async () => {
      outcome = await result.current.install()
    })
    expect(outcome).toBe('unavailable')
    expect(invalidated.prompt).toHaveBeenCalledTimes(1)
  })

  it('hides after appinstalled even while the window stays in browser mode', () => {
    env.setup({ ua: CHROME_UA })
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
    env.setup({ ua: CHROME_UA, displayMode: 'standalone' })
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
    env.setup({ ua: CHROME_UA, standalone: true })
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
    env.resetMedia()
    env.setup({ ua: CHROME_UA, referrer: 'https://localhost/' })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })
    const twa = renderHook(() => useInstallPrompt())
    expect(twa.result.current.state).toEqual({ state: 'hidden', reason: 'standalone' })
  })

  it('shows iOS Safari from the second visit without beforeinstallprompt', () => {
    env.setup({ ua: IPHONE_SAFARI_UA, standalone: false })
    seedVisits(1)
    initPwaInstallPrompt()
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.state).toEqual({ state: 'ios' })
    expect(window.localStorage.getItem(PWA_VISITS_STORAGE_KEY)).toBe('2')
  })

  it('hides on the first iOS visit and in iOS standalone mode', () => {
    env.setup({ ua: IPHONE_SAFARI_UA })
    const first = renderHook(() => useInstallPrompt())
    expect(first.result.current.state).toEqual({ state: 'hidden', reason: 'first-visit' })
    first.unmount()

    cleanup()
    resetPwaInstallPromptState()
    env.resetMedia()
    env.setup({ ua: IPHONE_SAFARI_UA, standalone: true })
    seedVisits(1)
    initPwaInstallPrompt()
    const standalone = renderHook(() => useInstallPrompt())
    expect(standalone.result.current.state).toEqual({
      state: 'hidden',
      reason: 'standalone',
    })
  })

  it('hides unsupported browsers (Firefox) even with visits and a synthetic event', () => {
    env.setup({ ua: FIREFOX_UA })
    seedVisits(1)
    initPwaInstallPrompt()
    act(() => {
      window.dispatchEvent(createBeforeInstallPromptEvent())
    })
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.state).toEqual({ state: 'hidden', reason: 'unsupported' })
  })

  it('reacts to another tab writing a permanent dismissal and to local-data clear', () => {
    env.setup({ ua: CHROME_UA })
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
