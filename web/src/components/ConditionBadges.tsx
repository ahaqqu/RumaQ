import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../i18n'
import { cn } from '../lib/cn'
import {
  deriveOfferConditionChips,
  deriveOfferConditionFacts,
  hasQuantityLimit,
  isPwpOffer,
  type OfferConditionFields,
} from '../lib/offer-conditions'
import {
  computeMultiBuyPricing,
  computeOfferDiscountPercent,
  formatIdr,
  formatWibDate,
} from '../lib/truth-formatters'
import { FACT_CHIP_CLASS } from './fact-chip'
import { OfferConditionChips } from './OfferConditionChip'
import { PriceDisplay } from './PriceDisplay'

export interface ConditionPriceRow {
  basis: 'shelf' | 'member'
  amount: string
}

export interface ConditionBadgesProps {
  prices: readonly ConditionPriceRow[]
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  pwpMinSpendIdr?: number | null
  referenceBasis?: 'printed_original' | 'dated_prior_approved' | null
  referenceAmount?: string | null
  referenceDate?: string | null
  muted?: boolean
  locale?: AppLocale
  className?: string
  /**
   * `detail` keeps the long-form condition chips (product page), while `card`
   * swaps them for the shared Home card chips (`Member`, `Khusus member`,
   * `Beli N`/`Min beli N`, `PWP`/`Maks N`) used by the brochure product card.
   */
  chipVariant?: 'detail' | 'card'
  /** Device member-mode preference; only used by the `card` chip variant. */
  isMember?: boolean
  /**
   * Card variant source: Brochure cards pass the full offer so future promo
   * condition fields reach the shared chip derivation unchanged.
   */
  conditionOffer?: OfferConditionFields
}

/**
 * Renders separate shelf and member price rows alongside explicit multi-buy,
 * quantity-limit, PWP and verified discount badges without collapsing distinct
 * pricing conditions. All condition chips use Belanja's quiet gold fact chip
 * (`FACT_CHIP_CLASS`) in the shared order `Khusus member` → `Beli N · total`
 * → `PWP` or `Maks N barang`. A PWP offer keeps the long
 * `Tebus Murah (PWP) · Min belanja … · Maks N barang` badge and
 * suppresses the standalone limit chip.
 */
