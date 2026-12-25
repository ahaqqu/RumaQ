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

/**
 * Shared full-width brochure card used by Home "Brosur Aktif" and /campaigns.
 * One anatomy on both surfaces: cover, status pill, title, validity window,
 * verified offer count, page count, expiry badge, store badge and detail link.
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
      return (
        <span className="inline-flex rounded-full bg-emerald-soft px-2.5 py-0.5 text-xs font-bold text-emerald-ink">
          {t('campaigns.statusCurrent')}
        </span>
      )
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
      <span className="inline-flex rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-bold text-ink-2">
        {t('campaigns.statusEnded')}
      </span>
    )
  })()

  return (
    <Link
      to="/campaigns/$campaignId"
      params={{ campaignId: campaign.campaignId }}
      className={cn(
        'group flex flex-col justify-between rounded-2xl border border-line-2 bg-surface p-4 transition-colors hover:border-line-control',
        campaign.status !== 'current' && 'bg-surface-2/60'
      )}
    >
      <div className="flex items-start gap-4">
        <div className="flex h-24 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-surface-2">
          {showCover && coverUrl ? (
            <img
              src={coverUrl}
              alt={campaign.title}
              loading="lazy"
              decoding="async"
              onError={() => setFailedCoverUrl(coverUrl)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center justify-center gap-1 px-1 text-center text-ink-3">
              <BookOpen className="h-6 w-6" aria-hidden="true" />
              <span className="text-xs font-semibold">{t('common.imageUnavailable')}</span>
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">{statusPill}</div>
          <h3 className="line-clamp-2 text-base font-extrabold leading-snug text-ink group-hover:text-berry-deep">
            {campaign.title}
          </h3>
          {campaign.validFrom && campaign.validUntilInclusive ? (
            <p className="flex items-center gap-1.5 text-xs font-medium text-ink-3">
              <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {formatWibDateRange(campaign.validFrom, campaign.validUntilInclusive, locale)}
              </span>
            </p>
          ) : null}
        </div>
      </div>

      <div className="mt-4 space-y-3 border-t border-line pt-3 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="tabular-nums rounded-md bg-surface-2 px-1.5 py-0.5 text-xs font-bold text-ink-2">
            {t('campaigns.itemCount', { count: campaign.verifiedOfferCount })}
          </span>
          {daysLeft !== null ? <ExpiryBadge daysLeft={daysLeft} /> : null}
          <span className="text-xs font-semibold text-ink-3">
            {t('campaigns.pageCount', { count: campaign.pageCount })}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StoreBadge
            retailerSlug={campaign.retailerSlug}
            retailerName={campaign.retailerName}
            label={campaign.retailerName}
          />
          <span className="inline-flex items-center gap-1 font-bold text-berry-deep">
            <span>{copy.campaignsViewDetail}</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
      </div>
    </Link>
  )
}
