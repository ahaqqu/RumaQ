import { describe, expect, it } from 'bun:test'
import { computeCompatibleUnitMultiplier, matchProductsToCommodities } from './matcher'
import type { CommodityRecord, MatchableProductRow } from './types'

const COMMODITIES: CommodityRecord[] = [
  {
    id: '01930000-0000-7000-8000-000000002002',
    slug: 'beras-premium',
    displayNameId: 'Beras Premium',
    displayNameEn: 'Premium Rice',
    categoryGroup: 'beras',
    baseUnit: 'kg',
    hetIdr: 14900,
    hapMinIdr: null,
    hapMaxIdr: null,
    regulationRef: 'Perbadan No. 5/2024',
    plausibleMinIdr: 10000,
    plausibleMaxIdr: 30000,
    sortOrder: 20,
  },
  {
    id: '01930000-0000-7000-8000-000000002004',
    slug: 'minyakita',
    displayNameId: 'Minyak Goreng MinyakKita',
    displayNameEn: 'MinyakKita Cooking Oil',
    categoryGroup: 'minyak_gula',
    baseUnit: 'L',
    hetIdr: 15700,
    hapMinIdr: null,
    hapMaxIdr: null,
    regulationRef: 'Permendag No. 18/2024',
    plausibleMinIdr: 11000,
    plausibleMaxIdr: 28000,
    sortOrder: 40,
  },
  {
    id: '01930000-0000-7000-8000-000000002005',
    slug: 'minyak-curah',
    displayNameId: 'Minyak Goreng Curah',
    displayNameEn: 'Bulk Cooking Oil',
    categoryGroup: 'minyak_gula',
    baseUnit: 'kg',
    hetIdr: null,
    hapMinIdr: null,
    hapMaxIdr: null,
    regulationRef: null,
    plausibleMinIdr: 10000,
    plausibleMaxIdr: 30000,
    sortOrder: 50,
  },
  {
    id: '01930000-0000-7000-8000-000000002006',
    slug: 'minyak-kemasan',
    displayNameId: 'Minyak Goreng Kemasan',
    displayNameEn: 'Packaged Cooking Oil',
    categoryGroup: 'minyak_gula',
    baseUnit: 'L',
    hetIdr: null,
    hapMinIdr: null,
    hapMaxIdr: null,
    regulationRef: null,
    plausibleMinIdr: 13000,
    plausibleMaxIdr: 35000,
    sortOrder: 60,
  },
  {
    id: '01930000-0000-7000-8000-000000002009',
    slug: 'tepung-terigu',
    displayNameId: 'Tepung Terigu',
    displayNameEn: 'Wheat Flour',
    categoryGroup: 'minyak_gula',
    baseUnit: 'kg',
    hetIdr: null,
    hapMinIdr: null,
    hapMaxIdr: null,
    regulationRef: null,
    plausibleMinIdr: 7000,
    plausibleMaxIdr: 25000,
    sortOrder: 90,
  },
  {
    id: '01930000-0000-7000-8000-000000002011',
    slug: 'daging-ayam-ras',
    displayNameId: 'Daging Ayam Ras Segar',
    displayNameEn: 'Fresh Broiler Chicken',
    categoryGroup: 'protein',
    baseUnit: 'kg',
    hetIdr: null,
    hapMinIdr: 36000,
    hapMaxIdr: 40000,
    regulationRef: 'Perbadan No. 6/2024',
    plausibleMinIdr: 20000,
    plausibleMaxIdr: 65000,
    sortOrder: 110,
  },
  {
    id: '01930000-0000-7000-8000-000000002012',
    slug: 'ayam-broiler-ekor',
    displayNameId: 'Ayam Broiler Utuh',
    displayNameEn: 'Whole Broiler Chicken',
    categoryGroup: 'protein',
    baseUnit: 'ekor',
    hetIdr: null,
    hapMinIdr: null,
    hapMaxIdr: null,
    regulationRef: null,
    plausibleMinIdr: 22000,
    plausibleMaxIdr: 75000,
    sortOrder: 120,
  },
  {
    id: '01930000-0000-7000-8000-000000002013',
    slug: 'daging-sapi-murni',
    displayNameId: 'Daging Sapi Murni',
    displayNameEn: 'Pure Beef',
    categoryGroup: 'protein',
    baseUnit: 'kg',
    hetIdr: null,
    hapMinIdr: null,
    hapMaxIdr: null,
    regulationRef: null,
    plausibleMinIdr: 80000,
    plausibleMaxIdr: 220000,
    sortOrder: 130,
  },
  {
    id: '01930000-0000-7000-8000-000000002016',
    slug: 'ikan-lele',
    displayNameId: 'Ikan Lele',
    displayNameEn: 'Catfish',
    categoryGroup: 'protein',
    baseUnit: 'kg',
    hetIdr: null,
    hapMinIdr: null,
    hapMaxIdr: null,
    regulationRef: null,
    plausibleMinIdr: 15000,
    plausibleMaxIdr: 55000,
    sortOrder: 160,
  },
  {
    id: '01930000-0000-7000-8000-000000002019',
    slug: 'bawang-merah',
    displayNameId: 'Bawang Merah',
    displayNameEn: 'Shallots',
    categoryGroup: 'bumbu_sayur',
    baseUnit: 'kg',
    hetIdr: null,
    hapMinIdr: 36500,
    hapMaxIdr: 41500,
    regulationRef: 'Perbadan No. 11/2023',
    plausibleMinIdr: 12000,
    plausibleMaxIdr: 120000,
    sortOrder: 190,
  },
  {
    id: '01930000-0000-7000-8000-000000002028',
    slug: 'gas-lpg-3kg',
    displayNameId: 'Gas Elpiji 3 kg',
    displayNameEn: 'LPG 3 kg Cylinder',
    categoryGroup: 'energi_lain',
    baseUnit: 'tabung',
    hetIdr: null,
    hapMinIdr: null,
    hapMaxIdr: null,
    regulationRef: null,
    plausibleMinIdr: 15000,
    plausibleMaxIdr: 35000,
    sortOrder: 280,
  },
]

