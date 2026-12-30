// Pure extraction validation & Gate C2 edge-case guards (zero DB/env/platform imports).

import { hasPwpCue } from './pwp'

export type ExtractionDisposition = 'accepted' | 'rejected' | 'blocker' | 'quarantined'
export type ExtractionPriceBasis = 'shelf' | 'member'
export type ExtractionPageType = 'cover' | 'product_grid' | 'flyer' | 'promo_koran' | 'banner_only'
export type ExtractionValidDateSource = 'tile' | 'page_header' | 'campaign_cover'

export interface ExtractedProductSize {
  raw: string
  value: number | null
  unit: string | null
}

export interface ExtractedPriceRole {
  basis: ExtractionPriceBasis
  amountIdr: number
  literalPriceText: string
  perUnitBasis: string | null
}

export interface ExtractedMemberPrice {
  amountIdr: number
  literalPriceText: string
  program: string
}

export interface ExtractedOriginalPrice {
  amountIdr: number
  literalPriceText: string
  referenceBasis: 'printed_original'
}

export interface ExtractedMultiBuy {
  quantity: number
  basis: 'total' | 'per_unit'
  amountIdr: number
  literalText: string
}

export interface ExtractedPwp {
  minSpendIdr: number | null
  literalText: string
}

export interface ExtractedPromoConditions {
  promoLabels: string[]
  multiBuy: ExtractedMultiBuy | null
  paymentOrChannelCondition: string | null
  regionalNote: string | null
  pwp?: ExtractedPwp | null
}

export interface ExtractedQuantityLimit {
  maxQty: number
  unit: string | null
  scope: 'per_transaction' | 'per_day' | 'unspecified'
  literalText: string
}

export interface ExtractedValidDates {
  validFrom: string
  validUntilInclusive: string
  literalText: string
  source: ExtractionValidDateSource
}

export interface ExtractedPrintedPageValidity {
  rawText: string
  validFrom: string
  validUntilInclusive: string
}

export interface CoverValidityFallback {
  rawText?: string
  literalText?: string
  validFrom: string
  validUntilInclusive: string
}

export type EvidenceBbox = [number, number, number, number]

export interface ExtractedPricedTile {
  name: string
  brand: string | null
  size: ExtractedProductSize | null
  pack: string | null
  form: string | null
  variant: string | null
  priceRoles: ExtractedPriceRole[]
  memberPrice: ExtractedMemberPrice | null
  originalPrice: ExtractedOriginalPrice | null
  promoConditions: ExtractedPromoConditions
  quantityLimit: ExtractedQuantityLimit | null
  validDates: ExtractedValidDates | null
  expectedDisposition: ExtractionDisposition
  expectedReasonCode: string | null
  notes: string | null
  evidenceBbox?: unknown
  box2d?: unknown
  box_2d?: unknown
}

export interface ExtractedNoPriceRegion {
  category:
    | 'masthead'
    | 'validity_header'
    | 'brand_banner'
    | 'payment_banner'
    | 'disclaimer'
    | 'decorative'
  literalText: string
}

export interface ExtractedDeliberateOmission {
  literalText: string
  omissionCode:
    | 'percent_discount_only_no_price'
    | 'harga_mulai_multi_sku'
    | 'bundle_without_unit_clarity'
    | 'non_grocery_service'
    | 'out_of_region_callout'
    | 'illegible_source_print'
  rationale: string
}

export interface ExtractedPagePayload {
  printedPageValidity: ExtractedPrintedPageValidity | null
  pageType: ExtractionPageType
  regions: {
    pricedTiles: ExtractedPricedTile[]
    noPriceRegions: ExtractedNoPriceRegion[]
    deliberateOmissions: ExtractedDeliberateOmission[]
  }
}

export type ExtractionParseResult =
  | { status: 'parsed'; payload: ExtractedPagePayload }
  | { status: 'invalid_json'; error: string }
  | { status: 'schema_failed'; error: string }

export interface ValidatedTileResult {
  disposition: ExtractionDisposition
  reasonCode: string | null
  warnings: string[]
  resolvedValidDates: ExtractedValidDates | null
  evidenceBbox: EvidenceBbox | null
  shelfPriceIdr: number | null
  memberPriceIdr: number | null
  originalPriceIdr: number | null
  pwpMinSpendIdr: number | null
}

