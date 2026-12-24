import { Link } from '@tanstack/react-router'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'

/**
 * Shared "see all promos" CTA for the Belanja and Favorit empty states,
 * so both lists end in the exact same button.
 */
export function PromosCta() {
  const { t } = useTranslation()

  return (
    <Link
      to="/promos"
      className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-berry px-5 text-sm font-bold text-white transition-colors hover:bg-berry-deep"
    >
      <Search className="h-4 w-4" aria-hidden="true" />
      <span>{t('home.seeAllPromos')}</span>
    </Link>
  )
}
