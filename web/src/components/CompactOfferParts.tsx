import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import type { AppLocale } from '../i18n'
import { cn } from '../lib/cn'
import { useIsMember } from '../lib/member-preference'
import {
  deriveOfferConditionChips,
  deriveOfferConditionFacts,
  type OfferConditionChip,
} from '../lib/offer-conditions'
import { computeOfferDiscountPercent, daysLeftUntil } from '../lib/truth-formatters'
import { ExpiryBadge } from './ExpiryBadge'
import { FACT_CHIP_CLASS } from './fact-chip'
import { OfferConditionChips } from './OfferConditionChip'
import { PriceDisplay } from './PriceDisplay'
import { StoreBadge } from './StoreBadge'

/** Home/Favorit compact row title token: 15.5px / 800, tight line-height. */
export const COMPACT_CARD_TITLE_CLASS =
  'text-[15.5px] font-extrabold leading-[1.18] tracking-tight text-ink'

/** Fixed 88px right-hand price column shared by Favorit and compact Home rows. */
export const COMPACT_ASIDE_CLASS =
  'flex w-[88px] shrink-0 flex-col items-end gap-1 self-stretch text-right'

/** Product title + inline size/descriptor row shared by compact Home and Favorit rows. */
export const COMPACT_TITLE_ROW_CLASS = 'flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5'
export const COMPACT_DESCRIPTOR_CLASS =
  'whitespace-nowrap text-xs font-medium leading-none text-ink-3'

export interface CompactOfferTitleRowProps {
  title: ReactNode
  descriptor?: string | null
}

export function CompactOfferTitleRow({ title, descriptor }: CompactOfferTitleRowProps) {
  if (!title && !descriptor) {
    return null
  }
  return (
    <div className={COMPACT_TITLE_ROW_CLASS}>
      {title}
      {descriptor ? <span className={COMPACT_DESCRIPTOR_CLASS}>{descriptor}</span> : null}
    </div>
  )
}

function humanizeRetailerSlug(slug: string | null | undefined): string {
  const words = slug
    ?.trim()
    .toLowerCase()
    .split(/[-_\s]+/)
    .filter(Boolean)
  if (!words || words.length === 0) {
    return ''
  }
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')
}

/** Matches `retailerSlug` against the leading words of `storeName`, preserving casing. */
function matchSlugPrefix(storeName: string, slug: string): string | null {
  const slugCompact = slug.toLowerCase().replace(/[^a-z0-9]+/g, '')
  if (slugCompact.length === 0) {
    return null
  }
  const words = storeName.split(/\s+/)
  let accumulated = ''
  for (let index = 0; index < words.length; index += 1) {
    const wordCompact = words[index].toLowerCase().replace(/[^a-z0-9]+/g, '')
    accumulated += wordCompact
    if (accumulated === slugCompact) {
      return words
        .slice(0, index + 1)
        .join(' ')
        .replace(/[^\p{L}\p{N}]+$/u, '')
    }
    if (accumulated.length >= slugCompact.length || !slugCompact.startsWith(accumulated)) {
      return null
    }
  }
  return null
}

/**
 * Store chip source label: the retailer only (`retailerName`), never a
 * branch/region `storeName`, and never character-truncated with an ellipsis
 * (owner refinement 2026-12-30). `StoreBadge` applies the shared ≤10-character
 * short name before rendering. When `retailerName` is missing it derives the retailer from
 * `retailerSlug` (preserving the matching `storeName` prefix, or humanizing the
 * slug), else strips only explicit trailing location suffixes from `storeName`:
 * parentheticals (`Superindo (Jabodetabek-Palembang)`), dash/dot separators
 * (`Superindo - Jakarta`, `Superindo · Jakarta`) or a comma-separated location
 * (`Superindo, Jakarta`). A bare multi-word `storeName` is kept intact, because
 * a space-separated suffix cannot be told apart from a legitimate retailer name
 * (`Super Indo`, `Hijrahfood Meatshop`).
 */