export interface AutoSplitCanonicalizationInput {
  isMultiSizeBundle: boolean
  suggestedSplitSkus: Array<{
    name: string
    shelfPriceIdr: number | null
    memberPriceIdr: number | null
  }>
  notes: string | null
}

export interface AutoSplitTileContextInput {
  reasonCode?: string | null
  warnings?: string[]
  rawName?: string | null
  notes?: string | null
}

export const MIN_EXTRACTED_IDR = 100
export const MAX_EXTRACTED_IDR = 50_000_000

/**
 * Stable hard-blocker codes shared by the auto-publish safety floor and the
 * SQL candidate pre-filter so both layers reject the same deterministic rows.
 */
export const HARD_SAFETY_BLOCKER_CODES: readonly string[] = Object.freeze([
  'harga_mulai_unresolved_variant',
  'price_missing',
  'price_out_of_bounds',
  'unit_basis_conflict',
  'multi_buy_exceeds_quantity_limit',
])

const HARGA_MULAI_RE = /harga\s+mulai/i
const MEMBER_CUE_RE = /member|my\s*super\s*indo|aplikasi|app|poin/i
const PWP_MIN_SPEND_RE = /min(?:imal)?\.?\s*belanja\s*rp\.?\s*([\d.]+)/i
const UNSAFE_SPLIT_NOTE_RE = /\b(missing_counts_verify_brochure|harga_mulai_unresolved_variant)\b/i
const DISCRETE_CONTAINER_RE = /\b(PCS|PCK|BOX|BTL|PCH|KLG|BAG|TPK|TUB|PACK|SACHET)\b/i
const WEIGHT_PER_UNIT_BASIS_RE = /(?:100\s*gr?|kg|gram|\bg\b)/i
const EXACT_100G_RAW_RE = /^100\s*gr?$/i
const NAME_100G_RE = /100\s*gr?\b/i
const GRATIS_FREE_RE = /\b(gratis|free)\b/i

const PAGE_TYPES = new Set<string>(['cover', 'product_grid', 'flyer', 'promo_koran', 'banner_only'])
const DISPOSITIONS = new Set<string>(['accepted', 'rejected', 'blocker', 'quarantined'])
const PRICE_BASES = new Set<string>(['shelf', 'member'])
const NO_PRICE_CATEGORIES = new Set<string>([
  'masthead',
  'validity_header',
  'brand_banner',
  'payment_banner',
  'disclaimer',
  'decorative',
])
const OMISSION_CODES = new Set<string>([
  'percent_discount_only_no_price',
  'harga_mulai_multi_sku',
  'bundle_without_unit_clarity',
  'non_grocery_service',
  'out_of_region_callout',
  'illegible_source_print',
])
const VALID_DATE_SOURCES = new Set<string>(['tile', 'page_header', 'campaign_cover'])

/** Validates strict calendar date in `YYYY-MM-DD` format. */
export function isStrictCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [yStr, mStr, dStr] = value.split('-')
  const y = Number(yStr)
  const m = Number(mStr)
  const d = Number(dStr)
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(0)
  dt.setUTCFullYear(y, m - 1, d)
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

const INT32_MAX = 2_147_483_647

function toSafeNonNegativeInt32(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > INT32_MAX) {
    return null
  }
  return value
}

/** Validates integer IDR price within `[100, 50_000_000]`. */
export function isValidIdrAmount(amount: unknown): amount is number {
  return (
    typeof amount === 'number' &&
    Number.isInteger(amount) &&
    amount >= MIN_EXTRACTED_IDR &&
    amount <= MAX_EXTRACTED_IDR
  )
}

/**
 * True when a valid multi-buy minimum quantity exceeds a valid purchase cap,
 * making the bundle unreachable (`min(qty, limit)` can never reach the bundle).
 * Applies to every quantity-limit scope: per_transaction, per_day, and
 * unspecified caps all bound the units obtainable in one transaction/day.
 */
