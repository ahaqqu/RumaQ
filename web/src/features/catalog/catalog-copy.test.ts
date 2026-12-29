import { describe, expect, it } from 'vite-plus/test'
import { CATEGORY_LABELS_EN, formatCategorySlugLabel } from './catalog-copy'

// Snapshot of the sealed v0.4 taxonomy buckets seeded in
// `server/migrations/20261212001001_phase5_extraction_matching_review.sql`
// (`app.categories`), copied here because web has no runtime dependency on
// server internals. A taxonomy version bump is a coordinated change, so update
// this list (and CATEGORY_LABELS_EN) with it; the test below pins exact parity
// so a missing English label fails loudly.
const TAXONOMY_BUCKETS = [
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

describe('formatCategorySlugLabel (#1086)', () => {
  it('maps every sealed v0.4 taxonomy bucket to a non-empty English label', () => {
    expect(Object.keys(CATEGORY_LABELS_EN).sort()).toEqual([...TAXONOMY_BUCKETS].sort())
    for (const slug of TAXONOMY_BUCKETS) {
      const label = formatCategorySlugLabel(slug, 'en')
      expect(label).toBe(CATEGORY_LABELS_EN[slug])
      expect(label.length).toBeGreaterThan(0)
    }
  })

  it('uses the curated English label for the public fallback and chip categories', () => {
    expect(formatCategorySlugLabel('perawatan-mulut', 'en')).toBe('Oral Care')
    expect(formatCategorySlugLabel('alat-mandi', 'en')).toBe('Bath & Toiletries')
    expect(formatCategorySlugLabel('sayuran', 'en')).toBe('Vegetables')
    expect(formatCategorySlugLabel('buah', 'en')).toBe('Fruits')
    expect(formatCategorySlugLabel('makanan-beku', 'en')).toBe('Frozen Food')
    expect(formatCategorySlugLabel('snack', 'en')).toBe('Snacks')
    expect(formatCategorySlugLabel('lainnya', 'en')).toBe('Others')
  })

  it('keeps Indonesian output as the humanised slug', () => {
    expect(formatCategorySlugLabel('perawatan-mulut')).toBe('Perawatan Mulut')
    expect(formatCategorySlugLabel('perawatan-mulut', 'id')).toBe('Perawatan Mulut')
    expect(formatCategorySlugLabel('alat-mandi', 'id')).toBe('Alat Mandi')
    expect(formatCategorySlugLabel('lainnya', 'id')).toBe('Lainnya')
  })

  it('falls back to the humanised slug in English for unknown slugs', () => {
    expect(formatCategorySlugLabel('beras-pokok', 'en')).toBe('Beras Pokok')
    expect(formatCategorySlugLabel('future-bucket', 'en')).toBe('Future Bucket')
    expect(formatCategorySlugLabel('constructor', 'en')).toBe('Constructor')
    expect(formatCategorySlugLabel('', 'en')).toBe('')
  })
})
