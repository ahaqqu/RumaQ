import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

function AdminReviewRouteStub() {
  const { t } = useTranslation()
  return (
    <section className="space-y-2">
      <h1 className="font-display text-2xl font-bold text-ink">{t('admin.title')}</h1>
      <p className="text-sm text-ink-2">{t('admin.previewBanner')}</p>
    </section>
  )
}

export const Route = createFileRoute('/admin/review')({
  component: AdminReviewRouteStub,
})
