import { describe, expect, it } from 'vite-plus/test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CATALOG_COPY } from '../features/catalog/catalog-copy'
import { formatShoppingListForWhatsApp } from '../features/shopping/WhatsAppExport'
import { computeShoppingSummary, type ShoppingSummaryInput } from '../lib/shopping-summary'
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

/**
 * Modules that still carry sanctioned user-facing copy as inline
 * `locale === 'en' ? … : …` ternaries instead of locale JSON (the 2026-12-30
 * copy audit P3-1 moved the page/modal components to `t()`; these
 * formatter-style modules keep hard-coded strings, see docs/GLOSSARY.md).
 * The flattened-JSON scans never see them, so the inline-branch scan below
 * reads them from source.
 *
 * Convention and limits: the scan assumes en-first ternaries
 * (`locale === 'en' ? "en…" : "id…"`). A file written id-first (e.g.
 * `lib/truth-formatters.ts` `formatPriceClaim`) would get its branches
 * inverted here, so it stays out of this list and is covered by its own unit
 * tests (`lib/truth-formatters.test.ts`). The branch regexes also capture
 * non-copy ternaries (classNames, status codes) — acceptable today, but check
 * a new file before adding it.
 */
const INLINE_COPY_FILES = [
  'features/share/share-payload.ts',
  'features/shopping/WhatsAppExport.ts',
  'features/shopping/shopping-view.ts',
] as const

const QUOTED = '([\'"`])((?:\\\\.|(?!\\1)[\\s\\S])*?)\\1'
/** English branch of a multi-line locale ternary: a line starting with `? "…"`. */
const EN_BRANCH = new RegExp(String.raw`^[ \t]*\?[ \t]*` + QUOTED, 'gm')
/** Indonesian branch of a multi-line locale ternary: a line starting with `: "…"`. */
const ID_BRANCH = new RegExp(String.raw`^[ \t]*:[ \t]*` + QUOTED, 'gm')
/** Both branches of a single-line ternary: `? "…" : "…"`. */
const SINGLE_LINE_TERNARY = new RegExp(
  String.raw`\?[ \t]*` + QUOTED + String.raw`[ \t]*:[ \t]*` + QUOTED,
  'g'
)

const ID_INLINE_FORBIDDEN: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'item', regex: /\bitem\b/i },
  { label: 'Masuk', regex: /\bmasuk\b/i },
  { label: 'keluar', regex: /\bkeluar\b/i },
  { label: 'penawaran', regex: /penawaran/i },
  { label: 'offer', regex: /\boffers?\b/i },
]

const EN_INLINE_FORBIDDEN: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'barang', regex: /\bbarang\b/i },
  { label: 'penawaran', regex: /penawaran/i },
]

