import { createFileRoute } from '@tanstack/react-router'

function WatchlistCsrPage() {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Favorit &amp; Pantauan</h1>
      <p className="text-sm text-[#4a5750]">
        Pantauan produk dan kata kunci disimpan di perangkat ini (CSR privat).
      </p>
    </section>
  )
}

export const Route = createFileRoute('/watchlist')({
  component: WatchlistCsrPage,
})
