import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { FIXTURE_KEYS, getCatalogFixture } from '../fixtures'
import {
  computeMultiBuyPricing,
  computeOfferDiscountPercent,
  daysLeftUntil,
  dedupePackLabel,
  expiryCopy,
  formatIdr,
  formatPackLabel,
  formatPriceClaim,
  formatProductBrandName,
  formatProductDescriptor,
  formatProductTitle,
  formatSizeLabel,
  formatUnitLabel,
  formatUnitLabelOrFallback,
  formatWibDate,
  formatWibDateRange,
  formatWibDayMonth,
  formatWibShortDateTime,
  sanitizePackLabel,
  stripLeadingBrand,
  stripPackCodeTokens,
  titleCaseBrand,
} from './truth-formatters'
import { computeShoppingSummary } from './shopping-summary'

describe('truth-formatters', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('formats IDR amounts per locale without decimals', () => {
    expect(formatIdr('34900', 'id')).toBe('34.900')
    expect(formatIdr('34900', 'en')).toBe('34,900')
    expect(formatIdr(125000, 'id')).toBe('125.000')
  })

  it('formats WIB dates and date ranges including cross-year ranges', () => {
    expect(formatWibDate('2026-11-28', 'id')).toBe('Sabtu, 28 Nov 2026')
    expect(formatWibDate('2026-11-28', 'en')).toBe('Saturday, 28 Nov 2026')
    // Compact hero chip form keeps the full weekday and drops the year (#1032 A2).
    expect(formatWibDate('2026-11-28', 'id', { year: false })).toBe('Sabtu, 28 Nov')
    expect(formatWibDate('2026-11-28', 'en', { year: false })).toBe('Saturday 28 Nov')

    expect(formatWibDateRange('2026-11-28', '2026-12-04', 'id')).toBe('28 Nov – 4 Des 2026')
    expect(formatWibDateRange('2026-11-28', '2026-12-04', 'en')).toBe('28 Nov – 4 Dec 2026')
    expect(formatWibDateRange('2026-12-28', '2027-01-03', 'id')).toBe('28 Des 2026 – 3 Jan 2027')
    expect(formatWibDateRange('2026-12-28', '2027-01-03', 'en')).toBe('28 Dec 2026 – 3 Jan 2027')
  })

  it('formats the compact day-month form for the hero validity line', () => {
    expect(formatWibDayMonth('2026-12-30', 'id')).toBe('30 Des')
    expect(formatWibDayMonth('2026-12-30', 'en')).toBe('30 Dec')
  })

  it('formats the compact no-year timestamp for the hero last-checked line', () => {
    expect(formatWibShortDateTime('2026-12-01T02:15:00.000Z', 'id')).toBe('1 Des, 09.15 WIB')
    expect(formatWibShortDateTime('2026-12-01T02:15:00.000Z', 'en')).toBe('1 Dec, 09:15 WIB')
  })

  it('never claims cheapest when fewer than 2 public stores are covered', () => {
    expect(formatPriceClaim(1, true, 'Superindo', 'id')).toBe('Superindo')
    expect(formatPriceClaim(1, true, 'Superindo', 'en')).toBe('Superindo')
    expect(formatPriceClaim(2, false, 'Superindo', 'id')).toBe('Superindo')
    expect(formatPriceClaim(2, true, 'Superindo', 'id')).toBe('Termurah dari 2 toko yang tercakup')
    expect(formatPriceClaim(3, true, 'Superindo', 'en')).toBe('Lowest among 3 covered stores')
  })

  it('counts calendar days to the inclusive validity end and returns null once past', () => {
    expect(daysLeftUntil('2026-12-24', '2026-12-24')).toBe(0)
    expect(daysLeftUntil('2026-12-25', '2026-12-24')).toBe(1)
    expect(daysLeftUntil('2026-12-26', '2026-12-24')).toBe(2)
    expect(daysLeftUntil('2026-12-30', '2026-12-24')).toBe(6)
    expect(daysLeftUntil('2026-12-23', '2026-12-24')).toBeNull()
    expect(daysLeftUntil('not-a-date', '2026-12-24')).toBeNull()
  })

  it('uses the WIB calendar day as the implicit as-of, never the UTC day', () => {
    // 00.30 WIB on 25 Dec (17.30Z on 24 Dec): the UTC date is still 24 Dec.
    vi.setSystemTime(new Date('2026-12-24T17:30:00Z'))
    expect(daysLeftUntil('2026-12-25', null)).toBe(0)
    expect(daysLeftUntil('2026-12-24', null)).toBeNull()
    // 23.30 WIB on 24 Dec (16.30Z): still the 24th in WIB.
    vi.setSystemTime(new Date('2026-12-24T16:30:00Z'))
    expect(daysLeftUntil('2026-12-24', null)).toBe(0)
  })

  it('maps day counts to expiry copy keys', () => {
    expect(expiryCopy(0)).toEqual({ key: 'home.expiryToday', count: 0 })
    expect(expiryCopy(1)).toEqual({ key: 'home.expiryTomorrow', count: 1 })
    expect(expiryCopy(2)).toEqual({ key: 'home.daysLeft', count: 2 })
    expect(expiryCopy(6)).toEqual({ key: 'home.daysLeft', count: 6 })
  })

  it('drops pack labels that repeat a size token, keeps distinct ones (issue #1000)', () => {
    expect(dedupePackLabel('1 kg', 'kg')).toBeNull()
    expect(dedupePackLabel('100g', '100g')).toBeNull()
    expect(dedupePackLabel('100g · 100g', '100g')).toBeNull()
    expect(dedupePackLabel('1 KG', 'kg')).toBeNull()
    // Whitespace/case-insensitive equality (QA-F2 of QA run #1031; live sample below).
    expect(dedupePackLabel('100 g', '100g')).toBeNull()
    expect(dedupePackLabel('100g', '100 g')).toBeNull()
    expect(dedupePackLabel('100 G', '100g')).toBeNull()
    expect(dedupePackLabel('2 L', '2L')).toBeNull()
    // Distinct labels stay, even when they share digits or a unit word.
    expect(dedupePackLabel('100 g', 'Pouch')).toBe('Pouch')
    expect(dedupePackLabel('2 L', 'Pouch')).toBe('Pouch')
    expect(dedupePackLabel('5 × 85 g', 'Multipack')).toBe('Multipack')
    expect(dedupePackLabel('36 × 110 ml', 'Kaleng')).toBe('Kaleng')
    expect(dedupePackLabel('2 L', null)).toBeNull()
    expect(dedupePackLabel(null, 'Pouch')).toBe('Pouch')
  })

  it('strips a case-insensitive leading brand from the product name (issue #1000, #1039)', () => {
    expect(stripLeadingBrand('Chitato Chips', 'chitato')).toBe('Chips')
    expect(stripLeadingBrand('chitato potato chips', 'chitato')).toBe('potato chips')
    expect(stripLeadingBrand('just fry french fries pck', 'just fry')).toBe('french fries pck')
    expect(stripLeadingBrand('Sania Minyak Goreng Pouch', 'Sania')).toBe('Minyak Goreng Pouch')
    expect(stripLeadingBrand('Minyak Goreng Pouch', 'Sania')).toBe('Minyak Goreng Pouch')
    // A repeated brand in the name is stripped until none is left (#1039).
    expect(stripLeadingBrand('naturally fresh naturally fresh wortel', 'naturally fresh')).toBe(
      'wortel'
    )
    expect(
      stripLeadingBrand('Naturally Fresh Naturally Fresh Naturally Fresh Wortel', 'naturally fresh')
    ).toBe('Wortel')
    expect(stripLeadingBrand('Chitato', 'chitato')).toBe('Chitato')
    // Brand followed only by whitespace leaves nothing to strip; keep the name as is.
    expect(stripLeadingBrand('Chitato ', 'Chitato')).toBe('Chitato ')
    expect(stripLeadingBrand('Chitato Chips', null)).toBe('Chitato Chips')
    expect(stripLeadingBrand('Chitato Chips', '')).toBe('Chitato Chips')
  })

  it('title-cases lowercase-only brands and never damages mixed-case brands (issue #1000, #1039)', () => {
    expect(titleCaseBrand('bap')).toBe('Bap')
    expect(titleCaseBrand('mama koko')).toBe('Mama Koko')
    expect(titleCaseBrand('just fry')).toBe('Just Fry')
    expect(titleCaseBrand('ultra milk')).toBe('Ultra Milk')
    // Alphanumeric brand codes keep their digits and capitalise only the letter run (#1039).
    expect(titleCaseBrand('s26')).toBe('S26')
    expect(titleCaseBrand('s26 gold')).toBe('S26 Gold')
    expect(titleCaseBrand('3m')).toBe('3M')
    expect(titleCaseBrand("wall's")).toBe("Wall's")
    expect(titleCaseBrand('ABC')).toBe('ABC')
    expect(titleCaseBrand('F&N')).toBe('F&N')
    expect(titleCaseBrand('365')).toBe('365')
    expect(titleCaseBrand('MamyPoko')).toBe('MamyPoko')
    expect(titleCaseBrand('MintZ')).toBe('MintZ')
    expect(titleCaseBrand("Wall's")).toBe("Wall's")
    expect(titleCaseBrand(null)).toBe('')
    expect(titleCaseBrand('')).toBe('')
  })

  it('normalises size units and drops repeated unit segments (issue #1039)', () => {
    expect(formatSizeLabel('115gr', 'id')).toBe('115 g')
    expect(formatSizeLabel('500GR', 'id')).toBe('500 g')
    expect(formatSizeLabel('100g', 'id')).toBe('100 g')
    expect(formatSizeLabel('1KG', 'id')).toBe('1 kg')
    expect(formatSizeLabel('520ML', 'id')).toBe('520 ml')
    expect(formatSizeLabel('2l', 'id')).toBe('2 L')
    expect(formatSizeLabel('1 liter', 'id')).toBe('1 L')
    expect(formatSizeLabel('1.65 L', 'id')).toBe('1.65 L')
    expect(formatSizeLabel('5 × 85 g', 'id')).toBe('5 × 85 g')
    expect(formatSizeLabel('52 pcs', 'id')).toBe('52 barang')
    expect(formatSizeLabel('52 pcs', 'en')).toBe('52 pcs')
    expect(formatSizeLabel('200 sheets', 'id')).toBe('200 sheets')
    // Stored generic piece units stay canonical in English but read `barang` in Indonesian.
    expect(formatUnitLabel('pcs', 'id')).toBe('barang')
    expect(formatUnitLabel('PCS', 'id')).toBe('barang')
    expect(formatUnitLabel('pcs', 'en')).toBe('pcs')
    expect(formatUnitLabel('tabung', 'id')).toBe('tabung')
    expect(formatUnitLabel(null, 'id')).toBeNull()
    expect(formatUnitLabel('  ', 'id')).toBeNull()
    expect(formatUnitLabelOrFallback(null, 'id')).toBe('barang')
    expect(formatUnitLabelOrFallback(null, 'en')).toBe('items')
    expect(
      formatProductDescriptor({ sizeLabel: '52 pcs', packLabel: 'Pack', variant: 'Original' }, 'id')
    ).toBe('52 barang · Pack · Original')
    expect(
      formatProductDescriptor({ sizeLabel: '52 pcs', packLabel: 'Pack', variant: 'Original' }, 'en')
    ).toBe('52 pcs · Pack · Original')
    // Duplicate unit segments inside one size label collapse to one.
    expect(formatSizeLabel('1 kg · kg', 'id')).toBe('1 kg')
    expect(formatSizeLabel('100 g · 100g', 'id')).toBe('100 g')
    expect(formatSizeLabel(null, 'id')).toBe('')
    expect(formatSizeLabel('', 'id')).toBe('')
  })

  it('keeps only canonical pack labels and drops cryptic codes and unit repeats (issue #1039)', () => {
    expect(sanitizePackLabel('Pack')).toBe('Pack')
    expect(sanitizePackLabel('Pouch')).toBe('Pouch')
    expect(sanitizePackLabel('Botol')).toBe('Botol')
    expect(sanitizePackLabel('Box')).toBe('Box')
    expect(sanitizePackLabel('Tepak')).toBe('Tepak')
    expect(sanitizePackLabel('pouch')).toBe('Pouch')
    expect(sanitizePackLabel('Bag')).toBe('Bag')
    // Raw extraction codes and non-pack text never reach a card.
    for (const code of ['ikt', 'drg', 'tpk', 'pck', 'PCK', 'Kotak', 'Sak', 'Pcs', 'Multipack']) {
      expect(sanitizePackLabel(code)).toBeNull()
    }
    expect(sanitizePackLabel(null)).toBeNull()
    expect(sanitizePackLabel('')).toBeNull()

    // Known labels survive unless they repeat the size label/unit.
    expect(formatPackLabel('2 L', 'Pouch', 'id')).toBe('Pouch')
    expect(formatPackLabel('100 g', 'Pouch', 'id')).toBe('Pouch')
    expect(formatPackLabel('1 pouch', 'Pouch', 'id')).toBeNull()
    expect(formatPackLabel('1 kg', 'kg', 'id')).toBeNull()
    expect(formatPackLabel('100 g', '100g', 'id')).toBeNull()
    expect(formatPackLabel('2 L', 'ikt', 'id')).toBeNull()
    expect(formatPackLabel('500GR', 'Pack', 'id')).toBe('Pack')
  })

  it('assembles card descriptors without repeated units, packs or variants (issue #1039)', () => {
    expect(
      formatProductDescriptor({ sizeLabel: '1 kg', packLabel: 'kg', variant: 'Super' }, 'id')
    ).toBe('1 kg · Super')
    expect(formatProductDescriptor({ sizeLabel: '100 g', packLabel: '100g' }, 'id')).toBe('100 g')
    expect(formatProductDescriptor({ sizeLabel: '100 g', packLabel: '100 g' }, 'id')).toBe('100 g')
    expect(formatProductDescriptor({ sizeLabel: '115gr', packLabel: 'Pouch' }, 'id')).toBe(
      '115 g · Pouch'
    )
    expect(
      formatProductDescriptor({ sizeLabel: '500GR', packLabel: 'ikt', variant: 'Original' }, 'id')
    ).toBe('500 g · Original')
    expect(
      formatProductDescriptor(
        { sizeLabel: '200 sheets', packLabel: 'Pack', variant: '2 Ply' },
        'id'
      )
    ).toBe('200 sheets · Pack · 2 Ply')
    expect(
      formatProductDescriptor({ sizeLabel: '1 kg', packLabel: null, variant: '1 kg' }, 'id')
    ).toBe('1 kg')
    expect(formatProductDescriptor({}, 'id')).toBe('')
  })

  it('builds branded public titles without repeating the brand (issue #1039)', () => {
    expect(formatProductTitle({ brand: 'Sania', name: 'Minyak Goreng Pouch' })).toBe(
      'Sania Minyak Goreng Pouch'
    )
    expect(formatProductTitle({ brand: 'chitato', name: 'chitato potato chips' })).toBe(
      'Chitato Potato Chips'
    )
    expect(
      formatProductTitle({
        brand: 'naturally fresh',
        name: 'naturally fresh naturally fresh wortel',
      })
    ).toBe('Naturally Fresh Wortel')
    expect(formatProductTitle({ brand: 's26', name: 'S26 Gold' })).toBe('S26 Gold')
    expect(formatProductTitle({ brand: 'Ultra Milk', name: 'Susu UHT Full Cream' })).toBe(
      'Ultra Milk Susu UHT Full Cream'
    )
    expect(formatProductTitle({ brand: null, name: 'Melon' })).toBe('Melon')
    expect(formatProductTitle({ brand: '  ', name: 'Melon' })).toBe('Melon')
    // Brand-only names never repeat the brand in a single-line title.
    expect(formatProductTitle({ brand: 'Sania', name: 'Sania' })).toBe('Sania')
    expect(formatProductTitle({ brand: 'Sania', name: 'sania' })).toBe('Sania')
  })

  it('drops the secondary name line for brand-only product names (issue #1039, #1070 B1)', () => {
    expect(formatProductBrandName({ brand: 'Sania', name: 'Sania' })).toEqual({
      brand: 'Sania',
      name: '',
    })
    expect(formatProductBrandName({ brand: 'Sania', name: 'sania' })).toEqual({
      brand: 'Sania',
      name: '',
    })
    expect(formatProductBrandName({ brand: 'Sania', name: '  Sania  ' })).toEqual({
      brand: 'Sania',
      name: '',
    })
    expect(formatProductBrandName({ brand: 'chitato', name: 'Chitato Chitato' })).toEqual({
      brand: 'Chitato',
      name: '',
    })
    // Normal names keep the title-cased brand and the brand-stripped name.
    expect(formatProductBrandName({ brand: 'Sania', name: 'Minyak Goreng Pouch' })).toEqual({
      brand: 'Sania',
      name: 'Minyak Goreng Pouch',
    })
    expect(formatProductBrandName({ brand: 'chitato', name: 'chitato potato chips' })).toEqual({
      brand: 'Chitato',
      name: 'Potato Chips',
    })
    expect(formatProductBrandName({ brand: null, name: 'Melon' })).toEqual({
      brand: '',
      name: 'Melon',
    })
    expect(formatProductBrandName({ brand: '  ', name: 'Melon' })).toEqual({
      brand: '',
      name: 'Melon',
    })
  })

  it('strips trailing cryptic pack-code tokens from product names (issue #1081)', () => {
    // Four live offers from QA-F3 of QA run #1078.
    expect(stripPackCodeTokens('ikan shisamo pck')).toBe('ikan shisamo')
    expect(stripPackCodeTokens('santan pck')).toBe('santan')
    expect(stripPackCodeTokens('french fries pck')).toBe('french fries')
    expect(stripPackCodeTokens('sirloin steak pck')).toBe('sirloin steak')
    // Case-insensitive, repeatable and all known cryptic codes.
    expect(stripPackCodeTokens('ikan shisamo PCK')).toBe('ikan shisamo')
    expect(stripPackCodeTokens('ikan shisamo pck pck')).toBe('ikan shisamo')
    expect(stripPackCodeTokens('nugget ikt')).toBe('nugget')
    expect(stripPackCodeTokens('biskuit drg')).toBe('biskuit')
    expect(stripPackCodeTokens('keripik tpk')).toBe('keripik')
    // Trailing spacing and punctuation around the code are dropped.
    expect(stripPackCodeTokens('ikan shisamo pck  ')).toBe('ikan shisamo')
    expect(stripPackCodeTokens('  ikan shisamo pck')).toBe('ikan shisamo')
    expect(stripPackCodeTokens('ikan shisamo pck.')).toBe('ikan shisamo')
    expect(stripPackCodeTokens('ikan shisamo (pck)')).toBe('ikan shisamo')
    // Only whole-word known codes match; real words and code fragments stay.
    expect(stripPackCodeTokens('Melon')).toBe('Melon')
    expect(stripPackCodeTokens('snack pckles')).toBe('snack pckles')
    expect(stripPackCodeTokens('saus tpkx')).toBe('saus tpkx')
    expect(stripPackCodeTokens('daging paha')).toBe('daging paha')
    // A name made only of a pack code never becomes blank.
    expect(stripPackCodeTokens('pck')).toBe('pck')
    expect(stripPackCodeTokens('  pck  ')).toBe('pck')
  })

  it('drops pack codes from branded public titles and keeps brand dedupe (issue #1081, #1095)', () => {
    // Live QA-F3 names render without the raw pck token; lowercase-only names
    // are title-cased like the brand (#1095).
    expect(formatProductTitle({ brand: 'Just Fry', name: 'just fry french fries pck' })).toBe(
      'Just Fry French Fries'
    )
    expect(formatProductTitle({ brand: 'Just Fry', name: 'french fries pck' })).toBe(
      'Just Fry French Fries'
    )
    expect(formatProductTitle({ brand: 'Bap', name: 'sirloin steak pck' })).toBe(
      'Bap Sirloin Steak'
    )
    expect(formatProductTitle({ brand: 'Mama Koko', name: 'santan pck' })).toBe('Mama Koko Santan')
    expect(formatProductTitle({ brand: null, name: 'ikan shisamo pck' })).toBe('Ikan Shisamo')
    expect(formatProductTitle({ brand: 'Mama Koko', name: 'mama koko santan pck' })).toBe(
      'Mama Koko Santan'
    )
    // Brand-only names still collapse to a single brand line when pack codes trail.
    expect(formatProductBrandName({ brand: 'Sania', name: 'Sania pck' })).toEqual({
      brand: 'Sania',
      name: '',
    })
    expect(formatProductBrandName({ brand: 'Sania', name: 'sania pck' })).toEqual({
      brand: 'Sania',
      name: '',
    })
    expect(formatProductBrandName({ brand: 'Bap', name: 'pck' })).toEqual({
      brand: 'Bap',
      name: '',
    })
    expect(formatProductBrandName({ brand: 'Mama Koko', name: 'santan pck' })).toEqual({
      brand: 'Mama Koko',
      name: 'Santan',
    })
    // Brand-less titles never render blank when the only name is a pack code.
    expect(formatProductTitle({ brand: null, name: 'pck' })).toBe('pck')
    expect(formatProductBrandName({ brand: null, name: 'pck' })).toEqual({
      brand: '',
      name: 'pck',
    })
  })

  it('title-cases lowercase-only product names and never damages mixed-case names (issue #1095)', () => {
    // Live brand-less lowercase names render title-cased on cards and product pages.
    expect(formatProductBrandName({ brand: null, name: 'ikan shisamo' })).toEqual({
      brand: '',
      name: 'Ikan Shisamo',
    })
    expect(formatProductBrandName({ brand: null, name: 'daging paha' })).toEqual({
      brand: '',
      name: 'Daging Paha',
    })
    expect(formatProductBrandName({ brand: null, name: 'iga sapi potong' })).toEqual({
      brand: '',
      name: 'Iga Sapi Potong',
    })
    // Live branded offers whose brand-stripped remainder is lowercase.
    expect(formatProductBrandName({ brand: 'Mama Koko', name: 'santan' })).toEqual({
      brand: 'Mama Koko',
      name: 'Santan',
    })
    expect(formatProductBrandName({ brand: 'Just Fry', name: 'french fries' })).toEqual({
      brand: 'Just Fry',
      name: 'French Fries',
    })
    expect(formatProductBrandName({ brand: 'Bap', name: 'sirloin steak' })).toEqual({
      brand: 'Bap',
      name: 'Sirloin Steak',
    })
    // Any uppercase letter in the name keeps the source casing untouched.
    expect(formatProductBrandName({ brand: null, name: '365 Facial Tissue' })).toEqual({
      brand: '',
      name: '365 Facial Tissue',
    })
    expect(formatProductBrandName({ brand: 'Prochiz', name: 'Keju' })).toEqual({
      brand: 'Prochiz',
      name: 'Keju',
    })
    expect(formatProductBrandName({ brand: null, name: 'MEGA' })).toEqual({
      brand: '',
      name: 'MEGA',
    })
    expect(formatProductBrandName({ brand: null, name: 'F&N' })).toEqual({
      brand: '',
      name: 'F&N',
    })
    expect(formatProductBrandName({ brand: null, name: 'Facial Tissue' })).toEqual({
      brand: '',
      name: 'Facial Tissue',
    })
    // Brand-only dedupe and the never-empty fallback stay intact after title-casing.
    expect(formatProductBrandName({ brand: 'Mama Koko', name: 'mama koko' })).toEqual({
      brand: 'Mama Koko',
      name: '',
    })
    expect(formatProductBrandName({ brand: 'Sania', name: 'sania' })).toEqual({
      brand: 'Sania',
      name: '',
    })
    expect(formatProductBrandName({ brand: null, name: 'pck' })).toEqual({
      brand: '',
      name: 'pck',
    })
  })

  it('keeps canonical pack labels in descriptors while names drop raw pack codes (issue #1081)', () => {
    expect(formatProductDescriptor({ sizeLabel: '150GR', packLabel: 'pck' }, 'id')).toBe('150 g')
    expect(formatProductDescriptor({ sizeLabel: '65ML', packLabel: 'pck' }, 'id')).toBe('65 ml')
    expect(formatProductDescriptor({ sizeLabel: '900GR', packLabel: 'pck' }, 'id')).toBe('900 g')
    expect(formatProductDescriptor({ sizeLabel: '200GR', packLabel: 'pck' }, 'id')).toBe('200 g')
    expect(formatProductDescriptor({ sizeLabel: '150 g', packLabel: 'Pouch' }, 'id')).toBe(
      '150 g · Pouch'
    )
    expect(formatProductDescriptor({ sizeLabel: '65 ml', packLabel: 'Botol' }, 'id')).toBe(
      '65 ml · Botol'
    )
    // English display keeps canonical `pcs` while Indonesian renders `barang`.
    expect(formatProductDescriptor({ sizeLabel: '52 pcs', packLabel: 'Bag' }, 'en')).toBe(
      '52 pcs · Bag'
    )
    expect(formatProductDescriptor({ sizeLabel: '52 pcs', packLabel: 'Bag' }, 'id')).toBe(
      '52 barang · Bag'
    )
  })

  it('computes discount percentage only when reference is strictly higher', () => {
    expect(computeOfferDiscountPercent('34900', '48900')).toBe(29)
    expect(computeOfferDiscountPercent('34900', null)).toBeNull()
    expect(computeOfferDiscountPercent('34900', '34900')).toBeNull()
    expect(computeOfferDiscountPercent('34900', '29900')).toBeNull()
  })

  it('rounds an exact half percent up to match Postgres numeric rounding', () => {
    expect(computeOfferDiscountPercent('197', '200')).toBe(2)
  })

  it('computes the multi-buy bundle total for total-price and per-unit-price offers', () => {
    expect(computeMultiBuyPricing('30000', 2, true)).toEqual({ bundleTotalIdr: '30000' })
    expect(computeMultiBuyPricing('15000', 2, false)).toEqual({ bundleTotalIdr: '30000' })
    expect(computeMultiBuyPricing('30000', 2, null)).toBeNull()
  })
})

