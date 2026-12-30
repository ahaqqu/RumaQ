import type { AppLocale } from '../i18n'

const JAKARTA_TZ = 'Asia/Jakarta'

function parseNumericAmount(amount: string | number | null | undefined): number | null {
  if (amount === null || amount === undefined) {
    return null
  }
  const num = typeof amount === 'number' ? amount : Number(amount)
  if (!Number.isFinite(num) || num < 0) {
    return null
  }
  return num
}

function parseIsoDateToJakartaNoon(isoDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim())
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const date = new Date(Date.UTC(year, month - 1, day, 5, 0, 0))
    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return date
    }
    return null
  }
  const parsed = new Date(isoDate)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

function getJakartaDateParts(date: Date): { year: string; month: string; day: string } {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone: JAKARTA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date)
  const [year, month, day] = formatted.split('-')
  return { year: year ?? '', month: month ?? '', day: day ?? '' }
}

/** Current WIB calendar day as an ISO date string, e.g. "2026-12-25". */
function getJakartaToday(): string {
  const { year, month, day } = getJakartaDateParts(new Date())
  return `${year}-${month}-${day}`
}

/**
 * Formats an IDR numeric string or number with locale grouping and no decimals.
 */
export function formatIdr(amount: string | number, locale: AppLocale): string {
  const num = parseNumericAmount(amount)
  if (num === null) {
    return ''
  }
  return new Intl.NumberFormat(locale === 'id' ? 'id-ID' : 'en-US', {
    maximumFractionDigits: 0,
  }).format(Math.round(num))
}

/**
 * Formats a calendar date in Asia/Jakarta (WIB) with full weekday, e.g. "Sabtu, 28 Nov 2026".
 * Pass `{ year: false }` for the compact hero chip ("Sabtu, 28 Nov"), which
 * drops the year and may wrap the full weekday at narrow widths beside the
 * Home hero mascot (#1032 A2, #1104 A1).
 */
export function formatWibDate(
  isoDate: string,
  locale: AppLocale,
  options: { year?: boolean } = {}
): string {
  const date = parseIsoDateToJakartaNoon(isoDate)
  if (!date) {
    return isoDate
  }
  return new Intl.DateTimeFormat(locale === 'id' ? 'id-ID' : 'en-GB', {
    timeZone: JAKARTA_TZ,
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    ...(options.year === false ? {} : { year: 'numeric' }),
  }).format(date)
}

/**
 * Formats a calendar date in Asia/Jakarta (WIB) as day and short month only,
 * e.g. "30 Des" / "30 Dec" — the compact form the Home hero's validity line uses.
 */
export function formatWibDayMonth(isoDate: string, locale: AppLocale): string {
  const date = parseIsoDateToJakartaNoon(isoDate)
  if (!date) {
    return isoDate
  }
  return new Intl.DateTimeFormat(locale === 'id' ? 'id-ID' : 'en-GB', {
    timeZone: JAKARTA_TZ,
    day: 'numeric',
    month: 'short',
  }).format(date)
}

/**
 * Calendar days from the as-of date to the inclusive validity end; null once past.
 * The implicit as-of is the WIB calendar day, never the UTC day.
 */
export function daysLeftUntil(
  untilInclusive: string,
  asOf: string | null | undefined
): number | null {
  const end = Date.parse(`${untilInclusive}T00:00:00Z`)
  const start = Date.parse(`${asOf ?? getJakartaToday()}T00:00:00Z`)
  if (Number.isNaN(end) || Number.isNaN(start)) {
    return null
  }
  const days = Math.round((end - start) / 86_400_000)
  return days >= 0 ? days : null
}

export type ExpiryCopyKey = 'home.expiryToday' | 'home.expiryTomorrow' | 'home.daysLeft'

export interface ExpiryCopy {
  key: ExpiryCopyKey
  count: number
}

/**
 * Maps a day count to the expiry badge copy; the badge component owns the tone.
 * Never produces "0 hr"-style bare unit copy.
 */
export function expiryCopy(daysLeft: number): ExpiryCopy {
  if (daysLeft <= 0) {
    return { key: 'home.expiryToday', count: 0 }
  }
  if (daysLeft === 1) {
    return { key: 'home.expiryTomorrow', count: 1 }
  }
  return { key: 'home.daysLeft', count: daysLeft }
}

/** Lowercase comparison tokens of a label, split on whitespace and the `·` separator. */
function labelTokens(label: string): string[] {
  return label
    .toLowerCase()
    .split(/[\s·]+/)
    .filter((token) => token.length > 0)
}

