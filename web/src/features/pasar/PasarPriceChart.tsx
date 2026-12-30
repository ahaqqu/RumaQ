import { useId, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { PublicMarketBenchmarkHistoryPointDto } from '../../fixtures'
import type { AppLocale } from '../../i18n'
import { formatIdr, formatWibDayMonth } from '../../lib/truth-formatters'
import { formatCompactIdrTick, roundTo100 } from './pasar-utils'

export interface PasarPriceChartProps {
  commodityName: string
  history: readonly PublicMarketBenchmarkHistoryPointDto[]
  locale: AppLocale
}

const SVG_WIDTH = 360
const SVG_HEIGHT = 186
const PAD_LEFT = 52
const PAD_RIGHT = 12
const PAD_TOP = 14
const PAD_BOTTOM = 26
const PLOT_WIDTH = SVG_WIDTH - PAD_LEFT - PAD_RIGHT
const PLOT_HEIGHT = SVG_HEIGHT - PAD_TOP - PAD_BOTTOM

function computeNiceBounds(values: readonly number[]): {
  min: number
  max: number
  ticks: number[]
} {
  const rawMin = Math.min(...values)
  const rawMax = Math.max(...values)
  const span = Math.max(2_000, rawMax - rawMin)
  const pad = Math.max(500, Math.round((span * 0.14) / 500) * 500)
  const min = Math.max(0, Math.floor((rawMin - pad) / 1000) * 1000)
  const max = Math.ceil((rawMax + pad) / 1000) * 1000
  const range = Math.max(1000, max - min)
  const step = range / 3
  return {
    min,
    max,
    ticks: [min, Math.round(min + step), Math.round(min + step * 2), max],
  }
}

/**
 * Zero-dependency responsive accessible SVG price history chart (#1276).
 * Plots rounded-100 daily `Rata-rata pasar` (solid berry line + soft fill)
 * and `Pasar induk` (dashed warm amber line) with interactive date selection.
 */
export function PasarPriceChart({ commodityName, history, locale }: PasarPriceChartProps) {
  const { t } = useTranslation()
  const gradientId = useId()
  const readoutId = useId()
  const [selectedDate, setSelectedDate] = useState<string | null>(null)

  if (history.length < 2) {
    return (
      <div
        data-testid="pasar-chart-empty"
        className="rounded-xl border border-line-2 bg-surface-2 px-4 py-6 text-center text-xs font-semibold text-ink-2"
      >
        {t('pasar.detail.collectingHistory')}
      </div>
    )
  }

  const normalized = history.map((point) => ({
    observedDate: point.observedDate,
    retail: point.retailPriceIdr !== null ? roundTo100(point.retailPriceIdr) : null,
    wholesale: point.wholesalePriceIdr !== null ? roundTo100(point.wholesalePriceIdr) : null,
    isFallbackArea: point.isFallbackArea,
  }))

  const allValues: number[] = []
  const retailValues: number[] = []
  for (const pt of normalized) {
    if (pt.retail !== null) {
      allValues.push(pt.retail)
      retailValues.push(pt.retail)
    }
    if (pt.wholesale !== null) {
      allValues.push(pt.wholesale)
    }
  }

  if (allValues.length === 0) {
    return (
      <div
        data-testid="pasar-chart-empty"
        className="rounded-xl border border-line-2 bg-surface-2 px-4 py-6 text-center text-xs font-semibold text-ink-2"
      >
        {t('pasar.detail.collectingHistory')}
      </div>
    )
  }

  const matchedIdx =
    selectedDate !== null ? normalized.findIndex((pt) => pt.observedDate === selectedDate) : -1
  const activeIdx = matchedIdx >= 0 ? matchedIdx : normalized.length - 1
  const activePoint = normalized[activeIdx]!

  const { min, max, ticks } = computeNiceBounds(allValues)
  const ySpan = Math.max(100, max - min)

  const xFor = (idx: number) =>
    normalized.length === 1
      ? PAD_LEFT + PLOT_WIDTH / 2
      : PAD_LEFT + (idx / (normalized.length - 1)) * PLOT_WIDTH

  const yFor = (val: number) => PAD_TOP + ((max - val) / ySpan) * PLOT_HEIGHT

  const retailPts = normalized
    .map((pt, idx) => (pt.retail !== null ? { x: xFor(idx), y: yFor(pt.retail), idx } : null))
    .filter((pt): pt is { x: number; y: number; idx: number } => pt !== null)

  const wholesalePts = normalized
    .map((pt, idx) => (pt.wholesale !== null ? { x: xFor(idx), y: yFor(pt.wholesale), idx } : null))
    .filter((pt): pt is { x: number; y: number; idx: number } => pt !== null)

  const toPolyline = (pts: readonly { x: number; y: number }[]) =>
    pts.map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ')

  const retailLine = toPolyline(retailPts)
  const wholesaleLine = toPolyline(wholesalePts)
  const retailArea =
    retailPts.length >= 2
      ? `M ${retailPts[0]!.x.toFixed(1)},${(PAD_TOP + PLOT_HEIGHT).toFixed(1)} ` +
        retailPts.map((pt) => `L ${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ') +
        ` L ${retailPts[retailPts.length - 1]!.x.toFixed(1)},${(PAD_TOP + PLOT_HEIGHT).toFixed(1)} Z`
      : null

  const hasRetail = retailPts.length > 0
  const hasWholesale = wholesalePts.length >= 2

  const statSource = retailValues.length > 0 ? retailValues : allValues
  const minPeriodPrice = Math.min(...statSource)
  const maxPeriodPrice = Math.max(...statSource)

  const xLabelIndices =
    normalized.length >= 3
      ? [0, Math.floor((normalized.length - 1) / 2), normalized.length - 1]
      : [0, normalized.length - 1]

  const selectIndex = (targetIdx: number) => {
    const pt = normalized[targetIdx]
    if (pt) {
      setSelectedDate(pt.observedDate)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      selectIndex(Math.max(0, activeIdx - 1))
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      selectIndex(Math.min(normalized.length - 1, activeIdx + 1))
    } else if (event.key === 'Home') {
      event.preventDefault()
      selectIndex(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      selectIndex(normalized.length - 1)
    }
  }

  const activeX = xFor(activeIdx)

  return (
    <div data-testid="pasar-price-chart" className="space-y-2.5">
      <div
        id={readoutId}
        aria-live="polite"
        aria-atomic="true"
        data-testid="pasar-chart-readout"
        className="tabular-nums flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl bg-surface-2 px-3 py-2 text-xs font-bold text-ink"
      >
        <span className="text-ink-2">{formatWibDayMonth(activePoint.observedDate, locale)}</span>
        {activePoint.retail !== null ? (
          <span className="text-berry-deep">
            {t('pasar.detail.readoutRetail')} Rp {formatIdr(activePoint.retail, locale)}
          </span>
        ) : null}
        {activePoint.wholesale !== null ? (
          <span className="text-gold-ink">
            · {t('pasar.detail.readoutWholesale')} Rp {formatIdr(activePoint.wholesale, locale)}
          </span>
        ) : null}
        {activePoint.isFallbackArea ? (
          <span className="rounded-full border border-gold-ink/25 bg-gold-soft px-2 py-0.5 text-xs font-bold text-gold-ink">
            {t('pasar.fallbackChip')}
          </span>
        ) : null}
      </div>

      <div
        role="group"
        tabIndex={0}
        aria-label={t('pasar.detail.chartAria', { name: commodityName })}
        aria-describedby={readoutId}
        onKeyDown={handleKeyDown}
        className="rounded-xl focus-visible:outline-2 focus-visible:outline-berry"
      >
        <svg
          viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
          className="block h-auto w-full select-none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#980942" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#980942" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {ticks.map((tick) => {
            const y = yFor(tick)
            return (
              <g key={tick}>
                <line
                  x1={PAD_LEFT}
                  y1={y}
                  x2={SVG_WIDTH - PAD_RIGHT}
                  y2={y}
                  stroke="#dfd3c3"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <text
                  x={PAD_LEFT - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="#62564d"
                  fontSize="10"
                  fontWeight="600"
                >
                  {formatCompactIdrTick(tick, locale)}
                </text>
              </g>
            )
          })}

          {retailArea ? <path d={retailArea} fill={`url(#${gradientId})`} /> : null}

          {hasWholesale ? (
            <polyline
              fill="none"
              stroke="#b45309"
              strokeWidth="2"
              strokeDasharray="5 4"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={wholesaleLine}
            />
          ) : null}

          {retailPts.length >= 2 ? (
            <polyline
              fill="none"
              stroke="#980942"
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={retailLine}
            />
          ) : null}

          {wholesalePts.length === 1 ? (
            <circle
              cx={wholesalePts[0]!.x}
              cy={wholesalePts[0]!.y}
              r="3.5"
              fill="#b45309"
              stroke="#fffcf7"
              strokeWidth="1.5"
            />
          ) : null}

          {retailPts.length === 1 ? (
            <circle
              cx={retailPts[0]!.x}
              cy={retailPts[0]!.y}
              r="3.5"
              fill="#980942"
              stroke="#fffcf7"
              strokeWidth="1.5"
            />
          ) : null}

          <line
            x1={activeX}
            y1={PAD_TOP}
            x2={activeX}
            y2={PAD_TOP + PLOT_HEIGHT}
            stroke="#73665c"
            strokeWidth="1"
            strokeDasharray="2 2"
          />

          {activePoint.wholesale !== null ? (
            <circle
              cx={activeX}
              cy={yFor(activePoint.wholesale)}
              r="4"
              fill="#b45309"
              stroke="#fffcf7"
              strokeWidth="1.5"
            />
          ) : null}

          {activePoint.retail !== null ? (
            <circle
              cx={activeX}
              cy={yFor(activePoint.retail)}
              r="4.5"
              fill="#980942"
              stroke="#fffcf7"
              strokeWidth="1.5"
            />
          ) : null}

          {xLabelIndices.map((idx, posIdx) => {
            const anchor =
              posIdx === 0 ? 'start' : posIdx === xLabelIndices.length - 1 ? 'end' : 'middle'
            return (
              <text
                key={idx}
                x={xFor(idx)}
                y={SVG_HEIGHT - 6}
                textAnchor={anchor}
                fill="#62564d"
                fontSize="10"
                fontWeight="600"
              >
                {formatWibDayMonth(normalized[idx]!.observedDate, locale)}
              </text>
            )
          })}

          {normalized.map((pt, idx) => {
            const left = idx === 0 ? PAD_LEFT : (xFor(idx - 1) + xFor(idx)) / 2
            const right =
              idx === normalized.length - 1
                ? PAD_LEFT + PLOT_WIDTH
                : (xFor(idx) + xFor(idx + 1)) / 2
            const width = Math.max(1, right - left)
            return (
              <rect
                key={pt.observedDate}
                data-testid={`pasar-chart-hit-${pt.observedDate}`}
                x={left}
                y={PAD_TOP}
                width={width}
                height={PLOT_HEIGHT}
                fill="transparent"
                className="cursor-pointer"
                onClick={() => setSelectedDate(pt.observedDate)}
                onMouseEnter={() => setSelectedDate(pt.observedDate)}
              />
            )
          })}
        </svg>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-2 pt-2 text-xs font-semibold text-ink-2">
        <div className="flex flex-wrap items-center gap-3">
          {hasRetail ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded-full bg-berry-deep" aria-hidden="true" />
              <span>{t('pasar.detail.legendRetail')}</span>
            </span>
          ) : null}
          {hasWholesale || wholesalePts.length === 1 ? (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="h-0.5 w-4 border-t-2 border-dashed border-[#b45309]"
                aria-hidden="true"
              />
              <span>{t('pasar.detail.legendWholesale')}</span>
            </span>
          ) : null}
        </div>

        <div className="tabular-nums flex flex-wrap items-center gap-3 text-ink">
          <span>
            <span className="text-ink-2">{t('pasar.detail.minLabel')}</span> Rp{' '}
            {formatIdr(minPeriodPrice, locale)}
          </span>
          <span>
            <span className="text-ink-2">{t('pasar.detail.maxLabel')}</span> Rp{' '}
            {formatIdr(maxPeriodPrice, locale)}
          </span>
        </div>
      </div>
    </div>
  )
}
