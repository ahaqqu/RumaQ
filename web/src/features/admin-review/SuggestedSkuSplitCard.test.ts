import { describe, expect, it } from 'vite-plus/test'
import type { AdminSuggestedSplitSkuDto } from '../../lib/admin-queries'
import {
  buildSplitLinesFromSuggestedSkus,
  formatCanonicalSizeDisplay,
  formatCanonicalSizeLabel,
  suggestedSkusToSplitLineDrafts,
} from './SuggestedSkuSplitCard'

const sku: AdminSuggestedSplitSkuDto = {
  brand: 'MamyPoko',
  name: 'Pants Boy & Girl',
  variant: 'L',
  sizeValue: 52,
  sizeUnit: 'pcs',
  packCount: 1,
  packLabel: 'Bag',
  form: 'Celana',
  shelfPriceIdr: 129900,
  memberPriceIdr: null,
}

describe('canonical vs display canonical size formatting (B1)', () => {
  it('keeps canonical payload text as pcs and requires an explicit locale for display', () => {
    expect(formatCanonicalSizeLabel(52, 'pcs', 1)).toBe('52 pcs')
    expect(formatCanonicalSizeLabel(52, 'pcs', 2)).toBe('2 × 52 pcs')
    expect(formatCanonicalSizeLabel(1500, 'g', 1)).toBe('1.5 kg')
    expect(formatCanonicalSizeLabel(2000, 'ml', 1)).toBe('2 L')
    expect(formatCanonicalSizeLabel(null, 'pcs', 1)).toBeNull()

    expect(formatCanonicalSizeDisplay(52, 'pcs', 1, 'id')).toBe('52 barang')
    expect(formatCanonicalSizeDisplay(52, 'pcs', 2, 'id')).toBe('2 × 52 barang')
    expect(formatCanonicalSizeDisplay(52, 'pcs', 1, 'en')).toBe('52 pcs')
    expect(formatCanonicalSizeDisplay(1500, 'g', 1, 'id')).toBe('1.5 kg')
    expect(formatCanonicalSizeDisplay(null, 'pcs', 1, 'id')).toBeNull()
  })

  it('keeps canonical pcs in split payload and draft builders', () => {
    expect(suggestedSkusToSplitLineDrafts([sku])[0]).toMatchObject({
      sizeRaw: '52 pcs',
      sizeUnit: 'pcs',
    })
    expect(buildSplitLinesFromSuggestedSkus([sku])[0]).toMatchObject({
      sizeRaw: '52 pcs',
      sizeUnit: 'pcs',
    })
  })
})
