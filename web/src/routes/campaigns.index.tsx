import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useAppShell } from '../components/AppShellContext'
import { publicCampaignsQueryOptions } from '../lib/public-queries'

function CampaignsIndexPage() {
  const { regionId } = useAppShell()
  const { data } = useQuery({
    ...publicCampaignsQueryOptions({ regionId, status: 'all' }),
    enabled: false,
  })
  const campaigns = data?.items ?? []
  return (
    <section className="space-y-4">
      <h1 className="font-display text-2xl font-bold text-ink">Katalog &amp; Kampanye</h1>
      <p className="text-sm text-ink-2">Daftar brosur dan kampanye promo yang sedang berlaku.</p>
      <div className="rounded-2xl border border-line-2 bg-surface p-4 text-sm text-ink">
        {campaigns.length > 0
          ? `${campaigns.length} kampanye promo tersedia.`
          : 'Belum ada kampanye aktif yang diterbitkan.'}
      </div>
    </section>
  )
}

export const Route = createFileRoute('/campaigns/')({
  component: CampaignsIndexPage,
})
