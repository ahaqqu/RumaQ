import type { Context } from 'hono'
import * as v from 'valibot'
import { JABODETABEK_AREA_CODES } from '../../contract'
import type { JabodetabekAreaCode, MarketBenchmarkHistoryDays } from '../../core/market-benchmarks'
import { isStrictIsoDate } from '../../core/publication'
import { parseLocaleQuery } from './web-shell'
import { PUBLIC_TITLES, formatPublicDetailTitle } from './web-titles'

export interface PublicSsrHead {
  title: string
  description: string
  canonicalPath: string
}

export interface PublicSsrHeadCopy {
  title: string
  description: string
}

export interface LocalizedPublicSsrHead {
  id: PublicSsrHeadCopy
  en: PublicSsrHeadCopy
}

export function resolvePublicHead(
  canonicalPath: string,
  head: LocalizedPublicSsrHead,
  locale: 'id' | 'en'
): PublicSsrHead {
  const copy = head[locale]
  return { title: copy.title, description: copy.description, canonicalPath }
}

export function detailHeadWithName(
  base: LocalizedPublicSsrHead,
  name: string | null | undefined
): LocalizedPublicSsrHead {
  return {
    id: { ...base.id, title: formatPublicDetailTitle(name, base.id.title) },
    en: { ...base.en, title: formatPublicDetailTitle(name, base.en.title) },
  }
}

// Generic head for unmatched web paths (#1122); the visible body copy lives
// in the app's common.notFound* i18n keys.
export const UNKNOWN_ROUTE_HEAD: LocalizedPublicSsrHead = {
  id: {
    title: PUBLIC_TITLES.notFound.id,
    description: 'Halaman tidak ditemukan.',
  },
  en: {
    title: PUBLIC_TITLES.notFound.en,
    description: 'Page not found.',
  },
}

// Detail-page not-found heads (#1124): shared by malformed IDs (rejected
// before any lookup) and valid-but-missing IDs (loader returned null), so a
// 404 never exposes the raw UUID in its title and both paths localize alike.
export const CAMPAIGN_NOT_FOUND_HEAD: LocalizedPublicSsrHead = {
  id: {
    title: PUBLIC_TITLES.campaignNotFound.id,
    description: 'Brosur tidak ditemukan.',
  },
  en: {
    title: PUBLIC_TITLES.campaignNotFound.en,
    description: 'Brochure not found.',
  },
}

export const PRODUCT_NOT_FOUND_HEAD: LocalizedPublicSsrHead = {
  id: {
    title: PUBLIC_TITLES.productNotFound.id,
    description: 'Produk tidak ditemukan.',
  },
  en: {
    title: PUBLIC_TITLES.productNotFound.en,
    description: 'Product not found.',
  },
}

// Detail-page base heads (#1134): the title is replaced with the loaded
// product/campaign name via `headFromData`, or the localized not-found copy on
// 404 (#1124). The fallback title is used only if a loaded record has an empty
// or UUID-like name, so no raw ID ever appears in the document title.
export const CAMPAIGN_DETAIL_HEAD: LocalizedPublicSsrHead = {
  id: {
    title: PUBLIC_TITLES.campaignFallback.id,
    description: 'Detail brosur promo terverifikasi.',
  },
  en: {
    title: PUBLIC_TITLES.campaignFallback.en,
    description: 'Verified promo brochure details.',
  },
}

export const PRODUCT_DETAIL_HEAD: LocalizedPublicSsrHead = {
  id: {
    title: PUBLIC_TITLES.productFallback.id,
    description: 'Detail barang dan Promo terverifikasi.',
  },
  en: {
    title: PUBLIC_TITLES.productFallback.en,
    description: 'Verified promo details for this product.',
  },
}

export const PASAR_NOT_FOUND_HEAD: LocalizedPublicSsrHead = {
  id: {
    title: PUBLIC_TITLES.pasarNotFound.id,
    description: 'Komoditas pasar tidak ditemukan.',
  },
  en: {
    title: PUBLIC_TITLES.pasarNotFound.en,
    description: 'Market commodity not found.',
  },
}

