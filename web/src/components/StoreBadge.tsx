import { cn } from '../lib/cn'
import { retailerAccent } from '../lib/retailer-accent'

export interface StoreBadgeProps {
  retailerSlug?: string | null
  retailerName?: string | null
  label: string
  className?: string
  /** `a1` renders the cream-on-espresso pill with a gold hairline (#1161). */
  tone?: 'default' | 'a1'
}

/** Retailer-tinted label (dot + tint) so supermarkets are distinguishable at a glance. */
export function StoreBadge({
  retailerSlug,
  retailerName,
  label,
  className,
  tone = 'default',
}: StoreBadgeProps) {
  const accent = retailerAccent(retailerSlug, retailerName ?? label)
  const isA1 = tone === 'a1'
  return (
    <span
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 px-2 py-1 text-xs',
        isA1
          ? 'rounded-full border border-a1-gold-line-soft bg-white/[0.06] font-bold text-a1-cream'
          : 'rounded-[11px] font-extrabold',
        className
      )}
      style={isA1 ? undefined : { color: accent, backgroundColor: `${accent}14` }}
    >
      <span
        aria-hidden="true"
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: accent }}
      />
      <span className="truncate">{label}</span>
    </span>
  )
}
