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
 * Pass `{ year: false }` for the compact hero chip ("Sabtu, 28 Nov"), which keeps
 * the shared Home hero row on one line at 360px (#1032 A2).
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
 * ("Chitato" + "Chitato Chips" → "Chips"), case-insensitively; otherwise returns the name.
 * A name that is only the brand (plus whitespace) is returned unchanged, so the tile
 * never renders an empty name line.
 */
export function stripLeadingBrand(name: string, brand: string | null | undefined): string {
  const trimmedBrand = brand?.trim() ?? ''
  if (trimmedBrand.length === 0) {
    return name
  }
  if (name.toLowerCase().startsWith(`${trimmedBrand.toLowerCase()} `)) {
    const rest = name.slice(trimmedBrand.length + 1).trimStart()
    return rest.length > 0 ? rest : name
  }
  return name
}

/**
 * Title-cases only a brand written entirely in lowercase letters and spaces
 * ("bap" → "Bap", "mama koko" → "Mama Koko"). Any brand containing an uppercase
 * letter, a digit or punctuation is returned unchanged, so "ABC", "F&N", "365",
 * "MamyPoko" and "Wall's" are never damaged.
 */
export function titleCaseBrand(brand: string | null | undefined): string {
  const trimmed = brand?.trim() ?? ''
  if (!/^[a-z]+( [a-z]+)*$/.test(trimmed)) {
    return trimmed
  }
  return trimmed
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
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
 */
export function formatWibDateRange(
  from: string,
  untilInclusive: string,
  locale: AppLocale
): string {
  const start = parseIsoDateToJakartaNoon(from)
  const end = parseIsoDateToJakartaNoon(untilInclusive)
  if (!start || !end) {
    return `${from} – ${untilInclusive}`
  }

  const startParts = getJakartaDateParts(start)
  const endParts = getJakartaDateParts(end)
  const intlLocale = locale === 'id' ? 'id-ID' : 'en-GB'

  if (
    startParts.year === endParts.year &&
    startParts.month === endParts.month &&
    startParts.day === endParts.day
  ) {
    return new Intl.DateTimeFormat(intlLocale, {
      timeZone: JAKARTA_TZ,
      day: 'numeric',
      month: 'short',
      year: 'numeric',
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
      year: 'numeric',
    }).format(end)
    return `${startFmt} – ${endFmt}`
  }

  const startFmt = new Intl.DateTimeFormat(intlLocale, {
    timeZone: JAKARTA_TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(start)
  const endFmt = new Intl.DateTimeFormat(intlLocale, {
    timeZone: JAKARTA_TZ,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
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
}

export interface ShoppingOverflowWarning {
  itemId: string
  name: string
  overflowQuantity: number
  unitLabel: string | null
}

export interface ShoppingSummaryLineResult {
  itemId: string
  lineSubtotalIdr: string | null
  pricedQuantity: number
  unpricedQuantity: number
  usedMemberPrice: boolean
}

export interface ShoppingSummaryResult {
  verifiedSubtotalIdr: string | null
  pricedItemCount: number
  unpricedCount: number
  memberItemCount: number
  overflowWarnings: ShoppingOverflowWarning[]
  lines: ShoppingSummaryLineResult[]
}

/**
 * Canonical condition-aware shopping summary math shared by Shopping views and tests.
 * Never defaults unknown, expired, stale, withdrawn, or overflow quantities to Rp0.
 */
export function computeShoppingSummary(items: ShoppingSummaryInput[]): ShoppingSummaryResult {
  let totalIdr = 0
  let pricedItemCount = 0
  let unpricedCount = 0
  let memberItemCount = 0
  const overflowWarnings: ShoppingOverflowWarning[] = []
  const lines: ShoppingSummaryLineResult[] = []

  for (const item of items) {
    const qty = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 0

    if (item.kind === 'custom' || item.status !== 'current' || qty <= 0) {
      unpricedCount += 1
      lines.push({
        itemId: item.id,
        lineSubtotalIdr: null,
        pricedQuantity: 0,
        unpricedQuantity: qty,
        usedMemberPrice: false,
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
      unpricedCount += 1
      lines.push({
        itemId: item.id,
        lineSubtotalIdr: null,
        pricedQuantity: 0,
        unpricedQuantity: qty,
        usedMemberPrice: false,
      })
      continue
    }

    if (usedMemberPrice) {
      memberItemCount += 1
    }

    const cap = item.quantityLimit !== null && item.quantityLimit > 0 ? item.quantityLimit : null
    const eligibleQty = cap !== null ? Math.min(qty, cap) : qty
    const overflowQty = qty - eligibleQty

    if (overflowQty > 0) {
      overflowWarnings.push({
        itemId: item.id,
        name: item.name,
        overflowQuantity: overflowQty,
        unitLabel: item.unitLabel ?? null,
      })
    }

    let linePricedSubtotal = 0
    let pricedQuantity = 0
    let unpricedFromRule = overflowQty

    if (item.multiBuyQuantity !== null && item.multiBuyQuantity >= 2) {
      if (item.multiBuyTotal === true) {
        const bundles = Math.floor(eligibleQty / item.multiBuyQuantity)
        const remainder = eligibleQty % item.multiBuyQuantity
        if (bundles > 0) {
          linePricedSubtotal = bundles * selectedPrice
          pricedQuantity = bundles * item.multiBuyQuantity
        }
        unpricedFromRule += remainder
      } else if (item.multiBuyTotal === false) {
        if (eligibleQty >= item.multiBuyQuantity) {
          linePricedSubtotal = eligibleQty * selectedPrice
          pricedQuantity = eligibleQty
        } else {
          unpricedFromRule += eligibleQty
        }
      } else {
        unpricedFromRule += eligibleQty
      }
    } else {
      linePricedSubtotal = eligibleQty * selectedPrice
      pricedQuantity = eligibleQty
    }

    if (pricedQuantity > 0) {
      totalIdr += Math.round(linePricedSubtotal)
      pricedItemCount += 1
    }
    if (unpricedFromRule > 0) {
      unpricedCount += 1
    }

    lines.push({
      itemId: item.id,
      lineSubtotalIdr: pricedQuantity > 0 ? String(Math.round(linePricedSubtotal)) : null,
      pricedQuantity,
      unpricedQuantity: unpricedFromRule,
      usedMemberPrice,
    })
  }

  return {
    verifiedSubtotalIdr: pricedItemCount > 0 ? String(totalIdr) : null,
    pricedItemCount,
    unpricedCount,
    memberItemCount,
    overflowWarnings,
    lines,
  }
}