export function ConditionBadges({
  prices,
  memberRequired,
  multiBuyQuantity,
  multiBuyTotal,
  quantityLimit,
  pwpMinSpendIdr = null,
  referenceBasis,
  referenceAmount = null,
  referenceDate = null,
  muted = false,
  locale,
  className,
  chipVariant = 'detail',
  isMember = false,
  conditionOffer,
}: ConditionBadgesProps) {
  const { i18n, t } = useTranslation()
  const resolvedLocale: AppLocale = locale ?? (i18n.language === 'en' ? 'en' : 'id')

  const shelfPrice = prices.find((p) => p.basis === 'shelf')
  const memberPrice = prices.find((p) => p.basis === 'member')
  const primaryAmount = shelfPrice?.amount ?? memberPrice?.amount ?? null

  const discountPct =
    primaryAmount !== null && referenceAmount !== null
      ? computeOfferDiscountPercent(primaryAmount, referenceAmount)
      : null

  const multiBuyPricing =
    primaryAmount !== null
      ? computeMultiBuyPricing(primaryAmount, multiBuyQuantity, multiBuyTotal)
      : null

  const pwpMinSpend = isPwpOffer(pwpMinSpendIdr) ? pwpMinSpendIdr : null
  const limit = hasQuantityLimit(quantityLimit) ? quantityLimit : null
  const cardChips =
    chipVariant === 'card'
      ? deriveOfferConditionChips(
          deriveOfferConditionFacts(
            conditionOffer ?? {
              memberRequired,
              multiBuyQuantity,
              multiBuyTotal,
              quantityLimit,
              pwpMinSpendIdr: pwpMinSpend,
            }
          ),
          { isMember }
        )
      : []
  const showMemberTag = chipVariant === 'card' && isMember && memberPrice !== undefined

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="space-y-1">
        {shelfPrice ? (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            {memberPrice ? (
              <span className="text-xs font-semibold text-ink-2">{t('truth.regularPrice')}</span>
            ) : null}
            <div className="flex flex-wrap items-baseline gap-2">
              <PriceDisplay amount={shelfPrice.amount} locale={resolvedLocale} muted={muted} />
              {discountPct !== null && referenceAmount !== null ? (
                <>
                  <PriceDisplay amount={referenceAmount} locale={resolvedLocale} strikethrough />
                  <span className="inline-flex items-center rounded-full bg-gold px-2 py-0.5 text-xs font-extrabold text-ink">
                    -{discountPct}%
                  </span>
                </>
              ) : null}
            </div>
          </div>
        ) : null}

        {memberPrice ? (
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-ink-2">{t('truth.memberPrice')}</span>
            <div className="flex flex-wrap items-baseline gap-2">
              <PriceDisplay
                amount={memberPrice.amount}
                locale={resolvedLocale}
                muted={muted}
                size={shelfPrice ? 'md' : 'lg'}
              />
              {!shelfPrice && discountPct !== null && referenceAmount !== null ? (
                <>
                  <PriceDisplay amount={referenceAmount} locale={resolvedLocale} strikethrough />
                  <span className="inline-flex items-center rounded-full bg-gold px-2 py-0.5 text-xs font-extrabold text-ink">
                    -{discountPct}%
                  </span>
                </>
              ) : null}
            </div>
          </div>
        ) : null}

        {!shelfPrice && !memberPrice ? (
          <PriceDisplay amount={null} locale={resolvedLocale} muted={muted} />
        ) : null}
      </div>

      {referenceBasis === 'dated_prior_approved' && discountPct !== null ? (
        <p className="text-xs font-medium text-ink-3">
          {referenceDate && referenceDate.trim().length > 0
            ? t('truth.discountBasisPrior', {
                refDate: formatWibDate(referenceDate, resolvedLocale),
              })
            : t('truth.discountBasisPriorUndated')}
        </p>
      ) : null}

      {chipVariant === 'card' ? (
        <div className="flex flex-wrap gap-1.5">
          {showMemberTag ? <span className={FACT_CHIP_CLASS}>{t('home.memberTag')}</span> : null}
          <OfferConditionChips chips={cardChips} />
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {memberRequired ? <span className={FACT_CHIP_CLASS}>{t('truth.memberOnly')}</span> : null}

          {multiBuyQuantity !== null && multiBuyQuantity >= 2 ? (
            <span className={cn(FACT_CHIP_CLASS, 'max-w-full flex-wrap')}>
              {t('truth.multiBuy', {
                qty: multiBuyQuantity,
                total: multiBuyPricing
                  ? `Rp ${formatIdr(multiBuyPricing.bundleTotalIdr, resolvedLocale)}`
                  : primaryAmount !== null
                    ? `Rp ${formatIdr(primaryAmount, resolvedLocale)}`
                    : t('common.priceUnavailable'),
              })}
            </span>
          ) : null}

          {pwpMinSpend === null && limit !== null ? (
            <span className={FACT_CHIP_CLASS}>{t('truth.maxBuyChip', { limit })}</span>
          ) : null}

          {pwpMinSpend !== null ? (
            <span
              data-testid="pwp-badge"
              className={cn(FACT_CHIP_CLASS, 'max-w-full flex-wrap gap-1')}
            >
              <span>{t('truth.pwpBadge')}</span>
              {pwpMinSpend > 0 ? (
                <span className="font-semibold">
                  {` · ${t('truth.pwpMinSpend', {
                    amount: `Rp ${formatIdr(pwpMinSpend, resolvedLocale)}`,
                  })}`}
                </span>
              ) : null}
              {limit !== null ? (
                <span className="font-semibold">{` · ${t('truth.maxBuyChip', { limit })}`}</span>
              ) : null}
            </span>
          ) : null}
        </div>
      )}
    </div>
  )
}
