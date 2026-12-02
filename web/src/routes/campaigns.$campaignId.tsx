import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { publicCampaignQueryOptions } from '../lib/public-queries'

function CampaignDetailProofPage() {
  const { campaignId } = Route.useParams()
  const { data } = useQuery({
    ...publicCampaignQueryOptions(campaignId),
    enabled: false,
  })
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Detail Kampanye</h1>
      <p className="text-sm text-[#4a5750]">ID Kampanye: {campaignId}</p>
      <div className="rounded-lg border border-[#d9ded6] bg-white p-4 text-sm">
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
