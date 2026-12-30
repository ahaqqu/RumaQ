import { useSyncExternalStore } from 'react'

/**
 * Device-local PWA install-hint preferences (#1142).
 *
 * `rumaq:pwa:visits` is an integer visit counter incremented once per document
 * load; `rumaq:pwa:install-dismissed` stores `{ count, at }` where `at` is the
 * epoch-milliseconds timestamp of the latest dismissal. Closing the hint is
 * permanent on the first dismissal (owner refinement 2026-12-30: a shopper who
 * declines should never be re-asked); the count shape stays for storage
 * compatibility. Both keys are registered in `LOCAL_DEVICE_STORAGE_KEYS` so
 * Clear local device data removes them.
 */
export const PWA_VISITS_STORAGE_KEY = 'rumaq:pwa:visits'
export const PWA_INSTALL_DISMISSED_STORAGE_KEY = 'rumaq:pwa:install-dismissed'
export const PWA_INSTALL_MIN_VISITS = 2
export const PWA_INSTALL_COOLOFF_DAYS = 30
export const PWA_INSTALL_COOLOFF_MS = PWA_INSTALL_COOLOFF_DAYS * 24 * 60 * 60 * 1000
export const PWA_INSTALL_PERMANENT_DISMISS_COUNT = 1
const MAX_PWA_VISITS = 1_000_000

export interface PwaInstallDismissal {
  /** Dismissals recorded so far; 1 already hides the hint permanently. */
  count: number
  /** Epoch milliseconds of the latest dismissal. */
  at: number
}

export interface PwaInstallStorageSnapshot {
  visits: number
  dismissal: PwaInstallDismissal | null
}

export type PwaInstallHiddenReason =
  | 'standalone'
  | 'installed'
  | 'unsupported'
  | 'first-visit'
  | 'dismissed'
  | 'prompt-unavailable'

export type PwaInstallState =
  | { state: 'hidden'; reason: PwaInstallHiddenReason }
  | { state: 'chromium' }
  | { state: 'ios' }

export interface ResolveInstallStateInput {
  /** Current display-mode, e.g. `standalone`, `fullscreen`, `minimal-ui`, `browser`. */
  displayMode?: string | null
  /** Non-standard iOS `navigator.standalone` flag. */
  standalone?: boolean | null
  /** `document.referrer`, used to spot the Play-Store Trusted Web Activity shell. */
  referrer?: string | null
  /** `navigator.userAgent`. */
  ua?: string | null
  /** Stored visit count. */
  visits?: number | null
  /** Stored dismissal record (`{count, at}`). */
  dismissal?: PwaInstallDismissal | null
  /** Whether a captured Chromium `beforeinstallprompt` event is available. */
  deferred?: boolean | null
  /** Set after the `appinstalled` event fires in this document. */
  installed?: boolean | null
  /** Clock override for deterministic cool-off checks. */
  now?: number
  /** `navigator.maxTouchPoints`, used to detect iPadOS desktop-mode Safari. */
  maxTouchPoints?: number | null
}

const STANDALONE_DISPLAY_MODES = new Set([
  'standalone',
  'fullscreen',
  'minimal-ui',
  'window-controls-overlay',
])

const IOS_DEVICE_UA = /iPhone|iPad|iPod/i
const MACINTOSH_UA = /Macintosh/i
const SAFARI_TOKEN = /Safari\//i
const IOS_NON_SAFARI_UA =
  /CriOS|FxiOS|EdgiOS|OPiOS|Chrome\/|Chromium\/|Firefox\/|Edg\/|OPR\/|DuckDuckGo|GSA\//i
const IN_APP_BROWSER_UA =
  /FBAN|FBAV|FB_IAB|Instagram|Line\/|MicroMessenger|Twitter|TikTok|BytedanceWebview|Snapchat|WhatsApp/i
const ANDROID_WEBVIEW_UA = /;\s*wv\)/i
const CHROMIUM_UA =
  /Chrome\/|Chromium\/|HeadlessChrome\/|Edg\/|EdgA\/|OPR\/|SamsungBrowser\/|Vivaldi\/|YaBrowser\//i

export type PwaInstallPlatform = 'ios' | 'chromium' | 'unsupported'

/**
 * Classifies the browser for install-hint eligibility: iOS Safari gets the
 * 2-step instructions sheet, Chromium (Chrome/Edge/Samsung Internet/Opera,
 * desktop or Android) uses the captured `beforeinstallprompt` event, and
 * everything else (desktop Safari/Firefox, in-app webviews) stays hidden.
 */
export function detectPwaInstallPlatform(
  ua: string | null | undefined,
  maxTouchPoints: number | null | undefined = 0
): PwaInstallPlatform {
  const value = (ua ?? '').trim()
  if (!value) {
    return 'unsupported'
  }
  if (IN_APP_BROWSER_UA.test(value) || ANDROID_WEBVIEW_UA.test(value)) {
    return 'unsupported'
  }
  const touchPoints = typeof maxTouchPoints === 'number' && maxTouchPoints > 0 ? maxTouchPoints : 0
  const isIosDevice = IOS_DEVICE_UA.test(value) || (MACINTOSH_UA.test(value) && touchPoints > 1)
  if (isIosDevice) {
    if (IOS_NON_SAFARI_UA.test(value) || !SAFARI_TOKEN.test(value)) {
      return 'unsupported'
    }
    return 'ios'
  }
  if (CHROMIUM_UA.test(value)) {
    return 'chromium'
  }
  return 'unsupported'
}

