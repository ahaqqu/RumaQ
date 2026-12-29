import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  computeMultiBuyPricing,
  computeOfferDiscountPercent,
  computeShoppingSummary,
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
  formatWibDate,
  formatWibDateRange,
  formatWibDayMonth,
  formatWibShortDateTime,
  sanitizePackLabel,
  stripLeadingBrand,
  stripPackCodeTokens,
  titleCaseBrand,
} from './truth-formatters'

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
    expect(formatSizeLabel('115gr')).toBe('115 g')
    expect(formatSizeLabel('500GR')).toBe('500 g')
    expect(formatSizeLabel('100g')).toBe('100 g')
    expect(formatSizeLabel('1KG')).toBe('1 kg')
    expect(formatSizeLabel('520ML')).toBe('520 ml')
    expect(formatSizeLabel('2l')).toBe('2 L')
    expect(formatSizeLabel('1 liter')).toBe('1 L')
    expect(formatSizeLabel('1.65 L')).toBe('1.65 L')
    expect(formatSizeLabel('5 × 85 g')).toBe('5 × 85 g')
    expect(formatSizeLabel('52 pcs')).toBe('52 pcs')
    expect(formatSizeLabel('200 sheets')).toBe('200 sheets')
    // Duplicate unit segments inside one size label collapse to one.
    expect(formatSizeLabel('1 kg · kg')).toBe('1 kg')
    expect(formatSizeLabel('100 g · 100g')).toBe('100 g')
    expect(formatSizeLabel(null)).toBe('')
    expect(formatSizeLabel('')).toBe('')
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
    expect(formatPackLabel('2 L', 'Pouch')).toBe('Pouch')
    expect(formatPackLabel('100 g', 'Pouch')).toBe('Pouch')
    expect(formatPackLabel('1 pouch', 'Pouch')).toBeNull()
    expect(formatPackLabel('1 kg', 'kg')).toBeNull()
    expect(formatPackLabel('100 g', '100g')).toBeNull()
    expect(formatPackLabel('2 L', 'ikt')).toBeNull()
    expect(formatPackLabel('500GR', 'Pack')).toBe('Pack')
  })

  it('assembles card descriptors without repeated units, packs or variants (issue #1039)', () => {
    expect(formatProductDescriptor({ sizeLabel: '1 kg', packLabel: 'kg', variant: 'Super' })).toBe(
      '1 kg · Super'
    )
    expect(formatProductDescriptor({ sizeLabel: '100 g', packLabel: '100g' })).toBe('100 g')
    expect(formatProductDescriptor({ sizeLabel: '100 g', packLabel: '100 g' })).toBe('100 g')
    expect(formatProductDescriptor({ sizeLabel: '115gr', packLabel: 'Pouch' })).toBe(
      '115 g · Pouch'
    )
    expect(
      formatProductDescriptor({ sizeLabel: '500GR', packLabel: 'ikt', variant: 'Original' })
    ).toBe('500 g · Original')
    expect(
      formatProductDescriptor({ sizeLabel: '200 sheets', packLabel: 'Pack', variant: '2 Ply' })
    ).toBe('200 sheets · Pack · 2 Ply')
    expect(formatProductDescriptor({ sizeLabel: '1 kg', packLabel: null, variant: '1 kg' })).toBe(
      '1 kg'
    )
    expect(formatProductDescriptor({})).toBe('')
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
    expect(formatProductDescriptor({ sizeLabel: '150GR', packLabel: 'pck' })).toBe('150 g')
    expect(formatProductDescriptor({ sizeLabel: '65ML', packLabel: 'pck' })).toBe('65 ml')
    expect(formatProductDescriptor({ sizeLabel: '900GR', packLabel: 'pck' })).toBe('900 g')
    expect(formatProductDescriptor({ sizeLabel: '200GR', packLabel: 'pck' })).toBe('200 g')
    expect(formatProductDescriptor({ sizeLabel: '150 g', packLabel: 'Pouch' })).toBe(
      '150 g · Pouch'
    )
    expect(formatProductDescriptor({ sizeLabel: '65 ml', packLabel: 'Botol' })).toBe(
      '65 ml · Botol'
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

  it('computes multi-buy bundle math for both total-price and per-unit-price bundles', () => {
    expect(computeMultiBuyPricing('30000', 2, true)).toEqual({
      bundleTotalIdr: '30000',
      perUnitIdr: '15000',
    })
    expect(computeMultiBuyPricing('15000', 2, false)).toEqual({
      bundleTotalIdr: '30000',
      perUnitIdr: '15000',
    })
    expect(computeMultiBuyPricing('30000', 2, null)).toBeNull()
  })

  it('computes shopping summary respecting quantity limits, multi-buy, member prices, and partial totals', () => {
    const summary = computeShoppingSummary([
      {
        id: '1',
        name: 'Sania 2L',
        kind: 'offer',
        quantity: 4,
        unitLabel: 'pcs',
        status: 'current',
        shelfAmount: '34900',
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: 2,
      },
      {
        id: '2',
        name: 'Indomie Bundle',
        kind: 'offer',
        quantity: 3,
        unitLabel: 'pcs',
        status: 'current',
        shelfAmount: '30000',
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: 2,
        multiBuyTotal: true,
        quantityLimit: null,
      },
      {
        id: '3',
        name: 'Member Cheese',
        kind: 'offer',
        quantity: 1,
        unitLabel: 'pcs',
        status: 'current',
        shelfAmount: null,
        memberAmount: '29900',
        memberRequired: true,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
      {
        id: '4',
        name: 'Garam Dapur',
        kind: 'custom',
        quantity: 1,
        unitLabel: null,
        status: 'current',
        shelfAmount: null,
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
      {
        id: '5',
        name: 'Expired Milk',
        kind: 'offer',
        quantity: 1,
        unitLabel: 'pcs',
        status: 'expired',
        shelfAmount: '18000',
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
    ])

    // 2*34900 (69800) + 1*30000 (30000) + 1*29900 (29900) = 129700
    expect(summary.verifiedSubtotalIdr).toBe('129700')
    expect(summary.pricedItemCount).toBe(3)
    // Item 1 overflow (2 pcs) and Item 2 remainder (1 pc) are partially priced;
    // Item 4 custom and Item 5 expired are fully unpriced (#1126 R1).
    expect(summary.unpricedCount).toBe(2)
    expect(summary.partiallyPricedCount).toBe(2)
    expect(summary.unreachableBundleWarnings).toEqual([])
    expect(summary.memberItemCount).toBe(1)
    expect(summary.overflowWarnings).toEqual([
      {
        itemId: '1',
        name: 'Sania 2L',
        quantity: 4,
        pricedQuantity: 2,
        overflowQuantity: 2,
        quantityLimit: 2,
        unitLabel: 'pcs',
      },
    ])
    expect(summary.multiBuyWarnings).toEqual([
      {
        itemId: '2',
        name: 'Indomie Bundle',
        quantity: 3,
        pricedQuantity: 2,
        unpricedQuantity: 1,
        unitLabel: 'pcs',
        bundleQuantity: 2,
      },
    ])
    expect(summary.lines.find((line) => line.itemId === '1')).toMatchObject({
      lineSubtotalIdr: '69800',
      pricedQuantity: 2,
      unpricedQuantity: 2,
      limitOverflowQuantity: 2,
      multiBuyUnpricedQuantity: 0,
    })
    expect(summary.lines.find((line) => line.itemId === '2')).toMatchObject({
      lineSubtotalIdr: '30000',
      pricedQuantity: 2,
      unpricedQuantity: 1,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 1,
    })
    expect(summary.lines.find((line) => line.itemId === '4')).toMatchObject({
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 0,
    })
  })

  it('separates multi-buy shortfall/remainder from quantity-limit overflow (#1167)', () => {
    const bundleBase = {
      name: 'Indomie Mi Instan Goreng Special 5×85 g',
      kind: 'offer' as const,
      unitLabel: 'pcs',
      status: 'current' as const,
      shelfAmount: '30000',
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: 2,
      multiBuyTotal: true,
      quantityLimit: null,
    }

    // qty 1 of Beli 2: the whole line is outside the bundle, so nothing is priced.
    const shortfall = computeShoppingSummary([{ ...bundleBase, id: 'shortfall', quantity: 1 }])
    expect(shortfall.verifiedSubtotalIdr).toBeNull()
    expect(shortfall.pricedItemCount).toBe(0)
    expect(shortfall.unpricedCount).toBe(1)
    expect(shortfall.partiallyPricedCount).toBe(0)
    expect(shortfall.overflowWarnings).toEqual([])
    expect(shortfall.unreachableBundleWarnings).toEqual([])
    expect(shortfall.multiBuyWarnings).toEqual([
      {
        itemId: 'shortfall',
        name: bundleBase.name,
        quantity: 1,
        pricedQuantity: 0,
        unpricedQuantity: 1,
        unitLabel: 'pcs',
        bundleQuantity: 2,
      },
    ])
    expect(shortfall.lines[0]).toEqual({
      itemId: 'shortfall',
      lineSubtotalIdr: null,
      pricedQuantity: 0,
      unpricedQuantity: 1,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 1,
      unreachableBundle: false,
      usedMemberPrice: false,
    })

    // qty 3 of Beli 2: one bundle is priced, the single remainder is unpriced.
    const remainder = computeShoppingSummary([{ ...bundleBase, id: 'remainder', quantity: 3 }])
    expect(remainder.verifiedSubtotalIdr).toBe('30000')
    expect(remainder.pricedItemCount).toBe(1)
    expect(remainder.unpricedCount).toBe(0)
    expect(remainder.partiallyPricedCount).toBe(1)
    expect(remainder.overflowWarnings).toEqual([])
    expect(remainder.unreachableBundleWarnings).toEqual([])
    expect(remainder.multiBuyWarnings).toEqual([
      {
        itemId: 'remainder',
        name: bundleBase.name,
        quantity: 3,
        pricedQuantity: 2,
        unpricedQuantity: 1,
        unitLabel: 'pcs',
        bundleQuantity: 2,
      },
    ])
    expect(remainder.lines[0]).toMatchObject({
      lineSubtotalIdr: '30000',
      pricedQuantity: 2,
      unpricedQuantity: 1,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 1,
      unreachableBundle: false,
    })

    // Quantity cap alone: only overflowWarnings carries the reason.
    const capOnly = computeShoppingSummary([
      {
        ...bundleBase,
        id: 'cap-only',
        quantity: 4,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: 2,
      },
    ])
    expect(capOnly.verifiedSubtotalIdr).toBe('60000')
    expect(capOnly.unpricedCount).toBe(0)
    expect(capOnly.partiallyPricedCount).toBe(1)
    expect(capOnly.overflowWarnings).toEqual([
      {
        itemId: 'cap-only',
        name: bundleBase.name,
        quantity: 4,
        pricedQuantity: 2,
        overflowQuantity: 2,
        quantityLimit: 2,
        unitLabel: 'pcs',
      },
    ])
    expect(capOnly.multiBuyWarnings).toEqual([])
    expect(capOnly.unreachableBundleWarnings).toEqual([])
    expect(capOnly.lines[0]).toMatchObject({
      pricedQuantity: 2,
      unpricedQuantity: 2,
      limitOverflowQuantity: 2,
      multiBuyUnpricedQuantity: 0,
    })

    // Both rules at once: cap keeps 4 eligible, Beli 3 prices 3 and leaves 1 remainder.
    const both = computeShoppingSummary([
      { ...bundleBase, id: 'both', quantity: 5, multiBuyQuantity: 3, quantityLimit: 4 },
    ])
    expect(both.verifiedSubtotalIdr).toBe('30000')
    expect(both.pricedItemCount).toBe(1)
    expect(both.unpricedCount).toBe(0)
    expect(both.partiallyPricedCount).toBe(1)
    expect(both.unreachableBundleWarnings).toEqual([])
    expect(both.overflowWarnings).toEqual([
      {
        itemId: 'both',
        name: bundleBase.name,
        quantity: 5,
        pricedQuantity: 3,
        overflowQuantity: 1,
        quantityLimit: 4,
        unitLabel: 'pcs',
      },
    ])
    expect(both.multiBuyWarnings).toEqual([
      {
        itemId: 'both',
        name: bundleBase.name,
        quantity: 5,
        pricedQuantity: 3,
        unpricedQuantity: 1,
        unitLabel: 'pcs',
        bundleQuantity: 3,
      },
    ])
    expect(both.lines[0]).toMatchObject({
      lineSubtotalIdr: '30000',
      pricedQuantity: 3,
      unpricedQuantity: 2,
      limitOverflowQuantity: 1,
      multiBuyUnpricedQuantity: 1,
      unreachableBundle: false,
    })

    // Cap below the bundle size: the bundle is unreachable, so one dedicated
    // warning replaces both overflow and shortfall (#1126 R2).
    const capShortfall = computeShoppingSummary([
      { ...bundleBase, id: 'cap-shortfall', quantity: 2, quantityLimit: 1 },
    ])
    expect(capShortfall.verifiedSubtotalIdr).toBeNull()
    expect(capShortfall.unpricedCount).toBe(1)
    expect(capShortfall.partiallyPricedCount).toBe(0)
    expect(capShortfall.overflowWarnings).toEqual([])
    expect(capShortfall.multiBuyWarnings).toEqual([])
    expect(capShortfall.unreachableBundleWarnings).toEqual([
      {
        itemId: 'cap-shortfall',
        name: bundleBase.name,
        quantity: 2,
        unitLabel: 'pcs',
        bundleQuantity: 2,
        quantityLimit: 1,
      },
    ])
    expect(capShortfall.lines[0]).toMatchObject({
      lineSubtotalIdr: null,
      pricedQuantity: 0,
      unpricedQuantity: 2,
      limitOverflowQuantity: 1,
      multiBuyUnpricedQuantity: 1,
      unreachableBundle: true,
    })

    // Per-unit bundle and unknown bundle semantics stay on the multi-buy reason.
    const perUnitShortfall = computeShoppingSummary([
      { ...bundleBase, id: 'per-unit', quantity: 1, multiBuyTotal: false },
    ])
    expect(perUnitShortfall.verifiedSubtotalIdr).toBeNull()
    expect(perUnitShortfall.unpricedCount).toBe(1)
    expect(perUnitShortfall.partiallyPricedCount).toBe(0)
    expect(perUnitShortfall.lines[0]).toMatchObject({
      pricedQuantity: 0,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 1,
      unreachableBundle: false,
    })

    const perUnitMet = computeShoppingSummary([
      { ...bundleBase, id: 'per-unit-met', quantity: 2, multiBuyTotal: false },
    ])
    expect(perUnitMet.verifiedSubtotalIdr).toBe('60000')
    expect(perUnitMet.unpricedCount).toBe(0)
    expect(perUnitMet.partiallyPricedCount).toBe(0)
    expect(perUnitMet.multiBuyWarnings).toEqual([])

    const unknownTotal = computeShoppingSummary([
      { ...bundleBase, id: 'unknown-total', quantity: 2, multiBuyTotal: null },
    ])
    expect(unknownTotal.verifiedSubtotalIdr).toBeNull()
    expect(unknownTotal.multiBuyWarnings).toEqual([
      {
        itemId: 'unknown-total',
        name: bundleBase.name,
        quantity: 2,
        pricedQuantity: 0,
        unpricedQuantity: 2,
        unitLabel: 'pcs',
        bundleQuantity: 2,
      },
    ])
    expect(unknownTotal.lines[0]).toMatchObject({
      pricedQuantity: 0,
      unpricedQuantity: 2,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 2,
    })
  })

  it('returns null subtotal when all shopping items lack verified current prices (never Rp0)', () => {
    const onlyUnpriced = computeShoppingSummary([
      {
        id: 'custom-1',
        name: 'Sabun Cuci',
        kind: 'custom',
        quantity: 1,
        status: 'current',
        shelfAmount: null,
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
    ])

    expect(onlyUnpriced.verifiedSubtotalIdr).toBeNull()
    expect(onlyUnpriced.pricedItemCount).toBe(0)
    expect(onlyUnpriced.unpricedCount).toBe(1)
    expect(onlyUnpriced.partiallyPricedCount).toBe(0)
  })

  it('splits fully unpriced from partially priced counts (#1126 R1)', () => {
    const bundle = {
      id: 'bundle',
      name: '365 Facial Tissue',
      kind: 'offer' as const,
      unitLabel: 'pcs',
      status: 'current' as const,
      shelfAmount: '36990',
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: 2,
      multiBuyTotal: true,
      quantityLimit: null,
    }

    // qty 1 of Beli 2: nothing is priced, so the line is fully unpriced.
    const belowMinimum = computeShoppingSummary([{ ...bundle, quantity: 1 }])
    expect(belowMinimum.verifiedSubtotalIdr).toBeNull()
    expect(belowMinimum.unpricedCount).toBe(1)
    expect(belowMinimum.partiallyPricedCount).toBe(0)

    // qty 3 of Beli 2: one bundle is priced, so the line is partially priced.
    const remainder = computeShoppingSummary([{ ...bundle, quantity: 3 }])
    expect(remainder.verifiedSubtotalIdr).toBe('36990')
    expect(remainder.pricedItemCount).toBe(1)
    expect(remainder.unpricedCount).toBe(0)
    expect(remainder.partiallyPricedCount).toBe(1)
    expect(remainder.lines[0]).toMatchObject({
      lineSubtotalIdr: '36990',
      pricedQuantity: 2,
      unpricedQuantity: 1,
      unreachableBundle: false,
    })

    const mixed = computeShoppingSummary([
      { ...bundle, id: 'partial', quantity: 3 },
      {
        ...bundle,
        id: 'custom',
        kind: 'custom',
        quantity: 1,
        shelfAmount: null,
        multiBuyQuantity: null,
        multiBuyTotal: null,
      },
      { ...bundle, id: 'expired', status: 'expired', quantity: 1 },
    ])
    expect(mixed.verifiedSubtotalIdr).toBe('36990')
    expect(mixed.pricedItemCount).toBe(1)
    expect(mixed.unpricedCount).toBe(2)
    expect(mixed.partiallyPricedCount).toBe(1)
    expect(mixed.lines.find((line) => line.itemId === 'custom')).toMatchObject({
      lineSubtotalIdr: null,
      pricedQuantity: 0,
      unreachableBundle: false,
    })
  })

  it('replaces overflow and shortfall warnings with one unreachable-bundle warning (#1126 R2)', () => {
    const unreachableBase = {
      id: 'unreachable',
      name: 'Indomie Mi Instan Goreng Special 5×85 g',
      kind: 'offer' as const,
      unitLabel: 'pcs',
      status: 'current' as const,
      shelfAmount: '30000',
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: 5,
      multiBuyTotal: true,
      quantityLimit: 4,
    }

    // Beli 5 / Maks. 4 at qty 5: no unit can get the promo price, so one R2
    // warning replaces both the overflow and shortfall warnings.
    const unreachable = computeShoppingSummary([{ ...unreachableBase, quantity: 5 }])
    expect(unreachable.verifiedSubtotalIdr).toBeNull()
    expect(unreachable.pricedItemCount).toBe(0)
    expect(unreachable.unpricedCount).toBe(1)
    expect(unreachable.partiallyPricedCount).toBe(0)
    expect(unreachable.overflowWarnings).toEqual([])
    expect(unreachable.multiBuyWarnings).toEqual([])
    expect(unreachable.unreachableBundleWarnings).toEqual([
      {
        itemId: 'unreachable',
        name: unreachableBase.name,
        quantity: 5,
        unitLabel: 'pcs',
        bundleQuantity: 5,
        quantityLimit: 4,
      },
    ])
    expect(unreachable.lines[0]).toEqual({
      itemId: 'unreachable',
      lineSubtotalIdr: null,
      pricedQuantity: 0,
      unpricedQuantity: 5,
      limitOverflowQuantity: 1,
      multiBuyUnpricedQuantity: 4,
      unreachableBundle: true,
      usedMemberPrice: false,
    })

    // Even below the limit the bundle is unreachable; still one R2 warning,
    // never the generic shortfall.
    const belowLimit = computeShoppingSummary([{ ...unreachableBase, quantity: 2 }])
    expect(belowLimit.verifiedSubtotalIdr).toBeNull()
    expect(belowLimit.unpricedCount).toBe(1)
    expect(belowLimit.partiallyPricedCount).toBe(0)
    expect(belowLimit.overflowWarnings).toEqual([])
    expect(belowLimit.multiBuyWarnings).toEqual([])
    expect(belowLimit.unreachableBundleWarnings).toEqual([
      {
        itemId: 'unreachable',
        name: unreachableBase.name,
        quantity: 2,
        unitLabel: 'pcs',
        bundleQuantity: 5,
        quantityLimit: 4,
      },
    ])
    expect(belowLimit.lines[0]).toMatchObject({
      lineSubtotalIdr: null,
      pricedQuantity: 0,
      unpricedQuantity: 2,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 2,
      unreachableBundle: true,
    })

    // Reachable bundle (Beli 2 / Maks. 4) at qty 5 keeps the overflow warning
    // only, prices the 4 eligible units, and never emits R2.
    const reachable = computeShoppingSummary([
      { ...unreachableBase, id: 'reachable', multiBuyQuantity: 2, quantity: 5 },
    ])
    expect(reachable.verifiedSubtotalIdr).toBe('60000')
    expect(reachable.unpricedCount).toBe(0)
    expect(reachable.partiallyPricedCount).toBe(1)
    expect(reachable.unreachableBundleWarnings).toEqual([])
    expect(reachable.overflowWarnings).toEqual([
      {
        itemId: 'reachable',
        name: unreachableBase.name,
        quantity: 5,
        pricedQuantity: 4,
        overflowQuantity: 1,
        quantityLimit: 4,
        unitLabel: 'pcs',
      },
    ])
    expect(reachable.multiBuyWarnings).toEqual([])
    expect(reachable.lines[0]).toMatchObject({
      lineSubtotalIdr: '60000',
      pricedQuantity: 4,
      unpricedQuantity: 1,
      limitOverflowQuantity: 1,
      multiBuyUnpricedQuantity: 0,
      unreachableBundle: false,
    })

    // Reachable both-rules case (Beli 3 / Maks. 4 at qty 5) still shows both.
    const both = computeShoppingSummary([
      { ...unreachableBase, id: 'both-reachable', multiBuyQuantity: 3, quantity: 5 },
    ])
    expect(both.verifiedSubtotalIdr).toBe('30000')
    expect(both.unpricedCount).toBe(0)
    expect(both.partiallyPricedCount).toBe(1)
    expect(both.unreachableBundleWarnings).toEqual([])
    expect(both.overflowWarnings).toHaveLength(1)
    expect(both.multiBuyWarnings).toHaveLength(1)

    // Never Rp0 when every line is unreachable or unpriced.
    const onlyUnpriced = computeShoppingSummary([
      { ...unreachableBase, quantity: 5 },
      {
        ...unreachableBase,
        id: 'custom',
        kind: 'custom',
        quantity: 1,
        shelfAmount: null,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
    ])
    expect(onlyUnpriced.verifiedSubtotalIdr).toBeNull()
    expect(onlyUnpriced.pricedItemCount).toBe(0)
    expect(onlyUnpriced.unpricedCount).toBe(2)
    expect(onlyUnpriced.partiallyPricedCount).toBe(0)
  })
})
