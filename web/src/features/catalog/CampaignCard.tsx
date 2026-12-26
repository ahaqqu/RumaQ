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
  /**
   * `a1` renders the espresso brochure card with a gold frame on the Home
   * canvas (#1161); `light` is the default for still-light pages until waves 2-4.
   */
  tone?: 'light' | 'a1'
}

/**
 * Shared full-width brochure card used by Home "Brosur Aktif" and /campaigns.
 * One anatomy on both surfaces: cover, status pill, title, validity window,
 * verified offer count, page count, expiry badge, store badge and detail link.
 */
export function CampaignCard({ campaign, asOf, tone = 'light' }: CampaignCardProps) {
  const { i18n, t } = useTranslation()
  const isA1 = tone === 'a1'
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
      <span
        className={cn(
          'inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold',
          isA1
            ? 'border border-a1-gold-line-soft bg-white/[0.06] text-a1-muted'
            : 'bg-surface-2 text-ink-2'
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
      className={cn(
        'group flex flex-col justify-between rounded-2xl p-4 transition-colors',
        isA1
          ? cn('a1-brochure text-a1-cream', campaign.status !== 'current' && 'opacity-70')
          : cn(
              'border border-line-2 bg-surface hover:border-line-control',
              campaign.status !== 'current' && 'bg-surface-2/60'
            )
      )}
    >
      <div className="flex items-start gap-4">
        <div
          className={cn(
            'flex h-24 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl',
            isA1 ? 'border border-a1-gold-line-soft bg-a1-espresso' : 'bg-surface-2'
          )}
        >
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
            <div
              className={cn(
                'flex flex-col items-center justify-center gap-1 px-1 text-center',
                isA1 ? 'text-a1-muted' : 'text-ink-3'
              )}
            >
              <BookOpen
                className={cn('h-6 w-6', isA1 ? 'text-gold' : undefined)}
                aria-hidden="true"
              />
              <span className="text-xs font-semibold">{t('common.imageUnavailable')}</span>
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">{statusPill}</div>
          <h3
            className={cn(
              'line-clamp-2 text-base font-extrabold leading-snug',
              isA1
                ? 'text-a1-cream group-hover:text-a1-gold-hi'
                : 'text-ink group-hover:text-berry-deep'
            )}
          >
            {campaign.title}
          </h3>
          {campaign.validFrom && campaign.validUntilInclusive ? (
            <p
              className={cn(
                'flex items-center gap-1.5 text-xs font-medium',
                isA1 ? 'text-a1-muted' : 'text-ink-3'
              )}
            >
              <Calendar
                className={cn('h-3.5 w-3.5 shrink-0', isA1 ? 'text-gold' : undefined)}
                aria-hidden="true"
              />
              <span>
                {formatWibDateRange(campaign.validFrom, campaign.validUntilInclusive, locale)}
              </span>
            </p>
          ) : null}
        </div>
      </div>

      <div
        className={cn(
          'mt-4 space-y-3 border-t pt-3 text-xs',
          isA1 ? 'border-a1-gold-line-soft' : 'border-line'
        )}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            className={cn(
              'tabular-nums rounded-md px-1.5 py-0.5 text-xs font-bold',
              isA1
                ? 'border border-a1-gold-line-soft bg-a1-gold-wash-14 text-gold'
                : 'bg-surface-2 text-ink-2'
            )}
          >
            {t('campaigns.itemCount', { count: campaign.verifiedOfferCount })}
          </span>
          {daysLeft !== null ? <ExpiryBadge daysLeft={daysLeft} /> : null}
          <span className={cn('text-xs font-semibold', isA1 ? 'text-a1-muted' : 'text-ink-3')}>
            {t('campaigns.pageCount', { count: campaign.pageCount })}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StoreBadge
            retailerSlug={campaign.retailerSlug}
            retailerName={campaign.retailerName}
            label={campaign.retailerName}
            tone={isA1 ? 'a1' : 'default'}
          />
          <span
            className={cn(
              'inline-flex items-center gap-1 font-bold',
              isA1 ? 'text-gold' : 'text-berry-deep'
            )}
          >
            <span>{copy.campaignsViewDetail}</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
      </div>
    </Link>
  )
}
