import { ChevronDown, MapPin } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AppLocale } from '../../i18n'
import { JABODETABEK_AREAS, type JabodetabekAreaCode } from '../../lib/pasar-area'
import { getAreaLabel } from './pasar-utils'

export interface PasarAreaSelectProps {
  value: JabodetabekAreaCode
  locale: AppLocale
  onChange: (nextArea: JabodetabekAreaCode) => void
  testId?: string
}

/**
 * Shared Jabodetabek city pill selector used by `/pasar` and `/pasar/$slug` (#1276).
 * Keeps native `<select>` 16px on mobile (`text-base sm:text-xs`) to prevent iOS
 * Safari zoom while surfacing a high-contrast gold focus ring around the pill.
 */
export function PasarAreaSelect({
  value,
  locale,
  onChange,
  testId = 'pasar-area-select',
}: PasarAreaSelectProps) {
  const { t } = useTranslation()
  const areaLabel = getAreaLabel(value, locale)

  return (
    <div className="relative inline-flex min-h-[44px] items-center rounded-full border border-a1-gold-line-strong bg-a1-gold-wash-13 pl-3 pr-2 transition-colors hover:bg-a1-gold-wash-22 focus-within:outline-[2.5px] focus-within:outline-offset-2 focus-within:outline-gold">
      <MapPin className="mr-1.5 h-3.5 w-3.5 shrink-0 text-gold" aria-hidden="true" />
      <select
        data-testid={testId}
        aria-label={`${t('pasar.areaSelectorLabel')}: ${areaLabel}`}
        value={value}
        onChange={(event) => onChange(event.target.value as JabodetabekAreaCode)}
        className="min-h-[44px] cursor-pointer appearance-none bg-transparent pr-5 text-base font-extrabold text-gold-soft focus:outline-none sm:text-xs"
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
  )
}
