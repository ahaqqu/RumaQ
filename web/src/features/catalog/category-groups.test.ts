import { describe, expect, it } from 'vite-plus/test'
import {
  CATEGORY_GROUPS,
  CATEGORY_GROUP_KEYS,
  categorySlugsForGroup,
  groupForSlug,
  resolveCategoryGroup,
} from './category-groups'

// The sealed v0.4 taxonomy buckets (49 slugs), copied from
// `server/migrations/20261212001001_phase5_extraction_matching_review.sql`
// (`app.categories`). A taxonomy bump must fail these tests loudly and update
// category-groups.ts with the new mapping.
const V04_TAXONOMY_SLUGS = [
  'sayuran',
  'buah',
  'telur',
  'susu-uht',
  'susu-formula',
  'makanan-bayi',
  'popok-perlengkapan-bayi',
  'ayam-unggas',
  'sapi-beef',
  'ikan-seafood',
  'makanan-beku',
  'makanan-siap-saji',
  'makanan-hewan',
  'beras',
  'minyak-goreng',
  'mi-instan-pasta',
  'tepung-bahan-kue',
  'kacang-bijian',
  'bumbu-bahan-masak',
  'saus-kecap',
  'keju-yogurt',
  'snack',
  'es-krim-dessert',
  'roti-bakery-cake',
  'suplemen-herbal-obat',
  'teh-kopi',
  'minuman-lain',
  'kosmetik',
  'alat-mandi',
  'parfum-deodoran',
  'pewangi-ruangan',
  'perawatan-mulut',
  'pembalut',
  'alat-tulis-kantor',
  'tissue-towel',
  'cuci-baju',
  'cuci-piring',
  'pembersih-rumah',
  'elektronik',
  'alat-makan',
  'perlengkapan-rumah',
  'pakaian',
  'pakaian-dalam',
  'alas-kaki',
  'mainan',
  'otomotif',
  'cocok-tanam',
  'pembasmi-serangga',
  'lainnya',
] as const

const EXPECTED_GROUPS = {
  sembako: [
    'beras',
    'minyak-goreng',
    'mi-instan-pasta',
    'tepung-bahan-kue',
    'kacang-bijian',
    'bumbu-bahan-masak',
    'saus-kecap',
  ],
  camilan: ['snack', 'es-krim-dessert', 'roti-bakery-cake'],
  'buah-sayur': ['buah', 'sayuran'],
  'daging-ikan-telur': ['telur', 'ayam-unggas', 'sapi-beef', 'ikan-seafood'],
  'susu-olah': ['susu-uht', 'keju-yogurt'],
  'makanan-beku-siap': ['makanan-beku', 'makanan-siap-saji'],
  minuman: ['teh-kopi', 'minuman-lain'],
  bayi: ['susu-formula', 'makanan-bayi', 'popok-perlengkapan-bayi'],
  'perawatan-diri': [
    'suplemen-herbal-obat',
    'kosmetik',
    'alat-mandi',
    'parfum-deodoran',
    'perawatan-mulut',
    'pembalut',
  ],
  'rumah-tangga': [
    'tissue-towel',
    'cuci-baju',
    'cuci-piring',
    'pembersih-rumah',
    'pewangi-ruangan',
    'pembasmi-serangga',
    'elektronik',
    'alat-makan',
    'perlengkapan-rumah',
    'alat-tulis-kantor',
  ],
  hewan: ['makanan-hewan'],
  lainnya: [
    'pakaian',
    'pakaian-dalam',
    'alas-kaki',
    'mainan',
    'otomotif',
    'cocok-tanam',
    'lainnya',
  ],
} as const

describe('category groups (#1082)', () => {
  it('maps all 49 sealed v0.4 taxonomy slugs exactly once across 12 unique ordered keys', () => {
    expect(V04_TAXONOMY_SLUGS).toHaveLength(49)
    expect(CATEGORY_GROUPS).toHaveLength(12)
    expect(CATEGORY_GROUP_KEYS).toEqual(Object.keys(EXPECTED_GROUPS))
    expect(new Set(CATEGORY_GROUP_KEYS).size).toBe(12)
    for (const group of CATEGORY_GROUPS) {
      expect(group.slugs, group.key).toEqual(EXPECTED_GROUPS[group.key])
    }
    const mappedSlugs = CATEGORY_GROUPS.flatMap((group) => group.slugs)
    expect(mappedSlugs).toHaveLength(V04_TAXONOMY_SLUGS.length)
    expect([...new Set(mappedSlugs)].sort()).toEqual([...V04_TAXONOMY_SLUGS].sort())
  })

  it('accepts only known group keys and ignores invalid or non-string values', () => {
    for (const key of CATEGORY_GROUP_KEYS) {
      expect(resolveCategoryGroup(key)).toBe(key)
    }
    for (const bad of [
      'snack',
      'Snack',
      'Sembako',
      ' sembako',
      'sembako ',
      'sembako,bayi',
      '123',
      '',
      '   ',
    ]) {
      expect(resolveCategoryGroup(bad), bad).toBeUndefined()
    }
    for (const bad of [undefined, null, 123, {}, []]) {
      expect(resolveCategoryGroup(bad)).toBeUndefined()
    }
  })

  it('expands each group key to its slugs and resolves slug membership uniquely', () => {
    for (const group of CATEGORY_GROUPS) {
      expect(categorySlugsForGroup(group.key)).toEqual(group.slugs)
      for (const slug of group.slugs) {
        expect(groupForSlug(slug)).toBe(group.key)
      }
    }
    expect(groupForSlug(null)).toBeUndefined()
    expect(groupForSlug(undefined)).toBeUndefined()
    expect(groupForSlug('bogus')).toBeUndefined()
  })
})
