import { describe, expect, it } from 'vite-plus/test'
import { RETAILER_SHORT_NAME_MAX_LENGTH, retailerShortName } from './retailer-short-name'

describe('retailerShortName', () => {
  it('maps known retailer slugs to their canonical one-line chip labels', () => {
    expect(
      retailerShortName({ retailerSlug: 'hijrah-meatshop', label: 'Hijrahfood Meatshop' })
    ).toBe('Hijrahfood')
    expect(retailerShortName({ retailerSlug: 'superindo', label: 'Superindo' })).toBe('Super Indo')
    expect(retailerShortName({ retailerSlug: 'lotte-mart', label: 'Lotte Mart' })).toBe('Lotte')
    expect(retailerShortName({ retailerSlug: 'indomaret', label: 'Indomaret' })).toBe('Indomaret')
  })

  it('normalizes slug casing and whitespace before matching', () => {
    expect(retailerShortName({ retailerSlug: ' SuperIndo ', label: 'Superindo' })).toBe(
      'Super Indo'
    )
    expect(retailerShortName({ retailerSlug: 'LOTTE-MART', label: 'Lotte Mart' })).toBe('Lotte')
  })

  it('falls back to the label first word and clamps it to the one-line limit', () => {
    expect(
      retailerShortName({ retailerSlug: 'unknown-grocer', label: '  Toko   Sejahtera  ' })
    ).toBe('Toko')
    expect(retailerShortName({ label: 'Supermarket Panjang Sekali' })).toBe('Supermarke')
    expect(retailerShortName({ label: '  Super Indo  ' })).toBe('Super Indo')
    expect(retailerShortName({ label: '   ' })).toBe('')
  })

  it('keeps every known short name within the at-most-10-character limit', () => {
    for (const slug of [
      'hijrah-meatshop',
      'superindo',
      'alfamart',
      'indomaret',
      'hypermart',
      'transmart',
      'lotte-mart',
      'meat-n-fresh',
      'national-grocer',
    ]) {
      const label = retailerShortName({ retailerSlug: slug, label: 'Fallback Label' })
      expect(Array.from(label).length, slug).toBeLessThanOrEqual(RETAILER_SHORT_NAME_MAX_LENGTH)
      expect(label, slug).not.toMatch(/\s{2,}/)
    }
  })
})