/**
 * Comparison form of a label: lowercase with every whitespace removed, so labels that
 * differ only by spacing or letter case ("100 g" vs "100g", "1 KG" vs "1kg") are equal.
 */
function compactLabel(label: string): string {
  return label.toLowerCase().replace(/\s+/g, '')
}

/**
 * Drops the pack label when it repeats the size label or one of its tokens, compared
 * ignoring whitespace and letter case ("1 kg" + "kg", "100 g" + "100g"), so the card
 * never renders "1 kg · kg" or "100 g · 100g".
 */
export function dedupePackLabel(
  sizeLabel: string | null | undefined,
  packLabel: string | null | undefined
): string | null {
  const pack = packLabel?.trim() ?? ''
  if (pack.length === 0) {
    return null
  }
  const compactPack = compactLabel(pack)
  const repeats =
    compactLabel(sizeLabel ?? '') === compactPack ||
    labelTokens(sizeLabel ?? '').includes(compactPack)
  return repeats ? null : pack
}

/**
 * Removes the brand from the product name when the name merely starts with it
 * ("Chitato" + "Chitato Chips" → "Chips"), case-insensitively, and keeps stripping
 * repeated leading occurrences ("Naturally Fresh Naturally Fresh Wortel" → "Wortel",
 * #1039). Otherwise returns the name. A name that is only the brand (plus whitespace)
 * is returned unchanged, so the tile never renders an empty name line.
 */
export function stripLeadingBrand(name: string, brand: string | null | undefined): string {
  const trimmedBrand = brand?.trim() ?? ''
  if (trimmedBrand.length === 0) {
    return name
  }
  const brandLower = trimmedBrand.toLowerCase()
  let current = name
  let stripped = false
  while (current.length > trimmedBrand.length) {
    const prefix = current.slice(0, trimmedBrand.length)
    if (prefix.toLowerCase() !== brandLower || current.charAt(trimmedBrand.length) !== ' ') {
      break
    }
    const rest = current.slice(trimmedBrand.length).trimStart()
    if (rest.length === 0) {
      break
    }
    current = rest
    stripped = true
  }
  return stripped ? current : name
}

/**
 * Title-cases a phrase written without uppercase letters ("bap" → "Bap",
 * "mama koko" → "Mama Koko", "ultra milk" → "Ultra Milk", "s26" → "S26", "3m" → "3M",
 * "ikan shisamo" → "Ikan Shisamo"). Any phrase containing an uppercase letter is
 * returned unchanged, so "ABC", "F&N", "MamyPoko", "MintZ", "Wall's" and
 * "365 Facial Tissue" are never damaged; digits stay intact so alphanumeric codes
 * remain readable (#1039, #1095).
 */
function titleCaseLowercaseWords(text: string | null | undefined): string {
  const trimmed = text?.trim() ?? ''
  if (trimmed.length === 0 || /[A-Z]/.test(trimmed)) {
    return trimmed
  }
  return trimmed.replace(
    /(^|[\s&+\-/\d])([a-z])/g,
    (_match, boundary: string, letter: string) => `${boundary}${letter.toUpperCase()}`
  )
}

/** Title-cases a lowercase-only brand; see `titleCaseLowercaseWords` (#1039). */
export function titleCaseBrand(brand: string | null | undefined): string {
  return titleCaseLowercaseWords(brand)
}

/** Canonical pack labels from docs/CANONICAL_SKU_STANDARD.md §4, keyed by lowercase form. */
const CANONICAL_PACK_BY_LOWER = new Map<string, string>(
  [
    'Bag',
    'Pouch',
    'Botol',
    'Box',
    'Kaleng',
    'Pack',
    'Sachet',
    'Cup',
    'Tub',
    'Toples',
    'Karton',
    'Tepak',
  ].map((label) => [label.toLowerCase(), label])
)

const SIZE_UNIT_CANONICAL: Record<string, string> = {
  g: 'g',
  gr: 'g',
  grm: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kgs: 'kg',
  kilo: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  mg: 'mg',
  ml: 'ml',
  mls: 'ml',
  milliliter: 'ml',
  millilitre: 'ml',
  l: 'L',
  lt: 'L',
  ltr: 'L',
  liter: 'L',
  litre: 'L',
  liters: 'L',
  litres: 'L',
  pcs: 'pcs',
  pc: 'pcs',
  piece: 'pcs',
  pieces: 'pcs',
  sheets: 'sheets',
  sheet: 'sheets',
  lembar: 'sheets',
}

