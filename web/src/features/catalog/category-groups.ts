// Curated top-level category groups for the /promos filter chips (#1082).
// The 12 groups cover all 49 sealed v0.4 taxonomy buckets exactly once
// (seeded in `server/migrations/20261212001001_phase5_extraction_matching_review.sql`,
// `app.categories`). Web has no runtime dependency on server internals, so
// `category-groups.test.ts` pins the v0.4 slug list — a taxonomy bump must
// fail that test loudly and update this map with it.
// The URL vocabulary is the group key (`?category=sembako`); the API
// vocabulary stays the taxonomy slug (`?category=beras,saus-kecap`).

export const CATEGORY_GROUPS = [
  {
    key: 'sembako',
    slugs: [
      'beras',
      'minyak-goreng',
      'mi-instan-pasta',
      'tepung-bahan-kue',
      'kacang-bijian',
      'bumbu-bahan-masak',
      'saus-kecap',
    ],
  },
  {
    key: 'camilan',
    slugs: ['snack', 'es-krim-dessert', 'roti-bakery-cake'],
  },
  {
    key: 'buah-sayur',
    slugs: ['buah', 'sayuran'],
  },
  {
    key: 'daging-ikan-telur',
    slugs: ['telur', 'ayam-unggas', 'sapi-beef', 'ikan-seafood'],
  },
  {
    key: 'susu-olah',
    slugs: ['susu-uht', 'keju-yogurt'],
  },
  {
    key: 'makanan-beku-siap',
    slugs: ['makanan-beku', 'makanan-siap-saji'],
  },
  {
    key: 'minuman',
    slugs: ['teh-kopi', 'minuman-lain'],
  },
  {
    key: 'bayi',
    slugs: ['susu-formula', 'makanan-bayi', 'popok-perlengkapan-bayi'],
  },
  {
    key: 'perawatan-diri',
    slugs: [
      'suplemen-herbal-obat',
      'kosmetik',
      'alat-mandi',
      'parfum-deodoran',
      'perawatan-mulut',
      'pembalut',
    ],
  },
  {
    key: 'rumah-tangga',
    slugs: [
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
  },
  {
    key: 'hewan',
    slugs: ['makanan-hewan'],
  },
  {
    key: 'lainnya',
    slugs: [
      'pakaian',
      'pakaian-dalam',
      'alas-kaki',
      'mainan',
      'otomotif',
      'cocok-tanam',
      'lainnya',
    ],
  },
] as const

export type CategoryGroupKey = (typeof CATEGORY_GROUPS)[number]['key']

export const CATEGORY_GROUP_KEYS: readonly CategoryGroupKey[] = CATEGORY_GROUPS.map(
  (group) => group.key
)

type CategoryGroup = (typeof CATEGORY_GROUPS)[number]

const GROUPS_BY_KEY = new Map<string, CategoryGroup>(
  CATEGORY_GROUPS.map((group) => [group.key, group])
)

const GROUP_BY_SLUG = new Map<string, CategoryGroupKey>(
  CATEGORY_GROUPS.flatMap((group) => group.slugs.map((slug) => [slug, group.key] as const))
)

/** The group key for a raw URL/query value; anything else is ignored. */
export function resolveCategoryGroup(raw: unknown): CategoryGroupKey | undefined {
  return typeof raw === 'string' && GROUPS_BY_KEY.has(raw) ? (raw as CategoryGroupKey) : undefined
}

/** The taxonomy slugs a group expands to for the offers API filter. */
export function categorySlugsForGroup(key: CategoryGroupKey): readonly string[] {
  return GROUPS_BY_KEY.get(key)?.slugs ?? []
}

/** The curated group containing a taxonomy slug; null/unknown slugs are ignored. */
export function groupForSlug(slug: string | null | undefined): CategoryGroupKey | undefined {
  return slug ? GROUP_BY_SLUG.get(slug) : undefined
}
