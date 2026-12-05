import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { BookOpen, Calendar, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { PublicCampaignSummaryDto } from '../../fixtures/catalog-fixtures'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { publicCampaignsQueryOptions, publicMetaQueryOptions } from '../../lib/public-queries'
import { formatWibDate, formatWibDateRange } from '../../lib/truth-formatters'
import { StoreBadge } from '../../components/StoreBadge'
import { demoBrochureCover } from '../../lib/demo-brochures'
import { daysLeftUntil } from '../../lib/truth-formatters'
import { getCatalogCopy } from './catalog-copy'
import {
  filterCampaignsByRegion,
  getRetryAfterSeconds,
  resolveEffectiveRegionId,
  resolveLastCheckedAt,
  resolveRegionName,
} from './catalog-utils'

function CampaignSummaryCard({
  campaign,
  locale,
  failedUrls,
  onImageError,
  asOf,
}: {
  campaign: PublicCampaignSummaryDto
  locale: AppLocale
  failedUrls: ReadonlySet<string>
  onImageError: (url: string) => void
  asOf?: string | null
}) {
  const { t } = useTranslation()
  const copy = getCatalogCopy(locale)
  const coverUrl = demoBrochureCover(campaign.title) ?? campaign.coverEvidence?.url ?? null
  const daysLeft = campaign.validUntilInclusive
    ? daysLeftUntil(campaign.validUntilInclusive, asOf)
    : null
  const showCover = Boolean(coverUrl) && (!coverUrl || !failedUrls.has(coverUrl))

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
              onError={() => onImageError(coverUrl)}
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
          <span className="tabular-nums rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-bold text-ink-2">
            {t('campaigns.itemCount', { count: campaign.verifiedOfferCount })}
          </span>
          {daysLeft !== null ? (
            <span className="tabular-nums rounded-md bg-surface-2 px-1.5 py-0.5 text-[10px] font-bold text-ink-2">
              {t('home.daysLeft', { count: daysLeft })}
            </span>
          ) : null}
          <span className="text-[10px] font-semibold text-ink-3">
            {t('campaigns.pageCount', { count: campaign.pageCount })}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StoreBadge
            retailerSlug={campaign.retailerSlug}
            retailerName={campaign.retailerName}
            label={campaign.storeName}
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

/**
 * Public Campaigns & Brochures Directory (/campaigns) strictly separating
 * Aktif sekarang (current), Akan datang (upcoming), and Berakhir (ended/withdrawn).
 */
export function CampaignsPage() {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const { regionId, activeFixture } = useAppShell()
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(() => new Set())

  const metaQuery = useQuery({
    ...publicMetaQueryOptions(),
    staleTime: activeFixture ? 0 : 60_000,
  })
  const campaignsQuery = useQuery({
    ...publicCampaignsQueryOptions({ regionId, status: 'all' }),
    staleTime: activeFixture ? 0 : 30_000,
  })

  const effectiveRegionId = resolveEffectiveRegionId(metaQuery.data, regionId)
  const regionName = resolveRegionName(metaQuery.data, effectiveRegionId)
  const lastCheckedAt = resolveLastCheckedAt(metaQuery.data, effectiveRegionId)
  const scopeLabel = t('truth.scopeLine', {
    store: 'Superindo',
    region: regionName ?? t('nav.allRegions'),
  })

  const markImageFailed = (url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev
      const next = new Set(prev)
      next.add(url)
      return next
    })
  }

  const allCampaigns = campaignsQuery.data
    ? filterCampaignsByRegion(campaignsQuery.data.items, metaQuery.data, effectiveRegionId)
    : []

  const currentCampaigns = allCampaigns.filter((c) => c.status === 'current')
  const upcomingCampaigns = allCampaigns.filter((c) => c.status === 'upcoming')
  const endedCampaigns = allCampaigns.filter(
    (c) => c.status === 'ended' || c.status === 'withdrawn'
  )

  const isStaleFixture = activeFixture === 'stale'

  return (
    <div className="space-y-6">
      <header className="space-y-1.5">
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink sm:text-[2rem]">
          {t('campaigns.title')}
        </h1>
        <p className="text-sm text-ink-2">{t('campaigns.subtitle')}</p>
        <p className="text-xs font-semibold text-ink-3">{scopeLabel}</p>
      </header>

      {isStaleFixture ? <StatusBanner status="stale" checkedAt={lastCheckedAt} /> : null}

      {campaignsQuery.isPending ? (
        <StatePanel state="loading" skeletonCount={4} />
      ) : campaignsQuery.isError ? (
        <StatePanel
          state={classifyApiError(campaignsQuery.error)}
          retryAfterSeconds={getRetryAfterSeconds(campaignsQuery.error)}
          onRetry={() => void campaignsQuery.refetch()}
        />
      ) : allCampaigns.length === 0 ? (
        <StatePanel state="empty" scopeLabel={scopeLabel} lastCheckedAt={lastCheckedAt} />
      ) : (
        <div className="space-y-8">
          {currentCampaigns.length > 0 ? (
            <section aria-labelledby="campaigns-current-heading" className="space-y-3">
              <h2
                id="campaigns-current-heading"
                className="font-display text-xl font-bold text-ink"
              >
                {t('campaigns.sectionCurrent')}
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {currentCampaigns.map((campaign) => (
                  <CampaignSummaryCard
                    key={campaign.campaignId}
                    campaign={campaign}
                    locale={locale}
                    failedUrls={failedUrls}
                    onImageError={markImageFailed}
                    asOf={campaignsQuery.data?.meta.asOf ?? null}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {upcomingCampaigns.length > 0 ? (
            <section aria-labelledby="campaigns-upcoming-heading" className="space-y-3">
              <h2
                id="campaigns-upcoming-heading"
                className="font-display text-xl font-bold text-ink"
              >
                {t('campaigns.sectionUpcoming')}
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {upcomingCampaigns.map((campaign) => (
                  <CampaignSummaryCard
                    key={campaign.campaignId}
                    campaign={campaign}
                    locale={locale}
                    failedUrls={failedUrls}
                    onImageError={markImageFailed}
                    asOf={campaignsQuery.data?.meta.asOf ?? null}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {endedCampaigns.length > 0 ? (
            <section aria-labelledby="campaigns-ended-heading" className="space-y-3">
              <h2 id="campaigns-ended-heading" className="font-display text-xl font-bold text-ink">
                {t('campaigns.sectionEnded')}
              </h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {endedCampaigns.map((campaign) => (
                  <CampaignSummaryCard
                    key={campaign.campaignId}
                    campaign={campaign}
                    locale={locale}
                    failedUrls={failedUrls}
                    onImageError={markImageFailed}
                    asOf={campaignsQuery.data?.meta.asOf ?? null}
                  />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  )
}
