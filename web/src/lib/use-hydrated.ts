import { useSyncExternalStore } from 'react'

const subscribeNoop = () => () => {}
const getClientSnapshot = () => true
const getServerSnapshot = () => false

/**
 * Returns `false` during SSR and the hydration render, then `true` after
 * hydration. Components whose markup depends on client-only state such as
 * `window.location.search` can gate that state so the first client render
 * matches the server HTML and React #418 never fires on direct query-string
 * loads (#1162). Client-only renders (unit tests) see `true` immediately.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribeNoop, getClientSnapshot, getServerSnapshot)
}
