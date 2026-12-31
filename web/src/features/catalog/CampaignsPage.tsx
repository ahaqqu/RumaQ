import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { CatalogSegment } from '../../components/CatalogSegment'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import { publicCampaignsQueryOptions, publicMetaQueryOptions } from '../../lib/public-queries'
import { CampaignCard } from './CampaignCard'
import {
  filterCampaignsByRegion,
  getRetryAfterSeconds,
  resolveEffectiveRegionId,
  resolveLastCheckedAt,
  resolveRegionName,
  resolveRetailerShortName,
} from './catalog-utils'

/**
 * Public Campaigns & Brochures Directory (/campaigns) strictly separating
 * Aktif sekarang (current), Akan datang (upcoming), and Berakhir (ended/withdrawn).
 * Every section is a single full-width column at all widths, matching Home's
 * Brosur Aktif list (owner refinement 2026-12-27).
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
  const retailerShortName = resolveRetailerShortName(metaQuery.data)
  const regionLabel = regionName ?? t('nav.allRegions')
  const scopeLabel = retailerShortName
    ? t('truth.scopeLine', {
        store: retailerShortName,
        region: regionLabel,
      })
    : regionLabel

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
    <div className="space-y-4">
      {/* Matches the Promo tab's 8px top inset below the 16px main padding. */}
      <div className="-mt-2">
        <CatalogSegment />
      </div>

      {/* Phones lead with the brochure cards; the title, subtitle and scope
          stay in the DOM and accessibility tree as the single h1 but are
          visually hidden below sm, restored from sm up (owner review
          2026-12-26, #1163 — same pattern as the Promo tab, with sm:mb-6
          keeping the title block separate from the first section once visible). */}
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
            <section aria-labelledby="campaigns-current-heading" className="space-y-2">
              <h2
                id="campaigns-current-heading"
                className="font-display text-xl font-bold tracking-[-0.2px] text-a1-cream"
              >
                {t('campaigns.sectionCurrent')}
              </h2>
              <div className="grid grid-cols-1 gap-2.5">
                {currentCampaigns.map((campaign) => (
                  <CampaignCard key={campaign.campaignId} campaign={campaign} asOf={asOf} />
                ))}
              </div>
            </section>
          ) : null}

          {upcomingCampaigns.length > 0 ? (
            <section aria-labelledby="campaigns-upcoming-heading" className="space-y-2">
              <h2
                id="campaigns-upcoming-heading"
                className="font-display text-xl font-bold tracking-[-0.2px] text-a1-cream"
              >
                {t('campaigns.sectionUpcoming')}
              </h2>
              <div className="grid grid-cols-1 gap-2.5">
                {upcomingCampaigns.map((campaign) => (
                  <CampaignCard key={campaign.campaignId} campaign={campaign} asOf={asOf} />
                ))}
              </div>
            </section>
          ) : null}

          {endedCampaigns.length > 0 ? (
            <section aria-labelledby="campaigns-ended-heading" className="space-y-2">
              <h2
                id="campaigns-ended-heading"
                className="font-display text-xl font-bold tracking-[-0.2px] text-a1-cream"
              >
                {t('campaigns.sectionEnded')}
              </h2>
              <div className="grid grid-cols-1 gap-2.5">
                {endedCampaigns.map((campaign) => (
                  <CampaignCard key={campaign.campaignId} campaign={campaign} asOf={asOf} />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  )
}
