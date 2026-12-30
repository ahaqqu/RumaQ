import type {
  CommodityBaseUnit,
  CommodityRecord,
  DeterministicCommodityLink,
  MatchableProductRow,
} from './types'

interface CommodityMatchRule {
  slug: string
  /** At least one phrase/token group must match in normalized product text. */
  positiveAny: readonly string[]
  /** Optional extra required token (at least one must match). */
  requireAny?: readonly string[]
  /** If any phrase matches, this commodity rule rejects the product. */
  negativeAny?: readonly string[]
  /** Allowed v0.4 category slugs when product.categorySlug is present. */
  allowedCategories?: readonly string[]
}

// Fail-closed global exclusions for processed / prepared / non-staple items.
// Note: 'goreng' alone is NOT here because 'minyak goreng' contains it;
// cooked dishes like 'nasi goreng', 'ayam goreng', 'kentang goreng' are listed explicitly.
const GLOBAL_PROCESSED_EXCLUSIONS: readonly string[] = [
  'nasi goreng',
  'ayam goreng',
  'kentang goreng',
  'french fries',
  'shoestring',
  'crinkle cut',
  'nugget',
  'sosis',
  'bakso',
  'kornet',
  'abon',
  'saus',
  'kecap',
  'sambal',
  'kaldu',
  'penyedap',
  'rasa',
  'bubur',
  'bumbu racik',
  'bumbu instan',
  'bumbu siap',
  'tepung bumbu',
  'mi instan',
  'mie instan',
  'mie',
  'bihun',
  'kwetiau',
  'pasta',
  'dimsum',
  'siomay',
  'rolade',
  'burger',
  'patty',
  'karaage',
  'bolu',
  'puding',
  'donat',
  'kroket',
  'marinasi',
  'marinated',
  'teriyaki',
  'bbq',
  'blackpepper',
  'olahan',
  'biskuit',
  'wafer',
  'keripik',
  'kerupuk',
  'chips',
  'snack',
  'sarden',
  'sirup',
  'minuman',
  'kopi',
  'yogurt',
  'keju',
  'mentega',
  'margarin',
  'selai',
  'cokelat',
  'permen',
  'es krim',
  'sabun',
  'shampo',
  'deterjen',
  'pewangi',
  'pembersih',
  'pakan',
  'makanan kucing',
  'makanan anjing',
  'kaleng',
  'siap saji',
]

