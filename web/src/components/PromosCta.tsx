import { Link } from '@tanstack/react-router'
import { Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../lib/cn'

export interface PromosCtaProps {
  /** Forward a search query to /promos (the Favorit keyword card links its term). */
  search?: { q: string }
  /** `inline` is the compact text link used inside a card; `button` is the empty-state CTA. */
  variant?: 'button' | 'inline'
  className?: string
}

/**
 * Shared "see all promos" CTA for the Belanja and Favorit empty states,
 * so both lists end in the exact same button. The inline variant shares the
 * icon, label, and 44px hit area for links sitting inside a card.
 */
export function PromosCta({ search, variant = 'button', className }: PromosCtaProps) {
  const { t } = useTranslation()

  return (
    <Link
      to="/promos"
      search={search}
      className={cn(
        'inline-flex min-h-[44px] min-w-[44px] items-center',
        variant === 'inline'
          ? 'gap-1.5 text-xs font-extrabold text-berry-deep hover:underline'
          : 'a1-berry-cta mt-5 gap-2 rounded-xl bg-berry px-5 text-sm font-bold text-white transition-colors hover:bg-berry-deep',
        className
      )}
    >
      <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{t('home.seeAllPromos')}</span>
    </Link>
  )
}
