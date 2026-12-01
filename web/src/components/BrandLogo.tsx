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
