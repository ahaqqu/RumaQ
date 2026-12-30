import { describe, expect, test } from 'bun:test'
import {
  box2dToEvidenceBbox,
  isSafeToAutoSplit,
  multiBuyExceedsQuantityLimit,
  parseExtractionResponse,
  resolveValidDates,
  validateEvidenceBbox,
  validateExtractedTile,
  type ExtractedPricedTile,
} from './extraction-validator'

function baseTile(overrides: Partial<ExtractedPricedTile> = {}): ExtractedPricedTile {
  return {
    name: 'SANIA MINYAK GORENG PCH 2L',
    brand: 'SANIA',
    size: { raw: '2L', value: 2, unit: 'L' },
    pack: 'pch',
    form: null,
    variant: null,
    priceRoles: [
      {
        basis: 'shelf',
        amountIdr: 34900,
        literalPriceText: 'Rp/pch 34.900',
        perUnitBasis: null,
      },
    ],
    memberPrice: null,
    originalPrice: {
      amountIdr: 48900,
      literalPriceText: '48.900',
      referenceBasis: 'printed_original',
    },
    promoConditions: {
      promoLabels: ['SUPER PROMO'],
      multiBuy: null,
      paymentOrChannelCondition: null,
      regionalNote: null,
    },
    quantityLimit: null,
    validDates: {
      validFrom: '2026-12-03',
      validUntilInclusive: '2026-12-09',
      literalText: '3 - 9 Desember 2026',
      source: 'page_header',
    },
    expectedDisposition: 'accepted',
    expectedReasonCode: null,
    notes: null,
    ...overrides,
  }
}

