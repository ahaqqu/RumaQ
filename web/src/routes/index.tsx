import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { publicHomeQueryOptions } from '../lib/public-queries'

function HomeProofPage() {
  const { data } = useQuery({
    ...publicHomeQueryOptions(),
    enabled: false,
  })
  const count = data?.verifiedOfferCount ?? 0
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Promo Terverifikasi</h1>
      <p className="text-sm text-[#4a5750]">
        Penawaran yang tayang berasal langsung dari publikasi terverifikasi.
      </p>
      <div
        data-testid="verified-offer-count"
        className="rounded-lg border border-[#d9ded6] bg-white p-4 text-sm"
      >
        {count > 0
          ? `${count} promo terverifikasi aktif`
          : 'Belum ada promo aktif yang diterbitkan.'}
      </div>
    </section>
  )
}

export const Route = createFileRoute('/')({
  component: HomeProofPage,
})
