import { useRouterState } from '@tanstack/react-router'
import { SearchPreservingLink as Link } from '../../components/SearchPreservingLink'
import { Check, HardDrive, LogIn } from 'lucide-react'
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
   * Defaults to true for /household and admin light gates; the merged Profile
   * guest card opts out (owner refinement 2026-12-27).
   */
  showContinueGuest?: boolean
  /** Optional override for navigation in unit tests without full browser reload. */
  onNavigateSignIn?: (url: string) => void
  /** A1 porcelain surface for wave-4 public surfaces; light stays the admin/editorial default. */
  tone?: 'light' | 'a1'
  /**
   * Optional merged guest-mode summary rendered above the sign-in block in the
   * same porcelain card (Profile, owner refinement 2026-12-27).
   */
  guestModeSummary?: {
    title: string
    body: string
  }
  className?: string
}

/**
 * Warm Editorial Hangat sign-in entry card bridging RumaQ to AutQ OIDC without
 * making unshipped household module or push-alert promises.
 */
export function SignInEntryCard({
  returnTo,
  showContinueGuest = true,
  onNavigateSignIn,
  tone = 'light',
  className,
  guestModeSummary,
}: SignInEntryCardProps) {
  const { t } = useTranslation()
  const routerHref = useRouterState({ select: (s) => s.location.href })
  const signInUrl = buildAutqSignInUrl(returnTo ?? routerHref)
  const SignInHeading = guestModeSummary ? 'h3' : 'h2'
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
      aria-labelledby={
        guestModeSummary ? 'profile-guest-heading auth-signin-heading' : 'auth-signin-heading'
      }
      className={cn(
        'rounded-2xl p-5 sm:p-6',
        tone === 'a1' ? 'a1-panel text-ink' : 'border border-line-2 bg-surface shadow-xs',
        className
      )}
    >
      {guestModeSummary ? (
        <div className="flex items-start gap-3">
          <HardDrive className="mt-0.5 h-5 w-5 shrink-0 text-berry-deep" aria-hidden="true" />
          <div className="space-y-1">
            <h2 id="profile-guest-heading" className="font-display text-lg font-bold text-ink">
              {guestModeSummary.title}
            </h2>
            <p className="text-sm text-ink-2">{guestModeSummary.body}</p>
          </div>
        </div>
      ) : null}

      <div
        className={cn(
          'flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between',
          guestModeSummary && 'mt-5 border-t border-a1-gold-line-soft pt-5'
        )}
      >
        <div className="min-w-0 flex-1 space-y-2">
          <SignInHeading
            id="auth-signin-heading"
            className={cn(
              'font-display font-bold leading-snug text-ink',
              guestModeSummary ? 'text-lg' : 'text-xl'
            )}
          >
            {t('auth.signInTitle')}
          </SignInHeading>
          <p className="text-sm text-ink-2">{t('auth.signInSubtitle')}</p>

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
