import { cn } from '../lib/cn'

export interface QilaDecorationProps {
  size?: number
  className?: string
}

/**
 * Static, decorative Editorial Hangat brand accent SVG for empty states and sign-in entry.
 * Strictly aria-hidden with zero interactive triggers or continuous animation.
 */
export function QilaDecoration({ size = 88, className }: QilaDecorationProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn('shrink-0 select-none', className)}
    >
      <circle cx="48" cy="50" r="40" fill="var(--surface-2)" />
      <path
        d="M27 45C27 33.954 35.954 25 47 25H49C60.046 25 69 33.954 69 45V62C69 68.627 63.627 74 57 74H39C32.373 74 27 68.627 27 62V45Z"
        fill="var(--surface)"
        stroke="var(--dark)"
        strokeWidth="3"
      />
      <path
        d="M21 44L48 21L75 44"
        stroke="var(--berry)"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M48 39L50.8 45.2L57 48L50.8 50.8L48 57L45.2 50.8L39 48L45.2 45.2L48 39Z"
        fill="var(--gold)"
      />
      <circle cx="38" cy="60" r="2.2" fill="var(--dark)" />
      <circle cx="58" cy="60" r="2.2" fill="var(--dark)" />
      <path
        d="M43.5 64.5C45.2 66.2 50.8 66.2 52.5 64.5"
        stroke="var(--berry-deep)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  )
}
