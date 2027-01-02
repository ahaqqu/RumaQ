import { CARD_MODE_STORAGE_KEY, clearCardMode } from './card-mode'
import { FULLSCREEN_COACH_STORAGE_KEY, clearFullscreenCoach } from './coach-marks'
import { PUBLIC_SNAPSHOT_STORAGE_KEY, clearPublicSnapshot } from './pwa/public-snapshot'
import { GUEST_STORE_KEY } from './guest-contract'
import { clearGuestStore } from './guest-store'
import { LAST_PROMO_SEARCH_STORAGE_KEY, clearLastPromoSearch } from './last-promo-search'
import { LAST_CATALOG_TAB_STORAGE_KEY, clearLastCatalogTabRoute } from './last-catalog-tab'
import { LAST_PERSONAL_TAB_STORAGE_KEY, clearLastPersonalTabRoute } from './last-personal-tab'
import { MEMBER_PREFERENCE_STORAGE_KEY, clearMemberPreference } from './member-preference'
import { PASAR_AREA_STORAGE_KEY, clearPasarArea } from './pasar-area'
import {
  PWA_INSTALL_DISMISSED_STORAGE_KEY,
  PWA_VISITS_STORAGE_KEY,
  clearPwaInstallState,
} from './pwa-install'

/**
 * Legacy key written before #1243 removed remembered Promo detail routes.
 * No longer read or written; removed so stale devices do not keep it.
 */
export const LEGACY_LAST_PROMO_ROUTE_STORAGE_KEY = 'rumaq:last-promo-route'

/**
 * Every `localStorage` key RumaQ owns on the device. "Clear local device data"
 * removes exactly these keys, never `localStorage.clear()`, so unrelated or
 * third-party keys survive.
 */
export const LOCAL_DEVICE_STORAGE_KEYS = [
  GUEST_STORE_KEY,
  LAST_PROMO_SEARCH_STORAGE_KEY,
  LAST_PERSONAL_TAB_STORAGE_KEY,
  LAST_CATALOG_TAB_STORAGE_KEY,
  PASAR_AREA_STORAGE_KEY,
  CARD_MODE_STORAGE_KEY,
  MEMBER_PREFERENCE_STORAGE_KEY,
  FULLSCREEN_COACH_STORAGE_KEY,
  PWA_VISITS_STORAGE_KEY,
  PWA_INSTALL_DISMISSED_STORAGE_KEY,
  PUBLIC_SNAPSHOT_STORAGE_KEY,
  LEGACY_LAST_PROMO_ROUTE_STORAGE_KEY,
] as const

/**
 * Removes every RumaQ-owned localStorage key and resets in-memory preference
 * state so mounted subscribers update without a reload. SSR-safe; storage
 * failures are tolerated per key. Never calls `localStorage.clear()`.
 */
export function clearLocalDeviceData(): void {
  if (typeof window === 'undefined') {
    return
  }
  clearGuestStore()
  clearLastPromoSearch()
  clearLastPersonalTabRoute()
  clearLastCatalogTabRoute()
  clearPasarArea()
  clearCardMode()
  clearMemberPreference()
  clearFullscreenCoach()
  clearPwaInstallState()
  clearPublicSnapshot()
  // The allowlist is the single source of truth: also remove every registered
  // key best-effort, so a newly registered key can never keep stale storage.
  for (const key of LOCAL_DEVICE_STORAGE_KEYS) {
    try {
      window.localStorage.removeItem(key)
    } catch {
      // Best-effort stale-key cleanup when storage is unavailable.
    }
  }
}
