import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { ArrowLeft, ChevronDown, Info, MapPin, ShieldCheck } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppShell } from '../../components/AppShellContext'
import { PriceDisplay } from '../../components/PriceDisplay'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { StatePanel, StatusBanner, classifyApiError } from '../../components/StatePanel'
import type { AppLocale } from '../../i18n'
import { cn } from '../../lib/cn'
import { normalizeDetailTitleName, useDocumentTitle } from '../../lib/page-titles'
import {
  JABODETABEK_AREAS,
  setPasarArea,
  usePasarArea,
  type JabodetabekAreaCode,
} from '../../lib/pasar-area'
import {
  publicMarketBenchmarkDetailQueryOptions,
  type MarketBenchmarkHistoryDays,
} from '../../lib/public-queries'
import { withPreservedQueryParams } from '../../lib/query-params'
import { formatIdr, formatWibDayMonth } from '../../lib/truth-formatters'
import { DetailNotFoundPanel } from '../catalog/DetailNotFoundPanel'
import { getRetryAfterSeconds, isNotFoundError } from '../catalog/catalog-utils'
import { PasarPriceChart } from './PasarPriceChart'
import {
  computeRetailPortions,
  deriveCommodityStatus,
  formatPlainNormalGuide,
  getAreaLabel,
  roundTo100,
} from './pasar-utils'

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const DAY_RANGE_OPTIONS: readonly MarketBenchmarkHistoryDays[] = [7, 30, 90]

export interface PasarDetailPageProps {
  slug: string
  search?: {
    area?: JabodetabekAreaCode
    days?: MarketBenchmarkHistoryDays
  }
}

/**
 * Dedicated Pasar commodity detail page (`/pasar/$slug`) with rounded retail +
 * wholesale pasar induk prices and an interactive 7/30/90-day price history chart.
 */