export function storeChipLabel(input: {
  retailerSlug?: string | null
  retailerName?: string | null
  storeName?: string | null
}): string {
  const retailerName = input.retailerName?.trim() ?? ''
  if (retailerName.length > 0) {
    return retailerName
  }
  const rawStore = input.storeName?.trim() ?? ''
  const slug = input.retailerSlug?.trim() ?? ''
  if (slug.length > 0) {
    const matchedPrefix = rawStore.length > 0 ? matchSlugPrefix(rawStore, slug) : null
    if (matchedPrefix) {
      return matchedPrefix
    }
    const humanized = humanizeRetailerSlug(slug)
    if (humanized.length > 0) {
      return humanized
    }
  }
  if (rawStore.length === 0) {
    return ''
  }
  const withoutParenthetical = rawStore.replace(/\s*\([^)]*\)\s*$/g, '').trim()
  if (withoutParenthetical !== rawStore && withoutParenthetical.length > 0) {
    return withoutParenthetical
  }
  const withoutSeparator = rawStore
    .replace(/\s*,\s*.*$/, '')
    .replace(/\s+[-–—·]\s+.*$/, '')
    .trim()
  if (withoutSeparator !== rawStore && withoutSeparator.length > 0) {
    return withoutSeparator
  }
  return rawStore
}

export interface CompactStoreBadgeProps {
  retailerSlug?: string | null
  retailerName?: string | null
  storeName?: string | null
  className?: string
}

/** Shared A1 supermarket chip: retailer dot + short label (never wrapped). */
export function CompactStoreBadge({
  retailerSlug,
  retailerName,
  storeName,
  className,
}: CompactStoreBadgeProps) {
  const label = storeChipLabel({ retailerSlug, retailerName, storeName })
  return (
    <StoreBadge
      tone="a1"
      retailerSlug={retailerSlug}
      retailerName={retailerName}
      label={label}
      className={cn('max-w-full gap-1 px-1.5 py-0.5', className)}
    />
  )
}

export interface CompactOfferPriceAsideProps {
  amount: string | null | undefined
  referenceAmount?: string | null
  discount?: number | null
  locale: AppLocale
}

/**
 * Compact right-hand price column: 18px berry price, struck reference and the
 * gold discount pill grouped directly under the price (owner refinement
 * 2026-12-29). Shared so Favorit and compact Home rows stay identical.
 */
export function CompactOfferPriceAside({
  amount,
  referenceAmount = null,
  discount = null,
  locale,
}: CompactOfferPriceAsideProps) {
  const { t } = useTranslation()
  const hasAmount = amount !== null && amount !== undefined && String(amount).trim().length > 0

  return (
    <div className={COMPACT_ASIDE_CLASS}>
      <div className="flex flex-col items-end gap-0.5 pt-0.5">
        {hasAmount ? (
          <PriceDisplay
            amount={amount}
            locale={locale}
            size="md"
            className="text-lg font-extrabold leading-none text-berry-deep"
          />
        ) : (
          <span className="text-xs font-semibold text-ink-2">{t('common.priceUnavailable')}</span>
        )}
        {hasAmount && referenceAmount ? (
          <PriceDisplay amount={referenceAmount} locale={locale} strikethrough />
        ) : null}
      </div>
      {hasAmount && discount ? (
        <span className="a1-gold-pill tabular-nums inline-flex items-center rounded-[7px] bg-gold-soft px-1.5 py-0.5 text-xs font-extrabold leading-[1.35]">
          -{discount}%
        </span>
      ) : null}
    </div>
  )
}

export interface CompactOfferPricing {
  amount: string | null
  referenceAmount: string | null
  discount: number | null
  showMemberTag: boolean
}

/**
 * Member-aware displayed price shared by compact Home cards and Favorit rows:
 * members see the member price with the inline Member tag; non-members fall
 * back to shelf (or member-only) pricing without the tag.
 */
