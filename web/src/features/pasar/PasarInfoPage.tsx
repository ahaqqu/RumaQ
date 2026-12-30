import { useState } from 'react'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { ArrowLeft, Database, Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../lib/cn'
import { getStatusBadgeDefinition, type CommodityStatusKind } from './pasar-utils'

type ExamplePartKey = 'retail' | 'wholesale' | 'portions' | 'normal' | 'status'

const EXAMPLE_PARTS: readonly { key: ExamplePartKey; num: number }[] = [
  { key: 'retail', num: 1 },
  { key: 'wholesale', num: 2 },
  { key: 'portions', num: 3 },
  { key: 'normal', num: 4 },
  { key: 'status', num: 5 },
]

const LEGEND_STATUS_ORDER: readonly CommodityStatusKind[] = [
  'down',
  'steady',
  'up',
  'pricey_easing',
  'pricey',
]

function PartNumberDot({ num, active }: { num: number; active: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-extrabold leading-none transition-colors',
        active ? 'bg-berry-deep text-white' : 'bg-surface-2 text-ink-2'
      )}
    >
      {num}
    </span>
  )
}

/**
 * Dedicated interactive explanation & official attribution page (/pasar/info),
 * mirroring `CreditsPage.tsx` layout in the A1 porcelain-on-espresso theme.
 */
