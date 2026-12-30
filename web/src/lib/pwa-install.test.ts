import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  PWA_INSTALL_COOLOFF_MS,
  PWA_INSTALL_DISMISSED_STORAGE_KEY,
  PWA_INSTALL_PERMANENT_DISMISS_COUNT,
  PWA_INSTALL_MIN_VISITS,
  PWA_VISITS_STORAGE_KEY,
  clearPwaInstallState,
  detectPwaInstallPlatform,
  getPwaInstallStorageSnapshot,
  isPwaInstallDismissed,
  isStandaloneDisplayMode,
  isTwaReferrer,
  parsePwaInstallDismissal,
  parsePwaVisitCount,
  recordPwaInstallDismissal,
  recordPwaVisit,
  resolveInstallState,
  type PwaInstallDismissal,
} from './pwa-install'

const CHROME_ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
const CHROME_DESKTOP_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const EDGE_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
const SAMSUNG_UA =
  'Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36'
const SAFARI_IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const SAFARI_IPAD_DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
const SAFARI_MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
const IOS_CHROME_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1'
const FIREFOX_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0'
const ANDROID_WEBVIEW_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36'
const FACEBOOK_IN_APP_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0.0.0;FBBV/1] Safari/604.1'

const NOW = Date.UTC(2026, 11, 30, 10, 0, 0)

function dismissals(count: number, at: number): PwaInstallDismissal {
  return { count, at }
}

afterEach(() => {
  vi.unstubAllGlobals()
  clearPwaInstallState()
  window.localStorage.clear()
  vi.restoreAllMocks()
})

describe('PWA install platform + standalone detection (#1142)', () => {
  it('classifies Chromium browsers and iOS Safari, hiding unsupported ones', () => {
    expect(detectPwaInstallPlatform(CHROME_ANDROID_UA)).toBe('chromium')
    expect(detectPwaInstallPlatform(CHROME_DESKTOP_UA)).toBe('chromium')
    expect(detectPwaInstallPlatform(EDGE_UA)).toBe('chromium')
    expect(detectPwaInstallPlatform(SAMSUNG_UA)).toBe('chromium')
    expect(detectPwaInstallPlatform(SAFARI_IPHONE_UA)).toBe('ios')
    // iPadOS reports a Macintosh UA; only the touch-point signal makes it iOS.
    expect(detectPwaInstallPlatform(SAFARI_IPAD_DESKTOP_UA, 0)).toBe('unsupported')
    expect(detectPwaInstallPlatform(SAFARI_IPAD_DESKTOP_UA, 5)).toBe('ios')
    expect(detectPwaInstallPlatform(SAFARI_MAC_UA)).toBe('unsupported')
    expect(detectPwaInstallPlatform(IOS_CHROME_UA)).toBe('unsupported')
    expect(detectPwaInstallPlatform(FIREFOX_UA)).toBe('unsupported')
    expect(detectPwaInstallPlatform(ANDROID_WEBVIEW_UA)).toBe('unsupported')
    expect(detectPwaInstallPlatform(FACEBOOK_IN_APP_UA)).toBe('unsupported')
    expect(detectPwaInstallPlatform('')).toBe('unsupported')
  })

  it('treats standalone/fullscreen/minimal-ui display modes as installed', () => {
    expect(isStandaloneDisplayMode('standalone')).toBe(true)
    expect(isStandaloneDisplayMode('fullscreen')).toBe(true)
    expect(isStandaloneDisplayMode('minimal-ui')).toBe(true)
    expect(isStandaloneDisplayMode('window-controls-overlay')).toBe(true)
    expect(isStandaloneDisplayMode('browser')).toBe(false)
    expect(isStandaloneDisplayMode(null)).toBe(false)
  })

  it('spots the Play-Store Trusted Web Activity referrer', () => {
    expect(isTwaReferrer('androidapp://com.rumaq.app/')).toBe(true)
    expect(isTwaReferrer('android-app://com.rumaq.app')).toBe(true)
    expect(isTwaReferrer('https://localhost/')).toBe(true)
    expect(isTwaReferrer('https://localhost:443/')).toBe(true)
    expect(isTwaReferrer('https://rumaq.example/')).toBe(false)
    expect(isTwaReferrer('not a url')).toBe(false)
    expect(isTwaReferrer('')).toBe(false)
  })
})

