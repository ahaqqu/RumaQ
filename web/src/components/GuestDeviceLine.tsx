import { Smartphone } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useGuestStore } from '../lib/guest-store'

/**
 * Static device-only-storage notice (#997, owner ruling): it replaces the old
 * guest Bell popover, which promised alerts that do not exist. Shown only for
 * guests who have saved at least one watch or list item — with nothing saved
 * the empty states already teach the model. Sign-in itself stays on Profil.
 * The rule lives here once; callers pass only the sign-in state.
 */
export function GuestDeviceLine({ isSignedIn }: { isSignedIn: boolean }) {
  const { t } = useTranslation()
  const { hasData } = useGuestStore()
  if (isSignedIn || !hasData) {
    return null
  }
  return (
    <p className="flex items-start gap-2 rounded-xl border border-line-2 bg-surface px-3 py-2.5 text-[12.5px] font-medium leading-[1.45] text-ink-2">
      <Smartphone className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        {/* The approved line composes the three existing strings. */}
        <span className="font-bold text-ink">{t('watchlist.guestBanner')}.</span>{' '}
        {t('watchlist.guestPopupBody')} {t('watchlist.signInToSync')}.
      </span>
    </p>
  )
}