/** Normalises unit spacing/casing inside one label ("115gr" → "115 g", "500GR" → "500 g"). */
function normalizeUnitSpacing(label: string): string {
  return label
    .replace(/(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)/g, (full, amount: string, unit: string) => {
      const canonical = SIZE_UNIT_CANONICAL[unit.toLowerCase()]
      return canonical ? `${amount} ${canonical}` : full
    })
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Render-time size label hygiene (#1039): unit spacing and casing ("115gr" →
 * "115 g", "500GR" → "500 g", "2l" → "2 L") plus dropping repeated unit segments
 * ("1 kg · kg" → "1 kg", "100 g · 100g" → "100 g").
 */
export function formatSizeLabel(sizeLabel: string | null | undefined): string {
  const raw = sizeLabel?.trim() ?? ''
  if (raw.length === 0) {
    return ''
  }
  const accepted: string[] = []
  const seenTokens = new Set<string>()
  for (const rawPart of raw.split('·')) {
    const part = normalizeUnitSpacing(rawPart)
    if (part.length === 0) {
      continue
    }
    const tokens = labelTokens(part)
    if (tokens.length === 0 || tokens.every((token) => seenTokens.has(token))) {
      continue
    }
    for (const token of tokens) {
      seenTokens.add(token)
    }
    accepted.push(part)
  }
  return accepted.join(' · ')
}

/**
 * Returns the canonical pack label when it is in the closed enum, else null, so raw
 * extraction codes ("ikt", "drg", "tpk", "pck") and non-pack text never reach a card
 * (#1039). Lowercase canonical labels are restored to Title Case.
 */
export function sanitizePackLabel(packLabel: string | null | undefined): string | null {
  const pack = packLabel?.trim() ?? ''
  if (pack.length === 0) {
    return null
  }
  return CANONICAL_PACK_BY_LOWER.get(pack.toLowerCase()) ?? null
}

/**
 * Sanitises a pack label and drops it when it repeats the normalised size label or
 * one of its tokens, so a card never renders "1 kg · kg" / "100 g · 100g" (#1039).
 */
export function formatPackLabel(
  sizeLabel: string | null | undefined,
  packLabel: string | null | undefined
): string | null {
  const pack = sanitizePackLabel(packLabel)
  if (!pack) {
    return null
  }
  return dedupePackLabel(formatSizeLabel(sizeLabel), pack)
}

export interface ProductDescriptorFields {
  sizeLabel?: string | null
  packLabel?: string | null
  variant?: string | null
}

/**
 * Shared public card descriptor line (#1039): normalised, deduplicated
 * size/pack/variant joined with `·`, never repeating a unit, pack or size token.
 */
export function formatProductDescriptor(product: ProductDescriptorFields): string {
  const size = formatSizeLabel(product.sizeLabel)
  const pack = formatPackLabel(product.sizeLabel, product.packLabel)
  const variantRaw = product.variant?.trim() ?? ''
  const variant = variantRaw.length > 0 ? normalizeUnitSpacing(variantRaw) : ''
  const parts: string[] = []
  const seenTokens = new Set<string>()
  for (const candidate of [size, pack ?? '', variant]) {
    if (candidate.length === 0) {
      continue
    }
    const tokens = labelTokens(candidate)
    if (tokens.length === 0 || tokens.every((token) => seenTokens.has(token))) {
      continue
    }
    for (const token of tokens) {
      seenTokens.add(token)
    }
    parts.push(candidate)
  }
  return parts.join(' · ')
}

export interface ProductTitleFields {
  brand?: string | null
  name: string
}

export interface ProductBrandName {
  brand: string
  name: string
}

/**
 * Cryptic pack/extraction codes from #1039 that sometimes leak into the raw product
 * name and must never render on a card or product title (#1081).
 */
const CRYPTIC_PACK_CODE_TOKENS = ['pck', 'ikt', 'drg', 'tpk'] as const

const TRAILING_PACK_CODE_PATTERN = new RegExp(
  `(?:^|\\s)[(\\[]?(?:${CRYPTIC_PACK_CODE_TOKENS.join('|')})[)\\]]?\\s*[.,;:!?)\\]]*\\s*$`,
  'i'
)

/**
 * Removes trailing standalone cryptic pack-code tokens ("pck", "ikt", "drg", "tpk")
 * from a name, repeatably and case-insensitively, trimming leftover whitespace.
 * Only whole-word known codes match, so real product words are never damaged.
 * May return an empty string when the name consisted only of those codes.
 */
function removeTrailingPackCodeTokens(name: string): string {
  let current = name
  while (true) {
    const next = current.replace(TRAILING_PACK_CODE_PATTERN, '')
    if (next === current) {
      break
    }
    current = next
  }
  return current.trim()
}

/**
 * Render-time product name sanitizer (#1081): drops trailing cryptic pack-code
 * tokens so "ikan shisamo pck" becomes "ikan shisamo" (formatProductBrandName then
 * title-cases lowercase-only names to "Ikan Shisamo", #1095). Falls back to the
 * trimmed original name when stripping would leave nothing, so no title renders
 * blank.
 */
export function stripPackCodeTokens(name: string): string {
  const stripped = removeTrailingPackCodeTokens(name)
  if (stripped.length > 0) {
    return stripped
  }
  return name.trim()
}

/**
 * Splits a product into its title-cased brand and brand-stripped name for the
 * two-line public card layouts (#1039). A name that is only the brand (equal
 * case-insensitively after trimming, e.g. "Sania" for brand "Sania") yields an
 * empty `name`, so the card renders a single brand line instead of repeating it.
 * Trailing cryptic pack-code tokens are dropped from the name (#1081); when the
 * name after the brand is only pack codes, the brand renders alone. A
 * lowercase-only name is title-cased like the brand, so a brand-less
 * "ikan shisamo" renders as "Ikan Shisamo" (#1095).
 */
export function formatProductBrandName(product: ProductTitleFields): ProductBrandName {
  const brand = titleCaseBrand(product.brand)
  const nameAfterBrand = stripLeadingBrand(product.name, product.brand)
  const strippedName = removeTrailingPackCodeTokens(nameAfterBrand)
  if (brand.length > 0) {
    if (strippedName.length === 0 || strippedName.toLowerCase() === brand.toLowerCase()) {
      return { brand, name: '' }
    }
  }
  const name =
    strippedName.length > 0 ? titleCaseLowercaseWords(strippedName) : nameAfterBrand.trim()
  return { brand, name }
}

/**
 * Combined brand + name for single-line public titles, image alt text and ARIA
 * labels, with the brand and a lowercase-only name title-cased and a repeated
 * leading brand stripped from the name so "chitato potato chips" never renders as
 * "chitato chitato potato chips" (#1039, #1095).
 */
export function formatProductTitle(product: ProductTitleFields): string {
  const { brand, name } = formatProductBrandName(product)
  if (brand.length === 0) {
    return name
  }
  if (name.length === 0) {
    return brand
  }
  return `${brand} ${name}`.trim()
}

/**
 * Formats an instant timestamp in Asia/Jakarta (WIB), e.g. "28 Nov 2026, 09.15 WIB".
 */
export function formatWibDateTime(isoTimestamp: string, locale: AppLocale): string {
  const date = new Date(isoTimestamp)
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp
  }
  const datePart = new Intl.DateTimeFormat(locale === 'id' ? 'id-ID' : 'en-GB', {
    timeZone: JAKARTA_TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
  return `${datePart} WIB`
}

/**
 * Formats a WIB timestamp without the year, e.g. "25 Des, 05.29 WIB" — the
 * compact form the Home hero's last-checked line uses (#996).
 */
export function formatWibShortDateTime(isoTimestamp: string, locale: AppLocale): string {
  const date = new Date(isoTimestamp)
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp
  }
  const intlLocale = locale === 'id' ? 'id-ID' : 'en-GB'
  const day = new Intl.DateTimeFormat(intlLocale, {
    timeZone: JAKARTA_TZ,
    day: 'numeric',
    month: 'short',
  }).format(date)
  const time = new Intl.DateTimeFormat(intlLocale, {
    timeZone: JAKARTA_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
  return `${day}, ${time} WIB`
}

/**
 * Formats an inclusive WIB date range, omitting duplicate year when both dates share the same year.
 * Pass `{ year: false }` for the compact Promos slab trigger ("28 Nov – 5 Des"), which drops the year.
 */
export function formatWibDateRange(
  from: string,
  untilInclusive: string,
  locale: AppLocale,
  options: { year?: boolean } = {}
): string {
  const start = parseIsoDateToJakartaNoon(from)
  const end = parseIsoDateToJakartaNoon(untilInclusive)
  if (!start || !end) {
    return `${from} – ${untilInclusive}`
  }

  const startParts = getJakartaDateParts(start)
  const endParts = getJakartaDateParts(end)
  const intlLocale = locale === 'id' ? 'id-ID' : 'en-GB'
  const includeYear = options.year !== false

  if (
    startParts.year === endParts.year &&
    startParts.month === endParts.month &&
    startParts.day === endParts.day
  ) {
    return new Intl.DateTimeFormat(intlLocale, {
      timeZone: JAKARTA_TZ,
      day: 'numeric',
      month: 'short',
      ...(includeYear ? { year: 'numeric' } : {}),
    }).format(start)
  }

  if (startParts.year === endParts.year) {
    const startFmt = new Intl.DateTimeFormat(intlLocale, {
      timeZone: JAKARTA_TZ,
      day: 'numeric',
      month: 'short',
    }).format(start)
    const endFmt = new Intl.DateTimeFormat(intlLocale, {
      timeZone: JAKARTA_TZ,
      day: 'numeric',
      month: 'short',
      ...(includeYear ? { year: 'numeric' } : {}),
    }).format(end)
    return `${startFmt} – ${endFmt}`
  }

  const startFmt = new Intl.DateTimeFormat(intlLocale, {
    timeZone: JAKARTA_TZ,
    day: 'numeric',
    month: 'short',
    ...(includeYear ? { year: 'numeric' } : {}),
  }).format(start)
  const endFmt = new Intl.DateTimeFormat(intlLocale, {
    timeZone: JAKARTA_TZ,
    day: 'numeric',
    month: 'short',
    ...(includeYear ? { year: 'numeric' } : {}),
  }).format(end)
  return `${startFmt} – ${endFmt}`
}

/**
 * Formats store price provenance without claiming "cheapest" when fewer than 2 stores are covered.
 */
export function formatPriceClaim(
  enabledPublicStoreCount: number,
  isCheapestAcrossStores: boolean,
  storeName: string,
  locale: AppLocale
): string {
  if (enabledPublicStoreCount >= 2 && isCheapestAcrossStores) {
    return locale === 'id'
      ? `Termurah dari ${enabledPublicStoreCount} toko yang tercakup`
      : `Lowest among ${enabledPublicStoreCount} covered stores`
  }
  return storeName
}

/**
 * Computes rounded positive discount percentage only when an approved higher reference exists.
 */
export function computeOfferDiscountPercent(
  shelfAmount: string,
  referenceAmount: string | null
): number | null {
  const shelf = parseNumericAmount(shelfAmount)
  const ref = parseNumericAmount(referenceAmount)
  if (shelf === null || ref === null || ref <= 0 || shelf <= 0 || ref <= shelf) {
    return null
  }
  const pct = Math.round(((ref - shelf) * 100) / ref)
  return pct >= 1 ? pct : null
}

/**
 * Computes unambiguous per-unit and bundle total prices for multi-buy offers.
 */
export function computeMultiBuyPricing(
  amount: string,
  multiBuyQuantity: number | null,
  multiBuyTotal: boolean | null
): { bundleTotalIdr: string; perUnitIdr: string } | null {
  const parsed = parseNumericAmount(amount)
  if (
    parsed === null ||
    multiBuyQuantity === null ||
    multiBuyQuantity < 2 ||
    multiBuyTotal === null
  ) {
    return null
  }
  if (multiBuyTotal) {
    const perUnit = parsed / multiBuyQuantity
    if (!Number.isInteger(perUnit)) {
      return {
        bundleTotalIdr: String(Math.round(parsed)),
        perUnitIdr: String(Math.round(perUnit)),
      }
    }
    return {
      bundleTotalIdr: String(Math.round(parsed)),
      perUnitIdr: String(perUnit),
    }
  }
  return {
    bundleTotalIdr: String(Math.round(parsed * multiBuyQuantity)),
    perUnitIdr: String(Math.round(parsed)),
  }
}

export type ShoppingItemStatus =
  | 'current'
  | 'expired'
  | 'stale'
  | 'withdrawn'
  | 'hidden'
  | 'unknown'

export interface ShoppingSummaryInput {
  id: string
  name: string
  kind: 'offer' | 'product' | 'custom'
  quantity: number
  unitLabel?: string | null
  status: ShoppingItemStatus
  shelfAmount: string | null
  memberAmount: string | null
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  /** Store grouping key; PWP minimum spend is evaluated per store (null = no store). */
  storeName?: string | null
  /** Non-null marks a PWP offer; 0 means PWP without a parsed minimum spend. */
  pwpMinSpendIdr?: number | null
}

export interface ShoppingOverflowWarning {
  itemId: string
  name: string
  quantity: number
  pricedQuantity: number
  overflowQuantity: number
  quantityLimit: number
  unitLabel: string | null
}

export interface ShoppingMultiBuyWarning {
  itemId: string
  name: string
  quantity: number
  pricedQuantity: number
  unpricedQuantity: number
  unitLabel: string | null
  bundleQuantity: number
}

/** A multi-buy bundle larger than the per-transaction limit can never be reached (#1126 R2). */
export interface ShoppingUnreachableBundleWarning {
  itemId: string
  name: string
  quantity: number
  unitLabel: string | null
  bundleQuantity: number
  quantityLimit: number
}

/** A PWP line whose store total has not reached the PWP minimum spend. */
export interface ShoppingPwpMinSpendWarning {
  itemId: string
  name: string
  quantity: number
  unitLabel: string | null
  pwpMinSpendIdr: number
  storeTotalIdr: string
  shortfallIdr: string
}

export type ShoppingLinePricedStatus =
  | 'included'
  | 'partially-priced'
  | 'unpriced'
  | 'excluded-member-only'
  | 'excluded-pwp'

export interface ShoppingSummaryLineResult {
  itemId: string
  lineSubtotalIdr: string | null
  pricedQuantity: number
  /** Total unpriced quantity: quantity-limit overflow plus multi-buy shortfall/remainder. */
  unpricedQuantity: number
  /** Quantity above the promotion's per-transaction quantity limit (#1167). */
  limitOverflowQuantity: number
  /** Quantity left outside a multi-buy bundle because the single-unit price is unknown (#1167). */
  multiBuyUnpricedQuantity: number
  /** True when the bundle exceeds the per-transaction limit, so no unit gets the promo price (#1126). */
  unreachableBundle: boolean
  /** True when the PWP minimum spend for its store has not been reached. */
  pwpMinSpendUnmet: boolean
  /** Eligible store total compared against `pwpMinSpendIdr`, null unless unmet. */
  pwpStoreTotalIdr: string | null
  /** Amount still needed to unlock the PWP price, null unless unmet. */
  pwpShortfallIdr: string | null
  usedMemberPrice: boolean
  /** Single owner of the line's treatment in the subtotal and notes (#1126 R1, #1133). */
  pricedStatus: ShoppingLinePricedStatus
}

export interface ShoppingSummaryResult {
  verifiedSubtotalIdr: string | null
  pricedItemCount: number
  /** Fully unpriced lines only (`pricedQuantity === 0`) (#1126 R1). */
  unpricedCount: number
  /** Lines with some priced quantity and some unpriced quantity from promo rules (#1126 R1). */
  partiallyPricedCount: number
  /** Included lines using a member-basis price (#1126 R1, re-scoped by #1133). */
  memberItemCount: number
  /** Member-only lines excluded from a Non-member total (#1133). */
  memberOnlyExcludedCount: number
  /** Sum of excluded member-only line subtotals, null when none (#1133). */
  memberOnlyExcludedTotalIdr: string | null
  /** Quantity-limit overflow only; multi-buy shortfalls live in `multiBuyWarnings` (#1167). */
  overflowWarnings: ShoppingOverflowWarning[]
  multiBuyWarnings: ShoppingMultiBuyWarning[]
  /** One dedicated warning replacing overflow and shortfall for unreachable bundles (#1126 R2). */
  unreachableBundleWarnings: ShoppingUnreachableBundleWarning[]
  /** PWP lines excluded from the subtotal until their store reaches the minimum spend. */
  pwpMinSpendWarnings: ShoppingPwpMinSpendWarning[]
  lines: ShoppingSummaryLineResult[]
}

/**
 * Canonical condition-aware shopping summary math shared by Shopping views and tests.
 * Never defaults unknown, expired, stale, withdrawn, or overflow quantities to Rp0.
 * Under a Non-member price type (`isMember: false`), member-only lines are priced
 * for disclosure but excluded from the verified subtotal and counted separately (#1133).
 */
export function computeShoppingSummary(
  items: ShoppingSummaryInput[],
  options: { isMember?: boolean } = {}
): ShoppingSummaryResult {
  const isMember = options.isMember ?? true
  let totalIdr = 0
  let pricedItemCount = 0
  let unpricedCount = 0
  let partiallyPricedCount = 0
  let memberItemCount = 0
  let memberOnlyExcludedCount = 0
  let memberOnlyExcludedTotalIdr = 0
  const overflowWarnings: ShoppingOverflowWarning[] = []
  const multiBuyWarnings: ShoppingMultiBuyWarning[] = []
  const unreachableBundleWarnings: ShoppingUnreachableBundleWarning[] = []
  const pwpMinSpendWarnings: ShoppingPwpMinSpendWarning[] = []
  const lines: ShoppingSummaryLineResult[] = []

  const storeKeyFor = (item: ShoppingSummaryInput): string => item.storeName?.trim() || '__other__'

  type UnpricedEntry = {
    priced: false
    item: ShoppingSummaryInput
    line: ShoppingSummaryLineResult
  }
  type PricedEntry = {
    priced: true
    item: ShoppingSummaryInput
    qty: number
    storeKey: string
    linePricedSubtotal: number
    pricedQuantity: number
    limitOverflowQuantity: number
    multiBuyUnpricedQuantity: number
    overflowQty: number
    cap: number | null
    unreachableBundle: boolean
    usedMemberPrice: boolean
  }
  const entries: Array<UnpricedEntry | PricedEntry> = []
  const storeTotals = new Map<string, number>()

  const emptyLine = (item: ShoppingSummaryInput, qty: number): ShoppingSummaryLineResult => ({
    itemId: item.id,
    lineSubtotalIdr: null,
    pricedQuantity: 0,
    unpricedQuantity: qty,
    limitOverflowQuantity: 0,
    multiBuyUnpricedQuantity: 0,
    unreachableBundle: false,
    pwpMinSpendUnmet: false,
    pwpStoreTotalIdr: null,
    pwpShortfallIdr: null,
    usedMemberPrice: false,
    pricedStatus: 'unpriced',
  })

  for (const item of items) {
    const qty = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0

    if (item.kind === 'custom' || item.status !== 'current' || qty <= 0) {
      entries.push({
        priced: false,
        item,
        line: emptyLine(item, qty),
      })
      continue
    }

    const shelfVal = parseNumericAmount(item.shelfAmount)
    const memberVal = parseNumericAmount(item.memberAmount)
    const selectedPrice =
      !item.memberRequired && shelfVal !== null ? shelfVal : (memberVal ?? shelfVal)
    const usedMemberPrice =
      selectedPrice !== null && (item.memberRequired || (shelfVal === null && memberVal !== null))

    if (selectedPrice === null) {
      entries.push({
        priced: false,
        item,
        line: emptyLine(item, qty),
      })
      continue
    }

    const cap = item.quantityLimit !== null && item.quantityLimit > 0 ? item.quantityLimit : null
    const eligibleQty = cap !== null ? Math.min(qty, cap) : qty
    const overflowQty = qty - eligibleQty
    const unreachableBundle =
      item.multiBuyQuantity !== null &&
      item.multiBuyQuantity >= 2 &&
      cap !== null &&
      item.multiBuyQuantity > cap

    let linePricedSubtotal = 0
    let pricedQuantity = 0
    const limitOverflowQuantity = overflowQty
    let multiBuyUnpricedQuantity = 0

    if (item.multiBuyQuantity !== null && item.multiBuyQuantity >= 2) {
      if (item.multiBuyTotal === true) {
        const bundles = Math.floor(eligibleQty / item.multiBuyQuantity)
        const remainder = eligibleQty % item.multiBuyQuantity
        if (bundles > 0) {
          linePricedSubtotal = bundles * selectedPrice
          pricedQuantity = bundles * item.multiBuyQuantity
        }
        multiBuyUnpricedQuantity = remainder
      } else if (item.multiBuyTotal === false) {
        if (eligibleQty >= item.multiBuyQuantity) {
          linePricedSubtotal = eligibleQty * selectedPrice
          pricedQuantity = eligibleQty
        } else {
          multiBuyUnpricedQuantity = eligibleQty
        }
      } else {
        multiBuyUnpricedQuantity = eligibleQty
      }
    } else {
      linePricedSubtotal = eligibleQty * selectedPrice
      pricedQuantity = eligibleQty
    }

    const storeKey = storeKeyFor(item)
    const excludedForNonMember = !isMember && item.memberRequired && pricedQuantity > 0
    if (pricedQuantity > 0 && !excludedForNonMember) {
      storeTotals.set(storeKey, (storeTotals.get(storeKey) ?? 0) + Math.round(linePricedSubtotal))
    }

    entries.push({
      priced: true,
      item,
      qty,
      storeKey,
      linePricedSubtotal,
      pricedQuantity,
      limitOverflowQuantity,
      multiBuyUnpricedQuantity,
      overflowQty,
      cap,
      unreachableBundle,
      usedMemberPrice,
    })
  }

  for (const entry of entries) {
    const { item } = entry
    if (!entry.priced) {
      unpricedCount += 1
      lines.push(entry.line)
      continue
    }

    const {
      qty,
      storeKey,
      linePricedSubtotal,
      pricedQuantity,
      limitOverflowQuantity,
      multiBuyUnpricedQuantity,
      overflowQty,
      cap,
      unreachableBundle,
      usedMemberPrice,
    } = entry

    const pwpMinSpendIdr = item.pwpMinSpendIdr ?? null
    const storeTotalIdr = storeTotals.get(storeKey) ?? 0
    const excludedForNonMember = !isMember && item.memberRequired && pricedQuantity > 0
    const pwpMinSpendUnmet =
      !excludedForNonMember &&
      pricedQuantity > 0 &&
      pwpMinSpendIdr !== null &&
      pwpMinSpendIdr > 0 &&
      storeTotalIdr < pwpMinSpendIdr
    const pwpStoreTotalIdr = pwpMinSpendUnmet ? String(storeTotalIdr) : null
    const pwpShortfallIdr =
      pwpMinSpendUnmet && pwpMinSpendIdr !== null ? String(pwpMinSpendIdr - storeTotalIdr) : null

    if (unreachableBundle && cap !== null && item.multiBuyQuantity !== null) {
      // The overflow and shortfall copies are both false when no unit can get
      // the promo price (#1126 R2), so one dedicated warning replaces both.
      unreachableBundleWarnings.push({
        itemId: item.id,
        name: item.name,
        quantity: qty,
        unitLabel: item.unitLabel ?? null,
        bundleQuantity: item.multiBuyQuantity,
        quantityLimit: cap,
      })
    } else {
      if (overflowQty > 0 && cap !== null) {
        overflowWarnings.push({
          itemId: item.id,
          name: item.name,
          quantity: qty,
          pricedQuantity,
          overflowQuantity: overflowQty,
          quantityLimit: cap,
          unitLabel: item.unitLabel ?? null,
        })
      }

      if (multiBuyUnpricedQuantity > 0 && item.multiBuyQuantity !== null) {
        multiBuyWarnings.push({
          itemId: item.id,
          name: item.name,
          quantity: qty,
          pricedQuantity,
          unpricedQuantity: multiBuyUnpricedQuantity,
          unitLabel: item.unitLabel ?? null,
          bundleQuantity: item.multiBuyQuantity,
        })
      }
    }

    if (
      pwpMinSpendUnmet &&
      pwpMinSpendIdr !== null &&
      pwpStoreTotalIdr !== null &&
      pwpShortfallIdr !== null
    ) {
      pwpMinSpendWarnings.push({
        itemId: item.id,
        name: item.name,
        quantity: qty,
        unitLabel: item.unitLabel ?? null,
        pwpMinSpendIdr,
        storeTotalIdr: pwpStoreTotalIdr,
        shortfallIdr: pwpShortfallIdr,
      })
    }

    const unpricedFromRule = limitOverflowQuantity + multiBuyUnpricedQuantity
    let pricedStatus: ShoppingLinePricedStatus
    if (pricedQuantity > 0) {
      if (pwpMinSpendUnmet) {
        // The PWP promo price is disclosed (muted) but excluded until the store
        // total reaches its minimum spend, like an excluded member-only line.
        pricedStatus = 'excluded-pwp'
      } else if (!isMember && item.memberRequired) {
        // Member-only line for a Non-member: priced for disclosure, never in the total (#1133).
        pricedStatus = 'excluded-member-only'
        memberOnlyExcludedCount += 1
        memberOnlyExcludedTotalIdr += Math.round(linePricedSubtotal)
      } else {
        totalIdr += Math.round(linePricedSubtotal)
        pricedItemCount += 1
        if (unpricedFromRule > 0) {
          partiallyPricedCount += 1
          pricedStatus = 'partially-priced'
        } else {
          pricedStatus = 'included'
        }
        if (usedMemberPrice) {
          memberItemCount += 1
        }
      }
    } else {
      pricedStatus = 'unpriced'
      unpricedCount += 1
    }

    lines.push({
      itemId: item.id,
      lineSubtotalIdr: pricedQuantity > 0 ? String(Math.round(linePricedSubtotal)) : null,
      pricedQuantity,
      unpricedQuantity: unpricedFromRule,
      limitOverflowQuantity,
      multiBuyUnpricedQuantity,
      unreachableBundle,
      pwpMinSpendUnmet,
      pwpStoreTotalIdr,
      pwpShortfallIdr,
      usedMemberPrice,
      pricedStatus,
    })
  }

  return {
    verifiedSubtotalIdr: pricedItemCount > 0 ? String(totalIdr) : null,
    pricedItemCount,
    unpricedCount,
    partiallyPricedCount,
    memberItemCount,
    memberOnlyExcludedCount,
    memberOnlyExcludedTotalIdr:
      memberOnlyExcludedCount > 0 ? String(memberOnlyExcludedTotalIdr) : null,
    overflowWarnings,
    multiBuyWarnings,
    unreachableBundleWarnings,
    pwpMinSpendWarnings,
    lines,
  }
}