describe('resolveInstallState state machine (#1142)', () => {
  const chromiumEligible = {
    ua: CHROME_ANDROID_UA,
    visits: PWA_INSTALL_MIN_VISITS,
    deferred: true,
    now: NOW,
  }

  it('shows the Chromium card only when eligible with a stored prompt event', () => {
    expect(resolveInstallState(chromiumEligible)).toEqual({ state: 'chromium' })
    expect(resolveInstallState({ ...chromiumEligible, visits: 1 })).toEqual({
      state: 'hidden',
      reason: 'first-visit',
    })
    expect(resolveInstallState({ ...chromiumEligible, visits: 0 })).toEqual({
      state: 'hidden',
      reason: 'first-visit',
    })
    expect(resolveInstallState({ ...chromiumEligible, deferred: false })).toEqual({
      state: 'hidden',
      reason: 'prompt-unavailable',
    })
  })

  it('hides in standalone display modes, iOS standalone, TWA shells and after install', () => {
    for (const displayMode of ['standalone', 'fullscreen', 'minimal-ui']) {
      expect(resolveInstallState({ ...chromiumEligible, displayMode })).toEqual({
        state: 'hidden',
        reason: 'standalone',
      })
    }
    expect(resolveInstallState({ ...chromiumEligible, standalone: true })).toEqual({
      state: 'hidden',
      reason: 'standalone',
    })
    expect(
      resolveInstallState({ ...chromiumEligible, referrer: 'androidapp://com.rumaq.app' })
    ).toEqual({
      state: 'hidden',
      reason: 'standalone',
    })
    expect(resolveInstallState({ ...chromiumEligible, referrer: 'https://localhost/' })).toEqual({
      state: 'hidden',
      reason: 'standalone',
    })
    expect(resolveInstallState({ ...chromiumEligible, installed: true })).toEqual({
      state: 'hidden',
      reason: 'installed',
    })
  })

  it('hides unsupported browsers even when visits and a synthetic event exist', () => {
    expect(
      resolveInstallState({
        ua: FIREFOX_UA,
        visits: 5,
        deferred: true,
        now: NOW,
      })
    ).toEqual({ state: 'hidden', reason: 'unsupported' })
    expect(
      resolveInstallState({
        ua: SAFARI_MAC_UA,
        visits: 5,
        deferred: true,
        now: NOW,
      })
    ).toEqual({ state: 'hidden', reason: 'unsupported' })
  })

  it('shows the iOS instructions from the 2nd visit without a prompt event', () => {
    const ios = { ua: SAFARI_IPHONE_UA, now: NOW }
    expect(resolveInstallState({ ...ios, visits: 1 })).toEqual({
      state: 'hidden',
      reason: 'first-visit',
    })
    expect(resolveInstallState({ ...ios, visits: 2 })).toEqual({ state: 'ios' })
    expect(
      resolveInstallState({ ...ios, visits: 2, maxTouchPoints: 5, ua: SAFARI_IPAD_DESKTOP_UA })
    ).toEqual({ state: 'ios' })
    expect(resolveInstallState({ ...ios, visits: 2, standalone: true })).toEqual({
      state: 'hidden',
      reason: 'standalone',
    })
    expect(resolveInstallState({ ua: IOS_CHROME_UA, visits: 2, now: NOW })).toEqual({
      state: 'hidden',
      reason: 'unsupported',
    })
  })

  it('hides permanently after the first dismissal regardless of elapsed time', () => {
    const firstRecent = dismissals(1, NOW - PWA_INSTALL_COOLOFF_MS + 1)
    expect(resolveInstallState({ ...chromiumEligible, dismissal: firstRecent })).toEqual({
      state: 'hidden',
      reason: 'dismissed',
    })

    // The old cool-off window no longer revives the hint: count 1 is permanent.
    const firstExpired = dismissals(1, NOW - PWA_INSTALL_COOLOFF_MS)
    expect(resolveInstallState({ ...chromiumEligible, dismissal: firstExpired })).toEqual({
      state: 'hidden',
      reason: 'dismissed',
    })

    const firstAncient = dismissals(1, NOW - PWA_INSTALL_COOLOFF_MS * 10)
    expect(resolveInstallState({ ...chromiumEligible, dismissal: firstAncient })).toEqual({
      state: 'hidden',
      reason: 'dismissed',
    })
    expect(
      resolveInstallState({
        ua: SAFARI_IPHONE_UA,
        visits: 2,
        now: NOW,
        dismissal: firstAncient,
      })
    ).toEqual({ state: 'hidden', reason: 'dismissed' })
  })

  it('treats any dismissal record as permanent, including a future timestamp', () => {
    expect(isPwaInstallDismissed(dismissals(1, NOW + 60_000), NOW)).toBe(true)
    expect(isPwaInstallDismissed(dismissals(1, NOW - PWA_INSTALL_COOLOFF_MS), NOW)).toBe(true)
    expect(
      resolveInstallState({ ...chromiumEligible, dismissal: dismissals(1, NOW + 60_000) })
    ).toEqual({ state: 'hidden', reason: 'dismissed' })
    expect(isPwaInstallDismissed(null, NOW)).toBe(false)
    expect(isPwaInstallDismissed(dismissals(0, NOW), NOW)).toBe(false)
  })
})