const COMMODITY_RULES: readonly CommodityMatchRule[] = [
  {
    slug: 'beras-medium',
    positiveAny: ['beras medium', 'beras kualitas medium', 'beras sphp', 'sphp bulog'],
    negativeAny: ['merah', 'hitam', 'ketan', 'tepung', 'basmati', 'shirataki'],
    allowedCategories: ['beras', 'lainnya'],
  },
  {
    slug: 'beras-premium',
    positiveAny: [
      'beras premium',
      'beras super',
      'beras kepala',
      'pandan wangi',
      'setra ramos',
      'rojolele',
      'mentik wangi',
    ],
    requireAny: ['beras'],
    negativeAny: ['medium', 'sphp', 'merah', 'hitam', 'ketan', 'tepung', 'basmati', 'shirataki'],
    allowedCategories: ['beras', 'lainnya'],
  },
  {
    slug: 'beras-bawah',
    positiveAny: ['beras kualitas bawah', 'beras ekonomi'],
    negativeAny: ['merah', 'hitam', 'ketan', 'tepung'],
    allowedCategories: ['beras', 'lainnya'],
  },
  {
    slug: 'minyakita',
    positiveAny: ['minyakita', 'minyakkita', 'minyak kita'],
    negativeAny: ['curah'],
    allowedCategories: ['minyak-goreng', 'lainnya'],
  },
  {
    slug: 'minyak-curah',
    positiveAny: ['minyak goreng curah', 'minyak curah'],
    negativeAny: ['minyakita', 'minyakkita', 'minyak kita', 'kemasan', 'pouch', 'botol'],
    allowedCategories: ['minyak-goreng', 'lainnya'],
  },
  {
    slug: 'minyak-kemasan',
    positiveAny: ['minyak goreng'],
    negativeAny: [
      'minyakita',
      'minyakkita',
      'minyak kita',
      'curah',
      'kelapa',
      'coconut',
      'kedelai',
      'soybean',
      'rice bran',
      'bekatul',
      'alpukat',
      'avocado',
      'padat',
      'shortening',
      'bumbu',
      'wijen',
      'zaitun',
      'olive',
      'canola',
      'jagung',
      'vco',
      'sunflower',
      'bunga matahari',
      'ikan',
      'angin',
      'kayu putih',
      'telon',
      'bayi',
    ],
    allowedCategories: ['minyak-goreng', 'lainnya'],
  },
  {
    slug: 'gula-pasir-premium',
    positiveAny: ['gula pasir premium', 'gula kristal putih premium'],
    negativeAny: [
      'merah',
      'aren',
      'jawa',
      'halus',
      'batu',
      'cair',
      'stevia',
      'diabetasol',
      'tropicana',
      'rendah kalori',
      'teh',
      'kue',
    ],
    allowedCategories: ['bumbu-bahan-masak', 'tepung-bahan-kue', 'lainnya'],
  },
  {
    slug: 'gula-pasir-lokal',
    positiveAny: ['gula pasir', 'gula kristal'],
    negativeAny: [
      'premium',
      'merah',
      'aren',
      'jawa',
      'halus',
      'batu',
      'cair',
      'stevia',
      'diabetasol',
      'tropicana',
      'rendah kalori',
      'teh',
      'kue',
    ],
    allowedCategories: ['bumbu-bahan-masak', 'tepung-bahan-kue', 'lainnya'],
  },
  {
    slug: 'tepung-terigu',
    positiveAny: ['tepung terigu'],
    negativeAny: [
      'bumbu',
      'pisang',
      'bakwan',
      'tempe',
      'crispy',
      'ketan',
      'beras',
      'maizena',
      'tapioka',
      'sagu',
      'panir',
      'roti',
    ],
    allowedCategories: ['tepung-bahan-kue', 'lainnya'],
  },
  {
    slug: 'telur-ayam-ras',
    positiveAny: ['telur ayam ras', 'telur ayam negeri', 'telur negeri', 'telur ayam'],
    negativeAny: [
      'kampung',
      'puyuh',
      'asin',
      'bebek',
      'omega',
      'organik',
      'organic',
      'cage free',
      'free range',
      'probiotik',
      'mi',
      'kue',
      'rebus',
      'balado',
      'dadar',
    ],
    allowedCategories: ['telur', 'lainnya'],
  },
  {
    slug: 'daging-ayam-ras',
    positiveAny: [
      'daging ayam',
      'ayam broiler',
      'dada ayam',
      'paha ayam',
      'fillet ayam',
      'ayam potong',
      'ayam negeri',
      'ayam ras',
    ],
    negativeAny: [
      'kampung',
      'ungkep',
      'bakar',
      'suwir',
      'katsu',
      'karage',
      'spicy',
      'popcorn',
      'bumbu',
      'crispy',
      'wings',
      'drumstick',
      'ceker',
      'ati',
      'ampela',
    ],
    allowedCategories: ['ayam-unggas', 'lainnya'],
  },
  {
    slug: 'ayam-broiler-ekor',
    positiveAny: ['ayam broiler utuh', 'ayam utuh', 'karkas ayam', 'ayam broiler'],
    negativeAny: [
      'kampung',
      'ungkep',
      'bakar',
      'goreng',
      'bumbu',
      'fillet',
      'dada',
      'paha',
      'sayap',
      'ceker',
    ],
    allowedCategories: ['ayam-unggas', 'lainnya'],
  },
  {
    slug: 'daging-sapi-has',
    positiveAny: ['has dalam', 'has luar', 'daging sapi has', 'sapi paha', 'topside', 'knuckle'],
    requireAny: ['sapi', 'beef'],
    negativeAny: [
      'rendang',
      'dendeng',
      'bumbu',
      'wagyu',
      'meltique',
      'saikoro',
      'giling',
      'cincang',
      'minced',
      'slice',
      'shabu',
      'sukiyaki',
      'yakiniku',
    ],
    allowedCategories: ['sapi-beef', 'lainnya'],
  },
  {
    slug: 'daging-sapi-murni',
    positiveAny: ['daging sapi', 'sapi segar'],
    negativeAny: [
      'has dalam',
      'has luar',
      'paha',
      'iga',
      'buntut',
      'kikil',
      'jeroan',
      'hati',
      'paru',
      'slice',
      'shortplate',
      'tenderloin',
      'sirloin',
      'ribeye',
      'striploin',
      'brisket',
      'chuck',
      'shank',
      'sengkel',
      'sandung lamur',
      'tetelan',
      'wagyu',
      'meltique',
      'saikoro',
      'giling',
      'cincang',
      'minced',
      'shabu',
      'sukiyaki',
      'yakiniku',
      'steak',
      'bumbu',
      'rendang',
      'dendeng',
    ],
    allowedCategories: ['sapi-beef', 'lainnya'],
  },
  {
    slug: 'ikan-kembung',
    positiveAny: ['ikan kembung'],
    negativeAny: ['balado', 'bakar', 'asin', 'goreng', 'pindang', 'cue', 'fillet', 'bumbu'],
    allowedCategories: ['ikan-seafood', 'lainnya'],
  },
  {
    slug: 'ikan-lele',
    positiveAny: ['ikan lele'],
    negativeAny: ['bumbu', 'ungkep', 'pecel', 'goreng', 'fillet'],
    allowedCategories: ['ikan-seafood', 'lainnya'],
  },
  {
    slug: 'ikan-bandeng',
    positiveAny: ['ikan bandeng'],
    negativeAny: ['presto', 'otak', 'asap', 'bumbu', 'goreng', 'duri lunak', 'fillet'],
    allowedCategories: ['ikan-seafood', 'lainnya'],
  },
  {
    slug: 'ikan-mas',
    positiveAny: ['ikan mas'],
    negativeAny: ['bumbu', 'pepes', 'bakar', 'goreng', 'fillet'],
    allowedCategories: ['ikan-seafood', 'lainnya'],
  },
  {
    slug: 'bawang-merah',
    positiveAny: ['bawang merah'],
    negativeAny: ['goreng', 'bubuk', 'powder', 'bumbu', 'acar'],
    allowedCategories: ['sayuran', 'lainnya'],
  },
  {
    slug: 'bawang-putih',
    positiveAny: ['bawang putih'],
    negativeAny: ['goreng', 'bubuk', 'powder', 'bumbu', 'tunggal', 'hitam', 'black'],
    allowedCategories: ['sayuran', 'lainnya'],
  },
  {
    slug: 'cabai-merah-keriting',
    positiveAny: ['cabai merah keriting', 'cabe merah keriting'],
    negativeAny: ['bubuk', 'kering', 'uleg', 'bumbu'],
    allowedCategories: ['sayuran', 'lainnya'],
  },
  {
    slug: 'cabai-merah-besar',
    positiveAny: ['cabai merah besar', 'cabe merah besar'],
    negativeAny: ['bubuk', 'kering', 'keriting', 'bumbu'],
    allowedCategories: ['sayuran', 'lainnya'],
  },
  {
    slug: 'cabai-rawit-merah',
    positiveAny: ['cabai rawit merah', 'cabe rawit merah'],
    negativeAny: ['bubuk', 'kering', 'hijau', 'bumbu'],
    allowedCategories: ['sayuran', 'lainnya'],
  },
  {
    slug: 'cabai-rawit-hijau',
    positiveAny: ['cabai rawit hijau', 'cabe rawit hijau'],
    negativeAny: ['bubuk', 'kering', 'merah', 'bumbu'],
    allowedCategories: ['sayuran', 'lainnya'],
  },
  {
    slug: 'kentang',
    positiveAny: ['kentang'],
    negativeAny: ['wedges', 'beku', 'frozen', 'tepung', 'perkedel', 'balado', 'mustofa', 'bumbu'],
    allowedCategories: ['sayuran', 'lainnya'],
  },
  {
    slug: 'tomat-buah',
    positiveAny: ['tomat buah', 'tomat merah', 'buah tomat'],
    negativeAny: ['puree', 'ceri', 'cherry', 'kering', 'jus'],
    allowedCategories: ['sayuran', 'buah', 'lainnya'],
  },
  {
    slug: 'kelapa-kupas',
    positiveAny: ['kelapa kupas', 'kelapa bulat', 'kelapa utuh'],
    negativeAny: ['santan', 'air kelapa', 'minyak', 'parut kering', 'jelly', 'gula'],
    allowedCategories: ['sayuran', 'buah', 'lainnya'],
  },
  {
    slug: 'gas-lpg-3kg',
    positiveAny: ['elpiji 3', 'lpg 3', 'gas 3kg', 'gas 3 kg'],
    negativeAny: [
      'bright',
      '5.5',
      '12',
      'portable',
      'regulator',
      'selang',
      'kompor',
      'butane',
      'hicook',
      'hi cook',
    ],
    allowedCategories: ['perlengkapan-rumah', 'lainnya'],
  },
]