export function multiBuyExceedsQuantityLimit(
  multiBuyQuantity: number | null | undefined,
  quantityLimit: number | null | undefined
): boolean {
  if (
    typeof multiBuyQuantity !== 'number' ||
    !Number.isInteger(multiBuyQuantity) ||
    multiBuyQuantity < 2 ||
    multiBuyQuantity > INT32_MAX ||
    typeof quantityLimit !== 'number' ||
    !Number.isInteger(quantityLimit) ||
    quantityLimit < 1 ||
    quantityLimit > INT32_MAX
  ) {
    return false
  }
  return multiBuyQuantity > quantityLimit
}

/**
 * Validates normalized `[x1, y1, x2, y2]` bounding box in `[0, 1]`.
 * Rejects non-arrays, non-4-tuples, null/NaN/Infinity elements, and degenerate boxes.
 */
export function validateEvidenceBbox(raw: unknown): EvidenceBbox | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null
  const [x1, y1, x2, y2] = raw
  if (
    typeof x1 !== 'number' ||
    typeof y1 !== 'number' ||
    typeof x2 !== 'number' ||
    typeof y2 !== 'number'
  ) {
    return null
  }
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return null
  }
  if (x1 < 0 || y1 < 0 || x2 > 1 || y2 > 1) return null
  if (x1 >= x2 || y1 >= y2) return null
  return [x1, y1, x2, y2]
}

/**
 * Converts Gemini `0..1000` `[ymin, xmin, ymax, xmax]` coordinates to
 * normalized `[x1, y1, x2, y2]` (`0..1`), returning `null` if invalid or empty.
 */
export function box2dToEvidenceBbox(raw: unknown): EvidenceBbox | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null
  const [ymin, xmin, ymax, xmax] = raw
  if (
    typeof ymin !== 'number' ||
    typeof xmin !== 'number' ||
    typeof ymax !== 'number' ||
    typeof xmax !== 'number'
  ) {
    return null
  }
  if (
    !Number.isFinite(ymin) ||
    !Number.isFinite(xmin) ||
    !Number.isFinite(ymax) ||
    !Number.isFinite(xmax)
  ) {
    return null
  }
  if (ymin < 0 || xmin < 0 || ymax > 1000 || xmax > 1000) return null
  if (xmin >= xmax || ymin >= ymax) return null
  return validateEvidenceBbox([xmin / 1000, ymin / 1000, xmax / 1000, ymax / 1000])
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string'
}

