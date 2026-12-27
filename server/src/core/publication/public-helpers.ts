import * as v from 'valibot'
import { canonicalJson, sha256Hex } from '../../platform/crypto'
import {
  InvalidCursorError,
  type CampaignStatusFilter,
  type DecodedCursor,
  type OfferSort,
  type PublicCampaignSummary,
  type PublicOffer,
  type PublicProductImage,
  type PublicProductImageKind,
  type RawCampaignRow,
  type RawHydratedOfferRow,
  type VersionClock,
} from './public-types'

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/
const ISO_TS_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?Z$/
const BIGINT_STR_RE = /^\d{1,20}$/
const MAX_PG_BIGINT = 9223372036854775807n

/** Validate a strict calendar date in `YYYY-MM-DD` format (years 0001..9999). */
export function isStrictIsoDate(value: string): boolean {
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

/** Validate a strict UTC ISO-8601 timestamp accepted by PostgreSQL `timestamptz`. */
export function isStrictIsoTimestamp(value: string): boolean {
  const match = ISO_TS_RE.exec(value)
  if (!match) return false
  const [, datePart, hhStr, mmStr, ssStr] = match
  if (!isStrictIsoDate(datePart)) return false
  const hh = Number(hhStr)
  const mm = Number(mmStr)
  const ss = Number(ssStr)
  return hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59 && ss >= 0 && ss <= 59
}

const offerCursorPayloadSchema = v.strictObject({
  s: v.picklist(['ending_soon', 'newest', 'price_asc', 'price_desc', 'relevance']),
  r: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(2))),
  k: v.string(),
  id: v.pipe(v.string(), v.uuid()),
})

const campaignCursorPayloadSchema = v.strictObject({
  s: v.picklist(['current', 'upcoming', 'ended', 'all']),
  k: v.string(),
  id: v.pipe(v.string(), v.uuid()),
})

function decodeBase64UrlJson(raw: string): unknown {
  if (!BASE64URL_RE.test(raw)) {
    throw new InvalidCursorError()
  }
  try {
    const text = Buffer.from(raw, 'base64url').toString('utf8')
    return JSON.parse(text) as unknown
  } catch {
    throw new InvalidCursorError()
  }
}

export function encodeCursor(payload: { s: string; r?: number; k: string; id: string }): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

export function decodeOfferCursor(
  cursor: string | undefined,
  expectedSort: OfferSort
): DecodedCursor<OfferSort> | null {
  if (cursor === undefined) return null
  const parsed = v.safeParse(offerCursorPayloadSchema, decodeBase64UrlJson(cursor))
  if (!parsed.success || parsed.output.s !== expectedSort) {
    throw new InvalidCursorError()
  }
  const { k, r } = parsed.output
  if (expectedSort === 'ending_soon' || expectedSort === 'relevance') {
    if (!isStrictIsoDate(k)) throw new InvalidCursorError()
  } else if (expectedSort === 'newest') {
    if (!isStrictIsoTimestamp(k)) throw new InvalidCursorError()
  } else if (!BIGINT_STR_RE.test(k) || BigInt(k) > MAX_PG_BIGINT) {
    throw new InvalidCursorError()
  }
  // A relevance cursor carries the rank of the last item; the four existing
  // sorts keep their old payload shape without `r`.
  if (expectedSort === 'relevance' && r === undefined) {
    throw new InvalidCursorError()
  }
  return parsed.output
}

export function decodeCampaignCursor(
  cursor: string | undefined,
  expectedStatus: CampaignStatusFilter
): DecodedCursor<CampaignStatusFilter> | null {
  if (cursor === undefined) return null
  const parsed = v.safeParse(campaignCursorPayloadSchema, decodeBase64UrlJson(cursor))
  if (!parsed.success || parsed.output.s !== expectedStatus) {
    throw new InvalidCursorError()
  }
  if (!isStrictIsoTimestamp(parsed.output.k)) {
    throw new InvalidCursorError()
  }
  return parsed.output
}

export function buildEvidenceUrl(
  baseUrl: string | null | undefined,
  sha256Hex: string
): string | null {
  if (!baseUrl) return null
  const normalized = baseUrl.replace(/\/+$/, '')
  if (!normalized) return null
  return `${normalized}/public/${sha256Hex}`
}

