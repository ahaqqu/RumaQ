import { Smartphone } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'
import { useGuestStore } from '../lib/guest-store'

/**
 * Static device-only-storage notice (#997, owner ruling): it replaces the old
 * guest Bell popover, which promised alerts that do not exist. Shown only for
 * guests who have saved at least one watch or list item — with nothing saved
 * the empty states already teach the model. Sign-in itself stays on Profil.
 * The rule lives here once; callers pass only the sign-in state.
 */
export function GuestDeviceLine({
  isSignedIn,
  className,
}: {
  isSignedIn: boolean
  className?: string
}) {
  const { t } = useTranslation()
  const { hasData } = useGuestStore()
  if (isSignedIn || !hasData) {
    return null
  }
  return (
    <p
      className={cn(
        'flex items-start gap-2 rounded-xl border border-a1-gold-line-mid bg-a1-wash-on-dark px-3 py-2.5 text-[12.5px] font-medium leading-[1.45] text-a1-muted',
        className
      )}
    >
      <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-gold" aria-hidden="true" />
      <span>
        {/* The approved line composes the three keys; the period lives here. */}
        <span className="font-bold text-a1-cream">{t('guestDevice.title')}.</span>{' '}
        {t('guestDevice.body')}. {t('guestDevice.signIn')}.
      </span>
    </p>
  )
}
