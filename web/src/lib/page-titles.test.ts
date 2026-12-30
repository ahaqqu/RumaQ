import { describe, expect, it } from 'vite-plus/test'
import { normalizeDetailTitleName, resolveStaticPageTitleKey } from './page-titles'

describe('page title helpers (#1134)', () => {
  it('normalizes loaded product/campaign names and rejects empty or UUID-like values', () => {
    expect(normalizeDetailTitleName('  Minyak\n Goreng   2L  ')).toBe('Minyak Goreng 2L')
    expect(normalizeDetailTitleName('Katalog Mingguan')).toBe('Katalog Mingguan')
    expect(normalizeDetailTitleName('')).toBeNull()
    expect(normalizeDetailTitleName('   ')).toBeNull()
    expect(normalizeDetailTitleName(null)).toBeNull()
    expect(normalizeDetailTitleName(undefined)).toBeNull()
    expect(normalizeDetailTitleName('01930000-0000-7000-8000-000000000401')).toBeNull()
  })

  it('maps static routes to locale keys and leaves detail routes to their pages', () => {
    expect(resolveStaticPageTitleKey('/')).toBe('pageTitles.home')
    expect(resolveStaticPageTitleKey('/promos')).toBe('pageTitles.promos')
    expect(resolveStaticPageTitleKey('/promos/')).toBe('pageTitles.promos')
    expect(resolveStaticPageTitleKey('/campaigns')).toBe('pageTitles.campaigns')
    expect(resolveStaticPageTitleKey('/pasar')).toBe('pageTitles.pasar')
    expect(resolveStaticPageTitleKey('/pasar/info')).toBe('pageTitles.pasarInfo')
    expect(resolveStaticPageTitleKey('/watchlist')).toBe('pageTitles.watchlist')
    expect(resolveStaticPageTitleKey('/shopping')).toBe('pageTitles.shopping')
    expect(resolveStaticPageTitleKey('/profile')).toBe('pageTitles.profile')
    expect(resolveStaticPageTitleKey('/privacy')).toBe('pageTitles.privacy')
    expect(resolveStaticPageTitleKey('/credits')).toBe('pageTitles.credits')
    expect(resolveStaticPageTitleKey('/household')).toBe('pageTitles.household')
    expect(resolveStaticPageTitleKey('/household/pantry')).toBe('pageTitles.pantry')
    expect(resolveStaticPageTitleKey('/admin')).toBe('pageTitles.admin')
    expect(resolveStaticPageTitleKey('/admin/review')).toBe('pageTitles.admin')
    expect(resolveStaticPageTitleKey('/zzzz')).toBe('pageTitles.notFound')
    expect(resolveStaticPageTitleKey('/promos/foo')).toBe('pageTitles.notFound')

    expect(resolveStaticPageTitleKey('/products/01930000-0000-7000-8000-000000002001')).toBeNull()
    expect(resolveStaticPageTitleKey('/campaigns/01930000-0000-7000-8000-000000000401')).toBeNull()
    expect(resolveStaticPageTitleKey('/pasar/cabai-merah-keriting')).toBeNull()
  })
})
