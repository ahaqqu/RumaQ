import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { publicProductQueryOptions } from '../lib/public-queries'

function ProductDetailProofPage() {
  const { productId } = Route.useParams()
  const { data } = useQuery({
    ...publicProductQueryOptions(productId),
    enabled: false,
  })
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Detail Produk</h1>
      <p className="text-sm text-[#4a5750]">ID Produk: {productId}</p>
      <div className="rounded-lg border border-[#d9ded6] bg-white p-4 text-sm">
        {data && data.status === 'current'
          ? `${data.offers.length} penawaran aktif ditemukan.`
          : 'Produk tidak ditemukan atau belum memiliki penawaran aktif.'}
      </div>
    </section>
  )
}

export const Route = createFileRoute('/products/$productId')({
  component: ProductDetailProofPage,
})