const EVIDENCE_TILE_PADDING_RATIO = 0.12
const EVIDENCE_TILE_WIDTH = 400
const TRIM_PERCENT_TENTHS = 1000

function clampUnit(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function clampInteger(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function formatTrimPercent(tenths: number): string {
  const whole = Math.trunc(tenths / 10)
  const fraction = tenths % 10
  return fraction === 0 ? `${whole}p` : `${whole}.${fraction}p`
}

/**
 * Builds the Cloudflare Image Transformations URL for a brochure evidence tile.
 * Returns null unless the evidence has a valid absolute URL and a normalized
 * [x1, y1, x2, y2] bbox (four finite numbers with 0 <= x1 < x2 <= 1 and
 * 0 <= y1 < y2 <= 1). Padding and clamping are rounded in tenths-of-percent
 * space so left + width and top + height never exceed 100p and width/height
 * stay positive. The URL keeps one fixed option set so each page/tile pair has
 * a single deterministic transformation.
 */
export function buildEvidenceTileUrl(
  evidenceUrl: string | null | undefined,
  bbox: readonly number[] | null | undefined
): string | null {
  if (!evidenceUrl || !Array.isArray(bbox) || bbox.length !== 4) return null
  const [x1, y1, x2, y2] = bbox
  if (
    typeof x1 !== 'number' ||
    typeof y1 !== 'number' ||
    typeof x2 !== 'number' ||
    typeof y2 !== 'number' ||
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    x1 < 0 ||
    x2 > 1 ||
    y1 < 0 ||
    y2 > 1 ||
    x2 <= x1 ||
    y2 <= y1
  ) {
    return null
  }

  let parsed: URL
  try {
    parsed = new URL(evidenceUrl)
  } catch {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null

  const padX = (x2 - x1) * EVIDENCE_TILE_PADDING_RATIO
  const padY = (y2 - y1) * EVIDENCE_TILE_PADDING_RATIO
  const left = clampUnit(x1 - padX)
  const top = clampUnit(y1 - padY)
  const right = clampUnit(x2 + padX)
  const bottom = clampUnit(y2 + padY)
  const width = right - left
  const height = bottom - top
  if (!(width > 0) || !(height > 0)) return null

  const widthT = clampInteger(Math.round(width * TRIM_PERCENT_TENTHS), 1, TRIM_PERCENT_TENTHS)
  const leftT = clampInteger(
    Math.round(left * TRIM_PERCENT_TENTHS),
    0,
    TRIM_PERCENT_TENTHS - widthT
  )
  const heightT = clampInteger(Math.round(height * TRIM_PERCENT_TENTHS), 1, TRIM_PERCENT_TENTHS)
  const topT = clampInteger(Math.round(top * TRIM_PERCENT_TENTHS), 0, TRIM_PERCENT_TENTHS - heightT)

  const options =
    `trim=(mode=area,` +
    `left=${formatTrimPercent(leftT)},` +
    `top=${formatTrimPercent(topT)},` +
    `width=${formatTrimPercent(widthT)},` +
    `height=${formatTrimPercent(heightT)}),` +
    `fit=scale-down,width=${EVIDENCE_TILE_WIDTH},format=webp`
  return `${parsed.origin}/cdn-cgi/image/${options}${parsed.pathname}`
}

export function computePublicationEtag(
  clock: VersionClock,
  route: string,
  params: Record<string, string | number | boolean | null | undefined>,
  publicEvidenceBaseUrl?: string | null
): string {
  const canonicalKey = `${route}|ev=${publicEvidenceBaseUrl ?? ''}|${canonicalJson(params)}`
  const digest = sha256Hex(
    `v1|${clock.pubVer}|${clock.visVer}|${clock.jakartaDate}|${canonicalKey}`
  )
  return `W/"${digest.slice(0, 24)}"`
}

export function escapeLikePattern(token: string): string {
  return token.replace(/[\\%_]/g, '\\$&')
}

export function tokenizeSearch(q: string | undefined): string[] {
  if (!q) return []
  return q
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => `%${escapeLikePattern(t)}%`)
}

export function mapProductImage(
  raw: {
    sha256Hex: string | null
    mimeType: string | null
    attribution: string | null
    kind: PublicProductImageKind | null
  },
  publicEvidenceBaseUrl?: string | null
): PublicProductImage | null {
  if (raw.sha256Hex === null || raw.mimeType === null || raw.kind === null) {
    return null
  }
  return {
    sha256Hex: raw.sha256Hex,
    url: buildEvidenceUrl(publicEvidenceBaseUrl, raw.sha256Hex),
    mimeType: raw.mimeType,
    attribution: raw.attribution,
    kind: raw.kind,
  }
}

function normalizeEvidenceBbox(
  bbox: number[] | null | undefined
): [number, number, number, number] | null {
  if (!Array.isArray(bbox) || bbox.length !== 4) return null
  const coords = bbox.map((n) => Number(n))
  if (coords.some((n) => !Number.isFinite(n))) return null
  return [coords[0]!, coords[1]!, coords[2]!, coords[3]!]
}

export function mapHydratedOffer(
  raw: RawHydratedOfferRow,
  publicEvidenceBaseUrl?: string | null
): PublicOffer {
  return {
    offerId: raw.offer_id,
    offerVersionId: raw.offer_version_id,
    publishedByBatchId: raw.published_by_batch_id,
    campaignId: raw.campaign_id,
    campaignRevisionId: raw.campaign_revision_id,
    campaignTitle: raw.campaign_title,
    storeSourceId: raw.store_source_id,
    storeName: raw.store_name,
    retailerId: raw.retailer_id,
    retailerSlug: raw.retailer_slug,
    retailerName: raw.retailer_name,
    product: {
      id: raw.product_id,
      name: raw.product_name,
      brand: raw.product_brand,
      sizeLabel: raw.product_size_label,
      packLabel: raw.product_pack_label,
      variant: raw.product_variant,
      categorySlug: raw.product_category_slug,
      image: mapProductImage(
        {
          sha256Hex: raw.product_image_sha256_hex,
          mimeType: raw.product_image_mime_type,
          attribution: raw.product_image_attribution,
          kind: raw.product_image_kind,
        },
        publicEvidenceBaseUrl
      ),
    },
    validFrom: raw.valid_from,
    validUntil: raw.valid_until,
    validUntilInclusive: raw.valid_until_inclusive,
    memberRequired: raw.member_required,
    multiBuyQuantity: raw.multi_buy_quantity,
    multiBuyTotal: raw.multi_buy_total,
    quantityLimit: raw.quantity_limit,
    referenceBasis: raw.reference_basis,
    referenceAmount: raw.reference_amount,
    pwpMinSpendIdr: raw.pwp_min_spend_idr === null ? null : Number(raw.pwp_min_spend_idr),
    prices: raw.prices,
    regionIds: raw.region_ids,
    evidence: raw.evidence.map((ev) => {
      const url = buildEvidenceUrl(publicEvidenceBaseUrl, ev.sha256Hex)
      const bbox = normalizeEvidenceBbox(ev.bbox)
      return {
        sha256Hex: ev.sha256Hex,
        url,
        mimeType: ev.mimeType,
        sourceUrl: ev.sourceUrl,
        attribution: ev.attribution,
        bbox,
        tileUrl: buildEvidenceTileUrl(url, bbox),
      }
    }),
    decidedAt: raw.decided_at ? new Date(raw.decided_at).toISOString() : null,
  }
}

export function mapCampaignSummary(
  row: RawCampaignRow,
  publicEvidenceBaseUrl?: string | null
): PublicCampaignSummary {
  return {
    campaignId: row.campaign_id,
    campaignRevisionId: row.campaign_revision_id,
    storeSourceId: row.store_source_id,
    storeName: row.store_name,
    retailerId: row.retailer_id,
    retailerSlug: row.retailer_slug,
    retailerName: row.retailer_name,
    sourceCampaignRef: row.source_campaign_ref,
    title: row.title,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    validUntilInclusive: row.valid_until_inclusive,
    status: row.status,
    pageCount: Number(row.page_count),
    verifiedOfferCount: Number(row.verified_offer_count),
    coverEvidence:
      row.cover_sha256_hex !== null && row.cover_mime_type !== null
        ? {
            sha256Hex: row.cover_sha256_hex,
            url: buildEvidenceUrl(publicEvidenceBaseUrl, row.cover_sha256_hex),
            mimeType: row.cover_mime_type,
            sourceUrl: row.cover_source_url,
            attribution: row.cover_attribution,
            bbox: null,
            tileUrl: null,
          }
        : null,
    createdAt: new Date(row.created_at).toISOString(),
  }
}
