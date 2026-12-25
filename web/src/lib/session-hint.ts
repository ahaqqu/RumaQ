export const SESSION_SIGNED_IN_HINT_KEY = 'rumaq:v2:signed-in-hint'
export const SESSION_SIGNED_IN_HINT_EVENT = 'rumaq:signed-in-hint-changed'
export const SESSION_HINT_COOKIE_NAME = 'rumaq_session_hint'

function hasSessionHintCookie(): boolean {
  if (typeof document === 'undefined' || !document.cookie) {
    return false
  }
  return document.cookie.split(';').some((part) => part.trim() === `${SESSION_HINT_COOKIE_NAME}=1`)
}

/**
 * Returns true when either the non-secret server-planted session-presence cookie
 * (`rumaq_session_hint=1`) or the client sign-in click marker in sessionStorage is set.
 * Always returns false during SSR so hydration matches cleanly.
 */
export function hasSignedInHint(): boolean {
  if (typeof window === 'undefined') {
    return false
  }
  if (hasSessionHintCookie()) {
    return true
  }
  try {
    return window.sessionStorage.getItem(SESSION_SIGNED_IN_HINT_KEY) === '1'
  } catch {
    return false
  }
}

export function setSignedInHint(): void {
  if (typeof window === 'undefined') {
    return
  }
  try {
    window.sessionStorage.setItem(SESSION_SIGNED_IN_HINT_KEY, '1')
  } catch {
    // Ignore sessionStorage restrictions in private browsing.
  }
  window.dispatchEvent(new CustomEvent(SESSION_SIGNED_IN_HINT_EVENT))
}

export function clearSignedInHint(): void {
  if (typeof window === 'undefined') {
    return
  }
  if (typeof document !== 'undefined') {
    // Expire defensively with and without Secure so both HTTP dev and HTTPS prod clear cleanly.
    document.cookie = `${SESSION_HINT_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`
    document.cookie = `${SESSION_HINT_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax; Secure`
  }
  try {
    window.sessionStorage.removeItem(SESSION_SIGNED_IN_HINT_KEY)
  } catch {
    // Ignore sessionStorage restrictions in private browsing.
  }
  window.dispatchEvent(new CustomEvent(SESSION_SIGNED_IN_HINT_EVENT))
}

export function subscribeSignedInHint(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {}
  }
  window.addEventListener(SESSION_SIGNED_IN_HINT_EVENT, onStoreChange)
  return () => {
    window.removeEventListener(SESSION_SIGNED_IN_HINT_EVENT, onStoreChange)
  }
}