describe('PWA install storage parsing + helpers (#1142)', () => {
  it('parses visit counts and dismissal records defensively with the count capped at 1', () => {
    expect(parsePwaVisitCount('0')).toBe(0)
    expect(parsePwaVisitCount('3')).toBe(3)
    expect(parsePwaVisitCount('2.9')).toBe(2)
    expect(parsePwaVisitCount('-1')).toBe(0)
    expect(parsePwaVisitCount('abc')).toBe(0)
    expect(parsePwaVisitCount(null)).toBe(0)

    expect(parsePwaInstallDismissal(JSON.stringify({ count: 1, at: NOW }))).toEqual({
      count: 1,
      at: NOW,
    })
    // Tolerates an ISO timestamp when reading older/imported records.
    expect(
      parsePwaInstallDismissal(JSON.stringify({ count: 1, at: new Date(NOW).toISOString() }))
    ).toEqual({ count: 1, at: NOW })
    expect(parsePwaInstallDismissal(JSON.stringify({ count: 5, at: NOW }))).toEqual({
      count: 1,
      at: NOW,
    })
    expect(parsePwaInstallDismissal(JSON.stringify({ count: 0, at: NOW }))).toBeNull()
    expect(parsePwaInstallDismissal(JSON.stringify({ count: 1 }))).toBeNull()
    expect(parsePwaInstallDismissal(JSON.stringify({ count: 1, at: -1 }))).toBeNull()
    expect(parsePwaInstallDismissal('not-json')).toBeNull()
    expect(parsePwaInstallDismissal('[]')).toBeNull()
    expect(parsePwaInstallDismissal(null)).toBeNull()
  })

  it('records visits once per call and keeps the snapshot reference stable', () => {
    const empty = getPwaInstallStorageSnapshot()
    expect(empty).toEqual({ visits: 0, dismissal: null })
    expect(getPwaInstallStorageSnapshot()).toBe(empty)

    expect(recordPwaVisit()).toBe(1)
    expect(window.localStorage.getItem(PWA_VISITS_STORAGE_KEY)).toBe('1')
    const first = getPwaInstallStorageSnapshot()
    expect(first).toEqual({ visits: 1, dismissal: null })
    expect(getPwaInstallStorageSnapshot()).toBe(first)

    expect(recordPwaVisit()).toBe(2)
    expect(getPwaInstallStorageSnapshot().visits).toBe(2)
  })

  it('records the first dismissal as permanent count 1 and caps repeat dismissals at 1', () => {
    expect(PWA_INSTALL_PERMANENT_DISMISS_COUNT).toBe(1)
    const first = recordPwaInstallDismissal(NOW)
    expect(first).toEqual({ count: 1, at: NOW })
    expect(
      JSON.parse(window.localStorage.getItem(PWA_INSTALL_DISMISSED_STORAGE_KEY) ?? '')
    ).toEqual({ count: 1, at: NOW })
    // Storage round-trips the permanent record unchanged.
    expect(
      parsePwaInstallDismissal(window.localStorage.getItem(PWA_INSTALL_DISMISSED_STORAGE_KEY))
    ).toEqual({ count: 1, at: NOW })
    const second = recordPwaInstallDismissal(NOW + 1000)
    expect(second).toEqual({ count: 1, at: NOW + 1000 })
    expect(getPwaInstallStorageSnapshot().dismissal).toEqual({ count: 1, at: NOW + 1000 })
  })

  it('clears both keys and resets in-memory fallbacks', () => {
    recordPwaVisit()
    recordPwaInstallDismissal(NOW)
    clearPwaInstallState()
    expect(window.localStorage.getItem(PWA_VISITS_STORAGE_KEY)).toBeNull()
    expect(window.localStorage.getItem(PWA_INSTALL_DISMISSED_STORAGE_KEY)).toBeNull()
    expect(getPwaInstallStorageSnapshot()).toEqual({ visits: 0, dismissal: null })
  })

  it('keeps an in-memory fallback when localStorage writes throw', () => {
    window.localStorage.setItem(PWA_VISITS_STORAGE_KEY, '2')
    window.localStorage.setItem(
      PWA_INSTALL_DISMISSED_STORAGE_KEY,
      JSON.stringify({ count: 1, at: NOW - PWA_INSTALL_COOLOFF_MS * 2 })
    )
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })

    expect(recordPwaVisit()).toBe(3)
    expect(getPwaInstallStorageSnapshot().visits).toBe(3)
    expect(window.localStorage.getItem(PWA_VISITS_STORAGE_KEY)).toBe('2')

    expect(recordPwaInstallDismissal(NOW)).toEqual({ count: 1, at: NOW })
    expect(getPwaInstallStorageSnapshot().dismissal).toEqual({ count: 1, at: NOW })

    clearPwaInstallState()
    // removeItem still works, so the stale stored values are gone after clear.
    expect(getPwaInstallStorageSnapshot()).toEqual({ visits: 0, dismissal: null })
  })

  it('tolerates blocked localStorage reads', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked')
    })
    expect(getPwaInstallStorageSnapshot()).toEqual({ visits: 0, dismissal: null })
    recordPwaVisit()
    expect(getPwaInstallStorageSnapshot().visits).toBe(1)
  })

  it('is a no-op without a window', () => {
    vi.stubGlobal('window', undefined)
    expect(getPwaInstallStorageSnapshot()).toEqual({ visits: 0, dismissal: null })
    expect(recordPwaVisit()).toBe(0)
    expect(recordPwaInstallDismissal(NOW)).toEqual({ count: 1, at: NOW })
    expect(() => clearPwaInstallState()).not.toThrow()
  })
})
