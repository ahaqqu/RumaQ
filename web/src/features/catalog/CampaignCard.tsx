import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { BookOpen, Calendar, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ExpiryBadge } from '../../components/ExpiryBadge'
import { StoreBadge } from '../../components/StoreBadge'
import type { PublicCampaignSummaryDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { demoBrochureCover } from '../../lib/demo-brochures'
import { daysLeftUntil, formatWibDate, formatWibDateRange } from '../../lib/truth-formatters'
import { getCatalogCopy } from './catalog-copy'

export interface CampaignCardProps {
  campaign: PublicCampaignSummaryDto
  /** As-of date from the API scope; keeps the expiry badge anchored to the data, not the clock. */
  asOf?: string | null
}

/** A1 “Roast & Ember” brochure card classes (all public surfaces, #1161/#1163). */
const CARD_CLASS =
  'a1-brochure relative overflow-hidden border-a1-gold-line-strong text-ink before:pointer-events-none before:absolute before:inset-x-4 before:top-0 before:h-[2px] before:rounded-b-full before:bg-gold'
const COVER_CLASS =
  'border-2 border-a1-gold-line-strong bg-a1-espresso p-1 shadow-[var(--a1-shadow-add)]'
const COVER_IMAGE_CLASS = 'rounded-[8px]'
const COVER_FALLBACK_CLASS = 'text-a1-cream-2'
const COVER_ICON_CLASS = 'text-gold'
const STATUS_ENDED_CLASS = 'bg-surface-2 text-ink-2'
const TITLE_CLASS = 'text-ink group-hover:text-gold-ink'
const META_CLASS = 'font-semibold text-gold-ink'
const META_ICON_CLASS = 'text-gold-ink'
const DIVIDER_CLASS = 'border-a1-gold-line-mid'
const ITEM_COUNT_CLASS =
  'border border-a1-gold-line-mid bg-gold-soft text-gold-ink shadow-[var(--a1-shadow-gold-pill)]'
const PAGE_COUNT_CLASS =
  'rounded-md border border-a1-gold-line-mid bg-a1-gold-wash-13 px-1.5 py-0.5 text-xs font-bold text-gold-ink tabular-nums'
const DETAIL_CLASS =
  'min-h-[44px] rounded-xl border border-a1-gold-line-strong bg-a1-espresso px-3 font-extrabold text-gold shadow-[var(--a1-shadow-add)] transition-colors group-hover:border-gold group-hover:text-a1-gold-hi'

/**
 * Shared full-width brochure card used by Home "Brosur Aktif" and /campaigns.
 * One anatomy on both surfaces: cover, status pill, title, validity window and
 * left-aligned metric chips (verified offer count, page count, expiry) under
 * the title in the right text column; the footer holds the store badge left
 * and the detail CTA right. The A1 tone frames the cover and detail CTA in
 * espresso + gold over the porcelain card (#1161).
 */
export function CampaignCard({ campaign, asOf }: CampaignCardProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)
  const coverUrl = demoBrochureCover(campaign.title) ?? campaign.coverEvidence?.url ?? null
  const daysLeft = campaign.validUntilInclusive
    ? daysLeftUntil(campaign.validUntilInclusive, asOf)
    : null
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null)
  const showCover = Boolean(coverUrl) && failedCoverUrl !== coverUrl

  const statusPill = (() => {
    if (campaign.status === 'current') {
      // The A1 section heading already names the current status (#1161).
      return null
    }
    if (campaign.status === 'upcoming') {
      const startLabel = campaign.validFrom ? formatWibDate(campaign.validFrom, locale) : '—'
      return (
        <span className="inline-flex rounded-full bg-gold-soft px-2.5 py-0.5 text-xs font-bold text-gold-ink">
          {t('states.upcoming.badge', { date: startLabel })}
        </span>
      )
    }
    if (campaign.status === 'withdrawn') {
      return (
        <span className="inline-flex rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-bold text-danger">
          {t('campaigns.statusWithdrawn')}
        </span>
      )
    }
    return (
      <span
        className={cn(
          'inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold',
          STATUS_ENDED_CLASS
        )}
      >
        {t('campaigns.statusEnded')}
      </span>
    )
  })()

  return (
    <Link
      to="/campaigns/$campaignId"
      params={{ campaignId: campaign.campaignId }}
      className={cn('group flex flex-col justify-between rounded-2xl p-4', CARD_CLASS)}
    >
      <div className="flex items-start gap-4">
        <div
          className={cn(
            'flex h-24 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl',
            COVER_CLASS
          )}
        >
          {showCover && coverUrl ? (
            <img
              src={coverUrl}
              alt={campaign.title}
              loading="lazy"
              decoding="async"
              onError={() => setFailedCoverUrl(coverUrl)}
              className={cn('h-full w-full object-cover', COVER_IMAGE_CLASS)}
            />
          ) : (
            <div
              className={cn(
                'flex flex-col items-center justify-center gap-1 px-1 text-center',
                COVER_FALLBACK_CLASS
              )}
            >
              <BookOpen className={cn('h-6 w-6', COVER_ICON_CLASS)} aria-hidden="true" />
              <span className="text-xs font-semibold">{t('common.imageUnavailable')}</span>
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="space-y-1.5">
            {statusPill ? (
              <div className="flex flex-wrap items-center gap-2">{statusPill}</div>
            ) : null}
            <h3 className={cn('line-clamp-2 text-base font-extrabold leading-snug', TITLE_CLASS)}>
              {campaign.title}
            </h3>
            {campaign.validFrom && campaign.validUntilInclusive ? (
              <p className={cn('flex items-center gap-1.5 text-xs font-medium', META_CLASS)}>
                <Calendar
                  className={cn('h-3.5 w-3.5 shrink-0', META_ICON_CLASS)}
                  aria-hidden="true"
                />
                <span>
                  {formatWibDateRange(campaign.validFrom, campaign.validUntilInclusive, locale)}
                </span>
              </p>
            ) : null}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                'tabular-nums rounded-md px-1.5 py-0.5 text-xs font-bold',
                ITEM_COUNT_CLASS
              )}
            >
              {t('campaigns.itemCount', { count: campaign.verifiedOfferCount })}
            </span>
            <span className={cn('text-xs font-semibold', PAGE_COUNT_CLASS)}>
              {t('campaigns.pageCount', { count: campaign.pageCount })}
            </span>
            {daysLeft !== null ? (
              <ExpiryBadge
                daysLeft={daysLeft}
                tone="gold"
                className="shadow-[var(--a1-shadow-gold-pill)]"
              />
            ) : null}
          </div>
        </div>
      </div>

      <div className={cn('mt-4 border-t pt-3 text-xs', DIVIDER_CLASS)}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StoreBadge
            retailerSlug={campaign.retailerSlug}
            retailerName={campaign.retailerName}
            label={campaign.retailerName}
            tone="a1"
          />
          <span className={cn('ml-auto inline-flex items-center gap-1 font-bold', DETAIL_CLASS)}>
            <span>{copy.campaignsViewDetail}</span>
            <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </span>
        </div>
      </div>
    </Link>
  )
}
