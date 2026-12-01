import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useAppShell } from '../components/AppShellContext'
import { publicProductQueryOptions } from '../lib/public-queries'

function ProductDetailProofPage() {
  const { productId } = Route.useParams()
  const { regionId } = useAppShell()
  const { data } = useQuery({
    ...publicProductQueryOptions(productId, { regionId }),
    enabled: false,
  })
  return (
    <section className="space-y-4">
      <h1 className="font-display text-2xl font-bold text-ink">Detail Produk</h1>
      <p className="text-sm text-ink-2">ID Produk: {productId}</p>
      <div className="rounded-2xl border border-line-2 bg-surface p-4 text-sm text-ink">
        {data && data.status === 'current'
          ? `${data.currentOffers.length} penawaran aktif ditemukan.`
          : 'Produk tidak ditemukan atau belum memiliki penawaran aktif.'}
      </div>
    </section>
  )
}

export const Route = createFileRoute('/products/$productId')({
  component: ProductDetailProofPage,
})