function validateTileSchema(tile: unknown, index: number): string | null {
  if (!isPlainObject(tile)) return `pricedTiles[${index}] must be an object`
  if (!isNonEmptyString(tile.name)) return `pricedTiles[${index}].name must be a non-empty string`
  if (!isNullableString(tile.brand)) return `pricedTiles[${index}].brand must be string|null`
  if (tile.size !== null) {
    if (!isPlainObject(tile.size) || !isNonEmptyString(tile.size.raw)) {
      return `pricedTiles[${index}].size must be null or { raw, value, unit }`
    }
    if (tile.size.value !== null && typeof tile.size.value !== 'number') {
      return `pricedTiles[${index}].size.value must be number|null`
    }
    if (!isNullableString(tile.size.unit)) {
      return `pricedTiles[${index}].size.unit must be string|null`
    }
  }
  if (!isNullableString(tile.pack)) return `pricedTiles[${index}].pack must be string|null`
  if (!isNullableString(tile.form)) return `pricedTiles[${index}].form must be string|null`
  if (!isNullableString(tile.variant)) return `pricedTiles[${index}].variant must be string|null`
  if (!Array.isArray(tile.priceRoles)) return `pricedTiles[${index}].priceRoles must be an array`
  for (let r = 0; r < tile.priceRoles.length; r++) {
    const role = tile.priceRoles[r]
    if (
      !isPlainObject(role) ||
      typeof role.basis !== 'string' ||
      !PRICE_BASES.has(role.basis) ||
      typeof role.amountIdr !== 'number' ||
      !isNonEmptyString(role.literalPriceText) ||
      !isNullableString(role.perUnitBasis)
    ) {
      return `pricedTiles[${index}].priceRoles[${r}] is malformed`
    }
  }
  if (tile.memberPrice !== null) {
    if (
      !isPlainObject(tile.memberPrice) ||
      typeof tile.memberPrice.amountIdr !== 'number' ||
      !isNonEmptyString(tile.memberPrice.literalPriceText) ||
      !isNonEmptyString(tile.memberPrice.program)
    ) {
      return `pricedTiles[${index}].memberPrice is malformed`
    }
  }
  if (tile.originalPrice !== null) {
    if (
      !isPlainObject(tile.originalPrice) ||
      typeof tile.originalPrice.amountIdr !== 'number' ||
      !isNonEmptyString(tile.originalPrice.literalPriceText) ||
      tile.originalPrice.referenceBasis !== 'printed_original'
    ) {
      return `pricedTiles[${index}].originalPrice is malformed`
    }
  }
  if (
    !isPlainObject(tile.promoConditions) ||
    !Array.isArray(tile.promoConditions.promoLabels) ||
    !tile.promoConditions.promoLabels.every((l) => typeof l === 'string') ||
    !isNullableString(tile.promoConditions.paymentOrChannelCondition) ||
    !isNullableString(tile.promoConditions.regionalNote)
  ) {
    return `pricedTiles[${index}].promoConditions is malformed`
  }
  if (tile.promoConditions.multiBuy !== null) {
    const mb = tile.promoConditions.multiBuy
    if (
      !isPlainObject(mb) ||
      typeof mb.quantity !== 'number' ||
      (mb.basis !== 'total' && mb.basis !== 'per_unit') ||
      typeof mb.amountIdr !== 'number' ||
      !isNonEmptyString(mb.literalText)
    ) {
      return `pricedTiles[${index}].promoConditions.multiBuy is malformed`
    }
  }
  if (tile.promoConditions.pwp !== undefined && tile.promoConditions.pwp !== null) {
    const pwp = tile.promoConditions.pwp
    if (
      !isPlainObject(pwp) ||
      (pwp.minSpendIdr !== null && typeof pwp.minSpendIdr !== 'number') ||
      !isNonEmptyString(pwp.literalText)
    ) {
      return `pricedTiles[${index}].promoConditions.pwp is malformed`
    }
  }
  if (tile.quantityLimit !== null) {
    const ql = tile.quantityLimit
    if (
      !isPlainObject(ql) ||
      typeof ql.maxQty !== 'number' ||
      !isNullableString(ql.unit) ||
      (ql.scope !== 'per_transaction' && ql.scope !== 'per_day' && ql.scope !== 'unspecified') ||
      !isNonEmptyString(ql.literalText)
    ) {
      return `pricedTiles[${index}].quantityLimit is malformed`
    }
  }
  if (tile.validDates !== null) {
    const vd = tile.validDates
    if (
      !isPlainObject(vd) ||
      typeof vd.validFrom !== 'string' ||
      typeof vd.validUntilInclusive !== 'string' ||
      typeof vd.literalText !== 'string' ||
      typeof vd.source !== 'string' ||
      !VALID_DATE_SOURCES.has(vd.source)
    ) {
      return `pricedTiles[${index}].validDates is malformed`
    }
  }
  if (typeof tile.expectedDisposition !== 'string' || !DISPOSITIONS.has(tile.expectedDisposition)) {
    return `pricedTiles[${index}].expectedDisposition is invalid`
  }
  if (!isNullableString(tile.expectedReasonCode)) {
    return `pricedTiles[${index}].expectedReasonCode must be string|null`
  }
  if (!isNullableString(tile.notes)) {
    return `pricedTiles[${index}].notes must be string|null`
  }
  return null
}