export function isStandaloneDisplayMode(displayMode: string | null | undefined): boolean {
  if (!displayMode) {
    return false
  }
  return STANDALONE_DISPLAY_MODES.has(displayMode.trim().toLowerCase())
}

/**
 * The Play-Store app is a Trusted Web Activity (not a WebView); WebView/TWA
 * launches can surface an `androidapp://` / `android-app://` or
 * `https://localhost` referrer. The exact signal is verified on device QA.
 */
export function isTwaReferrer(referrer: string | null | undefined): boolean {
  if (!referrer) {
    return false
  }
  const normalized = referrer.trim().toLowerCase()
  if (normalized.startsWith('androidapp://') || normalized.startsWith('android-app://')) {
    return true
  }
  try {
    const url = new URL(normalized)
    return url.protocol === 'https:' && url.hostname === 'localhost'
  } catch {
    return false
  }
}

export function parsePwaVisitCount(raw: string | null | undefined): number {
  if (raw === null || raw === undefined) {
    return 0
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return 0
  }
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value < 0) {
    return 0
  }
  return Math.min(Math.floor(value), MAX_PWA_VISITS)
}

export function parsePwaInstallDismissal(
  raw: string | null | undefined
): PwaInstallDismissal | null {
  if (!raw) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const record = parsed as Record<string, unknown>
    const countRaw = record.count
    const count =
      typeof countRaw === 'number'
        ? countRaw
        : typeof countRaw === 'string'
          ? Number(countRaw)
          : NaN
    if (!Number.isFinite(count) || count < 1) {
      return null
    }
    let at: number
    if (typeof record.at === 'number') {
      at = record.at
    } else if (typeof record.at === 'string') {
      at = Date.parse(record.at)
    } else {
      return null
    }
    if (!Number.isFinite(at) || at < 0) {
      return null
    }
    return {
      count: Math.min(Math.floor(count), PWA_INSTALL_PERMANENT_DISMISS_COUNT),
      at,
    }
  } catch {
    return null
  }
}

export function isPwaInstallDismissed(
  dismissal: PwaInstallDismissal | null | undefined,
  now: number = Date.now()
): boolean {
  if (!dismissal || dismissal.count < 1) {
    return false
  }
  if (dismissal.count >= PWA_INSTALL_PERMANENT_DISMISS_COUNT) {
    return true
  }
  return now - dismissal.at < PWA_INSTALL_COOLOFF_MS
}

/**
 * Pure install-hint state machine (#1142): standalone/TWA first, then install
 * status, platform support, the 2nd-visit threshold, dismissal cool-off, and
 * finally the per-platform affordance (Chromium needs a stored
 * `beforeinstallprompt` event; iOS Safari shows the instructions sheet).
 */
export function resolveInstallState({
  displayMode,
  standalone,
  referrer,
  ua,
  visits = 0,
  dismissal = null,
  deferred = false,
  installed = false,
  now = Date.now(),
  maxTouchPoints = 0,
}: ResolveInstallStateInput): PwaInstallState {
  if (standalone === true || isStandaloneDisplayMode(displayMode) || isTwaReferrer(referrer)) {
    return { state: 'hidden', reason: 'standalone' }
  }
  if (installed) {
    return { state: 'hidden', reason: 'installed' }
  }
  const platform = detectPwaInstallPlatform(ua, maxTouchPoints)
  if (platform === 'unsupported') {
    return { state: 'hidden', reason: 'unsupported' }
  }
  const visitCount =
    typeof visits === 'number' && Number.isFinite(visits) ? Math.max(0, Math.floor(visits)) : 0
  if (visitCount < PWA_INSTALL_MIN_VISITS) {
    return { state: 'hidden', reason: 'first-visit' }
  }
  if (isPwaInstallDismissed(dismissal, now)) {
    return { state: 'hidden', reason: 'dismissed' }
  }
  if (platform === 'ios') {
    return { state: 'ios' }
  }
  if (!deferred) {
    return { state: 'hidden', reason: 'prompt-unavailable' }
  }
  return { state: 'chromium' }
}

const SSR_STORAGE_SNAPSHOT: PwaInstallStorageSnapshot = { visits: 0, dismissal: null }
const listeners = new Set<() => void>()
/** In-memory fallbacks keep reads/writes consistent when localStorage is unavailable. */
let visitsOverride: number | null = null
let dismissalOverride: PwaInstallDismissal | null = null
let hasDismissalOverride = false
let cachedKey: string | null = null
let cachedSnapshot: PwaInstallStorageSnapshot = SSR_STORAGE_SNAPSHOT
let stopStorageListener: (() => void) | null = null

