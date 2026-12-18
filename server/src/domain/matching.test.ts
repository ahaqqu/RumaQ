import { describe, expect, test } from 'bun:test'
import {
  evaluateHardBlockingGates,
  formatCanonicalSizeLabel,
  normalizeBrand,
  normalizeForm,
  normalizeName,
  normalizePack,
  normalizeVariant,
  parseSizeTuple,
  resolveIdentityMatch,
  type MatchCandidateInput,
} from './matching'

function baseCandidate(overrides: Partial<MatchCandidateInput> = {}): MatchCandidateInput {
  return {
    productId: '01930000-0000-7000-8000-000000000101',
    name: 'Ultra Milk Susu UHT Full Cream 1 L',
    brand: 'Ultra',
    normalizedName: 'ultra milk susu uht full cream',
    normalizedBrand: 'ultra',
    sizeLabel: '1 L',
    sizeValue: 1000,
    sizeUnit: 'ml',
    packCount: 1,
    packLabel: 'tetrapak',
    form: 'liquid',
    variant: 'full cream',
    approved: true,
    trgmSimilarity: 0.95,
    aliasSimilarity: null,
    ...overrides,
  }
}

describe('domain matching normalization, hard blocking gates & dispositions', () => {
  test('normalizeBrand maps curated OCR typos and trims lowercase', () => {
    expect(normalizeBrand(' Lndomie ')).toBe('indomie')
    expect(normalizeBrand('S0SRO')).toBe('sosro')
    expect(normalizeBrand('Ultra  Jaya')).toBe('ultrajaya')
    expect(normalizeBrand(null)).toBe('')
  })

  test('normalizeName strips unit tokens and boilerplate cleanly while preserving packaging', () => {
    expect(normalizeName('SANIA Minyak Goreng 2L *selected item')).toBe('sania minyak goreng')
    expect(normalizeName('SANIA Minyak Goreng PCH 2L *selected item')).toBe(
      'sania minyak goreng pch'
    )
    expect(normalizeName("CHARMI Cotton Buds 36'S")).toBe('charmi cotton buds')
    expect(normalizeName('INDOMIE Goreng 5 x 85 g')).toBe('indomie goreng')
  })

  test('parseSizeTuple keeps per-pack sizeValue/sizeUnit separate from packCount', () => {
    expect(parseSizeTuple('6 x 200 ml')).toEqual({
      sizeValue: 200,
      sizeUnit: 'ml',
      packCount: 6,
    })
    expect(parseSizeTuple('2 kg')).toEqual({
      sizeValue: 2000,
      sizeUnit: 'g',
      packCount: 1,
    })
    expect(parseSizeTuple('2 kgs')).toEqual({
      sizeValue: 2000,
      sizeUnit: 'g',
      packCount: 1,
    })
    expect(parseSizeTuple('1 KLG')).toBeNull()
    expect(normalizePack('klg')).toBe('can')
    expect(parseSizeTuple("36'S")).toEqual({
      sizeValue: 36,
      sizeUnit: 'pcs',
      packCount: 1,
    })
    expect(parseSizeTuple('1/2 kg')).toBeNull()
    expect(parseSizeTuple("M48'S, L42, XL 38")).toBeNull()
    expect(parseSizeTuple('0562 pcs')).toBeNull()
  })

  test('normalizePack, normalizeForm, and normalizeVariant canonicalize forms & packs', () => {
    expect(normalizePack('pch')).toBe('pouch')
    expect(normalizePack('tpk')).toBe('tetrapak')
    expect(normalizePack('Tepak')).toBe('tetrapak')
    expect(normalizePack('Cup')).toBe('cup')
    expect(normalizePack('Toples')).toBe('jar')
    expect(normalizePack('klg')).toBe('can')
    expect(normalizePack(null, 'ABC Kecap BTL 600ML')).toBe('bottle')
    expect(normalizeForm('Bubuk')).toBe('powder')
    expect(normalizeForm('cair')).toBe('liquid')
    expect(normalizeForm('Celana')).toBe('pants')
    expect(normalizeForm('Perekat')).toBe('tape')
    expect(normalizeVariant('  Full   Cream ')).toBe('full cream')
    expect(normalizeVariant('   ')).toBeNull()
  })

  test('formatCanonicalSizeLabel formats g/kg, ml/L, pcs, multipacks, and invalid inputs deterministically', () => {
    expect(formatCanonicalSizeLabel(85, 'g')).toBe('85 g')
    expect(formatCanonicalSizeLabel(540, 'g', 1)).toBe('540 g')
    expect(formatCanonicalSizeLabel(999, 'g', 1)).toBe('999 g')
    expect(formatCanonicalSizeLabel(100.5, 'g', 1)).toBe('100.5 g')
    expect(formatCanonicalSizeLabel(1000, 'g', 1)).toBe('1 kg')
    expect(formatCanonicalSizeLabel(1250, 'g', 1)).toBe('1.25 kg')
    expect(formatCanonicalSizeLabel(2000, 'g', 1)).toBe('2 kg')

    expect(formatCanonicalSizeLabel(250, 'ml', 1)).toBe('250 ml')
    expect(formatCanonicalSizeLabel(999, 'ml', 1)).toBe('999 ml')
    expect(formatCanonicalSizeLabel(1000, 'ml', 1)).toBe('1 L')
    expect(formatCanonicalSizeLabel(1500, 'ml', 1)).toBe('1.5 L')
    expect(formatCanonicalSizeLabel(2000, 'ml', 1)).toBe('2 L')

    expect(formatCanonicalSizeLabel(52, 'pcs', 1)).toBe('52 pcs')
    expect(formatCanonicalSizeLabel(200, 'ml', 6)).toBe('6 × 200 ml')
    expect(formatCanonicalSizeLabel(85, 'g', 5)).toBe('5 × 85 g')
    expect(formatCanonicalSizeLabel(1500, 'ml', 2)).toBe('2 × 1.5 L')
    expect(formatCanonicalSizeLabel(10, 'pcs', 4)).toBe('4 × 10 pcs')

    expect(formatCanonicalSizeLabel(null, null, 1)).toBeNull()
    expect(formatCanonicalSizeLabel(250, null, 1)).toBeNull()
    expect(formatCanonicalSizeLabel(null, 'ml', 1)).toBeNull()
    expect(formatCanonicalSizeLabel(0, 'g', 1)).toBeNull()
    expect(formatCanonicalSizeLabel(-10, 'ml', 1)).toBeNull()
    expect(formatCanonicalSizeLabel(Number.NaN, 'g', 1)).toBeNull()
    expect(formatCanonicalSizeLabel(200, 'ml', 0)).toBeNull()
    expect(formatCanonicalSizeLabel(200, 'ml', 1.5)).toBeNull()
  })

  test('B4 gate handles newly mapped packaging (cup, toples, tepak) and diaper forms (celana, perekat)', () => {
    const tepakMatch = evaluateHardBlockingGates(
      {
        rawName: 'Ultra Milk Susu UHT Full Cream 1 L',
        rawBrand: 'Ultra',
        sizeRaw: '1 L',
        packLabel: 'Tepak',
        form: 'Cair',
        variant: 'Full Cream',
      },
      baseCandidate()
    )
    expect(tepakMatch.blockingPassed).toBe(true)

    const cupVsPouch = evaluateHardBlockingGates(
      {
        rawName: 'Pop Mie Goreng 75 g',
        rawBrand: 'Pop Mie',
        sizeValue: 75,
        sizeUnit: 'g',
        packCount: 1,
        packLabel: 'Cup',
      },
      baseCandidate({
        name: 'Pop Mie Goreng',
        brand: 'Pop Mie',
        normalizedName: 'pop mie goreng',
        normalizedBrand: 'pop mie',
        sizeValue: 75,
        sizeUnit: 'g',
        sizeLabel: '75 g',
        packLabel: 'Pouch',
        form: null,
        variant: null,
      })
    )
    expect(cupVsPouch.blockingPassed).toBe(false)
    expect(cupVsPouch.blockingReasons).toContain('B4_FORM_OR_PACK_CONFLICT')

    const celanaVsPerekat = evaluateHardBlockingGates(
      {
        rawName: 'MamyPoko Pants Boy & Girl 52 pcs',
        rawBrand: 'MamyPoko',
        sizeValue: 52,
        sizeUnit: 'pcs',
        packCount: 1,
        packLabel: 'Bag',
        form: 'Celana',
        variant: 'L',
      },
      baseCandidate({
        name: 'Pants Boy & Girl',
        brand: 'MamyPoko',
        normalizedName: 'pants boy & girl',
        normalizedBrand: 'mamypoko',
        sizeValue: 52,
        sizeUnit: 'pcs',
        sizeLabel: '52 pcs',
        packLabel: 'Bag',
        form: 'Perekat',
        variant: 'L',
      })
    )
    expect(celanaVsPerekat.blockingPassed).toBe(false)
    expect(celanaVsPerekat.blockingReasons).toContain('B4_FORM_OR_PACK_CONFLICT')
  })

  test('fires B1–B5 hard blocking gates cleanly', () => {
    // B1_BRAND_CONFLICT
    const b1 = evaluateHardBlockingGates(
      { rawName: 'Susu UHT Full Cream 1 L', rawBrand: 'Frisian Flag', sizeRaw: '1 L' },
      baseCandidate()
    )
    expect(b1.blockingPassed).toBe(false)
    expect(b1.blockingReasons).toContain('B1_BRAND_CONFLICT')

    // B2_UNIT_TYPE_CONFLICT
    const b2 = evaluateHardBlockingGates(
      {
        rawName: 'Ultra Milk Susu Bubuk 1000g',
        rawBrand: 'Ultra',
        sizeRaw: '1000g',
        form: 'bubuk',
      },
      baseCandidate()
    )
    expect(b2.blockingPassed).toBe(false)
    expect(b2.blockingReasons).toContain('B2_UNIT_TYPE_CONFLICT')
    expect(b2.blockingReasons).toContain('B4_FORM_OR_PACK_CONFLICT')

    // B3_SIZE_OR_PACK_MISMATCH (6 x 200 ml vs 1 x 1200 ml, or 500 ml vs 1000 ml)
    const b3Multipack = evaluateHardBlockingGates(
      {
        rawName: 'Ultra Milk Susu UHT Full Cream 6 x 200 ml',
        rawBrand: 'Ultra',
        sizeRaw: '6 x 200 ml',
      },
      baseCandidate({ sizeValue: 1200, sizeUnit: 'ml', packCount: 1, sizeLabel: '1200 ml' })
    )
    expect(b3Multipack.blockingPassed).toBe(false)
    expect(b3Multipack.blockingReasons).toContain('B3_SIZE_OR_PACK_MISMATCH')

    // B4_FORM_OR_PACK_CONFLICT (pouch vs tetrapak)
    const b4Pack = evaluateHardBlockingGates(
      {
        rawName: 'Ultra Milk Susu UHT Full Cream PCH 1 L',
        rawBrand: 'Ultra',
        sizeRaw: '1 L',
        packLabel: 'pch',
      },
      baseCandidate()
    )
    expect(b4Pack.blockingPassed).toBe(false)
    expect(b4Pack.blockingReasons).toContain('B4_FORM_OR_PACK_CONFLICT')

    // B5_VARIANT_CONFLICT
    const b5 = evaluateHardBlockingGates(
      {
        rawName: 'Ultra Milk Susu UHT Coklat 1 L',
        rawBrand: 'Ultra',
        sizeRaw: '1 L',
        packLabel: 'tpk',
        variant: 'coklat',
      },
      baseCandidate()
    )
    expect(b5.blockingPassed).toBe(false)
    expect(b5.blockingReasons).toContain('B5_VARIANT_CONFLICT')
  })

  test('assigns fail-closed dispositions (multi_variant, new_product, ambiguous, attach_existing_approved)', () => {
    // 1. multi_variant_quarantine
    const multi = resolveIdentityMatch(
      {
        rawName: 'MERRIES BABY DIAPERS PANTS',
        expectedReasonCode: 'harga_mulai_unresolved_variant',
      },
      [baseCandidate()]
    )
    expect(multi.decision).toEqual({
      identityDisposition: 'multi_variant_quarantine',
      matchedProductId: null,
    })

    // 2. new_product_requires_approval when all candidates are blocked or none exist
    const blockedAll = resolveIdentityMatch(
      {
        rawName: 'Sania Minyak Goreng 2L',
        rawBrand: 'Sania',
        sizeRaw: '2L',
      },
      [baseCandidate()]
    )
    expect(blockedAll.decision).toEqual({
      identityDisposition: 'new_product_requires_approval',
      matchedProductId: null,
    })

    // 3. ambiguous_requires_review when unapproved or multiple passing candidates or low similarity
    const unapproved = resolveIdentityMatch(
      {
        rawName: 'Ultra Milk Susu UHT Full Cream 1 L',
        rawBrand: 'Ultra',
        sizeRaw: '1 L',
        packLabel: 'tpk',
        form: 'liquid',
        variant: 'full cream',
      },
      [baseCandidate({ approved: false })]
    )
    expect(unapproved.decision).toEqual({
      identityDisposition: 'ambiguous_requires_review',
      matchedProductId: null,
    })

    const multiUnblocked = resolveIdentityMatch(
      {
        rawName: 'Ultra Milk Susu UHT Full Cream 1 L',
        rawBrand: 'Ultra',
        sizeRaw: '1 L',
        packLabel: 'tpk',
        form: 'liquid',
        variant: 'full cream',
      },
      [
        baseCandidate({ productId: '01930000-0000-7000-8000-000000000101' }),
        baseCandidate({ productId: '01930000-0000-7000-8000-000000000102' }),
      ]
    )
    expect(multiUnblocked.decision).toEqual({
      identityDisposition: 'ambiguous_requires_review',
      matchedProductId: null,
    })

    // 4. attach_existing_approved via exact alias or sole exact approved match
    const exactAttach = resolveIdentityMatch(
      {
        rawName: 'Ultra Milk Susu UHT Full Cream 1 L',
        rawBrand: 'Ultra',
        sizeRaw: '1 L',
        packLabel: 'tpk',
        form: 'liquid',
        variant: 'full cream',
      },
      [baseCandidate({ exactAliasMatch: true })]
    )
    expect(exactAttach.decision).toEqual({
      identityDisposition: 'attach_existing_approved',
      matchedProductId: '01930000-0000-7000-8000-000000000101',
    })
  })
})
