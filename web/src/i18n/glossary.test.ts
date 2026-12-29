import { describe, expect, it } from 'vite-plus/test'
import { CATALOG_COPY } from '../features/catalog/catalog-copy'
import { formatShoppingListForWhatsApp } from '../features/shopping/WhatsAppExport'
import { computeShoppingSummary, type ShoppingSummaryInput } from '../lib/truth-formatters'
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
const enStrings = flatten(en)

const CATALOG_COPY_SAMPLE_ARGS = [2, '1 Jan 2026', 'Contoh'] as const

/**
 * Flattens hard-coded catalog copy the same way as locale JSON, invoking
 * formatter entries with sample arguments so their rendered output is scanned
 * too. Extra arguments are ignored, so one sample call covers every arity.
 */
function flattenCatalogCopy(value: unknown, prefix = ''): [string, string][] {
  if (typeof value === 'string') {
    return [[prefix, value]]
  }
  if (typeof value === 'function') {
    const rendered = (value as (...args: readonly unknown[]) => unknown)(
      ...CATALOG_COPY_SAMPLE_ARGS
    )
    return flattenCatalogCopy(rendered, prefix)
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) =>
      flattenCatalogCopy(child, prefix ? `${prefix}.${key}` : key)
    )
  }
  return []
}

const catalogCopy = {
  id: flattenCatalogCopy(CATALOG_COPY.id),
  en: flattenCatalogCopy(CATALOG_COPY.en),
}

describe('glossary guard', () => {
  it('uses Login instead of Masuk for authentication copy', () => {
    expect(idStrings.filter(([, text]) => /\bMasuk\b/.test(text))).toEqual([])
    expect(id.auth.signInCta).toBe('Login')
    expect(id.profile.signOut).toBe('Logout')
    expect(en.auth.signInCta).toBe('Log in')
    expect(en.profile.signOut).toBe('Log out')
  })

  it('never shows the technical sign-in provider name to users', () => {
    // "AutQ" is an internal name (owner refinement 2026-12-27): user-facing
    // copy says "akun"/"account" instead.
    expect([...idStrings, ...enStrings].filter(([, text]) => /autq/i.test(text))).toEqual([])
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

  it('keeps barang for shopping-list entries and never uses item in Indonesian copy', () => {
    expect(id.shopping.addCustomItem).toContain('barang')
    const idItems = idStrings.filter(([, text]) => /\bitem\b/i.test(text))
    expect(idItems).toEqual([])
  })

  it('keeps Undo and Cancel as distinct words in both locales', () => {
    expect(id.common.undo).toBe('Urungkan')
    expect(id.common.cancel).toBe('Batal')
    expect(id.common.undo).not.toBe(id.common.cancel)
    expect(en.common.undo).toBe('Undo')
    expect(en.common.cancel).toBe('Cancel')
    expect(en.common.undo).not.toBe(en.common.cancel)
  })

  it('uses Promo in public copy and leaves admin vocabulary internal', () => {
    const publicId = idStrings.filter(([key]) => !key.startsWith('admin.'))
    expect(publicId.filter(([, text]) => /penawaran/i.test(text))).toEqual([])
    const publicEn = enStrings.filter(([key]) => !key.startsWith('admin.'))
    expect(publicEn.filter(([, text]) => /\boffers?\b/i.test(text))).toEqual([])
  })

  it('keeps hard-coded catalog copy on the public glossary', () => {
    // #1138 cleaned the locale JSON; catalog-copy.ts carries the same public
    // route copy (campaigns, product detail, credits) and must not regress.
    expect(catalogCopy.id.some(([key]) => key === 'productActiveOffersCount')).toBe(true)
    expect(catalogCopy.en.some(([key]) => key === 'productActiveOffersCount')).toBe(true)
    expect(catalogCopy.id.filter(([, text]) => /penawaran/i.test(text))).toEqual([])
    expect(catalogCopy.id.filter(([, text]) => /\bitem\b/i.test(text))).toEqual([])
    expect(catalogCopy.en.filter(([, text]) => /\boffers?\b/i.test(text))).toEqual([])
  })

  it('keeps hard-coded WhatsApp export copy on the Indonesian glossary', () => {
    const items: ShoppingSummaryInput[] = [
      {
        id: 'bundle',
        name: '365 Facial Tissue',
        kind: 'offer',
        quantity: 3,
        unitLabel: 'pcs',
        status: 'current',
        shelfAmount: '36990',
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: 2,
        multiBuyTotal: true,
        quantityLimit: null,
      },
      {
        id: 'member',
        name: 'Nata De Coco 365',
        kind: 'offer',
        quantity: 2,
        unitLabel: null,
        status: 'current',
        shelfAmount: null,
        memberAmount: '14900',
        memberRequired: true,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
      {
        id: 'withdrawn',
        name: 'Indomie Mi Goreng',
        kind: 'offer',
        quantity: 1,
        unitLabel: null,
        status: 'withdrawn',
        shelfAmount: null,
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
    ]
    const text = formatShoppingListForWhatsApp({
      listTitle: 'Daftar Belanja',
      groups: [
        {
          storeLabel: 'Superindo',
          items: items.map((item) => ({
            id: item.id,
            name: item.name,
            kind: item.kind,
            quantity: item.quantity,
            unitLabel: item.unitLabel ?? null,
            checked: false,
            status: item.status,
            memberRequired: item.memberRequired,
            multiBuyQuantity: item.multiBuyQuantity,
            quantityLimit: item.quantityLimit,
            note: null,
          })),
        },
      ],
      summary: computeShoppingSummary(items, { isMember: false }),
      locale: 'id',
    })

    expect(text).toContain('promo ditarik')
    expect(text).toMatch(/\bbarang\b/)
    expect(text).not.toMatch(/\bitem\b/i)
    expect(text).not.toMatch(/penawaran/i)
    expect(text).not.toMatch(/\boffer\b/i)
  })
})