function readStoredValue(key: string): string | null {
  if (typeof window === 'undefined') {
    return null
  }
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function computeSnapshotKey(): string {
  if (typeof window === 'undefined') {
    return 'ssr'
  }
  const visitsPart =
    visitsOverride !== null
      ? `m:${visitsOverride}`
      : `s:${readStoredValue(PWA_VISITS_STORAGE_KEY) ?? ''}`
  const dismissalPart = hasDismissalOverride
    ? `m:${JSON.stringify(dismissalOverride)}`
    : `s:${readStoredValue(PWA_INSTALL_DISMISSED_STORAGE_KEY) ?? ''}`
  return `${visitsPart}|${dismissalPart}`
}

function buildSnapshot(): PwaInstallStorageSnapshot {
  if (typeof window === 'undefined') {
    return SSR_STORAGE_SNAPSHOT
  }
  const visits =
    visitsOverride !== null
      ? visitsOverride
      : parsePwaVisitCount(readStoredValue(PWA_VISITS_STORAGE_KEY))
  const dismissal = hasDismissalOverride
    ? dismissalOverride
    : parsePwaInstallDismissal(readStoredValue(PWA_INSTALL_DISMISSED_STORAGE_KEY))
  return { visits, dismissal }
}

/** Stable snapshot for `useSyncExternalStore`; only re-parses when stored values change. */
export function getPwaInstallStorageSnapshot(): PwaInstallStorageSnapshot {
  if (typeof window === 'undefined') {
    return SSR_STORAGE_SNAPSHOT
  }
  const key = computeSnapshotKey()
  if (key === cachedKey) {
    return cachedSnapshot
  }
  cachedKey = key
  cachedSnapshot = buildSnapshot()
  return cachedSnapshot
}

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

function onStorage(event: StorageEvent): void {
  if (
    event.key !== PWA_VISITS_STORAGE_KEY &&
    event.key !== PWA_INSTALL_DISMISSED_STORAGE_KEY &&
    event.key !== null
  ) {
    return
  }
  // Another tab wrote or cleared the keys; storage is authoritative again.
  visitsOverride = null
  hasDismissalOverride = false
  dismissalOverride = null
  emit()
}

function subscribe(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  listeners.add(listener)
  if (!stopStorageListener) {
    window.addEventListener('storage', onStorage)
    stopStorageListener = () => window.removeEventListener('storage', onStorage)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && stopStorageListener) {
      stopStorageListener()
      stopStorageListener = null
    }
  }
}

/** Increment the visit counter once per document load (client effect). */
export function recordPwaVisit(): number {
  if (typeof window === 'undefined') {
    return 0
  }
  const current = getPwaInstallStorageSnapshot().visits
  const next = Math.min(current + 1, MAX_PWA_VISITS)
  visitsOverride = null
  let wrote = false
  try {
    window.localStorage.setItem(PWA_VISITS_STORAGE_KEY, String(next))
    wrote = true
  } catch {
    // Storage can be unavailable (private mode); keep the in-memory visit.
  }
  if (!wrote || readStoredValue(PWA_VISITS_STORAGE_KEY) !== String(next)) {
    visitsOverride = next
  }
  emit()
  return next
}

/**
 * Record a dismissal: writes `{count: 1, at}` which hides the hint
 * permanently (owner refinement 2026-12-30; the count shape stays for storage
 * compatibility).
 */
export function recordPwaInstallDismissal(now: number = Date.now()): PwaInstallDismissal {
  const current = getPwaInstallStorageSnapshot().dismissal
  const next: PwaInstallDismissal = {
    count: Math.min((current?.count ?? 0) + 1, PWA_INSTALL_PERMANENT_DISMISS_COUNT),
    at: now,
  }
  if (typeof window === 'undefined') {
    return next
  }
  hasDismissalOverride = false
  let wrote = false
  try {
    window.localStorage.setItem(PWA_INSTALL_DISMISSED_STORAGE_KEY, JSON.stringify(next))
    wrote = true
  } catch {
    // Storage can be unavailable (private mode); keep the in-memory dismissal.
  }
  if (!wrote || readStoredValue(PWA_INSTALL_DISMISSED_STORAGE_KEY) !== JSON.stringify(next)) {
    hasDismissalOverride = true
    dismissalOverride = next
  }
  emit()
  return next
}

/** Clears both PWA install keys and resets in-memory fallbacks without a reload. */
export function clearPwaInstallState(): void {
  visitsOverride = null
  hasDismissalOverride = false
  dismissalOverride = null
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(PWA_VISITS_STORAGE_KEY)
    } catch {
      // Best-effort removal when storage is unavailable.
    }
    try {
      window.localStorage.removeItem(PWA_INSTALL_DISMISSED_STORAGE_KEY)
    } catch {
      // Best-effort removal when storage is unavailable.
    }
  }
  emit()
}

export function usePwaInstallStorage(): PwaInstallStorageSnapshot {
  return useSyncExternalStore(subscribe, getPwaInstallStorageSnapshot, () => SSR_STORAGE_SNAPSHOT)
}
