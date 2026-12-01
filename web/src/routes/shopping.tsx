import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

function ShoppingRouteStub() {
  const { t } = useTranslation()
  return (
    <section className="space-y-2">
      <h1 className="font-display text-2xl font-bold text-ink">{t('shopping.title')}</h1>
      <p className="text-sm text-ink-2">{t('shopping.subtitle')}</p>
    </section>
  )
}

export const Route = createFileRoute('/shopping')({
  component: ShoppingRouteStub,
})