/** Validates decoded JSON against the Phase 5 page extraction structural contract. */
export function validateExtractionPayloadStructure(decoded: unknown): string | null {
  if (!isPlainObject(decoded)) return 'root payload must be an object'
  if (typeof decoded.pageType !== 'string' || !PAGE_TYPES.has(decoded.pageType)) {
    return 'invalid or missing pageType'
  }
  if (decoded.printedPageValidity !== null) {
    const pv = decoded.printedPageValidity
    if (
      !isPlainObject(pv) ||
      !isNonEmptyString(pv.rawText) ||
      typeof pv.validFrom !== 'string' ||
      typeof pv.validUntilInclusive !== 'string'
    ) {
      return 'printedPageValidity must be null or { rawText, validFrom, validUntilInclusive }'
    }
  }
  if (!isPlainObject(decoded.regions)) return 'missing regions object'
  const { pricedTiles, noPriceRegions, deliberateOmissions } = decoded.regions
  if (
    !Array.isArray(pricedTiles) ||
    !Array.isArray(noPriceRegions) ||
    !Array.isArray(deliberateOmissions)
  ) {
    return 'regions must contain arrays pricedTiles, noPriceRegions, deliberateOmissions'
  }
  if (pricedTiles.length + noPriceRegions.length + deliberateOmissions.length < 1) {
    return 'regions must account for at least one region'
  }
  for (let i = 0; i < pricedTiles.length; i++) {
    const err = validateTileSchema(pricedTiles[i], i)
    if (err !== null) return err
  }
  for (let i = 0; i < noPriceRegions.length; i++) {
    const r = noPriceRegions[i]
    if (
      !isPlainObject(r) ||
      typeof r.category !== 'string' ||
      !NO_PRICE_CATEGORIES.has(r.category) ||
      !isNonEmptyString(r.literalText)
    ) {
      return `noPriceRegions[${i}] is malformed`
    }
  }
  for (let i = 0; i < deliberateOmissions.length; i++) {
    const o = deliberateOmissions[i]
    if (
      !isPlainObject(o) ||
      !isNonEmptyString(o.literalText) ||
      typeof o.omissionCode !== 'string' ||
      !OMISSION_CODES.has(o.omissionCode) ||
      !isNonEmptyString(o.rationale)
    ) {
      return `deliberateOmissions[${i}] is malformed`
    }
  }
  return null
}

/** Parses raw JSON string and validates structure without throwing. */
export function parseExtractionResponse(rawText: string): ExtractionParseResult {
  let decoded: unknown
  try {
    decoded = JSON.parse(rawText)
  } catch (error) {
    return {
      status: 'invalid_json',
      error: error instanceof Error ? error.message : String(error),
    }
  }
  const structureError = validateExtractionPayloadStructure(decoded)
  if (structureError !== null) {
    return { status: 'schema_failed', error: structureError }
  }
  return { status: 'parsed', payload: decoded as ExtractedPagePayload }
}

function isValidBoundedWindow(validFrom: string, validUntilInclusive: string): boolean {
  return (
    isStrictCalendarDate(validFrom) &&
    isStrictCalendarDate(validUntilInclusive) &&
    validFrom <= validUntilInclusive
  )
}

/**
 * Resolves bounded ISO validity dates with strict precedence:
 * `tile > page_header > campaign_cover`. Returns `null` if missing or invalid.
 */
export function resolveValidDates(
  tileValidDates: ExtractedValidDates | null,
  printedPageValidity: ExtractedPrintedPageValidity | null,
  coverValidity: CoverValidityFallback | null | undefined
): ExtractedValidDates | null {
  if (
    tileValidDates !== null &&
    isValidBoundedWindow(tileValidDates.validFrom, tileValidDates.validUntilInclusive)
  ) {
    return tileValidDates
  }
  if (
    printedPageValidity !== null &&
    isValidBoundedWindow(printedPageValidity.validFrom, printedPageValidity.validUntilInclusive)
  ) {
    return {
      validFrom: printedPageValidity.validFrom,
      validUntilInclusive: printedPageValidity.validUntilInclusive,
      literalText: printedPageValidity.rawText,
      source: 'page_header',
    }
  }
  if (
    coverValidity !== null &&
    coverValidity !== undefined &&
    isValidBoundedWindow(coverValidity.validFrom, coverValidity.validUntilInclusive)
  ) {
    const literalText = (coverValidity.literalText ?? coverValidity.rawText ?? '').trim()
    if (literalText.length > 0) {
      return {
        validFrom: coverValidity.validFrom,
        validUntilInclusive: coverValidity.validUntilInclusive,
        literalText,
        source: 'campaign_cover',
      }
    }
  }
  return null
}

