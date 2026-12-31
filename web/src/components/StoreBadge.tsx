import { cn } from '../lib/cn'
import { retailerAccent } from '../lib/retailer-accent'
import { retailerShortName } from '../lib/retailer-short-name'

export interface StoreBadgeProps {
  retailerSlug?: string | null
  retailerName?: string | null
  label: string
  className?: string
  /**
   * `a1` renders a light gold-hairline pill readable on porcelain cards (#1161);
   * `overlay` keeps the retailer accent on an opaque porcelain backing so it
   * stays readable over product media.
   */
  tone?: 'default' | 'a1' | 'overlay'
}

/**
 * Retailer-tinted label (dot + tint) so supermarkets are distinguishable at a
 * glance. Every caller gets the same one-line, at-most-10-character retailer
 * short name here, so no page renders a long store name inside a chip.
 */
export function StoreBadge({
  retailerSlug,
  retailerName,
  label,
  className,
  tone = 'default',
}: StoreBadgeProps) {
  const accent = retailerAccent(retailerSlug, retailerName ?? label)
  const chipLabel = retailerShortName({ retailerSlug, label })
  const isA1 = tone === 'a1'
  const isOverlay = tone === 'overlay'
  return (
    <span
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 px-2 py-1 text-xs',
        isA1
          ? 'rounded-full border border-a1-gold-line-mid bg-surface-2 font-bold text-ink-2'
          : isOverlay
            ? 'rounded-full border border-a1-gold-line-mid font-bold'
            : 'rounded-[11px] font-extrabold',
        className
      )}
      style={
        isA1
          ? undefined
          : isOverlay
            ? { color: accent, backgroundColor: 'rgba(255, 252, 247, 0.94)' }
            : { color: accent, backgroundColor: `${accent}14` }
      }
    >
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: accent }}
      />
      <span className="min-w-0 whitespace-nowrap">{chipLabel}</span>
    </span>
  )
}
