import { describe, expect, it } from 'vite-plus/test'
import { NAVIGATION_FALLBACK_DENYLIST, isNavigationFallbackDenied } from './navigation-fallback'

// Workbox's NavigationRoute matches the denylist regexes against
// `url.pathname + url.search`; `?lang` navigations bypass the precached
// Indonesian shell so the server serves the requested locale (QA-F1 / #1058).
describe('service worker navigation fallback denylist (#1058)', () => {
  it.each([
    '/?lang=en',
    '/promos?lang=en',
    '/privacy?lang=en',
    '/credits?lang=en',
    '/shopping?lang=en',
    '/watchlist?lang=en',
    '/profile?lang=en',
    '/products/01930000-0000-7000-8000-000000002001?lang=en',
    '/campaigns/01930000-0000-7000-8000-000000000401?lang=en',
    '/promos?lang=xx',
    '/promos?fixture=one&lang=en',
  ])('denies %s', (url) => {
    expect(isNavigationFallbackDenied(url)).toBe(true)
  })

  it.each([
    '/api/v1/meta',
    '/account/me',
    '/internal/status',
    '/.well-known/assetlinks.json',
    '/.well-known/acme-challenge/token',
    '/healthz',
    '/readyz',
    '/admin',
    '/admin/review',
    '/household',
    '/household/members',
  ])('keeps denying private or non-page path %s', (url) => {
    expect(isNavigationFallbackDenied(url)).toBe(true)
  })

  it.each([
    '/',
    '/promos',
    '/privacy',
    '/shopping',
    '/credits',
    '/products/01930000-0000-7000-8000-000000002001',
    '/?fixture=one',
    '/promos?q=lang%3Den',
    '/promos?q=lang',
  ])('allows precached navigation %s', (url) => {
    expect(isNavigationFallbackDenied(url)).toBe(false)
  })

  it('pins the ?lang pattern in the shared Workbox denylist', () => {
    expect(NAVIGATION_FALLBACK_DENYLIST.some((pattern) => pattern.source === '[?&]lang=')).toBe(
      true
    )
  })
})