describe('computeShoppingSummary non-member subtotal (#1133)', () => {
  const regular = {
    id: 'regular',
    name: 'Tisu 365',
    kind: 'offer' as const,
    quantity: 1,
    unitLabel: 'pcs',
    status: 'current' as const,
    shelfAmount: '10000',
    memberAmount: null,
    memberRequired: false,
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: null,
  }

  const memberOnly = {
    id: 'member-only',
    name: 'Nata De Coco 365',
    kind: 'offer' as const,
    quantity: 2,
    unitLabel: 'pcs',
    status: 'current' as const,
    shelfAmount: null,
    memberAmount: '14900',
    memberRequired: true,
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: null,
  }

  it('excludes member-only lines from the Non-member total and counts them separately', () => {
    const summary = computeShoppingSummary([regular, memberOnly], { isMember: false })

    expect(summary.verifiedSubtotalIdr).toBe('10000')
    expect(summary.pricedItemCount).toBe(1)
    expect(summary.unpricedCount).toBe(0)
    expect(summary.partiallyPricedCount).toBe(0)
    expect(summary.memberItemCount).toBe(0)
    expect(summary.memberOnlyExcludedCount).toBe(1)
    expect(summary.memberOnlyExcludedTotalIdr).toBe('29800')
    expect(summary.lines.find((line) => line.itemId === 'regular')).toMatchObject({
      pricedStatus: 'included',
      lineSubtotalIdr: '10000',
    })
    expect(summary.lines.find((line) => line.itemId === 'member-only')).toMatchObject({
      pricedStatus: 'excluded-member-only',
      lineSubtotalIdr: '29800',
      usedMemberPrice: true,
    })
    const includedTotal = summary.lines
      .filter(
        (line) => line.pricedStatus === 'included' || line.pricedStatus === 'partially-priced'
      )
      .reduce((sum, line) => sum + Number(line.lineSubtotalIdr ?? 0), 0)
    expect(String(includedTotal)).toBe(summary.verifiedSubtotalIdr)
    expect(
      summary.lines.filter((line) => line.pricedStatus === 'included').length +
        summary.lines.filter((line) => line.pricedStatus === 'partially-priced').length +
        summary.lines.filter((line) => line.pricedStatus === 'unpriced').length +
        summary.lines.filter((line) => line.pricedStatus === 'excluded-member-only').length
    ).toBe(summary.lines.length)
  })

  it('returns null subtotal with only excluded member-only lines (never Rp0)', () => {
    const summary = computeShoppingSummary([memberOnly], { isMember: false })

    expect(summary.verifiedSubtotalIdr).toBeNull()
    expect(summary.pricedItemCount).toBe(0)
    expect(summary.unpricedCount).toBe(0)
    expect(summary.memberOnlyExcludedCount).toBe(1)
    expect(summary.memberOnlyExcludedTotalIdr).toBe('29800')
    expect(summary.lines[0]).toMatchObject({
      pricedStatus: 'excluded-member-only',
      lineSubtotalIdr: '29800',
    })
  })

  it('excludes a member-only bundle at one bundle amount and keeps its warning', () => {
    const bundle = {
      ...memberOnly,
      id: 'member-bundle',
      quantity: 3,
      memberAmount: '15000',
      multiBuyQuantity: 2,
      multiBuyTotal: true,
    }

    const summary = computeShoppingSummary([bundle], { isMember: false })

    expect(summary.verifiedSubtotalIdr).toBeNull()
    expect(summary.memberOnlyExcludedCount).toBe(1)
    expect(summary.memberOnlyExcludedTotalIdr).toBe('15000')
    expect(summary.multiBuyWarnings).toHaveLength(1)
    expect(summary.lines[0]).toMatchObject({
      pricedStatus: 'excluded-member-only',
      lineSubtotalIdr: '15000',
      pricedQuantity: 2,
      unpricedQuantity: 1,
      usedMemberPrice: true,
    })
  })

  it('keeps an unmet member-only bundle unpriced instead of excluded', () => {
    const bundle = {
      ...memberOnly,
      id: 'member-bundle-shortfall',
      quantity: 1,
      memberAmount: '15000',
      multiBuyQuantity: 2,
      multiBuyTotal: true,
    }

    const summary = computeShoppingSummary([bundle], { isMember: false })

    expect(summary.verifiedSubtotalIdr).toBeNull()
    expect(summary.unpricedCount).toBe(1)
    expect(summary.partiallyPricedCount).toBe(0)
    expect(summary.memberOnlyExcludedCount).toBe(0)
    expect(summary.memberOnlyExcludedTotalIdr).toBeNull()
    expect(summary.multiBuyWarnings).toHaveLength(1)
    expect(summary.lines[0]).toMatchObject({
      pricedStatus: 'unpriced',
      lineSubtotalIdr: null,
    })
  })

  it('counts only included member-basis lines in the included member note (#1133 re-scope)', () => {
    // Under the default Member type, a member-only bundle below its minimum is
    // fully unpriced, so it must stay out of `memberItemCount` — the note
    // counts included lines only, never lines whose price is not in the total.
    const belowMinimum = {
      ...memberOnly,
      id: 'member-shortfall-member',
      quantity: 1,
      memberAmount: '15000',
      multiBuyQuantity: 2,
      multiBuyTotal: true,
    }

    const summary = computeShoppingSummary([belowMinimum])

    expect(summary.verifiedSubtotalIdr).toBeNull()
    expect(summary.pricedItemCount).toBe(0)
    expect(summary.unpricedCount).toBe(1)
    expect(summary.memberItemCount).toBe(0)
    expect(summary.memberOnlyExcludedCount).toBe(0)
    expect(summary.lines[0]).toMatchObject({
      pricedStatus: 'unpriced',
      usedMemberPrice: true,
    })
  })

  it('treats a member-only line without a computable amount as fully unpriced', () => {
    const summary = computeShoppingSummary(
      [{ ...memberOnly, shelfAmount: null, memberAmount: null }],
      { isMember: false }
    )

    expect(summary.verifiedSubtotalIdr).toBeNull()
    expect(summary.unpricedCount).toBe(1)
    expect(summary.memberOnlyExcludedCount).toBe(0)
    expect(summary.memberOnlyExcludedTotalIdr).toBeNull()
    expect(summary.lines[0]).toMatchObject({ pricedStatus: 'unpriced' })
  })

  it('keeps custom and non-current member-only lines unpriced under Non-member', () => {
    const summary = computeShoppingSummary(
      [
        { ...memberOnly, id: 'custom-member', kind: 'custom' },
        { ...memberOnly, id: 'expired-member', status: 'expired' },
      ],
      { isMember: false }
    )

    expect(summary.verifiedSubtotalIdr).toBeNull()
    expect(summary.unpricedCount).toBe(2)
    expect(summary.memberOnlyExcludedCount).toBe(0)
    expect(summary.memberOnlyExcludedTotalIdr).toBeNull()
    expect(summary.lines.every((line) => line.pricedStatus === 'unpriced')).toBe(true)
  })

  it('keeps the default Member option identical and includes member-only lines there', () => {
    const defaultResult = computeShoppingSummary([regular, memberOnly])
    expect(defaultResult).toEqual(computeShoppingSummary([regular, memberOnly], { isMember: true }))
    expect(defaultResult.verifiedSubtotalIdr).toBe('39800')
    expect(defaultResult.pricedItemCount).toBe(2)
    expect(defaultResult.memberItemCount).toBe(1)
    expect(defaultResult.memberOnlyExcludedCount).toBe(0)
    expect(defaultResult.memberOnlyExcludedTotalIdr).toBeNull()
    expect(defaultResult.lines.map((line) => line.pricedStatus)).toEqual(['included', 'included'])
  })

  it('keeps only-member-basis lines with memberRequired=false included (flag-driven)', () => {
    const memberBasisOnly = {
      ...memberOnly,
      id: 'member-basis-only',
      quantity: 1,
      memberAmount: '12500',
      memberRequired: false,
    }

    const summary = computeShoppingSummary([memberBasisOnly], { isMember: false })

    expect(summary.verifiedSubtotalIdr).toBe('12500')
    expect(summary.pricedItemCount).toBe(1)
    expect(summary.memberItemCount).toBe(1)
    expect(summary.memberOnlyExcludedCount).toBe(0)
    expect(summary.lines[0]).toMatchObject({
      pricedStatus: 'included',
      usedMemberPrice: true,
    })
  })

  it('excludes memberRequired lines even when a shelf amount exists (flag is the condition)', () => {
    const dualWithMemberRequired = {
      ...memberOnly,
      id: 'dual-required',
      quantity: 1,
      shelfAmount: '10000',
      memberAmount: '8000',
    }

    const summary = computeShoppingSummary([dualWithMemberRequired], { isMember: false })

    expect(summary.verifiedSubtotalIdr).toBeNull()
    expect(summary.memberOnlyExcludedCount).toBe(1)
    expect(summary.memberOnlyExcludedTotalIdr).toBe('8000')
    expect(summary.lines[0]).toMatchObject({
      pricedStatus: 'excluded-member-only',
      lineSubtotalIdr: '8000',
      usedMemberPrice: true,
    })
  })

  it('keeps status invariant and subtotal sum across every fixture in both price types', () => {
    for (const key of FIXTURE_KEYS) {
      const items = getCatalogFixture(key).shoppingItems ?? []
      for (const isMember of [true, false]) {
        const summary = computeShoppingSummary(items, { isMember })
        const statusCounts = {
          included: summary.lines.filter((line) => line.pricedStatus === 'included').length,
          'partially-priced': summary.lines.filter(
            (line) => line.pricedStatus === 'partially-priced'
          ).length,
          unpriced: summary.lines.filter((line) => line.pricedStatus === 'unpriced').length,
          'excluded-member-only': summary.lines.filter(
            (line) => line.pricedStatus === 'excluded-member-only'
          ).length,
          'excluded-pwp': summary.lines.filter((line) => line.pricedStatus === 'excluded-pwp')
            .length,
        }
        expect(statusCounts.included + statusCounts['partially-priced']).toBe(
          summary.pricedItemCount
        )
        expect(statusCounts.unpriced).toBe(summary.unpricedCount)
        expect(statusCounts['partially-priced']).toBe(summary.partiallyPricedCount)
        expect(statusCounts['excluded-member-only']).toBe(summary.memberOnlyExcludedCount)
        expect(statusCounts['excluded-pwp']).toBe(summary.pwpMinSpendWarnings.length)
        expect(
          statusCounts.included +
            statusCounts['partially-priced'] +
            statusCounts.unpriced +
            statusCounts['excluded-member-only'] +
            statusCounts['excluded-pwp']
        ).toBe(summary.lines.length)
        const includedTotal = summary.lines
          .filter(
            (line) => line.pricedStatus === 'included' || line.pricedStatus === 'partially-priced'
          )
          .reduce((sum, line) => sum + Number(line.lineSubtotalIdr ?? 0), 0)
        if (summary.verifiedSubtotalIdr === null) {
          expect(includedTotal).toBe(0)
        } else {
          expect(String(includedTotal)).toBe(summary.verifiedSubtotalIdr)
        }
      }
    }
  })
})