export const PASAR_DETAIL_HEAD: LocalizedPublicSsrHead = {
  id: {
    title: PUBLIC_TITLES.pasarFallback.id,
    description: 'Grafik harga dan patokan pasar tradisional resmi Jabodetabek.',
  },
  en: {
    title: PUBLIC_TITLES.pasarFallback.en,
    description: 'Official Jabodetabek traditional market price history and benchmark.',
  },
}

export const uuidSchema = v.pipe(v.string(), v.uuid())

/**
 * Normalises an optional `regionId` query value like the client's
 * `asOptionalUuid` (#1098): whitespace is trimmed, empty reads as absent, and
 * non-UUID values are ignored so an invalid filter behaves like no filter
 * instead of returning a plain-text 400 (#1117).
 */
export function parseOptionalRegionId(raw: string | undefined): string | undefined {
  if (raw === undefined) {
    return undefined
  }
  const trimmed = raw.trim()
  if (trimmed.length === 0) {
    return undefined
  }
  const parsed = v.safeParse(uuidSchema, trimmed)
  return parsed.success ? parsed.output : undefined
}

// TanStack Router's default search parser uses qss decoding followed by
// JSON.parse on JSON-looking values. Mirror it before applying the same
// validators as the client routes so duplicate keys, quoted strings, leading
// whitespace and numeric/float forms normalize identically on both sides
// (#1116). Keep this in sync with @tanstack/router-core searchParams/qss.
const TANSTACK_JSON_START = /^(?:\s|["[{\d-]|fa|nu|tr)/

function tanstackQueryValue(value: string): unknown {
  if (!value) return ''
  if (value === 'false') return false
  if (value === 'true') return true
  return +value * 0 === 0 && +value + '' === value ? +value : value
}

export function parseRouteSearch(c: Context): Record<string, unknown> {
  const searchStr = new URL(c.req.url).search.replace(/^\?/, '')
  const searchParams = new URLSearchParams(searchStr)
  const query: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const [key, value] of searchParams.entries()) {
    const decoded = tanstackQueryValue(value)
    const existing = query[key]
    if (existing == null) {
      query[key] = decoded
    } else if (Array.isArray(existing)) {
      existing.push(decoded)
    } else {
      query[key] = [existing, decoded]
    }
  }
  for (const key in query) {
    const value = query[key]
    if (typeof value === 'string' && TANSTACK_JSON_START.test(value)) {
      try {
        query[key] = JSON.parse(value)
      } catch {
        // Malformed JSON-looking values stay strings, as on the client.
      }
    }
  }
  return query
}

// Mirrors web/src/routes/index.tsx `validateHomeSearch` so the server render
// uses the same `?date=`/`?dateTo=` the client router will validate after
// hydration (#1116 QA: #418 on `/?date=...` when the SSR URL dropped the
// date). The inclusive range end only counts when a start date exists; a
// degenerate `date===dateTo` collapses to the single date and a reversed pair
// is swapped so `date <= dateTo`, both like the client's
// `normalizePromoDateFilter`/`canonicalDateFields` (#1140; #1354 review A2 —
// an unordered pair must never reach `daterange(lower > upper)` as a PG 22000
// SSR 500). Legacy `from`/`to` coalesce the first PRESENT key raw like the
// client's `raw.date ?? raw.to ?? raw.from`: a present-but-invalid winner
// drops the filter instead of falling through to a later key (#1354 review A4).
export function parseHomeSearch(c: Context): { date?: string; dateTo?: string } {
  const search = parseRouteSearch(c)
  const read = (value: unknown): string | undefined => {
    if (typeof value !== 'string') return undefined
    const text = value.trim()
    return text.length > 0 && isStrictIsoDate(text) ? text : undefined
  }
  const winner =
    search.date !== undefined ? search.date : search.to !== undefined ? search.to : search.from
  const date = read(winner)
  if (date === undefined) {
    return {}
  }
  const rawDateTo = read(search.dateTo)
  if (rawDateTo === undefined || rawDateTo === date) {
    return { date }
  }
  return rawDateTo < date ? { date: rawDateTo, dateTo: date } : { date, dateTo: rawDateTo }
}

function parseSsrEvidenceBbox(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const parts = raw.split(',').map((segment) => Number(segment.trim()))
  if (parts.length !== 4) return undefined
  const [x1, y1, x2, y2] = parts as [number, number, number, number]
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return undefined
  }
  if (x1 < 0 || y1 < 0 || x2 > 1 || y2 > 1 || x2 <= x1 || y2 <= y1) return undefined
  return parts.join(',')
}

