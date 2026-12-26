import { describe, expect, it } from 'vite-plus/test'
import id from './locales/id.json'
import en from './locales/en.json'

function flatten(value: unknown, prefix = ''): [string, string][] {
  if (typeof value === 'string') {
    return [[prefix, value]]
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) =>
      flatten(child, prefix ? `${prefix}.${key}` : key)
    )
  }
  return []
}

const idStrings = flatten(id)

describe('glossary guard', () => {
  it('uses Login instead of Masuk for authentication copy', () => {
    expect(idStrings.filter(([, text]) => /\bMasuk\b/.test(text))).toEqual([])
    expect(id.auth.signInCta).toBe('Login dengan AutQ')
    expect(id.profile.signOut).toBe('Logout')
    expect(en.auth.signInCta).toBe('Log in with AutQ')
    expect(en.profile.signOut).toBe('Log out')
  })

  it('uses produk in catalog contexts', () => {
    expect(id.nav.searchPlaceholder).toContain('produk')
    expect(id.campaigns.itemCount).toContain('produk')
    expect(id.campaigns.tabItems).toMatch(/\bproduk\b/i)
    expect(en.campaigns.tabItems).toMatch(/\bproducts?\b/i)
    expect(id.watchlist.productsCount_other).toContain('produk')
    expect(en.watchlist.productsCount_one).toContain('product')
    expect(en.watchlist.productsCount_other).toContain('products')
    expect(id.truth.onlyVerifiedShown).toContain('produk')
    expect(en.nav.searchPlaceholder).toContain('product')
  })

  it('keeps barang for shopping-list entries', () => {
    expect(id.shopping.customPlaceholder).toContain('barang')
    const idItems = idStrings.filter(
      ([key, text]) => !key.startsWith('shopping.') && /\bitem\b/i.test(text)
    )
    expect(idItems).toEqual([])
  })
})
