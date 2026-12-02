import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { publicHomeQueryOptions } from '../lib/public-queries'

function CampaignsIndexPage() {
  const { data } = useQuery({
    ...publicHomeQueryOptions(),
    enabled: false,
  })
  const offers = data?.offers ?? []
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Katalog &amp; Kampanye</h1>
      <p className="text-sm text-[#4a5750]">
        Daftar brosur dan kampanye promo yang sedang berlaku.
      </p>
      <div className="rounded-lg border border-[#d9ded6] bg-white p-4 text-sm">
        {offers.length > 0
          ? `${offers.length} item promo aktif tersedia.`
          : 'Belum ada kampanye aktif yang diterbitkan.'}
      </div>
    </section>
  )
}

export const Route = createFileRoute('/campaigns/')({
  component: CampaignsIndexPage,
})
