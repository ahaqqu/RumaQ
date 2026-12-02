import { createFileRoute } from '@tanstack/react-router'

function PromosShellPage() {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Cari &amp; Filter Promo</h1>
      <p className="text-sm text-[#4a5750]">
        Eksplorasi promo terverifikasi berdasarkan wilayah, toko, dan kata kunci.
      </p>
    </section>
  )
}

export const Route = createFileRoute('/promos')({
  component: PromosShellPage,
})