function makeProduct(
  overrides: Partial<MatchableProductRow> & { id: string; name: string }
): MatchableProductRow {
  return {
    brand: null,
    variant: null,
    form: null,
    sizeValue: null,
    sizeUnit: null,
    packCount: 1,
    packLabel: null,
    categorySlug: null,
    ...overrides,
  }
}

describe('deterministic commodity-product matcher', () => {
  it('computes strict compatible unit multipliers and rejects mismatched units or out-of-bounds sizes', () => {
    expect(computeCompatibleUnitMultiplier('kg', 500, 'g', 1)).toBe(0.5)
    expect(computeCompatibleUnitMultiplier('kg', 5000, 'g', 1)).toBe(5)
    expect(computeCompatibleUnitMultiplier('kg', 500, 'ml', 1)).toBeNull()
    expect(computeCompatibleUnitMultiplier('L', 1000, 'ml', 2)).toBe(2)
    expect(computeCompatibleUnitMultiplier('L', 1000, 'g', 1)).toBeNull()
    expect(computeCompatibleUnitMultiplier('ekor', 1, 'pcs', 1)).toBe(1)
    expect(computeCompatibleUnitMultiplier('ekor', 900, 'g', 1)).toBeNull()
    expect(computeCompatibleUnitMultiplier('kg', 10, 'g', 1)).toBeNull() // < 50g
  })

  it('matches staples with exact unit integrity and fails closed on processed goods or missing units', () => {
    const products: MatchableProductRow[] = [
      makeProduct({
        id: '01930000-0000-7000-8000-000000003001',
        brand: 'Sania',
        name: 'Minyak Goreng Pouch',
        sizeValue: 2000,
        sizeUnit: 'ml',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000003002',
        name: 'MinyakKita Pouch',
        sizeValue: 1000,
        sizeUnit: 'ml',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000003003',
        brand: 'Raja',
        name: 'Beras Premium Setra Ramos',
        sizeValue: 5000,
        sizeUnit: 'g',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000003004',
        name: 'Ayam Broiler Segar',
        sizeValue: 900,
        sizeUnit: 'g',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000003005',
        name: 'Ayam Broiler Utuh',
        sizeValue: 1,
        sizeUnit: 'pcs',
      }),
      // Fail-closed cases:
      makeProduct({
        id: '01930000-0000-7000-8000-000000003006',
        name: 'Bawang Merah Goreng Renyah',
        sizeValue: 100,
        sizeUnit: 'g',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000003007',
        name: 'Chicken Nugget Ayam Broiler',
        sizeValue: 500,
        sizeUnit: 'g',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000003008',
        name: 'Bawang Merah Segar',
        sizeValue: null,
        sizeUnit: null,
      }),
    ]

    const links = matchProductsToCommodities(products, COMMODITIES)
    expect(links).toEqual([
      {
        productId: '01930000-0000-7000-8000-000000003001',
        commodityId: '01930000-0000-7000-8000-000000002006', // minyak-kemasan
        unitMultiplier: 2,
      },
      {
        productId: '01930000-0000-7000-8000-000000003002',
        commodityId: '01930000-0000-7000-8000-000000002004', // minyakita
        unitMultiplier: 1,
      },
      {
        productId: '01930000-0000-7000-8000-000000003003',
        commodityId: '01930000-0000-7000-8000-000000002002', // beras-premium
        unitMultiplier: 5,
      },
      {
        productId: '01930000-0000-7000-8000-000000003004',
        commodityId: '01930000-0000-7000-8000-000000002011', // daging-ayam-ras (kg)
        unitMultiplier: 0.9,
      },
      {
        productId: '01930000-0000-7000-8000-000000003005',
        commodityId: '01930000-0000-7000-8000-000000002012', // ayam-broiler-ekor (ekor)
        unitMultiplier: 1,
      },
    ])
  })

  it('rejects real-world supermarket false positives, enforces categorySlug, and matches plain Segitiga Biru flour (A4)', () => {
    const products: MatchableProductRow[] = [
      // False positives that MUST return null:
      makeProduct({
        id: '01930000-0000-7000-8000-000000004001',
        name: 'Roti Tawar Pandan Wangi',
        sizeValue: 400,
        sizeUnit: 'g',
        categorySlug: 'roti-bakery-cake',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000004002',
        brand: 'Masako',
        name: 'Kaldu Rasa Daging Ayam',
        sizeValue: 250,
        sizeUnit: 'g',
        categorySlug: 'bumbu-bahan-masak',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000004003',
        name: 'Daging Sapi Wagyu Saikoro',
        sizeValue: 500,
        sizeUnit: 'g',
        categorySlug: 'sapi-beef',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000004004',
        name: 'Ikan Lele Goreng Matang',
        sizeValue: 500,
        sizeUnit: 'g',
        categorySlug: 'ikan-seafood',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000004005',
        name: 'Regulator Gas Elpiji 3 kg',
        sizeValue: 1,
        sizeUnit: 'pcs',
        categorySlug: 'perlengkapan-rumah',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000004006',
        brand: 'Barco',
        name: 'Minyak Goreng Kelapa',
        sizeValue: 1000,
        sizeUnit: 'ml',
        categorySlug: 'minyak-goreng',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000004007',
        name: 'Bawang Merah',
        sizeValue: 250,
        sizeUnit: 'g',
        categorySlug: 'snack', // incompatible category blocks match
      }),
      // Positive cases that MUST match:
      makeProduct({
        id: '01930000-0000-7000-8000-000000004008',
        brand: 'Bogasari Segitiga Biru',
        name: 'Tepung Terigu Serbaguna',
        sizeValue: 1000,
        sizeUnit: 'g',
        categorySlug: 'tepung-bahan-kue',
      }),
      makeProduct({
        id: '01930000-0000-7000-8000-000000004009',
        name: 'Bawang Merah.',
        sizeValue: 500,
        sizeUnit: 'g',
        categorySlug: 'sayuran',
      }),
    ]

    const links = matchProductsToCommodities(products, COMMODITIES)
    expect(links).toEqual([
      {
        productId: '01930000-0000-7000-8000-000000004008',
        commodityId: '01930000-0000-7000-8000-000000002009', // tepung-terigu
        unitMultiplier: 1,
      },
      {
        productId: '01930000-0000-7000-8000-000000004009',
        commodityId: '01930000-0000-7000-8000-000000002019', // bawang-merah
        unitMultiplier: 0.5,
      },
    ])
  })
})
