import { useId } from 'react'
import { cn } from '../lib/cn'

/** Shared decorative size for every Qila placement (#1104). */
export const QILA_DECORATION_SIZE = 80

export interface QilaDecorationProps {
  size?: number
  className?: string
}

/**
 * Decorative Qila mascot — the locked Kakatua Monokel brand character from the
 * prototype (prototypes/v3/v1-editorial-hangat.html + UX design system §8) —
 * for the Home summary hero, empty states (StatePanel, Shopping, Watchlist)
 * and the sign-in entry card. Renders the idle pose with the prototype's idle
 * loop (float, blink, crest twitch, sparkle twinkle; see the qila-* keyframes
 * in styles.css, frozen under prefers-reduced-motion) with no interactive
 * triggers and strictly aria-hidden.
 */
export interface QilaMedallionProps {
  className?: string
  testId?: string
}

/**
 * Decorative Qila inside the Home-hero medallion ring (gold outer ring + berry
 * halo + shadow, porcelain disc/head overrides). Shared by every decorative
 * mascot placement so the character reads consistently across empty states,
 * sign-in entry and the Home hero.
 */
export function QilaMedallion({ className, testId }: QilaMedallionProps) {
  return (
    <div
      data-testid={testId}
      aria-hidden="true"
      className={cn(
        'pointer-events-none relative z-[1] h-20 w-20 shrink-0 select-none rounded-full shadow-[var(--a1-shadow-medallion)] [--bg:var(--a1-qila-head)] [--surface-2:var(--a1-qila-disc)]',
        className
      )}
    >
      <QilaDecoration />
    </div>
  )
}

export function QilaDecoration({ size = QILA_DECORATION_SIZE, className }: QilaDecorationProps) {
  // url(#id) rejects useId()'s raw punctuation, so keep [A-Za-z0-9_-] only.
  const gradientBase = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const goldGradientId = `${gradientBase}qila-gold`
  const berryGradientId = `${gradientBase}qila-berry`

  return (
    <svg
      data-testid="qila-decoration"
      width={size}
      height={size}
      viewBox="0 0 96 96"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn('shrink-0 select-none', className)}
    >
      {/* Gradient stops are locked 1:1 artwork values from the prototype — they
          intentionally differ from tokens.css (--gold/--berry-*) and must stay
          hex so a token retune cannot silently alter the locked mascot. */}
      <defs>
        <linearGradient id={goldGradientId} x1="0.2" y1="0.1" x2="0.8" y2="0.95">
          <stop offset="0%" stopColor="#FFD464" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
        <linearGradient id={berryGradientId} x1="0.1" y1="0" x2="0.9" y2="1">
          <stop offset="0%" stopColor="#E01B68" />
          <stop offset="100%" stopColor="#A80A47" />
        </linearGradient>
      </defs>

      <g className="qila-mascot-body">
        <circle cx="48" cy="50" r="40" fill="var(--surface-2)" />

        <g className="qila-mascot-ear">
          {/* Three-feather gold crest */}
          <path d="M44 33 Q33 12 22 17 Q32 23 36 35 Z" fill="var(--gold)" />
          <path d="M49 31 Q46 7 35 10 Q42 19 42 33 Z" fill={`url(#${goldGradientId})`} />
          <path d="M55 32 Q58 11 49 12 Q52 21 49 33 Z" fill="var(--gold)" />
        </g>

        {/* Porcelain head with gold cheek hints */}
        <ellipse cx="48" cy="56" rx="25" ry="26" fill="var(--bg)" />
        <ellipse cx="30" cy="58" rx="4.2" ry="2.4" fill="var(--gold)" opacity="0.32" />
        <ellipse cx="66" cy="58" rx="4.2" ry="2.4" fill="var(--gold)" opacity="0.32" />

        <g className="qila-mascot-eyes">
          {/* Idle eyes with glints */}
          <circle cx="36.5" cy="49.5" r="4.8" fill="var(--dark)" />
          <circle cx="59.5" cy="49.5" r="4.8" fill="var(--dark)" />
          <circle cx="38" cy="47.8" r="1.6" fill="var(--bg)" />
          <circle cx="61" cy="47.8" r="1.6" fill="var(--bg)" />
        </g>

        {/* Curved beak + smile */}
        <path d="M42.5 58 Q48 54.5 53.5 58 Q53 68 48 70.5 Q43 68 42.5 58 Z" fill="var(--dark)" />
        <path
          d="M44.5 62.5 Q48 64.5 51.5 62"
          fill="none"
          stroke="var(--bg)"
          strokeWidth="1.6"
          strokeLinecap="round"
          opacity="0.55"
        />

        {/* Signature berry Q-monocle, handle and chain */}
        <circle
          cx="59.5"
          cy="49.5"
          r="11.5"
          fill="none"
          stroke={`url(#${berryGradientId})`}
          strokeWidth="3.8"
        />
        <path
          d="M68 58 L74.5 64.5"
          stroke={`url(#${berryGradientId})`}
          strokeWidth="4"
          strokeLinecap="round"
        />
        <path
          d="M73 63 Q76.5 70 72 77"
          fill="none"
          stroke="var(--berry)"
          strokeWidth="2"
          strokeLinecap="round"
          opacity="0.85"
        />

        {/* Golden sparkle glint */}
        <path
          className="qila-mascot-spark"
          d="M74 29 Q75.2 33 79 34.2 Q75.2 35.4 74 39.2 Q72.8 35.4 69 34.2 Q72.8 33 74 29 Z"
          fill="var(--gold)"
        />
      </g>
    </svg>
  )
}