// Intentionally mirrors only the SSR-visible subset (`view`, `page`, `bbox`) of
// web/src/routes/campaigns.$campaignId.tsx `validateCampaignDetailSearch`, so
// /campaigns/:id?view=brochure&page=2 server HTML matches the client router
// search and hydrates without a #418 mismatch (#1116). `fullscreen`/`popup` are
// client-only overlay state gated by `useHydrated()` (A3), so the server omits
// them and renders the overlays closed; do not start mirroring them here.
// `view=all` (Semua) is a client-valid tab too and must survive the SSR mirror
// (#1245), and so must `products` — the brochure-first flip made it the
// explicit product-list value, and dropping it here rendered the brochure tab
// server-side while the client rendered the list (React #418 hydration
// mismatch on the streamed route boundary).
export function parseCampaignDetailSearch(c: Context): Record<string, string> {
  const search = parseRouteSearch(c)
  const params: Record<string, string> = {}
  const view =
    search.view === 'brochure' ||
    search.view === 'products' ||
    search.view === 'all' ||
    search.view === 'items'
      ? search.view
      : undefined
  if (view !== undefined) {
    params.view = view
  }
  const rawPage = search.page
  const parsedPage =
    typeof rawPage === 'number'
      ? rawPage
      : typeof rawPage === 'string' && /^\d+$/.test(rawPage)
        ? Number(rawPage)
        : undefined
  if (parsedPage !== undefined && Number.isInteger(parsedPage) && parsedPage >= 1) {
    params.page = String(parsedPage)
  }
  const bbox = parseSsrEvidenceBbox(search.bbox)
  if (bbox !== undefined) {
    params.bbox = bbox
  }
  return params
}

const JABODETABEK_AREA_SET = new Set<string>(JABODETABEK_AREA_CODES)

export function parsePasarSearch(c: Context): { area?: JabodetabekAreaCode } {
  const search = parseRouteSearch(c)
  const raw = typeof search.area === 'string' ? search.area.trim() : undefined
  return raw && JABODETABEK_AREA_SET.has(raw) ? { area: raw as JabodetabekAreaCode } : {}
}

export function parsePasarDetailSearch(c: Context): {
  area?: JabodetabekAreaCode
  days?: MarketBenchmarkHistoryDays
} {
  const search = parseRouteSearch(c)
  const rawArea = typeof search.area === 'string' ? search.area.trim() : undefined
  const area =
    rawArea && JABODETABEK_AREA_SET.has(rawArea) ? (rawArea as JabodetabekAreaCode) : undefined
  const rawDays =
    typeof search.days === 'number'
      ? search.days
      : typeof search.days === 'string' && /^(?:7|30|90)$/.test(search.days.trim())
        ? Number(search.days.trim())
        : undefined
  const days =
    rawDays === 7 || rawDays === 30 || rawDays === 90
      ? (rawDays as MarketBenchmarkHistoryDays)
      : undefined
  return { area, days }
}

export function parsePublicQueryParams(c: Context): {
  locale: 'id' | 'en'
  regionId?: string
} {
  const locale = parseLocaleQuery(c)
  const regionId = parseOptionalRegionId(c.req.query('regionId'))
  if (regionId === undefined) {
    return { locale }
  }
  return { locale, regionId }
}
