import { createFileRoute } from '@tanstack/react-router'

function CreditsStaticPage() {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Kredit &amp; Atribusi</h1>
      <p className="text-sm text-[#4a5750]">
        RumaQ menggunakan ikon Lucide (lisensi MIT) serta tipografi sumber terbuka Fraunces dan Plus
        Jakarta Sans yang di-host mandiri.
      </p>
    </section>
  )
}

export const Route = createFileRoute('/credits')({
  component: CreditsStaticPage,
})