function normalizeSearchText(raw: string): string {
  return ` ${raw
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/(^|[^0-9])\.+|\.+($|[^0-9])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()} `
}

function containsPhrase(normalizedPad: string, phrase: string): boolean {
  const target = ` ${phrase.toLowerCase().trim()} `
  return normalizedPad.includes(target)
}

/**
 * Compute strict unit multiplier from product canonical sizing to commodity base unit.
 * Returns null if units are missing, incompatible, or outside sanity bounds.
 */
export function computeCompatibleUnitMultiplier(
  baseUnit: CommodityBaseUnit,
  sizeValue: number | null,
  sizeUnit: 'g' | 'ml' | 'pcs' | null,
  packCount: number
): number | null {
  if (sizeValue === null || sizeUnit === null) return null
  if (!Number.isFinite(sizeValue) || sizeValue <= 0) return null
  if (!Number.isInteger(packCount) || packCount < 1) return null

  const total = sizeValue * packCount

  if (baseUnit === 'kg') {
    if (sizeUnit !== 'g') return null
    const mult = total / 1000
    if (mult < 0.05 || mult > 25) return null
    return Math.round(mult * 10000) / 10000
  }

  if (baseUnit === 'L') {
    if (sizeUnit !== 'ml') return null
    const mult = total / 1000
    if (mult < 0.05 || mult > 25) return null
    return Math.round(mult * 10000) / 10000
  }

  // 'ekor' | 'butir' | 'tabung'
  if (sizeUnit !== 'pcs') return null
  if (total < 1 || total > 30) return null
  return Math.round(total * 10000) / 10000
}

