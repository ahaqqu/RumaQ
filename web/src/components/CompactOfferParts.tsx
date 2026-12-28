import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import type { AppLocale } from '../i18n'
import { cn } from '../lib/cn'
import { useIsMember } from '../lib/member-preference'
import { computeOfferDiscountPercent, daysLeftUntil } from '../lib/truth-formatters'
import { ExpiryBadge } from './ExpiryBadge'
import { FACT_CHIP_CLASS } from './fact-chip'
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

// Keep the supermarket chip short: long branch/store labels stop at 10 chars
// plus an ellipsis (owner refinement 2026-12-28).
const STORE_CHIP_MAX_CHARS = 10

export function truncateStoreChipLabel(name: string): string {
  const trimmed = name.trim()
  if (trimmed.length <= STORE_CHIP_MAX_CHARS) {
    return trimmed
  }
  return `${trimmed.slice(0, STORE_CHIP_MAX_CHARS).trimEnd()}…`
}

export interface CompactStoreBadgeProps {
  retailerSlug?: string | null
  retailerName?: string | null
  storeName?: string | null
  className?: string
}

/** Shared A1 supermarket chip: truncated store/branch label with retailer dot. */
export function CompactStoreBadge({
  retailerSlug,
  retailerName,
  storeName,
  className,
}: CompactStoreBadgeProps) {
  const label = truncateStoreChipLabel(storeName ?? retailerName ?? '')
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
  isMember: boolean
  showMemberTag: boolean
  asOf?: string | null
  showStore?: boolean
  /** Cheapest chip copy from the surface (Home `Termurah`, Favorit `Termurah dari N toko`). */
  cheapestLabel?: string | null
}

/**
 * Shared compact fact row in one order for both Home and Favorit: store chip,
 * Member tag, multi-buy/member-only condition, expiry badge, then cheapest last.
 */
export function CompactOfferFacts({
  offer,
  isMember,
  showMemberTag,
  asOf = null,
  showStore = true,
  cheapestLabel = null,
}: CompactOfferFactsProps) {
  const { t } = useTranslation()
  const daysLeft = daysLeftUntil(offer.validUntilInclusive, asOf)
  const conditionLabel = offer.multiBuyQuantity
    ? t('home.multiBuyChip', { qty: offer.multiBuyQuantity })
    : offer.memberRequired && !isMember
      ? t('truth.memberOnly')
      : null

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
      {conditionLabel ? <span className={FACT_CHIP_CLASS}>{conditionLabel}</span> : null}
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
 * both surfaces together.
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

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <CompactOfferTitleRow title={title} descriptor={descriptor} />
        <div className="mt-auto">
          <CompactOfferFacts
            offer={offer}
            isMember={isMember}
            showMemberTag={pricing.showMemberTag}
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
