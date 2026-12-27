import { cn } from '../lib/cn'

export interface BrandLogoProps {
  size?: number
  className?: string
  decorative?: boolean
  alt?: string
}

/**
 * Renders the transparent RumaQ v3 house-and-magnifier brand mark without an enclosing box.
 */
export function BrandLogo({
  size = 32,
  className,
  decorative = true,
  alt = 'RumaQ',
}: BrandLogoProps) {
  return (
    <img
      src="/logo-rumaq-v3.svg"
      width={size}
      height={size}
      alt={decorative ? '' : alt}
      aria-hidden={decorative ? true : undefined}
      decoding="async"
      className={cn('inline-block shrink-0 select-none', className)}
    />
  )
}

/**
 * The brand's 4-point savings sparkle (the glyph inside the mark), the A1
 * mockup's `#i-spark`. Lucide's `Sparkle` is fat enough to read as a "+" next
 * to the wordmark; this one keeps the sharp twinkle.
 */
export function BrandSparkle({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <path d="M12 3.2c.6 4.6 3.4 7.4 8 8-4.6.6-7.4 3.4-8 8-.6-4.6-3.4-7.4-8-8 4.6-.6 7.4-3.4 8-8Z" />
    </svg>
  )
}
