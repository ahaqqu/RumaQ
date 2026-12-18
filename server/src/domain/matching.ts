// Pure product identity normalization, hard blocking gates (B1–B5),
// and fail-closed disposition assignment (zero DB/env/platform imports).

export type CanonicalSizeUnit = 'g' | 'ml' | 'pcs'

export type HardBlockReason =
  | 'B1_BRAND_CONFLICT'
  | 'B2_UNIT_TYPE_CONFLICT'
  | 'B3_SIZE_OR_PACK_MISMATCH'
  | 'B4_FORM_OR_PACK_CONFLICT'
  | 'B5_VARIANT_CONFLICT'

export type IdentityDisposition =
  | 'attach_existing_approved'
  | 'new_product_requires_approval'
  | 'ambiguous_requires_review'
  | 'multi_variant_quarantine'

export interface NormalizedSizeTuple {
  sizeValue: number
  sizeUnit: CanonicalSizeUnit
  packCount: number
}

export interface MatchItemInput {
  rawName: string
  rawBrand?: string | null
  sizeRaw?: string | null
  sizeValue?: number | null
  sizeUnit?: string | null
  packCount?: number | null
  packLabel?: string | null
  form?: string | null
  variant?: string | null
  expectedReasonCode?: string | null
}

export interface MatchCandidateInput {
  productId: string
  name: string
  brand: string | null
  normalizedName: string
  normalizedBrand: string
  sizeLabel: string | null
  sizeValue: number | null
  sizeUnit: CanonicalSizeUnit | null
  packCount: number
  packLabel: string | null
  form: string | null
  variant: string | null
  approved: boolean
  trgmSimilarity: number
  aliasSimilarity: number | null
  exactAliasMatch?: boolean
}

export interface EvaluatedMatchCandidate {
  productId: string
  trgmSimilarity: number
  aliasSimilarity: number | null
  blockingPassed: boolean
  blockingReasons: HardBlockReason[]
  approved: boolean
  exactIdentity: boolean
  exactAliasMatch: boolean
}

export interface IdentityMatchDecision {
  identityDisposition: IdentityDisposition
  matchedProductId: string | null
}

export const BRAND_ALIASES: Readonly<Record<string, string>> = {
  lndomie: 'indomie',
  lndomi: 'indomie',
  s0sro: 'sosro',
  s0s0: 'sosro',
  'ult rajaya': 'ultrajaya',
  'ultra jaya': 'ultrajaya',
  ultrqjaya: 'ultrajaya',
}

const MASS_VOLUME_SCALE: Readonly<Record<string, { unit: CanonicalSizeUnit; scale: number }>> = {
  kg: { unit: 'g', scale: 1000 },
  kgs: { unit: 'g', scale: 1000 },
  grms: { unit: 'g', scale: 1 },
  gram: { unit: 'g', scale: 1 },
  grs: { unit: 'g', scale: 1 },
  gr: { unit: 'g', scale: 1 },
  g: { unit: 'g', scale: 1 },
  ml: { unit: 'ml', scale: 1 },
  mls: { unit: 'ml', scale: 1 },
  ltr: { unit: 'ml', scale: 1000 },
  liter: { unit: 'ml', scale: 1000 },
  lt: { unit: 'ml', scale: 1000 },
  l: { unit: 'ml', scale: 1000 },
}

const COUNT_SCALE: Readonly<Record<string, { unit: CanonicalSizeUnit; scale: number }>> = {
  pcs: { unit: 'pcs', scale: 1 },
  pc: { unit: 'pcs', scale: 1 },
  buah: { unit: 'pcs', scale: 1 },
  btg: { unit: 'pcs', scale: 1 },
  batang: { unit: 'pcs', scale: 1 },
}

const UNIT_SCALE: Readonly<Record<string, { unit: CanonicalSizeUnit; scale: number }>> = {
  ...MASS_VOLUME_SCALE,
  ...COUNT_SCALE,
}

