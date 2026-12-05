import { cn } from '../lib/cn'
import { retailerAccent } from '../lib/retailer-accent'

export interface StoreBadgeProps {
  retailerSlug?: string | null
  retailerName?: string | null
  label: string
  className?: string
}

/** Retailer-tinted label (dot + tint) so supermarkets are distinguishable at a glance. */
export function StoreBadge({ retailerSlug, retailerName, label, className }: StoreBadgeProps) {
  const accent = retailerAccent(retailerSlug, retailerName ?? label)
  return (
    <span
      className={cn(
        'inline-flex min-w-0 items-center gap-1.5 rounded-[11px] px-2 py-1 text-[10.5px] font-extrabold',
        className
      )}
      style={{ color: accent, backgroundColor: `${accent}14` }}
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