/**
 * Deterministically match a single product to a canonical commodity, failing
 * closed on processed goods, unit incompatibility, or multi-commodity ambiguity.
 */
export function matchProductToCommodity(
  product: MatchableProductRow,
  commoditiesBySlug: ReadonlyMap<string, CommodityRecord>
): DeterministicCommodityLink | null {
  const text = normalizeSearchText(
    [product.brand ?? '', product.name, product.variant ?? '', product.form ?? ''].join(' ')
  )
  if (text.trim().length === 0) return null

  if (GLOBAL_PROCESSED_EXCLUSIONS.some((excl) => containsPhrase(text, excl))) {
    return null
  }

  const hits: DeterministicCommodityLink[] = []

  for (const rule of COMMODITY_RULES) {
    const commodity = commoditiesBySlug.get(rule.slug)
    if (commodity === undefined) continue

    if (
      product.categorySlug !== null &&
      rule.allowedCategories !== undefined &&
      !rule.allowedCategories.includes(product.categorySlug)
    ) {
      continue
    }

    if (!rule.positiveAny.some((pos) => containsPhrase(text, pos))) continue
    if (rule.requireAny && !rule.requireAny.some((req) => containsPhrase(text, req))) continue
    if (rule.negativeAny && rule.negativeAny.some((neg) => containsPhrase(text, neg))) continue

    const unitMultiplier = computeCompatibleUnitMultiplier(
      commodity.baseUnit,
      product.sizeValue,
      product.sizeUnit,
      product.packCount
    )
    if (unitMultiplier === null) continue

    hits.push({
      productId: product.id,
      commodityId: commodity.id,
      unitMultiplier,
    })
  }

  // Fail closed when zero or ambiguous (>1) rules match.
  return hits.length === 1 ? hits[0]! : null
}

export function matchProductsToCommodities(
  products: readonly MatchableProductRow[],
  commodities: readonly CommodityRecord[]
): DeterministicCommodityLink[] {
  const bySlug = new Map(commodities.map((c) => [c.slug, c]))
  const links: DeterministicCommodityLink[] = []
  for (const product of products) {
    const link = matchProductToCommodity(product, bySlug)
    if (link !== null) {
      links.push(link)
    }
  }
  return links
}
