import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import { cn } from '../../lib/cn'
import { publicCampaignsQueryOptions, publicMetaQueryOptions } from '../../lib/public-queries'
import { CampaignCard } from './CampaignCard'
import {
  filterCampaignsByRegion,
  getRetryAfterSeconds,
  resolveEffectiveRegionId,
  resolveLastCheckedAt,
  resolveRegionName,
} from './catalog-utils'

/** Two-up on desktop only when a section actually has a second brochure to fill the row. */
function campaignGridClass(count: number) {
  return cn('grid grid-cols-1 gap-4', count >= 2 && 'md:grid-cols-2')
}

/**
 * Public Campaigns & Brochures Directory (/campaigns) strictly separating
 * Aktif sekarang (current), Akan datang (upcoming), and Berakhir (ended/withdrawn).
 */
export function CampaignsPage() {
  const { t } = useTranslation()
  const { regionId, activeFixture } = useAppShell()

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

  const allCampaigns = campaignsQuery.data
    ? filterCampaignsByRegion(campaignsQuery.data.items, metaQuery.data, effectiveRegionId)
    : []

  const currentCampaigns = allCampaigns.filter((c) => c.status === 'current')
  const upcomingCampaigns = allCampaigns.filter((c) => c.status === 'upcoming')
  const endedCampaigns = allCampaigns.filter(
    (c) => c.status === 'ended' || c.status === 'withdrawn'
  )
  const asOf = campaignsQuery.data?.meta.asOf ?? null

  const isStaleFixture = activeFixture === 'stale'

  return (
    <div className="space-y-6">
      {/* Phones lead with the brochure cards; the title, subtitle and scope
          stay in the DOM and accessibility tree as the single h1 but are
          visually hidden below sm, restored from sm up (owner review
          2026-12-26, #1163 — same pattern as the Promo tab, with sm:mb-6
          restoring the root space-y-6 gap that not-sr-only's margin reset clears). */}
      <header className="sr-only space-y-1.5 sm:not-sr-only sm:mb-6">
        <h1 className="font-display text-2xl font-bold tracking-tight text-a1-cream sm:text-[2rem]">
          {t('campaigns.title')}
        </h1>
        <p className="text-sm text-a1-cream-2 sm:mb-1.5">{t('campaigns.subtitle')}</p>
        <p className="text-xs font-semibold text-a1-muted">{scopeLabel}</p>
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
        <StatePanel
          state="empty"
          scopeLabel={scopeLabel}
          lastCheckedAt={lastCheckedAt}
          showCampaignsCta={false}
        />
      ) : (
        <div className="space-y-8">
          {currentCampaigns.length > 0 ? (
            <section aria-labelledby="campaigns-current-heading" className="space-y-3">
              <h2
                id="campaigns-current-heading"
                className="font-display text-xl font-bold tracking-[-0.2px] text-a1-cream"
              >
                {t('campaigns.sectionCurrent')}
              </h2>
              <div className={campaignGridClass(currentCampaigns.length)}>
                {currentCampaigns.map((campaign) => (
                  <CampaignCard
                    key={campaign.campaignId}
                    campaign={campaign}
                    asOf={asOf}
                    tone="a1"
                  />
                ))}
              </div>
            </section>
          ) : null}

          {upcomingCampaigns.length > 0 ? (
            <section aria-labelledby="campaigns-upcoming-heading" className="space-y-3">
              <h2
                id="campaigns-upcoming-heading"
                className="font-display text-xl font-bold tracking-[-0.2px] text-a1-cream"
              >
                {t('campaigns.sectionUpcoming')}
              </h2>
              <div className={campaignGridClass(upcomingCampaigns.length)}>
                {upcomingCampaigns.map((campaign) => (
                  <CampaignCard
                    key={campaign.campaignId}
                    campaign={campaign}
                    asOf={asOf}
                    tone="a1"
                  />
                ))}
              </div>
            </section>
          ) : null}

          {endedCampaigns.length > 0 ? (
            <section aria-labelledby="campaigns-ended-heading" className="space-y-3">
              <h2
                id="campaigns-ended-heading"
                className="font-display text-xl font-bold tracking-[-0.2px] text-a1-cream"
              >
                {t('campaigns.sectionEnded')}
              </h2>
              <div className={campaignGridClass(endedCampaigns.length)}>
                {endedCampaigns.map((campaign) => (
                  <CampaignCard
                    key={campaign.campaignId}
                    campaign={campaign}
                    asOf={asOf}
                    tone="a1"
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