function parsePwpFromText(text: string): number | null {
  const match = PWP_MIN_SPEND_RE.exec(text)
  if (!match || !match[1]) return null
  const digits = match[1].replace(/\./g, '')
  if (!/^\d+$/.test(digits)) return null
  const parsed = Number(digits)
  return isValidIdrAmount(parsed) ? parsed : null
}

function extractPwpInfo(tile: ExtractedPricedTile): {
  isPwp: boolean
  minSpendIdr: number | null
} {
  const pwpObj = tile.promoConditions.pwp ?? null
  const labelHit = tile.promoConditions.promoLabels.some((l) => hasPwpCue(l))
  const channelText = tile.promoConditions.paymentOrChannelCondition
  const channelHit = channelText !== null && hasPwpCue(channelText)
  const isPwp = pwpObj !== null || labelHit || channelHit

  if (!isPwp) {
    return { isPwp: false, minSpendIdr: null }
  }

  if (pwpObj !== null && pwpObj.minSpendIdr !== null && isValidIdrAmount(pwpObj.minSpendIdr)) {
    return { isPwp: true, minSpendIdr: pwpObj.minSpendIdr }
  }

  const candidateTexts: string[] = []
  if (pwpObj !== null) candidateTexts.push(pwpObj.literalText)
  if (channelText !== null) candidateTexts.push(channelText)
  for (const label of tile.promoConditions.promoLabels) candidateTexts.push(label)

  for (const txt of candidateTexts) {
    const parsed = parsePwpFromText(txt)
    if (parsed !== null) {
      return { isPwp: true, minSpendIdr: parsed }
    }
  }

  return { isPwp: true, minSpendIdr: null }
}

/**
 * Pure guard deciding whether a canonicalized multi-size bundle tile has
 * concrete, explicitly priced child SKUs safe for automatic splitting.
 */
export function isSafeToAutoSplit(
  canonicalization: AutoSplitCanonicalizationInput,
  tileContext: AutoSplitTileContextInput = {}
): boolean {
  if (!canonicalization.isMultiSizeBundle) return false
  if (canonicalization.suggestedSplitSkus.length < 2) return false
  if (tileContext.reasonCode === 'harga_mulai_unresolved_variant') return false
  if (tileContext.warnings?.includes('harga_mulai_unresolved_variant')) return false
  if (tileContext.rawName && HARGA_MULAI_RE.test(tileContext.rawName)) return false
  if (canonicalization.notes && UNSAFE_SPLIT_NOTE_RE.test(canonicalization.notes)) return false
  if (tileContext.notes && UNSAFE_SPLIT_NOTE_RE.test(tileContext.notes)) return false
  for (const sku of canonicalization.suggestedSplitSkus) {
    if (sku.name.trim().length === 0) return false
    if (sku.shelfPriceIdr !== null && !isValidIdrAmount(sku.shelfPriceIdr)) return false
    if (sku.memberPriceIdr !== null && !isValidIdrAmount(sku.memberPriceIdr)) return false
    if (sku.shelfPriceIdr === null && sku.memberPriceIdr === null) return false
  }
  return true
}

/**
 * Pure tile validator enforcing Gate C2 edge-case guards (`V-HARGA-MULAI`,
 * `V-MEMBER-CUE`, `V-UNIT-BASIS-CONFLICT`), IDR bounds, original-price checks,
 * validity resolution, member consistency, multi-buy ambiguity, and bbox checks.
 */
