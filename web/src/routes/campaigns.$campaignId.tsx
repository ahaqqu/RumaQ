import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useAppShell } from '../components/AppShellContext'
import { publicCampaignQueryOptions } from '../lib/public-queries'

function CampaignDetailProofPage() {
  const { campaignId } = Route.useParams()
  const { regionId } = useAppShell()
  const { data } = useQuery({
    ...publicCampaignQueryOptions(campaignId, { regionId }),
    enabled: false,
  })
  return (
    <section className="space-y-4">
      <h1 className="font-display text-2xl font-bold text-ink">Detail Kampanye</h1>
      <p className="text-sm text-ink-2">ID Kampanye: {campaignId}</p>
      <div className="rounded-2xl border border-line-2 bg-surface p-4 text-sm text-ink">
        {data && data.status === 'current'
          ? `${data.offers.length} promo terverifikasi pada kampanye ini.`
          : 'Kampanye tidak ditemukan atau tidak sedang berlaku.'}
      </div>
    </section>
  )
}

export const Route = createFileRoute('/campaigns/$campaignId')({
  component: CampaignDetailProofPage,
})