describe('extraction-validator Gate C2 guards & pure validators', () => {
  test('accepts a clean tile with valid prices, dates, and bbox', () => {
    const res = validateExtractedTile(baseTile({ evidenceBbox: [0.1, 0.2, 0.4, 0.5] }), {
      printedPageValidity: null,
    })
    expect(res.disposition).toBe('accepted')
    expect(res.reasonCode).toBeNull()
    expect(res.warnings).toEqual([])
    expect(res.shelfPriceIdr).toBe(34900)
    expect(res.memberPriceIdr).toBeNull()
    expect(res.originalPriceIdr).toBe(48900)
    expect(res.evidenceBbox).toEqual([0.1, 0.2, 0.4, 0.5])
  })

  test('V-HARGA-MULAI forces quarantined + harga_mulai_unresolved_variant via literalPriceText, name, notes, or reasonCode', () => {
    const byLiteral = validateExtractedTile(
      baseTile({
        priceRoles: [
          {
            basis: 'shelf',
            amountIdr: 51900,
            literalPriceText: 'Harga Mulai Rp 51.900',
            perUnitBasis: null,
          },
        ],
      }),
      { printedPageValidity: null }
    )
    expect(byLiteral.disposition).toBe('quarantined')
    expect(byLiteral.reasonCode).toBe('harga_mulai_unresolved_variant')

    const byName = validateExtractedTile(baseTile({ name: 'MERRIES PANTS HARGA MULAI' }), {
      printedPageValidity: null,
    })
    expect(byName.disposition).toBe('quarantined')
    expect(byName.reasonCode).toBe('harga_mulai_unresolved_variant')

    const byNotes = validateExtractedTile(
      baseTile({ notes: 'Tile quotes HARGA   MULAI across variants' }),
      { printedPageValidity: null }
    )
    expect(byNotes.disposition).toBe('quarantined')
    expect(byNotes.reasonCode).toBe('harga_mulai_unresolved_variant')
  })

  test('V-MEMBER-CUE handles Page 13 Tile #45 (member/harga mulai + My Super Indo) and unverified member cues', () => {
    // Page 13 Tile #45 (ocr-high member variant: member basis with HARGA MULAI and no shelf price)
    const page13Tile45High = validateExtractedTile(
      baseTile({
        name: "MAMY POKO BABY DIAPERS PANTS EXTRA KERING M48'S, L42, XL 38, XXL34",
        brand: 'MAMY POKO',
        size: { raw: "M48'S, L42, XL 38, XXL34", value: null, unit: 'pcs' },
        pack: 'bag',
        priceRoles: [
          {
            basis: 'member',
            amountIdr: 71900,
            literalPriceText: 'Rp/bag HARGA MULAI 71.900',
            perUnitBasis: null,
          },
        ],
        memberPrice: {
          amountIdr: 71900,
          literalPriceText: 'Rp/bag HARGA MULAI 71.900',
          program: 'My Super Indo',
        },
        originalPrice: {
          amountIdr: 94990,
          literalPriceText: '94.990',
          referenceBasis: 'printed_original',
        },
        promoConditions: {
          promoLabels: ['DISKON 20%', 'HARGA MULAI'],
          multiBuy: null,
          paymentOrChannelCondition: 'My Super Indo',
          regionalNote: null,
        },
        expectedDisposition: 'accepted',
        expectedReasonCode: null,
      }),
      { printedPageValidity: null }
    )
    expect(page13Tile45High.disposition).toBe('quarantined')
    expect(page13Tile45High.reasonCode).toBe('harga_mulai_unresolved_variant')
    expect(page13Tile45High.warnings).toContain('member_basis_unverified')

    // Page 13 Tile #45 (gold/medium shape with shelf basis + My Super Indo channel condition + HARGA MULAI)
    const page13Tile45Gold = validateExtractedTile(
      baseTile({
        name: "MAMY POKO BABY DIAPERS PANTS EXTRA KERING M48'S, L42, XL 38, XXL34",
        brand: 'MAMY POKO',
        priceRoles: [
          {
            basis: 'shelf',
            amountIdr: 71900,
            literalPriceText: 'Rp/bag HARGA MULAI 71.900',
            perUnitBasis: null,
          },
        ],
        memberPrice: null,
        promoConditions: {
          promoLabels: ['DISKON 20%', 'HARGA MULAI'],
          multiBuy: null,
          paymentOrChannelCondition: 'My Super Indo',
          regionalNote: null,
        },
        expectedDisposition: 'quarantined',
        expectedReasonCode: 'harga_mulai_unresolved_variant',
        notes:
          'Member-only price (My Super Indo badge) with no shelf price printed and HARGA MULAI across multiple sizes.',
      }),
      { printedPageValidity: null }
    )
    expect(page13Tile45Gold.disposition).toBe('quarantined')
    expect(page13Tile45Gold.reasonCode).toBe('harga_mulai_unresolved_variant')
    expect(page13Tile45Gold.warnings).toContain('member_basis_unverified')

    // Member basis without shelf price and without member/app/poin cue in literalPriceText
    const unverifiedMember = validateExtractedTile(
      baseTile({
        name: 'NATURALLY FRESH ALPUKAT PANGERAN',
        brand: 'NATURALLY FRESH',
        size: { raw: '100g', value: 100, unit: 'g' },
        pack: '100g',
        priceRoles: [
          {
            basis: 'member',
            amountIdr: 2890,
            literalPriceText: '2.890',
            perUnitBasis: '100g',
          },
        ],
        memberPrice: {
          amountIdr: 2890,
          literalPriceText: '2.890',
          program: 'My Super Indo',
        },
        originalPrice: {
          amountIdr: 5990,
          literalPriceText: '5.990',
          referenceBasis: 'printed_original',
        },
      }),
      { printedPageValidity: null }
    )
    expect(unverifiedMember.disposition).toBe('quarantined')
    expect(unverifiedMember.warnings).toContain('member_basis_unverified')
    expect(unverifiedMember.reasonCode).toBe('member_only_no_shelf_price')
  })

  test('V-UNIT-BASIS-CONFLICT catches Page 8 Tile #14 (PCS in name with 100g perUnitBasis or unprinted 100g size)', () => {
    const page8Tile14 = validateExtractedTile(
      baseTile({
        name: 'IKAN FILLET PANGASIUS/DORI PCS',
        brand: null,
        size: { raw: '100g', value: 100, unit: 'g' },
        pack: null,
        form: 'fillet',
        variant: 'PANGASIUS/DORI',
        priceRoles: [
          {
            basis: 'member',
            amountIdr: 12500,
            literalPriceText: 'Rp/100gr 12.500 Member',
            perUnitBasis: '100g',
          },
        ],
        memberPrice: {
          amountIdr: 12500,
          literalPriceText: 'Rp/100gr 12.500 Member',
          program: 'My Super Indo',
        },
        originalPrice: {
          amountIdr: 17500,
          literalPriceText: '17.500',
          referenceBasis: 'printed_original',
        },
        expectedDisposition: 'accepted',
        expectedReasonCode: null,
      }),
      { printedPageValidity: null }
    )
    expect(page8Tile14.disposition).toBe('quarantined')
    expect(page8Tile14.reasonCode).toBe('unit_basis_conflict')
    expect(page8Tile14.warnings).toContain('member_only_no_shelf_price')

    // Legitimate snack with 100g explicitly in the product name and no weight perUnitBasis passes
    const valid100gPack = validateExtractedTile(
      baseTile({
        name: 'CHITATO CHIPS PCK 100GR',
        size: { raw: '100g', value: 100, unit: 'g' },
        priceRoles: [
          {
            basis: 'shelf',
            amountIdr: 12900,
            literalPriceText: 'Rp/pck 12.900',
            perUnitBasis: null,
          },
        ],
        originalPrice: null,
      }),
      { printedPageValidity: null }
    )
    expect(valid100gPack.disposition).toBe('accepted')
    expect(valid100gPack.reasonCode).toBeNull()
  })

  test('enforces IDR bounds [100..50_000_000], originalPrice > currentPrice, and memberPrice consistency', () => {
    const tooLow = validateExtractedTile(
      baseTile({
        priceRoles: [
          { basis: 'shelf', amountIdr: 50, literalPriceText: 'Rp 50', perUnitBasis: null },
        ],
        originalPrice: null,
      }),
      { printedPageValidity: null }
    )
    expect(tooLow.disposition).toBe('quarantined')
    expect(tooLow.reasonCode).toBe('price_out_of_bounds')

    const tooHigh = validateExtractedTile(
      baseTile({
        priceRoles: [
          {
            basis: 'shelf',
            amountIdr: 50_000_001,
            literalPriceText: 'Rp 50.000.001',
            perUnitBasis: null,
          },
        ],
        originalPrice: null,
      }),
      { printedPageValidity: null }
    )
    expect(tooHigh.disposition).toBe('quarantined')
    expect(tooHigh.reasonCode).toBe('price_out_of_bounds')

    const badOriginal = validateExtractedTile(
      baseTile({
        priceRoles: [
          { basis: 'shelf', amountIdr: 20000, literalPriceText: '20.000', perUnitBasis: null },
        ],
        originalPrice: {
          amountIdr: 20000,
          literalPriceText: '20.000',
          referenceBasis: 'printed_original',
        },
      }),
      { printedPageValidity: null }
    )
    expect(badOriginal.disposition).toBe('quarantined')
    expect(badOriginal.reasonCode).toBe('original_price_not_higher')

    const badMemberConsistency = validateExtractedTile(
      baseTile({
        priceRoles: [
          { basis: 'shelf', amountIdr: 20000, literalPriceText: '20.000', perUnitBasis: null },
          {
            basis: 'member',
            amountIdr: 18000,
            literalPriceText: '18.000 Member',
            perUnitBasis: null,
          },
        ],
        memberPrice: null,
      }),
      { printedPageValidity: null }
    )
    expect(badMemberConsistency.disposition).toBe('quarantined')
    expect(badMemberConsistency.reasonCode).toBe('member_price_inconsistent')
  })

  test('resolves strict ISO validDates (tile > page_header > campaign_cover) and quarantines missing/impossible dates', () => {
    const fromCover = resolveValidDates(null, null, {
      literalText: 'Cover 1 - 7 Des 2026',
      validFrom: '2026-12-01',
      validUntilInclusive: '2026-12-07',
    })
    expect(fromCover?.source).toBe('campaign_cover')

    const fromHeader = resolveValidDates(
      null,
      {
        rawText: 'Header 3 - 9 Des 2026',
        validFrom: '2026-12-03',
        validUntilInclusive: '2026-12-09',
      },
      { literalText: 'Cover', validFrom: '2026-12-01', validUntilInclusive: '2026-12-07' }
    )
    expect(fromHeader?.source).toBe('page_header')

    const impossibleDate = validateExtractedTile(
      baseTile({
        validDates: {
          validFrom: '2026-02-30',
          validUntilInclusive: '2026-03-02',
          literalText: '30 Feb',
          source: 'tile',
        },
      }),
      { printedPageValidity: null }
    )
    expect(impossibleDate.disposition).toBe('quarantined')
    expect(impossibleDate.reasonCode).toBe('missing_validity')
    expect(impossibleDate.resolvedValidDates).toBeNull()
  })

  test('quarantines ambiguous total multiBuy while preserving Beli 1 Gratis 1 with shelf unit price', () => {
    const ambiguous = validateExtractedTile(
      baseTile({
        priceRoles: [
          { basis: 'shelf', amountIdr: 16900, literalPriceText: '16.900', perUnitBasis: null },
        ],
        promoConditions: {
          promoLabels: ['2 Seharga'],
          multiBuy: {
            quantity: 2,
            basis: 'total',
            amountIdr: 16900,
            literalText: '2 Seharga 16.900',
          },
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
      }),
      { printedPageValidity: null }
    )
    expect(ambiguous.disposition).toBe('quarantined')
    expect(ambiguous.reasonCode).toBe('ambiguous_multi_buy')

    const beli1Gratis1 = validateExtractedTile(
      baseTile({
        priceRoles: [
          { basis: 'shelf', amountIdr: 13990, literalPriceText: '13.990', perUnitBasis: null },
        ],
        promoConditions: {
          promoLabels: ['1 GRATIS 1'],
          multiBuy: {
            quantity: 2,
            basis: 'total',
            amountIdr: 13990,
            literalText: '1 GRATIS 1 13.990',
          },
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
      }),
      { printedPageValidity: null }
    )
    expect(beli1Gratis1.disposition).toBe('accepted')
  })

  test('validates evidenceBbox and converts Gemini box2d [ymin, xmin, ymax, xmax] cleanly', () => {
    expect(validateEvidenceBbox([0, 0, 1, 1])).toEqual([0, 0, 1, 1])
    expect(validateEvidenceBbox([0.1, 0.2, 0.5, 0.8])).toEqual([0.1, 0.2, 0.5, 0.8])
    expect(validateEvidenceBbox([null, 0.2, 0.5, 0.8])).toBeNull()
    expect(validateEvidenceBbox([Number.NaN, 0.2, 0.5, 0.8])).toBeNull()
    expect(validateEvidenceBbox([0.5, 0.2, 0.5, 0.8])).toBeNull()
    expect(validateEvidenceBbox([0.1, 0.9, 0.5, 0.8])).toBeNull()
    expect(validateEvidenceBbox([-0.01, 0.2, 0.5, 0.8])).toBeNull()
    expect(validateEvidenceBbox([0.1, 0.2, 1.01, 0.8])).toBeNull()

    expect(box2dToEvidenceBbox([100, 200, 400, 800])).toEqual([0.2, 0.1, 0.8, 0.4])
    expect(box2dToEvidenceBbox([400, 200, 400, 800])).toBeNull()
    expect(box2dToEvidenceBbox([100, 900, 400, 800])).toBeNull()
    expect(box2dToEvidenceBbox([0, 0, 0, 0])).toBeNull()
    expect(box2dToEvidenceBbox([null, 0, 500, 500])).toBeNull()
  })

  test('validateExtractedTile converts snake_case box_2d and preserves precedence evidenceBbox > box2d > box_2d', () => {
    const fromSnakeCase = validateExtractedTile(baseTile({ box_2d: [100, 200, 300, 400] }), {
      printedPageValidity: null,
    })
    expect(fromSnakeCase.evidenceBbox).toEqual([0.2, 0.1, 0.4, 0.3])

    const box2dOverSnakeCase = validateExtractedTile(
      baseTile({ box2d: [100, 200, 300, 400], box_2d: [500, 500, 800, 800] }),
      { printedPageValidity: null }
    )
    expect(box2dOverSnakeCase.evidenceBbox).toEqual([0.2, 0.1, 0.4, 0.3])

    const evidenceBboxOverAll = validateExtractedTile(
      baseTile({
        evidenceBbox: [0.05, 0.15, 0.25, 0.35],
        box2d: [100, 200, 300, 400],
        box_2d: [500, 500, 800, 800],
      }),
      { printedPageValidity: null }
    )
    expect(evidenceBboxOverAll.evidenceBbox).toEqual([0.05, 0.15, 0.25, 0.35])

    const invalidEvidenceFallbackToSnakeCase = validateExtractedTile(
      baseTile({
        evidenceBbox: [0.5, 0.2, 0.5, 0.8],
        box_2d: [100, 200, 300, 400],
      }),
      { printedPageValidity: null }
    )
    expect(invalidEvidenceFallbackToSnakeCase.evidenceBbox).toEqual([0.2, 0.1, 0.4, 0.3])
  })

  test('parseExtractionResponse distinguishes invalid_json, schema_failed, and parsed', () => {
    expect(parseExtractionResponse('{not json').status).toBe('invalid_json')
    expect(parseExtractionResponse(JSON.stringify({ pageType: 'product_grid' })).status).toBe(
      'schema_failed'
    )
    expect(
      parseExtractionResponse(
        JSON.stringify({
          printedPageValidity: null,
          pageType: 'product_grid',
          regions: { pricedTiles: [], noPriceRegions: [], deliberateOmissions: [] },
        })
      ).status
    ).toBe('schema_failed')

    const ok = parseExtractionResponse(
      JSON.stringify({
        printedPageValidity: null,
        pageType: 'product_grid',
        regions: { pricedTiles: [baseTile()], noPriceRegions: [], deliberateOmissions: [] },
      })
    )
    expect(ok.status).toBe('parsed')
  })

  test('quarantines and nulls out-of-bounds/non-integer prices, multiBuy.quantity < 2, and quantityLimit.maxQty < 1', () => {
    const res = validateExtractedTile(
      baseTile({
        priceRoles: [
          { basis: 'shelf', amountIdr: -500, literalPriceText: '-500', perUnitBasis: null },
        ],
        originalPrice: {
          amountIdr: -100,
          literalPriceText: '-100',
          referenceBasis: 'printed_original',
        },
        promoConditions: {
          promoLabels: [],
          multiBuy: {
            quantity: 1,
            amountIdr: 15000,
            basis: 'per_unit',
            literalText: 'Beli 1 Rp 15.000',
          },
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
        quantityLimit: {
          maxQty: 0,
          unit: 'pcs',
          scope: 'unspecified',
          literalText: 'maks 0',
        },
      }),
      { printedPageValidity: null }
    )
    expect(res.disposition).toBe('quarantined')
    expect(res.shelfPriceIdr).toBeNull()
    expect(res.originalPriceIdr).toBeNull()
    expect(res.warnings).toContain('invalid_multi_buy_quantity')
    expect(res.warnings).toContain('invalid_quantity_limit')

    const floatQty = validateExtractedTile(
      baseTile({
        promoConditions: {
          promoLabels: [],
          multiBuy: {
            quantity: 2.5,
            amountIdr: 30000,
            basis: 'per_unit',
            literalText: '2.5x',
          },
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
      }),
      { printedPageValidity: null }
    )
    expect(floatQty.disposition).toBe('quarantined')
    expect(floatQty.reasonCode).toBe('invalid_multi_buy_quantity')
  })

  test('quarantines unreachable multiBuy when quantity > quantityLimit (Indomie Beli 5 vs Maks 4)', () => {
    const beli5Maks4 = validateExtractedTile(
      baseTile({
        name: 'Indomie Mi Goreng',
        priceRoles: [
          { basis: 'shelf', amountIdr: 26320, literalPriceText: 'Rp 26.320', perUnitBasis: null },
        ],
        promoConditions: {
          promoLabels: ['Beli 5'],
          multiBuy: {
            quantity: 5,
            basis: 'total',
            amountIdr: 115900,
            literalText: 'Beli 5 Rp 115.900',
          },
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
        quantityLimit: {
          maxQty: 4,
          unit: 'pcs',
          scope: 'per_transaction',
          literalText: 'Maks. 4 pcs/transaksi',
        },
      }),
      { printedPageValidity: null }
    )
    expect(beli5Maks4.disposition).toBe('quarantined')
    expect(beli5Maks4.reasonCode).toBe('multi_buy_exceeds_quantity_limit')

    // Equality is reachable: bundle minimum 5 with a cap of 5 stays accepted.
    const equalBoundary = validateExtractedTile(
      baseTile({
        priceRoles: [
          { basis: 'shelf', amountIdr: 26320, literalPriceText: 'Rp 26.320', perUnitBasis: null },
        ],
        promoConditions: {
          promoLabels: ['Beli 5'],
          multiBuy: {
            quantity: 5,
            basis: 'total',
            amountIdr: 115900,
            literalText: 'Beli 5 Rp 115.900',
          },
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
        quantityLimit: {
          maxQty: 5,
          unit: 'pcs',
          scope: 'per_transaction',
          literalText: 'Maks. 5 pcs/transaksi',
        },
      }),
      { printedPageValidity: null }
    )
    expect(equalBoundary.disposition).toBe('accepted')
    expect(equalBoundary.reasonCode).toBeNull()
    expect(equalBoundary.warnings).not.toContain('multi_buy_exceeds_quantity_limit')

    // Either field missing removes the contradiction.
    const multiBuyOnly = validateExtractedTile(
      baseTile({
        priceRoles: [
          { basis: 'shelf', amountIdr: 26320, literalPriceText: 'Rp 26.320', perUnitBasis: null },
        ],
        promoConditions: {
          promoLabels: ['Beli 5'],
          multiBuy: {
            quantity: 5,
            basis: 'total',
            amountIdr: 115900,
            literalText: 'Beli 5 Rp 115.900',
          },
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
        quantityLimit: null,
      }),
      { printedPageValidity: null }
    )
    expect(multiBuyOnly.disposition).toBe('accepted')

    const limitOnly = validateExtractedTile(
      baseTile({
        quantityLimit: {
          maxQty: 4,
          unit: 'pcs',
          scope: 'per_transaction',
          literalText: 'Maks. 4 pcs/transaksi',
        },
      }),
      { printedPageValidity: null }
    )
    expect(limitOnly.disposition).toBe('accepted')
  })

  test('applies multi_buy_exceeds_quantity_limit to every quantityLimit scope', () => {
    for (const scope of ['per_transaction', 'per_day', 'unspecified'] as const) {
      const res = validateExtractedTile(
        baseTile({
          priceRoles: [
            { basis: 'shelf', amountIdr: 26320, literalPriceText: 'Rp 26.320', perUnitBasis: null },
          ],
          promoConditions: {
            promoLabels: ['Beli 5'],
            multiBuy: {
              quantity: 5,
              basis: 'total',
              amountIdr: 115900,
              literalText: 'Beli 5 Rp 115.900',
            },
            paymentOrChannelCondition: null,
            regionalNote: null,
          },
          quantityLimit: {
            maxQty: 4,
            unit: 'pcs',
            scope,
            literalText: 'Maks. 4 pcs',
          },
        }),
        { printedPageValidity: null }
      )
      expect(res.disposition).toBe('quarantined')
      expect(res.reasonCode).toBe('multi_buy_exceeds_quantity_limit')
    }
  })

  test('multi-buy reachability helper ignores null and invalid values', () => {
    expect(multiBuyExceedsQuantityLimit(5, 4)).toBe(true)
    expect(multiBuyExceedsQuantityLimit(5, 5)).toBe(false)
    expect(multiBuyExceedsQuantityLimit(4, 5)).toBe(false)
    expect(multiBuyExceedsQuantityLimit(null, 4)).toBe(false)
    expect(multiBuyExceedsQuantityLimit(5, null)).toBe(false)
    expect(multiBuyExceedsQuantityLimit(undefined, undefined)).toBe(false)
    expect(multiBuyExceedsQuantityLimit(2.5, 1)).toBe(false)
    expect(multiBuyExceedsQuantityLimit(1, 0)).toBe(false)
    expect(multiBuyExceedsQuantityLimit(5, 0)).toBe(false)
    expect(multiBuyExceedsQuantityLimit(Number.NaN, 4)).toBe(false)

    // Invalid values keep their existing invalid_* reason codes without the unreachable warning.
    const invalidQty = validateExtractedTile(
      baseTile({
        promoConditions: {
          promoLabels: [],
          multiBuy: {
            quantity: 2.5,
            basis: 'per_unit',
            amountIdr: 30000,
            literalText: '2.5x',
          },
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
        quantityLimit: {
          maxQty: 4,
          unit: 'pcs',
          scope: 'unspecified',
          literalText: 'maks 4',
        },
      }),
      { printedPageValidity: null }
    )
    expect(invalidQty.disposition).toBe('quarantined')
    expect(invalidQty.reasonCode).toBe('invalid_multi_buy_quantity')
    expect(invalidQty.warnings).not.toContain('multi_buy_exceeds_quantity_limit')

    const invalidLimit = validateExtractedTile(
      baseTile({
        promoConditions: {
          promoLabels: [],
          multiBuy: {
            quantity: 5,
            basis: 'per_unit',
            amountIdr: 30000,
            literalText: 'Beli 5',
          },
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
        quantityLimit: {
          maxQty: 0,
          unit: 'pcs',
          scope: 'unspecified',
          literalText: 'maks 0',
        },
      }),
      { printedPageValidity: null }
    )
    expect(invalidLimit.disposition).toBe('quarantined')
    expect(invalidLimit.reasonCode).toBe('invalid_quantity_limit')
    expect(invalidLimit.warnings).not.toContain('multi_buy_exceeds_quantity_limit')
  })

  test('recognizes PWP / Tebus Murah promos, parses minSpendIdr, and avoids false member_basis_unverified', () => {
    const pwpViaChannel = validateExtractedTile(
      baseTile({
        promoConditions: {
          promoLabels: ['Tebus Murah'],
          multiBuy: null,
          paymentOrChannelCondition: 'Minimal belanja Rp 120.000 di aplikasi My Super Indo',
          regionalNote: null,
        },
      }),
      { printedPageValidity: null }
    )
    expect(pwpViaChannel.disposition).toBe('accepted')
    expect(pwpViaChannel.reasonCode).toBeNull()
    expect(pwpViaChannel.warnings).not.toContain('member_basis_unverified')
    expect(pwpViaChannel.pwpMinSpendIdr).toBe(120000)

    const pwpExplicit = validateExtractedTile(
      baseTile({
        promoConditions: {
          promoLabels: ['PWP'],
          multiBuy: null,
          paymentOrChannelCondition: 'Khusus member My Super Indo',
          regionalNote: null,
          pwp: {
            minSpendIdr: 150000,
            literalText: 'PWP Min. Belanja Rp 150.000',
          },
        },
      }),
      { printedPageValidity: null }
    )
    expect(pwpExplicit.disposition).toBe('accepted')
    expect(pwpExplicit.pwpMinSpendIdr).toBe(150000)

    const pwpRegexFallback = validateExtractedTile(
      baseTile({
        promoConditions: {
          promoLabels: ['Purchase With Purchase'],
          multiBuy: null,
          paymentOrChannelCondition: null,
          regionalNote: null,
          pwp: {
            minSpendIdr: null,
            literalText: 'min. belanja Rp. 75.000',
          },
        },
      }),
      { printedPageValidity: null }
    )
    expect(pwpRegexFallback.disposition).toBe('accepted')
    expect(pwpRegexFallback.pwpMinSpendIdr).toBe(75000)

    const pwpWithoutMin = validateExtractedTile(
      baseTile({
        promoConditions: {
          promoLabels: ['PWP'],
          multiBuy: null,
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
      }),
      { printedPageValidity: null }
    )
    expect(pwpWithoutMin.disposition).toBe('accepted')
    expect(pwpWithoutMin.pwpMinSpendIdr).toBe(0)

    // Genuine unverified member-only price (not PWP) must STILL quarantine
    const genuineMemberOnly = validateExtractedTile(
      baseTile({
        priceRoles: [
          { basis: 'member', amountIdr: 19900, literalPriceText: '19.900', perUnitBasis: null },
        ],
        memberPrice: null,
        promoConditions: {
          promoLabels: [],
          multiBuy: null,
          paymentOrChannelCondition: null,
          regionalNote: null,
        },
      }),
      { printedPageValidity: null }
    )
    expect(genuineMemberOnly.disposition).toBe('quarantined')
    expect(genuineMemberOnly.warnings).toContain('member_basis_unverified')
  })

  test('isSafeToAutoSplit accepts only concrete, explicitly priced multi-size SKUs without blockers', () => {
    const validSplit = {
      isMultiSizeBundle: true,
      suggestedSplitSkus: [
        { name: 'Rinso Molto 700g', shelfPriceIdr: 22900, memberPriceIdr: null },
        { name: 'Rinso Molto 1.5kg', shelfPriceIdr: 42900, memberPriceIdr: 39900 },
      ],
      notes: null,
    }
    expect(isSafeToAutoSplit(validSplit, {})).toBe(true)
    expect(isSafeToAutoSplit({ ...validSplit, isMultiSizeBundle: false }, {})).toBe(false)
    expect(
      isSafeToAutoSplit(
        { ...validSplit, suggestedSplitSkus: [validSplit.suggestedSplitSkus[0]!] },
        {}
      )
    ).toBe(false)
    expect(
      isSafeToAutoSplit(
        {
          ...validSplit,
          suggestedSplitSkus: [
            { name: 'Rinso A', shelfPriceIdr: null, memberPriceIdr: null },
            { name: 'Rinso B', shelfPriceIdr: 42900, memberPriceIdr: null },
          ],
        },
        {}
      )
    ).toBe(false)
    expect(
      isSafeToAutoSplit(
        {
          ...validSplit,
          suggestedSplitSkus: [
            { name: 'Rinso A', shelfPriceIdr: 50, memberPriceIdr: null },
            { name: 'Rinso B', shelfPriceIdr: 42900, memberPriceIdr: null },
          ],
        },
        {}
      )
    ).toBe(false)
    expect(isSafeToAutoSplit(validSplit, { reasonCode: 'harga_mulai_unresolved_variant' })).toBe(
      false
    )
    expect(isSafeToAutoSplit({ ...validSplit, notes: 'missing_counts_verify_brochure' }, {})).toBe(
      false
    )
    expect(isSafeToAutoSplit({ ...validSplit, notes: 'harga_mulai_unresolved_variant' }, {})).toBe(
      false
    )
    expect(
      isSafeToAutoSplit(
        {
          ...validSplit,
          suggestedSplitSkus: [
            { name: '   ', shelfPriceIdr: 22900, memberPriceIdr: null },
            { name: 'Rinso Molto 1.5kg', shelfPriceIdr: 42900, memberPriceIdr: null },
          ],
        },
        {}
      )
    ).toBe(false)
    expect(
      isSafeToAutoSplit(
        {
          ...validSplit,
          suggestedSplitSkus: [
            { name: '', shelfPriceIdr: 22900, memberPriceIdr: null },
            { name: 'Rinso Molto 1.5kg', shelfPriceIdr: 42900, memberPriceIdr: null },
          ],
        },
        {}
      )
    ).toBe(false)
  })
})
