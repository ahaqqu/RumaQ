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
   * `a1` renders the porcelain brochure card (same cream gradient, gold hairline
   * and shadow as Home offer cards, #1161); `light` is the default for
   * still-light pages until waves 2-4.
   */
  tone?: 'light' | 'a1'
}

interface CampaignToneClasses {
  card: string
  cardMuted: string
  cover: string
  coverFallback: string
  coverIcon: string
  showCurrentStatus: boolean
  statusEnded: string
  title: string
  meta: string
  metaIcon: string
  divider: string
  metricsRow: string
  itemCount: string
  pageCount: string
  detail: string
  storeBadgeTone: 'default' | 'a1'
}

const TONE_CLASSES: Record<'light' | 'a1', CampaignToneClasses> = {
  light: {
    card: 'border border-line-2 bg-surface transition-colors hover:border-line-control',
    cardMuted: 'bg-surface-2/60',
    cover: 'bg-surface-2',
    coverFallback: 'text-ink-3',
    coverIcon: 'text-ink-3',
    showCurrentStatus: true,
    statusEnded: 'bg-surface-2 text-ink-2',
    title: 'text-ink group-hover:text-berry-deep',
    meta: 'text-ink-3',
    metaIcon: 'text-ink-3',
    divider: 'border-line',
    metricsRow: '',
    itemCount: 'bg-surface-2 text-ink-2',
    pageCount: 'text-ink-3',
    detail: 'text-berry-deep',
    storeBadgeTone: 'default',
  },
  a1: {
    card: 'a1-brochure text-ink',
    cardMuted: '',
    cover: 'border border-line bg-surface-2',
    coverFallback: 'text-ink-3',
    coverIcon: 'text-gold-ink',
    showCurrentStatus: false,
    statusEnded: 'bg-surface-2 text-ink-2',
    title: 'text-ink group-hover:text-berry-deep',
    meta: 'text-ink-2',
    metaIcon: 'text-gold-ink',
    divider: 'border-line',
    metricsRow: 'justify-end',
    itemCount: 'bg-gold-soft text-gold-ink',
    pageCount: 'text-ink-3',
    detail: 'text-berry-deep',
    storeBadgeTone: 'a1',
  },
}

/**
 * Shared full-width brochure card used by Home "Brosur Aktif" and /campaigns.
 * One anatomy on both surfaces: cover, status pill, title, validity window,
 * verified offer count, page count, expiry badge, store badge and detail link.
 */
export function CampaignCard({ campaign, asOf, tone = 'light' }: CampaignCardProps) {
  const { i18n, t } = useTranslation()
  const classes = TONE_CLASSES[tone]
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const copy = getCatalogCopy(locale)
  const coverUrl = demoBrochureCover(campaign.title) ?? campaign.coverEvidence?.url ?? null
  const daysLeft = campaign.validUntilInclusive
    ? daysLeftUntil(campaign.validUntilInclusive, asOf)
    : null
  const [failedCoverUrl, setFailedCoverUrl] = useState<string | null>(null)
  const showCover = Boolean(coverUrl) && failedCoverUrl !== coverUrl
  const isMuted = campaign.status !== 'current'

  const statusPill = (() => {
    if (campaign.status === 'current') {
      return classes.showCurrentStatus ? (
        <span className="inline-flex rounded-full bg-emerald-soft px-2.5 py-0.5 text-xs font-bold text-emerald-ink">
          {t('campaigns.statusCurrent')}
        </span>
      ) : null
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
          classes.statusEnded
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
        'group flex flex-col justify-between rounded-2xl p-4',
        classes.card,
        isMuted && classes.cardMuted
      )}
    >
      <div className="flex items-start gap-4">
        <div
          className={cn(
            'flex h-24 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl',
            classes.cover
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
                classes.coverFallback
              )}
            >
              <BookOpen className={cn('h-6 w-6', classes.coverIcon)} aria-hidden="true" />
              <span className="text-xs font-semibold">{t('common.imageUnavailable')}</span>
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 space-y-1.5">
          {statusPill ? (
            <div className="flex flex-wrap items-center gap-2">{statusPill}</div>
          ) : null}
          <h3 className={cn('line-clamp-2 text-base font-extrabold leading-snug', classes.title)}>
            {campaign.title}
          </h3>
          {campaign.validFrom && campaign.validUntilInclusive ? (
            <p className={cn('flex items-center gap-1.5 text-xs font-medium', classes.meta)}>
              <Calendar
                className={cn('h-3.5 w-3.5 shrink-0', classes.metaIcon)}
                aria-hidden="true"
              />
              <span>
                {formatWibDateRange(campaign.validFrom, campaign.validUntilInclusive, locale)}
              </span>
            </p>
          ) : null}
        </div>
      </div>

      <div className={cn('mt-4 space-y-3 border-t pt-3 text-xs', classes.divider)}>
        <div className={cn('flex flex-wrap items-center gap-1.5', classes.metricsRow)}>
          <span
            className={cn(
              'tabular-nums rounded-md px-1.5 py-0.5 text-xs font-bold',
              classes.itemCount
            )}
          >
            {t('campaigns.itemCount', { count: campaign.verifiedOfferCount })}
          </span>
          <span className={cn('text-xs font-semibold', classes.pageCount)}>
            {t('campaigns.pageCount', { count: campaign.pageCount })}
          </span>
          {daysLeft !== null ? <ExpiryBadge daysLeft={daysLeft} /> : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StoreBadge
            retailerSlug={campaign.retailerSlug}
            retailerName={campaign.retailerName}
            label={campaign.retailerName}
            tone={classes.storeBadgeTone}
          />
          <span className={cn('inline-flex items-center gap-1 font-bold', classes.detail)}>
            <span>{copy.campaignsViewDetail}</span>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
      </div>
    </Link>
  )
}