export function PasarInfoPage() {
  const { t } = useTranslation()
  const [selectedPart, setSelectedPart] = useState<ExamplePartKey>('retail')

  const activePartMeta =
    EXAMPLE_PARTS.find((part) => part.key === selectedPart) ?? EXAMPLE_PARTS[0]!
  const priceyEasingBadge = getStatusBadgeDefinition('pricey_easing')

  const highlightRing = (active: boolean) =>
    active ? 'ring-2 ring-berry-deep bg-berry-softer text-ink' : 'hover:bg-surface-2/80 text-ink'

  return (
    <article className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link
          to="/pasar"
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[12px] text-xs font-bold text-a1-cream-2 transition-colors hover:text-a1-gold-hi"
        >
          <ArrowLeft className="h-4 w-4 text-gold" aria-hidden="true" />
          <span>{t('pasar.info.backToPasar')}</span>
        </Link>
      </div>

      <header className="space-y-2">
        <div className="inline-flex items-center gap-2 rounded-full border border-a1-gold-line-mid bg-a1-wash-on-dark px-3 py-1 text-xs font-bold text-a1-cream">
          <Info className="h-4 w-4 text-gold" aria-hidden="true" />
          <span>{t('pasar.info.badge')}</span>
        </div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-a1-cream sm:text-[2rem]">
          {t('pasar.info.title')}
        </h1>
        <p className="text-sm text-a1-muted">{t('pasar.info.subtitle')}</p>
      </header>

      <div className="space-y-4">
        {/* Section 1: Interactive Annotated Example Card */}
        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">
            {t('pasar.info.exampleHeading')}
          </h2>
          <p className="mt-1.5 text-sm text-ink-2">{t('pasar.info.examplePrompt')}</p>

          {/* Simulated PasarCommodityCard matching the real UI */}
          <div
            data-testid="pasar-info-example-card"
            className="mt-3.5 rounded-2xl border border-a1-gold-line-strong bg-surface p-3.5 shadow-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 pt-2 font-display text-[15px] font-bold leading-snug text-ink">
                {t('pasar.info.exampleSampleName')}
              </span>
              <button
                type="button"
                data-testid="pasar-info-card-part-status"
                aria-pressed={selectedPart === 'status'}
                onClick={() => setSelectedPart('status')}
                className={cn(
                  'inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-2 transition-all',
                  highlightRing(selectedPart === 'status')
                )}
              >
                <PartNumberDot num={5} active={selectedPart === 'status'} />
                <span
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-xs font-bold leading-5',
                    priceyEasingBadge.className
                  )}
                >
                  {t('pasar.info.exampleStatus')}
                </span>
              </button>
            </div>

            <div className="mt-1 flex flex-col items-start gap-1">
              <button
                type="button"
                data-testid="pasar-info-card-part-retail"
                aria-pressed={selectedPart === 'retail'}
                onClick={() => setSelectedPart('retail')}
                className={cn(
                  'inline-flex min-h-[44px] items-center gap-2 rounded-xl px-2 py-1 text-left transition-all',
                  highlightRing(selectedPart === 'retail')
                )}
              >
                <PartNumberDot num={1} active={selectedPart === 'retail'} />
                <span className="tabular-nums flex items-baseline gap-1">
                  <span className="text-xl font-extrabold leading-none text-berry-deep">
                    {t('pasar.info.exampleRetailPrice')}
                  </span>
                  <span className="text-xs font-semibold text-ink-2">
                    {t('pasar.info.exampleRetailUnit')}
                  </span>
                </span>
              </button>

              <button
                type="button"
                data-testid="pasar-info-card-part-wholesale"
                aria-pressed={selectedPart === 'wholesale'}
                onClick={() => setSelectedPart('wholesale')}
                className={cn(
                  'inline-flex min-h-[44px] items-center gap-2 rounded-xl px-2 py-1 text-left transition-all',
                  highlightRing(selectedPart === 'wholesale')
                )}
              >
                <PartNumberDot num={2} active={selectedPart === 'wholesale'} />
                <span className="tabular-nums text-xs font-semibold text-ink-2">
                  {t('pasar.info.exampleWholesale')}
                </span>
              </button>
            </div>

            <div className="mt-2.5 space-y-1.5 border-t border-line-2 pt-2.5">
              <button
                type="button"
                data-testid="pasar-info-card-part-portions"
                aria-pressed={selectedPart === 'portions'}
                onClick={() => setSelectedPart('portions')}
                className={cn(
                  'flex min-h-[44px] w-full items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-left transition-all',
                  selectedPart === 'portions'
                    ? 'ring-2 ring-berry-deep bg-berry-softer text-ink'
                    : 'text-ink hover:bg-line'
                )}
              >
                <PartNumberDot num={3} active={selectedPart === 'portions'} />
                <span className="tabular-nums text-xs font-bold text-ink">
                  {t('pasar.info.examplePortions')}
                </span>
              </button>

              <button
                type="button"
                data-testid="pasar-info-card-part-normal"
                aria-pressed={selectedPart === 'normal'}
                onClick={() => setSelectedPart('normal')}
                className={cn(
                  'flex min-h-[44px] w-full items-center gap-2 rounded-xl px-2 py-1 text-left transition-all',
                  highlightRing(selectedPart === 'normal')
                )}
              >
                <PartNumberDot num={4} active={selectedPart === 'normal'} />
                <span className="tabular-nums text-xs font-semibold text-ink-2">
                  {t('pasar.info.exampleNormal')}
                </span>
              </button>
            </div>
          </div>

          {/* Numbered pill selector row */}
          <div
            role="group"
            aria-label={t('pasar.info.exampleGroupLabel')}
            className="mt-3 flex flex-wrap gap-1.5"
          >
            {EXAMPLE_PARTS.map(({ key }) => {
              const active = selectedPart === key
              return (
                <button
                  key={key}
                  type="button"
                  data-testid={`pasar-info-pill-${key}`}
                  aria-pressed={active}
                  onClick={() => setSelectedPart(key)}
                  className={cn(
                    'inline-flex min-h-[44px] items-center rounded-full border px-3 text-xs font-bold transition-colors',
                    active
                      ? 'a1-berry-cta border-transparent text-white'
                      : 'border-line-control bg-surface text-ink-2 hover:bg-surface-2 hover:text-ink'
                  )}
                >
                  {t(`pasar.info.parts.${key}.pill`)}
                </button>
              )
            })}
          </div>

          {/* Live interactive explanation callout */}
          <div
            aria-live="polite"
            aria-atomic="true"
            data-testid="pasar-info-callout"
            className="mt-3 space-y-2.5 rounded-xl border border-berry/25 bg-berry-softer p-3.5 text-ink"
          >
            <div className="flex items-center gap-2">
              <PartNumberDot num={activePartMeta.num} active />
              <h3 className="font-display text-sm font-bold text-ink">
                {t(`pasar.info.parts.${selectedPart}.title`)}
              </h3>
            </div>

            <div className="space-y-1">
              <p className="text-xs font-extrabold uppercase tracking-wide text-berry-deep">
                {t('pasar.info.calloutMeaningLabel')}
              </p>
              <p className="text-sm text-ink">{t(`pasar.info.parts.${selectedPart}.meaning`)}</p>
            </div>

            <div className="rounded-lg border border-line-2 bg-surface px-3 py-2">
              <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-gold-ink">
                <Database className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('pasar.info.calloutSourceLabel')}</span>
              </p>
              <p className="mt-0.5 text-xs font-semibold text-ink-2">
                {t(`pasar.info.parts.${selectedPart}.source`)}
              </p>
            </div>
          </div>
        </section>

        {/* Section 2: 5 Color Status Legend */}
        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">
            {t('pasar.info.statusHeading')}
          </h2>
          <p className="mt-2 text-sm text-ink-2">{t('pasar.info.statusIntro')}</p>
          <ul className="mt-3 space-y-2.5">
            {LEGEND_STATUS_ORDER.map((kind) => {
              const badge = getStatusBadgeDefinition(kind)
              return (
                <li
                  key={kind}
                  className="flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-3"
                >
                  <span
                    className={cn(
                      'inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold leading-5',
                      badge.className
                    )}
                  >
                    {t(badge.labelKey)}
                  </span>
                  <span className="text-sm text-ink-2">{t(`pasar.info.statusDesc.${kind}`)}</span>
                </li>
              )
            })}
          </ul>
          <p className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-xs font-semibold text-ink-2">
            {t('pasar.info.statusDesc.unavailable')}
          </p>
        </section>

        {/* Section 3: Acuan DKI Jakarta */}
        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">
            {t('pasar.info.fallbackHeading')}
          </h2>
          <p className="mt-2 text-sm text-ink-2">{t('pasar.info.fallbackBody')}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-xs font-semibold text-ink-2">
            <span>{t('pasar.info.fallbackExampleLabel')}</span>
            <span className="rounded-full border border-gold-ink/25 bg-gold-soft px-2 py-0.5 text-xs font-bold text-gold-ink">
              {t('pasar.fallbackChip')}
            </span>
          </div>
        </section>

        {/* Section 4: Structured Data Source List */}
        <section className="a1-panel rounded-2xl p-5 text-ink">
          <h2 className="font-display text-lg font-bold text-ink">
            {t('pasar.info.sourcesHeading')}
          </h2>
          <ul className="mt-3 space-y-2.5">
            <li className="rounded-xl border border-line-2 bg-surface/80 p-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                <h3 className="text-sm font-extrabold text-ink">
                  {t('pasar.info.sourcesList.pihpsTitle')}
                </h3>
                <span className="text-xs font-semibold text-berry-deep">
                  {t('pasar.info.sourcesList.pihpsUrl')}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-2">
                <span className="font-bold text-ink">{t('pasar.info.sourcesDataLabel')}</span>{' '}
                {t('pasar.info.sourcesList.pihpsData')}
              </p>
            </li>

            <li className="rounded-xl border border-line-2 bg-surface/80 p-3.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                <h3 className="text-sm font-extrabold text-ink">
                  {t('pasar.info.sourcesList.ipjTitle')}
                </h3>
                <span className="text-xs font-semibold text-berry-deep">
                  {t('pasar.info.sourcesList.ipjUrl')}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-ink-2">
                <span className="font-bold text-ink">{t('pasar.info.sourcesDataLabel')}</span>{' '}
                {t('pasar.info.sourcesList.ipjData')}
              </p>
            </li>

            <li className="rounded-xl border border-line-2 bg-surface/80 p-3.5">
              <h3 className="text-sm font-extrabold text-ink">
                {t('pasar.info.sourcesList.govTitle')}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-2">
                <span className="font-bold text-ink">{t('pasar.info.sourcesDataLabel')}</span>{' '}
                {t('pasar.info.sourcesList.govData')}
              </p>
            </li>

            <li className="rounded-xl border border-line-2 bg-surface/80 p-3.5">
              <h3 className="text-sm font-extrabold text-ink">
                {t('pasar.info.sourcesList.rumaqTitle')}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-2">
                <span className="font-bold text-ink">{t('pasar.info.sourcesDataLabel')}</span>{' '}
                {t('pasar.info.sourcesList.rumaqData')}
              </p>
            </li>
          </ul>

          <p className="mt-3.5 text-xs leading-relaxed text-ink-2">
            {t('pasar.info.sourcesSchedule')}
          </p>

          <div className="mt-4">
            <Link
              to="/pasar"
              className="a1-gold-cta inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs font-bold text-a1-espresso"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('pasar.info.backButton')}</span>
            </Link>
          </div>
        </section>
      </div>
    </article>
  )
}