export function PasarDetailPage({ slug, search = {} }: PasarDetailPageProps) {
  const { i18n, t } = useTranslation()
  const locale: AppLocale = i18n.language === 'en' ? 'en' : 'id'
  const { activeFixture } = useAppShell()
  const navigate = useNavigate()
  const storedArea = usePasarArea()
  const activeArea: JabodetabekAreaCode = search.area ?? storedArea
  const activeDays: MarketBenchmarkHistoryDays = search.days ?? 30
  const hasValidSlug = SLUG_PATTERN.test(slug)

  useEffect(() => {
    if (search.area && search.area !== storedArea) {
      setPasarArea(search.area)
    }
  }, [search.area, storedArea])

  const detailQuery = useQuery({
    ...publicMarketBenchmarkDetailQueryOptions({
      slug,
      area: activeArea,
      days: activeDays,
    }),
    placeholderData: (prev) => (prev && prev.area === activeArea ? prev : undefined),
    staleTime: activeFixture ? 0 : 60_000,
    enabled: hasValidSlug,
    retryOnMount: (query) => !isNotFoundError(query.state.error),
  })

  const rawDisplayName = detailQuery.data?.commodity
    ? locale === 'en'
      ? detailQuery.data.commodity.displayNameEn
      : detailQuery.data.commodity.displayNameId
    : null
  const titleName = normalizeDetailTitleName(rawDisplayName)
  const pageTitle =
    !hasValidSlug || (detailQuery.isError && isNotFoundError(detailQuery.error))
      ? t('pageTitles.pasarNotFound')
      : titleName
        ? t('pageTitles.withName', { name: titleName })
        : t('pageTitles.pasarDetail')
  useDocumentTitle(pageTitle)

  const handleAreaChange = (nextArea: JabodetabekAreaCode) => {
    setPasarArea(nextArea)
    void navigate({
      to: '/pasar/$slug',
      params: { slug },
      search: (prev: Record<string, unknown>) =>
        withPreservedQueryParams(prev, {
          area: nextArea,
          ...(search.days ? { days: search.days } : {}),
        }),
    })
  }

  const handleDaysChange = (nextDays: MarketBenchmarkHistoryDays) => {
    void navigate({
      to: '/pasar/$slug',
      params: { slug },
      search: (prev: Record<string, unknown>) =>
        withPreservedQueryParams(prev, {
          ...(search.area ? { area: search.area } : {}),
          days: nextDays,
        }),
    })
  }

  const notFoundView = (
    <DetailNotFoundPanel
      titleKey="pasar.detail.notFoundTitle"
      bodyKey="pasar.detail.notFoundBody"
      ctaTo="/pasar"
      ctaLabel={t('pasar.detail.browsePasarCta')}
    />
  )

  if (!hasValidSlug) {
    return notFoundView
  }

  if (detailQuery.isPending) {
    return (
      <div className="space-y-4">
        <Link
          to="/pasar"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] text-xs font-bold text-a1-cream-2 hover:text-a1-gold-hi"
        >
          <ArrowLeft className="h-4 w-4 text-gold" aria-hidden="true" />
          <span>{t('pasar.detail.backToPasar')}</span>
        </Link>
        <StatePanel state="loading" skeletonCount={2} />
      </div>
    )
  }

  if (detailQuery.isError) {
    if (isNotFoundError(detailQuery.error)) {
      return notFoundView
    }
    return (
      <div className="space-y-4">
        <Link
          to="/pasar"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] text-xs font-bold text-a1-cream-2 hover:text-a1-gold-hi"
        >
          <ArrowLeft className="h-4 w-4 text-gold" aria-hidden="true" />
          <span>{t('pasar.detail.backToPasar')}</span>
        </Link>
        <StatePanel
          state={classifyApiError(detailQuery.error)}
          retryAfterSeconds={getRetryAfterSeconds(detailQuery.error)}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    )
  }

  const data = detailQuery.data
  if (!data) {
    return null
  }

  const { commodity, history, freshness } = data
  const displayName = locale === 'en' ? commodity.displayNameEn : commodity.displayNameId
  const areaLabel = getAreaLabel(activeArea, locale)
  const status = deriveCommodityStatus(commodity)
  const retail = commodity.retail
  const wholesale = commodity.wholesale
  const roundedRetail = retail ? roundTo100(retail.priceIdr) : null
  const roundedWholesale =
    wholesale && retail && !retail.isFallbackArea ? roundTo100(wholesale.priceIdr) : null
  const portions = computeRetailPortions(commodity)
  const normalGuide = formatPlainNormalGuide(commodity.regulation, commodity.baseUnit, locale)
  const displayDate = retail?.observedDate ?? data.latestObservedDate ?? data.asOfDate

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Link
          to="/pasar"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] text-xs font-bold text-a1-cream-2 transition-colors hover:text-a1-gold-hi"
        >
          <ArrowLeft className="h-4 w-4 text-gold" aria-hidden="true" />
          <span>{t('pasar.detail.backToPasar')}</span>
        </Link>

        <div className="relative inline-flex min-h-[44px] items-center rounded-full border border-a1-gold-line-strong bg-a1-gold-wash-13 pl-3 pr-2 transition-colors hover:bg-a1-gold-wash-22">
          <MapPin className="mr-1.5 h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
          <select
            data-testid="pasar-detail-area-select"
            aria-label={`${t('pasar.areaSelectorLabel')}: ${areaLabel}`}
            value={activeArea}
            onChange={(event) => handleAreaChange(event.target.value as JabodetabekAreaCode)}
            className="min-h-[44px] cursor-pointer appearance-none bg-transparent pr-5 text-xs font-extrabold text-gold-soft focus:outline-none"
          >
            {JABODETABEK_AREAS.map((areaCode) => (
              <option key={areaCode} value={areaCode} className="bg-a1-espresso text-a1-cream">
                {getAreaLabel(areaCode, locale)}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none -ml-4 h-3.5 w-3.5 shrink-0 text-gold-soft/80"
            aria-hidden="true"
          />
        </div>
      </div>

      <section aria-labelledby="pasar-detail-heading" className="a1-panel rounded-2xl p-4 text-ink">
        <div className="flex items-start justify-between gap-2">
          <h1
            id="pasar-detail-heading"
            className="min-w-0 font-display text-xl font-bold leading-snug text-ink"
          >
            {displayName}
          </h1>
          <span
            className={cn(
              'shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold leading-5',
              status.className
            )}
          >
            {t(status.labelKey)}
          </span>
        </div>

        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-ink-2">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-gold-ink" aria-hidden="true" />
          <span>
            {areaLabel} ·{' '}
            {t('pasar.heroProofLine', { date: formatWibDayMonth(displayDate, locale) })}
          </span>
          {retail?.isFallbackArea ? (
            <span className="rounded-full border border-gold-ink/25 bg-gold-soft px-2 py-0.5 text-xs font-bold text-gold-ink">
              {t('pasar.fallbackChip')}
            </span>
          ) : null}
        </p>

        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="rounded-xl border border-line-2 bg-surface/80 px-3 py-2.5">
            <p className="text-xs font-bold text-ink-2">{t('pasar.detail.retailLabel')}</p>
            <div className="mt-1 flex items-baseline gap-1">
              {roundedRetail !== null ? (
                <>
                  <PriceDisplay amount={roundedRetail} size="lg" locale={locale} />
                  <span className="text-xs font-semibold text-ink-2">/ {commodity.baseUnit}</span>
                </>
              ) : (
                <span className="text-sm font-semibold text-ink-3">
                  {t('common.priceUnavailable')}
                </span>
              )}
            </div>
          </div>

          {roundedWholesale !== null ? (
            <div className="rounded-xl border border-line-2 bg-surface/80 px-3 py-2.5">
              <p className="text-xs font-bold text-ink-2">{t('pasar.detail.wholesaleLabel')}</p>
              <div className="mt-1 flex items-baseline gap-1">
                <PriceDisplay
                  amount={roundedWholesale}
                  size="lg"
                  muted
                  locale={locale}
                  className="text-ink"
                />
                <span className="text-xs font-semibold text-ink-2">/ {commodity.baseUnit}</span>
              </div>
            </div>
          ) : null}
        </div>

        {portions ? (
          <p className="tabular-nums mt-2.5 rounded-xl bg-surface-2 px-3 py-2 text-xs font-bold text-ink">
            {t('pasar.retailPortions', {
              quarter: formatIdr(portions.quarterKg, locale),
              half: formatIdr(portions.halfKg, locale),
            })}
          </p>
        ) : null}

        {normalGuide ? (
          <p className="tabular-nums mt-2 text-xs font-semibold text-ink-2">
            {t('pasar.normalGuide', { range: normalGuide })}
          </p>
        ) : null}
      </section>

      {freshness === 'holiday_gap' ? (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-a1-gold-line-mid bg-a1-wash-on-dark px-3.5 py-2.5 text-xs font-semibold text-a1-cream-2"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
          <span>{t('pasar.holidayGapBanner')}</span>
        </div>
      ) : null}

      {freshness === 'stale' ? (
        <StatusBanner status="stale" checkedAt={data.latestObservedDate} />
      ) : null}

      {activeArea !== 'dki-jakarta' && retail?.isFallbackArea ? (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-a1-gold-line-mid bg-a1-wash-on-dark px-3.5 py-1.5 text-xs font-semibold text-a1-cream-2"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
            <span className="min-w-0">{t('pasar.fallbackNotice')}</span>
          </div>
          <Link
            to="/pasar/info"
            className="inline-flex min-h-[44px] shrink-0 items-center font-extrabold text-gold hover:text-a1-gold-hi hover:underline"
          >
            {t('pasar.fallbackLearnMore')}
          </Link>
        </div>
      ) : null}

      <section aria-labelledby="pasar-chart-heading" className="a1-panel rounded-2xl p-4 text-ink">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="pasar-chart-heading" className="font-display text-lg font-bold text-ink">
            {t('pasar.detail.chartHeading')}
          </h2>

          <div
            role="group"
            aria-label={t('pasar.detail.rangeGroupLabel')}
            className="flex items-center gap-1"
          >
            {DAY_RANGE_OPTIONS.map((daysOpt) => {
              const active = activeDays === daysOpt
              return (
                <button
                  key={daysOpt}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleDaysChange(daysOpt)}
                  className={cn(
                    'inline-flex min-h-[44px] items-center rounded-full border px-3 text-xs font-bold transition-colors',
                    active
                      ? 'a1-berry-cta border-transparent text-white'
                      : 'border-line-control bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink'
                  )}
                >
                  {t('pasar.detail.rangeDays', { days: daysOpt })}
                </button>
              )
            })}
          </div>
        </div>

        <PasarPriceChart commodityName={displayName} history={history} locale={locale} />
      </section>

      <div className="pt-1 text-center">
        <Link
          to="/pasar/info"
          className="inline-flex min-h-[44px] items-center justify-center px-2 text-xs font-bold text-gold transition-colors hover:text-a1-gold-hi hover:underline"
        >
          {t('pasar.detail.footerInfoLink')}
        </Link>
      </div>
    </div>
  )
}
