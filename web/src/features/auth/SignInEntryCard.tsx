import { useRouterState } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { Check, LogIn } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { QilaMedallion } from '../../components/QilaDecoration'
import { cn } from '../../lib/cn'
import { setSignedInHint } from './guestSnapshotAdapter'
import { buildAutqSignInUrl } from './returnTo'

export interface SignInEntryCardProps {
  /**
   * Optional explicit relative return_to path+query; defaults to the current
   * full router location (pathname+search, hash stripped by the sanitizer).
   */
  returnTo?: string
  /**
   * Whether to show the default "continue without logging in" link to /promos.
   * Defaults to true for admin light gates; the merged Profile guest card opts
   * out (owner refinement 2026-12-27). Optional household routes no longer
   * render this card — they redirect guests instead (#1319).
   */
  showContinueGuest?: boolean
  /** Optional override for navigation in unit tests without full browser reload. */
  onNavigateSignIn?: (url: string) => void
  /** A1 porcelain surface for wave-4 public surfaces; light stays the admin/editorial default. */
  tone?: 'light' | 'a1'
  className?: string
}

/**
 * Warm Editorial Hangat sign-in entry card bridging RumaQ to AutQ OIDC without
 * making unshipped household module or push-alert promises. Compact form
 * (owner refinement 2026-12-30): the former guest-mode summary section and the
 * subtitle paragraph were removed — the benefit bullets already say what the
 * card states, and the local-device note lives on the privacy page.
 */
export function SignInEntryCard({
  returnTo,
  showContinueGuest = true,
  onNavigateSignIn,
  tone = 'light',
  className,
}: SignInEntryCardProps) {
  const { t } = useTranslation()
  const routerHref = useRouterState({ select: (s) => s.location.href })
  const signInUrl = buildAutqSignInUrl(returnTo ?? routerHref)
  // On the porcelain A1 card the continue-guest link uses the same dark
  // secondary control as the Profile Logout/admin entry (owner refinement
  // 2026-12-27); the light admin card keeps its neutral light outline.
  const continueGuestClass = cn(
    'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl px-4 text-sm font-bold',
    tone === 'a1'
      ? 'a1-secondary-cta text-a1-cream'
      : 'border border-line-control bg-surface text-ink hover:bg-surface-2'
  )

  return (
    <section
      aria-labelledby="auth-signin-heading"
      className={cn(
        'rounded-2xl p-5 sm:p-6',
        tone === 'a1' ? 'a1-panel text-ink' : 'border border-line-2 bg-surface shadow-xs',
        className
      )}
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 space-y-2">
          <h2
            id="auth-signin-heading"
            className="font-display text-xl font-bold leading-snug text-ink"
          >
            {t('auth.signInTitle')}
          </h2>

          <ul className="space-y-1.5 pt-1 text-sm text-ink">
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald" aria-hidden="true" />
              <span>{t('auth.signInBenefit1')}</span>
            </li>
            <li className="flex items-start gap-2">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald" aria-hidden="true" />
              <span>{t('auth.signInBenefit2')}</span>
            </li>
          </ul>
        </div>

        <div className="hidden shrink-0 sm:block">
          <QilaMedallion testId="signin-mascot" />
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <a
          href={signInUrl}
          onClick={(event) => {
            setSignedInHint()
            if (onNavigateSignIn) {
              event.preventDefault()
              onNavigateSignIn(signInUrl)
            }
          }}
          className={cn(
            'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl px-5 text-sm font-bold',
            tone === 'a1'
              ? 'a1-gold-cta text-a1-espresso'
              : 'bg-berry text-white hover:bg-berry-deep'
          )}
        >
          <LogIn className="h-4 w-4" aria-hidden="true" />
          <span>{t('auth.signInCta')}</span>
        </a>

        {showContinueGuest ? (
          <Link to="/promos" className={continueGuestClass}>
            {t('auth.continueGuest')}
          </Link>
        ) : null}
      </div>
    </section>
  )
}
