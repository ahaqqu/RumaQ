import type { AppLocale } from '../../i18n'
import {
  formatIdr,
  formatProductTitle,
  formatWibDate,
  formatWibDateRange,
  type ProductTitleFields,
} from '../../lib/truth-formatters'

/** Payload passed to `navigator.share` and rendered by the fallback share sheet. */
export interface SharePayload {
  title: string
  text: string
  url: string
}

export interface ShareUrlInput {
  origin: string
  pathname: string
  locale: AppLocale
}

/**
 * Share URL rule (#1139): the page's current origin + pathname, with `?lang=en`
 * only for English (matching the canonical URL). Indonesian links carry no lang
 * param; current-page params such as `fixture`, `view`, `page` and `bbox` are
 * intentionally dropped from the shared canonical link.
 */
export function buildShareUrl({ origin, pathname, locale }: ShareUrlInput): string {
  const normalizedOrigin = origin.replace(/\/+$/, '')
  const normalizedPathname = pathname.startsWith('/') ? pathname : `/${pathname}`
  const base = `${normalizedOrigin}${normalizedPathname}`
  if (locale !== 'en') {
    return base
  }
  const separator = base.includes('?') ? '&' : '?'
  return `${base}${separator}lang=en`
}

/** The current page's canonical share URL; only call on the client (click time). */
export function currentShareUrl(locale: AppLocale): string {
  if (typeof window === 'undefined') {
    return ''
  }
  return buildShareUrl({
    origin: window.location.origin,
    pathname: window.location.pathname,
    locale,
  })
}

export type SharePriceBasis = 'shelf' | 'member'

export interface ProductShareInput {
  product: ProductTitleFields
  priceAmount?: string | number | null
  /**
   * Basis of `priceAmount`. Required alongside an amount so a member price is
   * always qualified as `Harga member` / `Member price` and never shared as an
   * unqualified regular price; pass null only when no price is available.
   */
  priceBasis: SharePriceBasis | null
  storeName?: string | null
  validUntilInclusive?: string | null
  locale: AppLocale
  url: string
}

function productPriceText(
  amount: string | number | null | undefined,
  basis: SharePriceBasis | null,
  locale: AppLocale
): string {
  const formatted = amount !== null && amount !== undefined ? formatIdr(amount, locale) : ''
  if (formatted.length === 0) {
    return locale === 'en' ? 'Price unavailable' : 'Harga belum tersedia'
  }
  if (basis === 'member') {
    return `Rp ${formatted} · ${locale === 'en' ? 'Member price' : 'Harga member'}`
  }
  if (basis === 'shelf') {
    return `Rp ${formatted}`
  }
  // Without a basis we cannot rule out a member-only price, so never present
  // the amount as an unqualified regular price.
  return locale === 'en' ? 'Price unavailable' : 'Harga belum tersedia'
}

/**
 * Product share payload (#1139): brand-first product name, price, store and
 * validity date. Missing values stay honest (price unavailable, no date line)
 * instead of fabricating a price or deadline.
 */
export function buildProductSharePayload(input: ProductShareInput): SharePayload {
  const { locale } = input
  const title = formatProductTitle(input.product)
  const storeName = input.storeName?.trim() ?? ''
  const priceText = productPriceText(input.priceAmount, input.priceBasis, locale)
  const facts = [priceText, storeName].filter((part) => part.length > 0).join(' · ')
  const date = input.validUntilInclusive?.trim() ?? ''
  const lines = [title, facts]
  if (date.length > 0) {
    const formattedDate = formatWibDate(date, locale)
    lines.push(locale === 'en' ? `Valid until ${formattedDate}` : `Berlaku hingga ${formattedDate}`)
  }
  return {
    title,
    text: lines.filter((line) => line.length > 0).join('\n'),
    url: input.url,
  }
}

export interface CampaignShareInput {
  title: string
  storeName?: string | null
  validFrom?: string | null
  validUntilInclusive?: string | null
  offerCount: number
  locale: AppLocale
  url: string
}

function campaignDateRange(
  validFrom: string | null | undefined,
  validUntilInclusive: string | null | undefined,
  locale: AppLocale
): string {
  const from = validFrom?.trim() ?? ''
  const until = validUntilInclusive?.trim() ?? ''
  if (from.length > 0 && until.length > 0) {
    return formatWibDateRange(from, until, locale)
  }
  if (until.length > 0) {
    return formatWibDate(until, locale)
  }
  if (from.length > 0) {
    return formatWibDate(from, locale)
  }
  return ''
}

/**
 * Campaign share payload (#1139): campaign title, store, validity date range
 * and verified promo count.
 */
export function buildCampaignSharePayload(input: CampaignShareInput): SharePayload {
  const { locale } = input
  const title = input.title.trim()
  const storeName = input.storeName?.trim() ?? ''
  const dateRange = campaignDateRange(input.validFrom, input.validUntilInclusive, locale)
  const facts = [storeName, dateRange].filter((part) => part.length > 0).join(' · ')
  const offerCount = Number.isFinite(input.offerCount)
    ? Math.max(0, Math.trunc(input.offerCount))
    : 0
  const countText =
    locale === 'en'
      ? `${offerCount} verified ${offerCount === 1 ? 'promo' : 'promos'}`
      : `${offerCount} promo terverifikasi`
  const lines = [title, facts, countText]
  return {
    title,
    text: lines.filter((line) => line.length > 0).join('\n'),
    url: input.url,
  }
}

/** WhatsApp click-to-chat URL carrying the share text and canonical link. */
export function buildWhatsAppShareUrl(payload: SharePayload): string {
  const message = `${payload.text}\n${payload.url}`
  return `https://wa.me/?text=${encodeURIComponent(message)}`
}