const UNIT_ALT = Object.keys(UNIT_SCALE).join('|')
const NUM_RE = String.raw`\d+(?:[.,]\d+)?`
const NX_M_RE = new RegExp(`(${NUM_RE})\\s*[x×]\\s*(${NUM_RE})\\s*(${UNIT_ALT})\\b`, 'i')
const PLAIN_SIZE_RE = new RegExp(`(${NUM_RE})\\s*(${UNIT_ALT})\\b`, 'i')
const APOSTROPHE_COUNT_RE = /(?:^|[\s(,])(\d+)'s\b/i
const FRACTION_RE = /\b\d+\s*\/\s*\d+\b/
const MULTI_SIZE_LIST_RE =
  /\b\d+(?:[.,]\d+)?\s*(?:gr?|kg|ml|l|pcs|'s)\b[^a-z0-9]*[,/&]\s*(?:[a-z]+\s*)?\d+/i

const NAME_UNIT_TOKEN_RE =
  /\b\d+(?:[.,]\d+)?\s*(?:[×x]\s*\d+(?:[.,]\d+)?\s*)?(?:kgs?|klg|grms|grs|gr|gram|g|mls|ml|ltr|liter|lt|l|pcs|pc|pack|pck|sachet|bks|bungkus|botol|btl|kaleng|pch|tub|box|bag|set)\b|\b\d+'s\b/gi
const BOILERPLATE_RE =
  /\*(?:selected\s+items?|tersedia\s+di\s+toko\s+tertentu)\b|\ball\s+variants?\b|\bsemua\s+(?:varian|rasa|jenis)\b|\(\s*(?:jenis\s+tertentu|rasa\s+tertentu)\s*\)/gi

const PACKAGING_CLASSES: Readonly<Record<string, string>> = {
  karton: 'carton',
  ktn: 'carton',
  dus: 'carton',
  kotak: 'carton',
  box: 'carton',
  ctn: 'carton',
  carton: 'carton',
  cse: 'carton',
  case: 'carton',
  tpk: 'tetrapak',
  tp: 'tetrapak',
  tepak: 'tetrapak',
  tetrapak: 'tetrapak',
  pch: 'pouch',
  pouch: 'pouch',
  sachet: 'sachet',
  satchet: 'sachet',
  btl: 'bottle',
  botol: 'bottle',
  bottle: 'bottle',
  kaleng: 'can',
  klg: 'can',
  can: 'can',
  tin: 'can',
  cup: 'cup',
  tub: 'tub',
  toples: 'jar',
  jar: 'jar',
  refill: 'bag',
  bag: 'bag',
  kantung: 'bag',
  kantong: 'bag',
  bks: 'bag',
  bungkus: 'bag',
  pack: 'bag',
  pck: 'bag',
}

const CARTON_RE = /\b(karton|ktn|dus|kotak|box|ctn|carton|cse|case)\b/i

const FORM_CLASSES: Readonly<Record<string, string>> = {
  liquid: 'liquid',
  cair: 'liquid',
  powder: 'powder',
  bubuk: 'powder',
  gel: 'gel',
  bar: 'bar',
  batang: 'bar',
  paste: 'paste',
  pasta: 'paste',
  cream: 'cream',
  krim: 'cream',
  capsule: 'capsule',
  kapsul: 'capsule',
  tablet: 'tablet',
  fillet: 'fillet',
  filet: 'fillet',
  sliced: 'sliced',
  iris: 'sliced',
  whole: 'whole',
  utuh: 'whole',
  whl: 'whole',
  celana: 'pants',
  pants: 'pants',
  perekat: 'tape',
  tape: 'tape',
}

const STOPWORDS: ReadonlySet<string> = new Set([
  'dan',
  'dengan',
  'untuk',
  'rasa',
  'isi',
  'promo',
  'per',
])

const FAMILY_MARKERS: ReadonlySet<string> = new Set([
  'all',
  'semua',
  'variants',
  'varian',
  'jenis',
  'tertentu',
])

const QUALIFIER_WORDS: ReadonlySet<string> = new Set([
  'special',
  'spesial',
  'gold',
  'platinum',
  'premium',
  'plus',
  'extra',
  'xtra',
])

const ORIGIN_CODES: ReadonlySet<string> = new Set([
  'rrt',
  'rrc',
  'usa',
  'tha',
  'kor',
  'jpn',
  'chn',
  'vnm',
  'aus',
  'nzl',
  'mys',
  'sgp',
  'egy',
  'tur',
  'irn',
  'chl',
  'zaf',
  'twn',
  'phl',
])

const VARIANT_LEXICON: ReadonlySet<string> = new Set([
  'hitam',
  'merah',
  'putih',
  'hijau',
  'biru',
  'kuning',
  'ungu',
  'pink',
  'lemon',
  'pandan',
  'vanilla',
  'coklat',
  'stroberi',
  'melon',
  'mocha',
  'bluebell',
  'rose',
  'lily',
  'lavender',
  'jasmine',
  'blossom',
  'peach',
  'golden',
  'sweet',
  'jumbo',
  'original',
])

const JUNK_UNIT_TOKENS: ReadonlySet<string> = new Set([
  'kg',
  'kgs',
  'klg',
  'gr',
  'grs',
  'grms',
  'gram',
  'ml',
  'mls',
  'ltr',
  'lt',
  'liter',
  'pcs',
  'pc',
])

const SIZE_TOLERANCE_RATIO = 0.97

/** Normalizes brand text to lowercase trimmed form and applies curated OCR typo aliases. */
export function normalizeBrand(brand: string | null | undefined): string {
  if (!brand) return ''
  const cleaned = brand.toLowerCase().replace(/\s+/g, ' ').trim()
  if (cleaned.length === 0) return ''
  return BRAND_ALIASES[cleaned] ?? cleaned
}

/** Strips size tokens, boilerplate, and punctuation for deterministic product name comparison. */
export function normalizeName(name: string): string {
  const lowered = name.toLowerCase()
  let n = lowered.replace(BOILERPLATE_RE, ' ')
  n = n.replace(NAME_UNIT_TOKEN_RE, ' ')
  n = n.replace(/[^\p{L}\p{N}_\s]/gu, ' ')
  n = n.replace(/\s+/g, ' ').trim()
  if (n.length > 0) return n
  const fallback = lowered
    .replace(/[^\p{L}\p{N}_\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return fallback || lowered.trim()
}

/** Order-independent token set over normalized product name (with packaging classes canonicalized). */
export function canonicalTokens(name: string): Set<string> {
  return new Set(
    normalizeName(name)
      .split(' ')
      .filter((t) => t.length > 0)
      .map((t) => PACKAGING_CLASSES[t] ?? t)
  )
}

/** Jaccard similarity over canonical tokens in `[0, 1]`. */
export function tokenOverlap(nameA: string, nameB: string): number {
  const a = canonicalTokens(nameA)
  const b = canonicalTokens(nameB)
  if (a.size === 0 && b.size === 0) return 1
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  for (const token of a) if (b.has(token)) intersection += 1
  return intersection / (a.size + b.size - intersection)
}

function parsePositiveNumber(raw: string, allowZeroPadded: boolean): number | null {
  if (!allowZeroPadded && /^0\d/.test(raw)) return null
  const trimmed = allowZeroPadded ? raw.replace(/^0+(?=\d)/, '') : raw
  if (/^0\d/.test(trimmed)) return null
  const value = Number.parseFloat(trimmed.replace(',', '.'))
  return Number.isFinite(value) && value > 0 ? value : null
}

function scanSizeFromText(text: string): NormalizedSizeTuple | null {
  const trimmed = text.trim()
  if (trimmed.length === 0) return null
  if (FRACTION_RE.test(trimmed)) return null
  if (MULTI_SIZE_LIST_RE.test(trimmed)) return null

  const nxm = NX_M_RE.exec(trimmed)
  if (nxm) {
    const packCount = parsePositiveNumber(nxm[1]!, true)
    const rawPerPack = parsePositiveNumber(nxm[2]!, true)
    const entry = UNIT_SCALE[nxm[3]!.toLowerCase()]
    if (
      packCount !== null &&
      Number.isInteger(packCount) &&
      packCount >= 1 &&
      rawPerPack !== null &&
      entry !== undefined
    ) {
      const sizeValue = rawPerPack * entry.scale
      if (Number.isFinite(sizeValue) && sizeValue > 0) {
        return { sizeValue, sizeUnit: entry.unit, packCount }
      }
    }
  }

  const plain = PLAIN_SIZE_RE.exec(trimmed)
  if (plain) {
    const qty = parsePositiveNumber(plain[1]!, false)
    const entry = UNIT_SCALE[plain[2]!.toLowerCase()]
    if (qty !== null && entry !== undefined) {
      const sizeValue = qty * entry.scale
      if (Number.isFinite(sizeValue) && sizeValue > 0) {
        return { sizeValue, sizeUnit: entry.unit, packCount: 1 }
      }
    }
  }

  const apos = APOSTROPHE_COUNT_RE.exec(trimmed)
  if (apos) {
    const qty = parsePositiveNumber(apos[1]!, false)
    if (qty !== null && Number.isInteger(qty)) {
      return { sizeValue: qty, sizeUnit: 'pcs', packCount: 1 }
    }
  }

  return null
}

function normalizeCanonicalUnitString(unit: string | null | undefined): CanonicalSizeUnit | null {
  if (!unit) return null
  const u = unit.toLowerCase().trim()
  if (u === 'g' || u === 'ml' || u === 'pcs') return u
  const mapped = UNIT_SCALE[u]
  return mapped ? mapped.unit : null
}

/**
 * Parses size into canonical `{ sizeValue, sizeUnit, packCount }`, keeping per-pack
 * quantity separate from `packCount` (`6 x 200 ml` -> `sizeValue: 200, sizeUnit: 'ml', packCount: 6`).
 */
export function parseSizeTuple(
  input:
    | string
    | null
    | undefined
    | {
        raw?: string | null
        value?: number | null
        unit?: string | null
        packCount?: number | null
      },
  fallbackName?: string | null
): NormalizedSizeTuple | null {
  if (typeof input === 'string' || input === null || input === undefined) {
    if (typeof input === 'string') {
      const parsed = scanSizeFromText(input)
      if (parsed !== null) return parsed
    }
    return typeof fallbackName === 'string' ? scanSizeFromText(fallbackName) : null
  }

  if (typeof input.raw === 'string' && input.raw.trim().length > 0) {
    const fromRaw = scanSizeFromText(input.raw)
    if (fromRaw !== null) {
      return input.packCount && input.packCount > 1 && fromRaw.packCount === 1
        ? { ...fromRaw, packCount: input.packCount }
        : fromRaw
    }
    if (MULTI_SIZE_LIST_RE.test(input.raw) || FRACTION_RE.test(input.raw)) {
      return null
    }
  }

  const unit = normalizeCanonicalUnitString(input.unit)
  const value = input.value
  const packCount = input.packCount ?? 1
  if (
    unit !== null &&
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    Number.isInteger(packCount) &&
    packCount >= 1
  ) {
    const rawUnitScale = input.unit ? (UNIT_SCALE[input.unit.toLowerCase().trim()]?.scale ?? 1) : 1
    return {
      sizeValue: value * rawUnitScale,
      sizeUnit: unit,
      packCount,
    }
  }

  return typeof fallbackName === 'string' ? scanSizeFromText(fallbackName) : null
}

function formatCleanDecimal(value: number): string {
  return String(Number(value.toFixed(6)))
}

/**
 * Formats a canonical `(sizeValue, sizeUnit, packCount)` tuple into a deterministic
 * display label (`"52 pcs"`, `"2 L"`, `"1.5 L"`, `"540 g"`, `"6 × 200 ml"`).
 */
export function formatCanonicalSizeLabel(
  sizeValue: number | null | undefined,
  sizeUnit: CanonicalSizeUnit | null | undefined,
  packCount: number | null | undefined = 1
): string | null {
  if (
    sizeValue === null ||
    sizeValue === undefined ||
    sizeUnit === null ||
    sizeUnit === undefined
  ) {
    return null
  }
  if (!Number.isFinite(sizeValue) || sizeValue <= 0) {
    return null
  }
  const resolvedPackCount = packCount ?? 1
  if (!Number.isInteger(resolvedPackCount) || resolvedPackCount < 1) {
    return null
  }

  let perPackDisplay: string
  switch (sizeUnit) {
    case 'g':
      perPackDisplay =
        sizeValue >= 1000
          ? `${formatCleanDecimal(sizeValue / 1000)} kg`
          : `${formatCleanDecimal(sizeValue)} g`
      break
    case 'ml':
      perPackDisplay =
        sizeValue >= 1000
          ? `${formatCleanDecimal(sizeValue / 1000)} L`
          : `${formatCleanDecimal(sizeValue)} ml`
      break
    case 'pcs':
      perPackDisplay = `${formatCleanDecimal(sizeValue)} pcs`
      break
  }

  return resolvedPackCount > 1 ? `${resolvedPackCount} × ${perPackDisplay}` : perPackDisplay
}

/** Normalizes packaging form into canonical container classes (`carton`, `pouch`, `bottle`, etc.). */
export function normalizePack(
  pack: string | null | undefined,
  name?: string | null
): string | null {
  const fromField = extractClasses(pack ?? '', PACKAGING_CLASSES)
  if (fromField.size > 0) return [...fromField][0] ?? null
  if (pack && pack.trim().length > 0) {
    const lower = pack.trim().toLowerCase()
    return PACKAGING_CLASSES[lower] ?? lower
  }
  if (name) {
    const fromName = extractClasses(name, PACKAGING_CLASSES)
    if (fromName.size > 0) return [...fromName][0] ?? null
  }
  return null
}

/** Normalizes product form (`liquid`, `powder`, `fillet`, etc.) into canonical form classes. */
export function normalizeForm(
  form: string | null | undefined,
  name?: string | null
): string | null {
  if (form && form.trim().length > 0) {
    const trimmed = form.trim().toLowerCase()
    const mapped = FORM_CLASSES[trimmed]
    if (mapped) return mapped
    const classes = extractClasses(trimmed, FORM_CLASSES)
    if (classes.size > 0) return [...classes][0] ?? trimmed
    return trimmed
  }
  if (name) {
    const fromName = extractClasses(name, FORM_CLASSES)
    if (fromName.size > 0) return [...fromName][0] ?? null
  }
  return null
}

/** Normalizes variant descriptor to lowercase trimmed text, or `null` when absent. */
export function normalizeVariant(variant: string | null | undefined): string | null {
  if (!variant) return null
  const cleaned = variant.toLowerCase().replace(/\s+/g, ' ').trim()
  return cleaned.length > 0 ? cleaned : null
}

function extractClasses(text: string, table: Readonly<Record<string, string>>): Set<string> {
  const classes = new Set<string>()
  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
  for (const token of tokens) {
    const cls = table[token]
    if (cls !== undefined) classes.add(cls)
  }
  return classes
}

function tokensInSet(text: string, set: ReadonlySet<string>): Set<string> {
  const found = new Set<string>()
  for (const token of normalizeName(text).split(' ')) {
    if (set.has(token)) found.add(token)
  }
  return found
}

function sharesAny<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): boolean {
  for (const item of a) if (b.has(item)) return true
  return false
}

function variantContentTokens(name: string, brandTokens: ReadonlySet<string>): Set<string> {
  const tokens = new Set<string>()
  for (const token of normalizeName(name).split(' ')) {
    if (token.length <= 1) continue
    if (/^\d+$/.test(token)) continue
    if (PACKAGING_CLASSES[token] !== undefined) continue
    if (brandTokens.has(token)) continue
    if (STOPWORDS.has(token)) continue
    if (FAMILY_MARKERS.has(token)) continue
    if (JUNK_UNIT_TOKENS.has(token)) continue
    tokens.add(token)
  }
  return tokens
}

function sizedSegments(name: string): number {
  const segments = name
    .split(/\s*[+,&]\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (segments.length <= 1) return 0
  let count = 0
  for (const segment of segments) {
    if (/\d+\s*(?:kgs?|klg|gr|gram|g|ml|ltr|lt|l|pcs|pc|'s)\b/i.test(segment)) {
      count += 1
    }
  }
  return count
}

function brandIdentityOf(
  rawName: string,
  rawBrand: string | null | undefined,
  brandVocab: ReadonlySet<string>
): string {
  const field = normalizeBrand(rawBrand)
  if (field.length > 0) return field
  const nameTokens = normalizeName(rawName).split(' ')
  for (const candidate of brandVocab) {
    const parts = candidate.split(' ').filter(Boolean)
    if (parts.length === 0 || parts.length > nameTokens.length) continue
    if (parts.every((part, idx) => nameTokens[idx] === part)) {
      return candidate
    }
  }
  return ''
}

function candidateSizeTuple(candidate: MatchCandidateInput): NormalizedSizeTuple | null {
  if (candidate.sizeValue !== null && candidate.sizeUnit !== null) {
    return {
      sizeValue: candidate.sizeValue,
      sizeUnit: candidate.sizeUnit,
      packCount: candidate.packCount >= 1 ? candidate.packCount : 1,
    }
  }
  return parseSizeTuple(candidate.sizeLabel, candidate.name)
}

function itemSizeTuple(item: MatchItemInput): NormalizedSizeTuple | null {
  return parseSizeTuple(
    {
      raw: item.sizeRaw,
      value: item.sizeValue,
      unit: item.sizeUnit,
      packCount: item.packCount,
    },
    item.rawName
  )
}

/** Evaluates hard blocking gates B1–B5 between an extracted item and a candidate product. */
export function evaluateHardBlockingGates(
  item: MatchItemInput,
  candidate: MatchCandidateInput,
  extraBrands: ReadonlySet<string> = new Set()
): { blockingPassed: boolean; blockingReasons: HardBlockReason[] } {
  const reasons: HardBlockReason[] = []

  const brandVocab = new Set<string>(extraBrands)
  const nbItem = normalizeBrand(item.rawBrand)
  const nbCand = normalizeBrand(candidate.normalizedBrand || candidate.brand)
  if (nbItem) brandVocab.add(nbItem)
  if (nbCand) brandVocab.add(nbCand)

  // B1_BRAND_CONFLICT
  const itemBrand = brandIdentityOf(item.rawName, item.rawBrand, brandVocab)
  const candBrand = brandIdentityOf(
    candidate.name,
    candidate.normalizedBrand || candidate.brand,
    brandVocab
  )
  if (itemBrand.length > 0 && candBrand.length > 0 && itemBrand !== candBrand) {
    reasons.push('B1_BRAND_CONFLICT')
  }

  // B2_UNIT_TYPE_CONFLICT & B3_SIZE_OR_PACK_MISMATCH
  const itemSize = itemSizeTuple(item)
  const candSize = candidateSizeTuple(candidate)
  if (itemSize !== null && candSize !== null) {
    if (itemSize.sizeUnit !== candSize.sizeUnit) {
      reasons.push('B2_UNIT_TYPE_CONFLICT')
    } else {
      const ratio =
        Math.min(itemSize.sizeValue, candSize.sizeValue) /
        Math.max(itemSize.sizeValue, candSize.sizeValue)
      if (itemSize.packCount !== candSize.packCount || ratio < SIZE_TOLERANCE_RATIO) {
        reasons.push('B3_SIZE_OR_PACK_MISMATCH')
      }
    }
  } else if ((itemSize === null) !== (candSize === null)) {
    // One-sided size presence cannot auto-attach onto a differently-sized or sizeless entry.
    reasons.push('B3_SIZE_OR_PACK_MISMATCH')
  }

  // Carton / pack-count mismatch on one side only
  const itemCarton = CARTON_RE.test(item.rawName) || CARTON_RE.test(item.packLabel ?? '')
  const candCarton = CARTON_RE.test(candidate.name) || CARTON_RE.test(candidate.packLabel ?? '')
  if (itemCarton !== candCarton && !reasons.includes('B3_SIZE_OR_PACK_MISMATCH')) {
    reasons.push('B3_SIZE_OR_PACK_MISMATCH')
  }

  // B4_FORM_OR_PACK_CONFLICT
  const itemFormClasses = extractClasses(`${item.form ?? ''} ${item.rawName}`, FORM_CLASSES)
  const candFormClasses = extractClasses(`${candidate.form ?? ''} ${candidate.name}`, FORM_CLASSES)
  const itemFormNorm = normalizeForm(item.form, item.rawName)
  const candFormNorm = normalizeForm(candidate.form, candidate.name)
  const formClassConflict =
    itemFormClasses.size > 0 &&
    candFormClasses.size > 0 &&
    !sharesAny(itemFormClasses, candFormClasses)
  const explicitFormConflict =
    itemFormNorm !== null && candFormNorm !== null && itemFormNorm !== candFormNorm

  const itemPackClasses = extractClasses(
    `${item.packLabel ?? ''} ${item.rawName}`,
    PACKAGING_CLASSES
  )
  const candPackClasses = extractClasses(
    `${candidate.packLabel ?? ''} ${candidate.name}`,
    PACKAGING_CLASSES
  )
  const packConflict =
    itemPackClasses.size > 0 &&
    candPackClasses.size > 0 &&
    !sharesAny(itemPackClasses, candPackClasses)

  if (formClassConflict || explicitFormConflict || (!candidate.exactAliasMatch && packConflict)) {
    reasons.push('B4_FORM_OR_PACK_CONFLICT')
  }

  // B5_VARIANT_CONFLICT
  let variantBlocked = false
  const itemVariant = normalizeVariant(item.variant)
  const candVariant = normalizeVariant(candidate.variant)
  if (itemVariant !== null && candVariant !== null && itemVariant !== candVariant) {
    variantBlocked = true
  }

  if (!candidate.exactAliasMatch) {
    const itemOrigins = tokensInSet(item.rawName, ORIGIN_CODES)
    const candOrigins = tokensInSet(candidate.name, ORIGIN_CODES)
    if (itemOrigins.size > 0 && candOrigins.size > 0 && !sharesAny(itemOrigins, candOrigins)) {
      variantBlocked = true
    }

    const brandTokens = new Set<string>()
    for (const b of brandVocab) {
      for (const t of b.split(' ')) {
        if (t.length > 1) brandTokens.add(t)
      }
    }
    const itemVarTokens = variantContentTokens(item.rawName, brandTokens)
    const candVarTokens = variantContentTokens(candidate.name, brandTokens)
    const itemOnly = [...itemVarTokens].filter((t) => !candVarTokens.has(t))
    const candOnly = [...candVarTokens].filter((t) => !itemVarTokens.has(t))
    if (itemOnly.length > 0 && candOnly.length > 0) {
      variantBlocked = true
    }

    const itemHasFamily = normalizeName(item.rawName)
      .split(' ')
      .some((t) => FAMILY_MARKERS.has(t))
    if (itemHasFamily && candOnly.length > 0 && sizedSegments(candidate.name) <= 1) {
      variantBlocked = true
    }

    const lexiconOnly = candOnly.filter((t) => VARIANT_LEXICON.has(t))
    if (lexiconOnly.length > 0 && sizedSegments(candidate.name) <= 1) {
      variantBlocked = true
    }

    const itemQualifiers = tokensInSet(item.rawName, QUALIFIER_WORDS)
    const candQualifiers = tokensInSet(candidate.name, QUALIFIER_WORDS)
    if (itemQualifiers.size > 0 && candQualifiers.size === 0) {
      variantBlocked = true
    }
  }

  if (variantBlocked) {
    reasons.push('B5_VARIANT_CONFLICT')
  }

  return { blockingPassed: reasons.length === 0, blockingReasons: reasons }
}

/** True when an extraction item represents a multi-variant / unresolved-variant listing. */
export function isMultiVariantItem(item: MatchItemInput): boolean {
  if (
    item.expectedReasonCode === 'harga_mulai_unresolved_variant' ||
    item.expectedReasonCode === 'missing_size_on_multi_variant' ||
    item.expectedReasonCode === 'multi_variant_requires_split'
  ) {
    return true
  }
  if (sizedSegments(item.rawName) >= 2) return true
  if (
    /\b(all\s+variants?|semua\s+varian|semua\s+rasa|semua\s+jenis|jenis\s+tertentu|selected\s+items?)\b/i.test(
      `${item.rawName} ${item.variant ?? ''}`
    )
  ) {
    return true
  }
  if (
    item.sizeRaw &&
    (item.sizeValue === null || item.sizeValue === undefined) &&
    MULTI_SIZE_LIST_RE.test(item.sizeRaw)
  ) {
    return true
  }
  return false
}

function setsEqual(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false
  for (const item of a) if (!b.has(item)) return false
  return true
}

function identityTokens(name: string): Set<string> {
  return new Set(
    normalizeName(name)
      .split(' ')
      .filter((t) => t.length > 0 && PACKAGING_CLASSES[t] === undefined)
  )
}

/**
 * Evaluates all candidates for an item and assigns a fail-closed identity disposition.
 * `attach_existing_approved` requires an approved candidate passing all B1–B5 gates
 * with either an exact active alias or a sole exact-identity match.
 */
export function resolveIdentityMatch(
  item: MatchItemInput,
  candidates: readonly MatchCandidateInput[],
  extraBrands: ReadonlySet<string> = new Set()
): {
  decision: IdentityMatchDecision
  evaluatedCandidates: EvaluatedMatchCandidate[]
} {
  const itemTokens = identityTokens(item.rawName)
  const itemSize = itemSizeTuple(item)

  const evaluatedCandidates: EvaluatedMatchCandidate[] = candidates.map((cand) => {
    const { blockingPassed, blockingReasons } = evaluateHardBlockingGates(item, cand, extraBrands)
    const candTokens = identityTokens(cand.name)
    const candSize = candidateSizeTuple(cand)
    const sizeExact =
      (itemSize === null && candSize === null) ||
      (itemSize !== null &&
        candSize !== null &&
        itemSize.sizeUnit === candSize.sizeUnit &&
        itemSize.packCount === candSize.packCount &&
        Math.abs(itemSize.sizeValue - candSize.sizeValue) <= 1e-6)
    const exactIdentity =
      itemTokens.size > 0 &&
      setsEqual(itemTokens, candTokens) &&
      sizeExact &&
      cand.trgmSimilarity >= 0.5

    return {
      productId: cand.productId,
      trgmSimilarity: cand.trgmSimilarity,
      aliasSimilarity: cand.aliasSimilarity,
      blockingPassed,
      blockingReasons,
      approved: cand.approved,
      exactIdentity,
      exactAliasMatch: cand.exactAliasMatch === true,
    }
  })

  if (isMultiVariantItem(item)) {
    return {
      decision: { identityDisposition: 'multi_variant_quarantine', matchedProductId: null },
      evaluatedCandidates,
    }
  }

  const unblocked = evaluatedCandidates.filter((c) => c.blockingPassed)
  if (unblocked.length === 0) {
    return {
      decision: { identityDisposition: 'new_product_requires_approval', matchedProductId: null },
      evaluatedCandidates,
    }
  }

  const exactAliasApproved = unblocked.filter((c) => c.exactAliasMatch && c.approved)
  if (exactAliasApproved.length === 1 && unblocked.length === 1) {
    return {
      decision: {
        identityDisposition: 'attach_existing_approved',
        matchedProductId: exactAliasApproved[0]!.productId,
      },
      evaluatedCandidates,
    }
  }
  if (exactAliasApproved.length === 1 && exactAliasApproved[0]!.approved) {
    // Exact active alias is authoritative when no competing unblocked candidate also has an exact alias.
    if (
      exactAliasApproved.length === 1 &&
      unblocked.filter((c) => c.exactAliasMatch).length === 1
    ) {
      return {
        decision: {
          identityDisposition: 'attach_existing_approved',
          matchedProductId: exactAliasApproved[0]!.productId,
        },
        evaluatedCandidates,
      }
    }
  }

  if (unblocked.length === 1 && unblocked[0]!.approved && unblocked[0]!.exactIdentity) {
    return {
      decision: {
        identityDisposition: 'attach_existing_approved',
        matchedProductId: unblocked[0]!.productId,
      },
      evaluatedCandidates,
    }
  }

  return {
    decision: { identityDisposition: 'ambiguous_requires_review', matchedProductId: null },
    evaluatedCandidates,
  }
}
