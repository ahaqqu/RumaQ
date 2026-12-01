import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useAppShell } from '../components/AppShellContext'
import { publicHomeQueryOptions } from '../lib/public-queries'

function HomeProofPage() {
  const { regionId } = useAppShell()
  const { data } = useQuery({
    ...publicHomeQueryOptions({ regionId }),
    enabled: false,
  })
  const count = data?.scope.verifiedOfferCount ?? 0
  return (
    <section className="space-y-4">
      <h1 className="font-display text-2xl font-bold text-ink">Promo Terverifikasi</h1>
      <p className="text-sm text-ink-2">
        Penawaran yang tayang berasal langsung dari publikasi terverifikasi.
      </p>
      <div
        data-testid="verified-offer-count"
        className="rounded-2xl border border-line-2 bg-surface p-4 text-sm text-ink"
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