export function validateExtractedTile(
  tile: ExtractedPricedTile,
  context: {
    printedPageValidity: ExtractedPrintedPageValidity | null
    coverValidity?: CoverValidityFallback | null
  }
): ValidatedTileResult {
  const warnings: string[] = []
  const addWarning = (code: string): void => {
    if (!warnings.includes(code)) warnings.push(code)
  }

  let disposition: ExtractionDisposition = tile.expectedDisposition
  let reasonCode: string | null = tile.expectedReasonCode?.trim() || null

  const forceQuarantine = (code: string, asSecondary = false): void => {
    disposition = 'quarantined'
    if (reasonCode === null) {
      reasonCode = code
    } else if (!asSecondary && reasonCode !== code) {
      addWarning(reasonCode)
      reasonCode = code
    } else if (reasonCode !== code) {
      addWarning(code)
    }
  }

  const shelfRoles = tile.priceRoles.filter((r) => r.basis === 'shelf')
  const memberRoles = tile.priceRoles.filter((r) => r.basis === 'member')
  const hasShelf = shelfRoles.length > 0
  const hasMember = memberRoles.length > 0 || tile.memberPrice !== null
  const pwpInfo = extractPwpInfo(tile)

  const shelfPriceIdr = shelfRoles[0] ? toSafeNonNegativeInt32(shelfRoles[0].amountIdr) : null
  const memberPriceIdr = memberRoles[0]
    ? toSafeNonNegativeInt32(memberRoles[0].amountIdr)
    : tile.memberPrice
      ? toSafeNonNegativeInt32(tile.memberPrice.amountIdr)
      : null
  const originalPriceIdr = tile.originalPrice
    ? toSafeNonNegativeInt32(tile.originalPrice.amountIdr)
    : null

  // 1. V-HARGA-MULAI
  const hasHargaMulai =
    tile.expectedReasonCode === 'harga_mulai_unresolved_variant' ||
    HARGA_MULAI_RE.test(tile.name) ||
    (tile.notes !== null && HARGA_MULAI_RE.test(tile.notes)) ||
    tile.priceRoles.some((r) => HARGA_MULAI_RE.test(r.literalPriceText)) ||
    (tile.memberPrice !== null && HARGA_MULAI_RE.test(tile.memberPrice.literalPriceText))
  if (hasHargaMulai) {
    forceQuarantine('harga_mulai_unresolved_variant')
  }

  // 2. V-MEMBER-CUE (PWP / Tebus Murah promos mentioning app/My Super Indo do
  // not falsely trigger member_basis_unverified when a shelf price is present).
  const memberTexts = [
    ...memberRoles.map((r) => r.literalPriceText),
    ...(tile.memberPrice ? [tile.memberPrice.literalPriceText] : []),
  ]
  const memberCueFailed =
    hasMember &&
    memberTexts.some((txt) => HARGA_MULAI_RE.test(txt) || (!hasShelf && !MEMBER_CUE_RE.test(txt)))
  const shelfWithMemberChannelCue =
    !hasMember &&
    hasShelf &&
    !pwpInfo.isPwp &&
    tile.promoConditions.paymentOrChannelCondition !== null &&
    MEMBER_CUE_RE.test(tile.promoConditions.paymentOrChannelCondition)
  if (memberCueFailed || shelfWithMemberChannelCue) {
    disposition = 'quarantined'
    addWarning('member_basis_unverified')
    if (reasonCode === null) {
      reasonCode = 'member_basis_unverified'
    }
  }

  // 3. V-UNIT-BASIS-CONFLICT
  const hasDiscreteContainer = DISCRETE_CONTAINER_RE.test(tile.name)
  const hasWeightPerUnitBasis = tile.priceRoles.some(
    (r) => r.perUnitBasis !== null && WEIGHT_PER_UNIT_BASIS_RE.test(r.perUnitBasis)
  )
  const hasUnprinted100gSize =
    tile.size !== null &&
    EXACT_100G_RAW_RE.test(tile.size.raw.trim()) &&
    !NAME_100G_RE.test(tile.name)
  if (hasDiscreteContainer && (hasWeightPerUnitBasis || hasUnprinted100gSize)) {
    forceQuarantine('unit_basis_conflict')
  }

  // 4. Price presence & integer IDR bounds [100..50_000_000]
  if (tile.priceRoles.length === 0 && disposition === 'accepted') {
    forceQuarantine('price_missing')
  }
  const hasOutOfBoundsRole = tile.priceRoles.some((r) => !isValidIdrAmount(r.amountIdr))
  const hasOutOfBoundsMember =
    tile.memberPrice !== null && !isValidIdrAmount(tile.memberPrice.amountIdr)
  const hasOutOfBoundsOriginal =
    tile.originalPrice !== null && !isValidIdrAmount(tile.originalPrice.amountIdr)
  const hasOutOfBoundsMultiBuy =
    tile.promoConditions.multiBuy !== null &&
    !isValidIdrAmount(tile.promoConditions.multiBuy.amountIdr)
  if (hasOutOfBoundsRole || hasOutOfBoundsMember) {
    forceQuarantine('price_out_of_bounds', disposition !== 'accepted')
  }
  if (hasOutOfBoundsOriginal) {
    forceQuarantine('original_price_out_of_bounds', true)
  }
  if (hasOutOfBoundsMultiBuy) {
    forceQuarantine('ambiguous_multi_buy', true)
  }

  // 5. Duplicate basis or memberPrice <-> priceRoles consistency
  if (shelfRoles.length > 1 || memberRoles.length > 1) {
    forceQuarantine('duplicate_price_basis', true)
  }
  const memberConsistent =
    tile.memberPrice === null
      ? memberRoles.length === 0
      : memberRoles.some((r) => r.amountIdr === tile.memberPrice?.amountIdr)
  if (!memberConsistent) {
    forceQuarantine('member_price_inconsistent', true)
  }

  // 6. originalPrice.amountIdr > currentPrice
  if (tile.originalPrice !== null && tile.priceRoles.length > 0) {
    const highestCurrentPrice = Math.max(...tile.priceRoles.map((r) => r.amountIdr))
    if (tile.originalPrice.amountIdr <= highestCurrentPrice) {
      forceQuarantine('original_price_not_higher', reasonCode !== null)
    }
  }

  // 7. multiBuy total-without-unit & quantity/limit integer bounds quarantine
  const multiBuy = tile.promoConditions.multiBuy
  if (multiBuy !== null) {
    if (!Number.isInteger(multiBuy.quantity) || multiBuy.quantity < 2) {
      forceQuarantine(
        'invalid_multi_buy_quantity',
        reasonCode !== null && reasonCode !== 'invalid_multi_buy_quantity'
      )
    }
    if (multiBuy.basis === 'total') {
      const primaryShelf = shelfRoles[0]
      const totalWithoutUnit =
        primaryShelf === undefined ||
        tile.expectedReasonCode === 'ambiguous_multi_buy' ||
        (primaryShelf.amountIdr === multiBuy.amountIdr &&
          !GRATIS_FREE_RE.test(multiBuy.literalText))
      if (totalWithoutUnit) {
        forceQuarantine(
          'ambiguous_multi_buy',
          reasonCode !== null && reasonCode !== 'ambiguous_multi_buy'
        )
      }
    }
  }
  if (
    tile.quantityLimit !== null &&
    (!Number.isInteger(tile.quantityLimit.maxQty) || tile.quantityLimit.maxQty < 1)
  ) {
    forceQuarantine(
      'invalid_quantity_limit',
      reasonCode !== null && reasonCode !== 'invalid_quantity_limit'
    )
  }
  if (multiBuyExceedsQuantityLimit(multiBuy?.quantity, tile.quantityLimit?.maxQty)) {
    forceQuarantine(
      'multi_buy_exceeds_quantity_limit',
      reasonCode !== null && reasonCode !== 'multi_buy_exceeds_quantity_limit'
    )
  }

  // 8. member-only-without-shelf
  if (hasMember && !hasShelf) {
    forceQuarantine(
      'member_only_no_shelf_price',
      reasonCode !== null && reasonCode !== 'member_basis_unverified'
    )
  }

  // 9. Strict ISO validDates resolution (tile > page_header > campaign_cover)
  const resolvedValidDates = resolveValidDates(
    tile.validDates,
    context.printedPageValidity,
    context.coverValidity
  )
  if (resolvedValidDates === null) {
    forceQuarantine('missing_validity', reasonCode !== null)
  }

  // 10. Evidence bounding box (normalized or Gemini 0..1000 box2d / box_2d)
  const evidenceBbox =
    validateEvidenceBbox(tile.evidenceBbox) ??
    box2dToEvidenceBbox(tile.box2d ?? tile.box_2d) ??
    null

  if (disposition === 'accepted') {
    reasonCode = null
  }

  return {
    disposition,
    reasonCode,
    warnings,
    resolvedValidDates,
    evidenceBbox,
    shelfPriceIdr,
    memberPriceIdr,
    originalPriceIdr,
    pwpMinSpendIdr: pwpInfo.isPwp ? (pwpInfo.minSpendIdr ?? 0) : null,
  }
}
