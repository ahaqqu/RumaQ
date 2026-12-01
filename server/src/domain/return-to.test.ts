import { describe, expect, test } from 'bun:test'
import { computeImportDiff, normalizeWatchKeyword, sanitizeReturnTo } from './index'

describe('sanitizeReturnTo', () => {
  test('accepts safe relative paths and query strings', () => {
    expect(sanitizeReturnTo('/')).toBe('/')
    expect(sanitizeReturnTo('/promos')).toBe('/promos')
    expect(sanitizeReturnTo('/promos?q=susu&sort=ending_soon')).toBe(
      '/promos?q=susu&sort=ending_soon'
    )
    expect(sanitizeReturnTo('/campaigns/01930000-0000-7000-8000-000000000001?regionId=1')).toBe(
      '/campaigns/01930000-0000-7000-8000-000000000001?regionId=1'
    )
    expect(sanitizeReturnTo('/watchlist')).toBe('/watchlist')
    expect(sanitizeReturnTo('/shopping')).toBe('/shopping')
    expect(sanitizeReturnTo('/profile#section')).toBe('/profile')
  })

  test('rejects non-strings, external origins, protocol-relative URLs, backslashes, control chars, oversized strings, and loop paths', () => {
    expect(sanitizeReturnTo(null)).toBeNull()
    expect(sanitizeReturnTo(undefined)).toBeNull()
    expect(sanitizeReturnTo('')).toBeNull()
    expect(sanitizeReturnTo('https://evil.example/promos')).toBeNull()
    expect(sanitizeReturnTo('http://rumaq.test/promos')).toBeNull()
    expect(sanitizeReturnTo('javascript:alert(1)')).toBeNull()
    expect(sanitizeReturnTo('promos')).toBeNull()
    expect(sanitizeReturnTo('//evil.example/promos')).toBeNull()
    expect(sanitizeReturnTo('///evil.example')).toBeNull()
    expect(sanitizeReturnTo('/\\evil.example')).toBeNull()
    expect(sanitizeReturnTo('/promos\\foo')).toBeNull()
    expect(sanitizeReturnTo('/promos\r\nSet-Cookie: bad=1')).toBeNull()
    expect(sanitizeReturnTo('/promos\x00')).toBeNull()
    expect(sanitizeReturnTo('/promos\x7f')).toBeNull()
    expect(sanitizeReturnTo('/' + 'a'.repeat(512))).toBeNull()
    expect(sanitizeReturnTo('/account/signin')).toBeNull()
    expect(sanitizeReturnTo('/account/signin?return_to=/promos')).toBeNull()
    expect(sanitizeReturnTo('/account/callback?code=1')).toBeNull()
    expect(sanitizeReturnTo('/account/logout')).toBeNull()
    expect(sanitizeReturnTo('/internal')).toBeNull()
    expect(sanitizeReturnTo('/internal/v1/runs')).toBeNull()
  })
})

describe('personal domain helpers', () => {
  test('normalizeWatchKeyword applies NFKC, trim, id-ID lowercase, and collapsed whitespace', () => {
    expect(normalizeWatchKeyword('  Susu   UHT\t\nFull Cream  ')).toBe('susu uht full cream')
    expect(normalizeWatchKeyword('Ｉｎｄｏｍｉｅ   Ｇｏｒｅｎｇ')).toBe('indomie goreng')
  })

  test('computeImportDiff deduplicates watches/lists, surfaces invalid IDs, and detects material conflict', () => {
    const prodA = '01930000-0000-7000-8000-000000000001'
    const prodB = '01930000-0000-7000-8000-000000000002'
    const prodMissing = '01930000-0000-7000-8000-000000000003'
    const offerA = '01930000-0000-7000-8000-000000000011'
    const offerMissing = '01930000-0000-7000-8000-000000000012'
    const regionBad = '01930000-0000-7000-8000-000000000021'

    const diff = computeImportDiff({
      snapshot: {
        schemaVersion: 1,
        settings: { locale: 'en', retailerRegionId: regionBad },
        watchlist: [
          { kind: 'product', productId: prodA },
          { kind: 'product', productId: prodB },
          { kind: 'product', productId: prodMissing },
          { kind: 'keyword', keyword: '  BERAS   Pandan ' },
          { kind: 'keyword', keyword: 'Minyak Goreng' },
        ],
        shoppingList: [
          { kind: 'offer', offerId: offerA, quantity: 2 },
          { kind: 'offer', offerId: offerMissing },
          { kind: 'custom', customLabel: 'Telur Ayam' },
        ],
      },
      existingSettings: { locale: 'id', retailerRegionId: null },
      existingWatchItems: [
        { kind: 'product', productId: prodA, keywordNormalized: null },
        { kind: 'keyword', productId: null, keywordNormalized: 'beras pandan' },
      ],
      existingDefaultListItems: [
        { kind: 'custom', offerId: null, productId: null, customLabel: 'Gula Pasir' },
      ],
      validRegionIds: new Set(),
      validProductIds: new Set([prodA, prodB]),
      validOfferIds: new Set([offerA]),
    })

    expect(diff.settings).toEqual({
      hasExistingSettings: true,
      wouldApplyLocale: null,
      wouldApplyRegionId: null,
      invalidRetailerRegionId: regionBad,
    })
    expect(diff.watchlist.toAdd).toEqual([
      { kind: 'product', productId: prodB },
      { kind: 'keyword', keyword: 'Minyak Goreng', keywordNormalized: 'minyak goreng' },
    ])
    expect(diff.watchlist.alreadyPresent.length).toBe(2)
    expect(diff.watchlist.invalidProductIds).toEqual([prodMissing])
    expect(diff.shoppingList.hasMaterialConflict).toBe(true)
    expect(diff.shoppingList.recommendedStrategy).toBe('create_separate_list')
    expect(diff.shoppingList.invalidOfferIds).toEqual([offerMissing])
    expect(diff.shoppingList.toAdd.length).toBe(2)
  })
})