export function resolveCompactOfferPricing(
  offer: PublicOfferDto,
  isMember: boolean
): CompactOfferPricing {
  const shelf = offer.prices.find((price) => price.basis === 'shelf')
  const member = offer.prices.find((price) => price.basis === 'member')
  const amount = isMember && member ? member.amount : (shelf?.amount ?? member?.amount ?? null)
  const showMemberTag = isMember && Boolean(member)
  const referenceAmount =
    offer.referenceBasis && offer.referenceAmount ? offer.referenceAmount : null
  const discount =
    amount && referenceAmount ? computeOfferDiscountPercent(amount, referenceAmount) : null
  return { amount, referenceAmount, discount, showMemberTag }
}

export interface CompactOfferFactsProps {
  offer: PublicOfferDto
  showMemberTag: boolean
  /** Derived additive condition chips in fixed order (see offer-conditions.ts). */
  conditionChips: readonly OfferConditionChip[]
  asOf?: string | null
  showStore?: boolean
  /** Cheapest chip copy from the surface (Home `Termurah`, Favorit `Termurah dari N toko`). */
  cheapestLabel?: string | null
}

/**
 * Shared compact fact row in one order for both Home and Favorit: store chip,
 * Member tag, condition chips (`Khusus member`, `Beli N`/`Min beli N`,
 * then `PWP` or `Maks N` — the same contract on every surface), expiry badge,
 * then cheapest last.
 */
export function CompactOfferFacts({
  offer,
  showMemberTag,
  conditionChips,
  asOf = null,
  showStore = true,
  cheapestLabel = null,
}: CompactOfferFactsProps) {
  const { t } = useTranslation()
  const daysLeft = daysLeftUntil(offer.validUntilInclusive, asOf)

  return (
    <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
      {showStore ? (
        <CompactStoreBadge
          retailerSlug={offer.retailerSlug}
          retailerName={offer.retailerName}
          storeName={offer.storeName}
        />
      ) : null}
      {showMemberTag ? <span className={FACT_CHIP_CLASS}>{t('home.memberTag')}</span> : null}
      <OfferConditionChips chips={conditionChips} />
      {daysLeft !== null ? (
        <ExpiryBadge
          daysLeft={daysLeft}
          tone="gold"
          className="gap-0.5 px-1 shadow-[var(--a1-shadow-gold-pill)]"
        />
      ) : null}
      {cheapestLabel ? (
        <span className="rounded-full bg-emerald-soft px-1.5 py-0.5 text-xs font-bold text-emerald-ink">
          {cheapestLabel}
        </span>
      ) : null}
    </div>
  )
}

export interface CompactOfferContentProps {
  offer: PublicOfferDto
  title: ReactNode
  descriptor?: string | null
  locale: AppLocale
  asOf?: string | null
  showStore?: boolean
  cheapestLabel?: string | null
}

/**
 * Shared compact Home/Favorit row body: title + descriptor, fact chips and the
 * 88px price aside. One component so chip, pricing and spacing changes reach
 * both surfaces together, with the same condition chips on every surface.
 */
export function CompactOfferContent({
  offer,
  title,
  descriptor,
  locale,
  asOf = null,
  showStore = true,
  cheapestLabel = null,
}: CompactOfferContentProps) {
  const isMember = useIsMember()
  const pricing = resolveCompactOfferPricing(offer, isMember)
  const conditionChips = deriveOfferConditionChips(deriveOfferConditionFacts(offer), {
    isMember,
  })

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <CompactOfferTitleRow title={title} descriptor={descriptor} />
        <div className="mt-auto">
          <CompactOfferFacts
            offer={offer}
            showMemberTag={pricing.showMemberTag}
            conditionChips={conditionChips}
            asOf={asOf}
            showStore={showStore}
            cheapestLabel={cheapestLabel}
          />
        </div>
      </div>
      <CompactOfferPriceAside
        amount={pricing.amount}
        referenceAmount={pricing.referenceAmount}
        discount={pricing.discount}
        locale={locale}
      />
    </>
  )
}
