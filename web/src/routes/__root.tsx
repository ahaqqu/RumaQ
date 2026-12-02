import type { QueryClient } from '@tanstack/react-query'
import { Link, Outlet, createRootRouteWithContext } from '@tanstack/react-router'

export interface RouterContext {
  queryClient: QueryClient
}

function RootLayout() {
  return (
    <div className="min-h-screen bg-[#f7f7f0] text-[#1a241f]">
      <header className="border-b border-[#d9ded6] bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-3">
          <Link to="/" className="text-lg font-semibold tracking-tight text-[#245c43]">
            RumaQ
          </Link>
          <nav aria-label="Navigasi utama" className="flex flex-wrap items-center gap-3 text-sm">
            <Link to="/" className="rounded px-2 py-1 hover:bg-[#eef2ec]">
              Beranda
            </Link>
            <Link to="/promos" className="rounded px-2 py-1 hover:bg-[#eef2ec]">
              Promo
            </Link>
            <Link to="/campaigns" className="rounded px-2 py-1 hover:bg-[#eef2ec]">
              Katalog
            </Link>
            <Link to="/watchlist" className="rounded px-2 py-1 hover:bg-[#eef2ec]">
              Favorit
            </Link>
            <Link to="/privacy" className="rounded px-2 py-1 hover:bg-[#eef2ec]">
              Privasi
            </Link>
            <Link to="/credits" className="rounded px-2 py-1 hover:bg-[#eef2ec]">
              Kredit
            </Link>
          </nav>
        </div>
      </header>
      <main id="main-content" className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  )
}

function RootNotFound() {
  return (
    <section className="rounded-lg border border-[#d9ded6] bg-white p-6">
      <h1 className="text-xl font-semibold">Halaman tidak ditemukan</h1>
      <p className="mt-2 text-sm text-[#4a5750]">
        Tautan yang kamu buka tidak tersedia atau sudah tidak dipublikasikan.
      </p>
      <Link
        to="/"
        className="mt-4 inline-flex min-h-[44px] items-center rounded bg-[#245c43] px-4 text-sm font-medium text-white"
      >
        Kembali ke Beranda
      </Link>
    </section>
  )
}

export const Route = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: RootNotFound,
})
