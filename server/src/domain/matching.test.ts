import { describe, expect, test } from 'bun:test'
import {
  evaluateHardBlockingGates,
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
    expect(normalizePack('klg')).toBe('can')
    expect(normalizePack(null, 'ABC Kecap BTL 600ML')).toBe('bottle')
    expect(normalizeForm('Bubuk')).toBe('powder')
    expect(normalizeForm('cair')).toBe('liquid')
    expect(normalizeVariant('  Full   Cream ')).toBe('full cream')
    expect(normalizeVariant('   ')).toBeNull()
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