describe('glossary guard', () => {
  it('uses Login instead of Masuk for authentication copy', () => {
    expect(idStrings.filter(([, text]) => /\bMasuk\b/.test(text))).toEqual([])
    expect(id.auth.signInCta).toBe('Login')
    expect(id.profile.signOut).toBe('Logout')
    expect(en.auth.signInCta).toBe('Log in')
    expect(en.profile.signOut).toBe('Log out')
    // One verb per sign-out family (2026-12-30 copy audit): en "Log out",
    // id "Logout" — never "Sign out"/"Keluar". The destructive clear-data CTA
    // is a separate action ("Hapus data perangkat ini") under the Privacy
    // section; sign-out keeps device data so it can be imported later.
    expect(idStrings.filter(([, text]) => /\bkeluar\b/i.test(text))).toEqual([])
    expect(enStrings.filter(([, text]) => /sign out/i.test(text))).toEqual([])
  })

  it('never shows the technical sign-in provider name to users', () => {
    // "AutQ" is an internal name (owner refinement 2026-12-27): user-facing
    // copy says "akun"/"account" instead.
    expect([...idStrings, ...enStrings].filter(([, text]) => /autq/i.test(text))).toEqual([])
  })

  it('uses produk in catalog contexts', () => {
    expect(id.nav.searchPlaceholder).toContain('produk')
    expect(id.campaigns.itemCount).toContain('produk')
    expect(id.campaigns.tabProducts).toMatch(/\bproduk\b/i)
    expect(en.campaigns.tabProducts).toMatch(/\bproducts?\b/i)
    expect(id.watchlist.productsCount_other).toContain('produk')
    expect(en.watchlist.productsCount_one).toContain('product')
    expect(en.watchlist.productsCount_other).toContain('products')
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

  it('keeps public copy on the Brochure-first / Regular price / minimal glossary (#1331)', () => {
    // Glossary conventions (2026-12-31 copy audit): public Indonesian says
    // "brosur" never "kampanye", "minimal" never "minimum", and spells out
    // "Maksimal"/"Minimal" instead of the "Maks. "/"Min. " abbreviations;
    // public English says "Regular price" never "Shelf price", "Brochure"
    // never "campaign", and the hero CTA leads with "Watchlist" (the
    // "Favorites (" hero-pill phrasing is retired). Admin-only vocabulary is
    // exempt via the admin.* key filter.
    const publicId = idStrings.filter(([key]) => !key.startsWith('admin.'))
    expect(publicId.filter(([, text]) => /kampanye/i.test(text))).toEqual([])
    expect(publicId.filter(([, text]) => /minimum/i.test(text))).toEqual([])
    expect(publicId.filter(([, text]) => /Maks\. |Min\. |maks\. |min\. /.test(text))).toEqual([])
    const publicEn = enStrings.filter(([key]) => !key.startsWith('admin.'))
    expect(publicEn.filter(([, text]) => /shelf price/i.test(text))).toEqual([])
    expect(publicEn.filter(([, text]) => /campaign/i.test(text))).toEqual([])
    expect(publicEn.filter(([, text]) => /\bFavorites \(/.test(text))).toEqual([])
    // Positive pin: "Favorites" survives as a segment label and in the
    // watchlist page title, but the hero CTA must lead with "Watchlist".
    expect(en.home.heroWatchlistCta).toContain('Watchlist')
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

  it('keeps hard-coded inline locale-ternary copy on the glossary too', () => {
    // Inline `locale === 'en' ? … : …` copy bypasses the locale JSON, so the
    // flattened-JSON scans never see it (2026-12-30 copy audit: the Indonesian
    // watchlist branch once said "200 item pantauan" and the profile toasts
    // said "keluar"). This scan mirrors the JSON guards onto the en (`? "…"`)
    // and id (`: "…"`) branches of every known inline-copy file.
    const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
    for (const file of INLINE_COPY_FILES) {
      const source = readFileSync(join(srcRoot, file), 'utf8')
      const enBranches = new Set<string>()
      const idBranches = new Set<string>()
      for (const match of source.matchAll(EN_BRANCH)) {
        enBranches.add(match[2] ?? '')
      }
      for (const match of source.matchAll(ID_BRANCH)) {
        idBranches.add(match[2] ?? '')
      }
      for (const match of source.matchAll(SINGLE_LINE_TERNARY)) {
        enBranches.add(match[2] ?? '')
        idBranches.add(match[4] ?? '')
      }
      expect(enBranches.size + idBranches.size, `${file} has inline locale copy`).toBeGreaterThan(0)
      // `${…}` interpolation sources are code, not copy — the "item" in
      // `${item.quantity}` is a variable name, never rendered text.
      const stripInterpolation = (text: string) => text.replace(/\$\{[^}]*\}/g, ' ')
      for (const text of idBranches) {
        for (const rule of ID_INLINE_FORBIDDEN) {
          expect(
            rule.regex.test(stripInterpolation(text)),
            `${file}: Indonesian inline copy "${text}" uses forbidden term "${rule.label}"`
          ).toBe(false)
        }
      }
      for (const text of enBranches) {
        for (const rule of EN_INLINE_FORBIDDEN) {
          expect(
            rule.regex.test(stripInterpolation(text)),
            `${file}: English inline copy "${text}" uses forbidden term "${rule.label}"`
          ).toBe(false)
        }
      }
    }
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
