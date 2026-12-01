import { createFileRoute } from '@tanstack/react-router'

function PrivacyStaticPage() {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">Kebijakan Privasi</h1>
      <p className="text-sm text-[#4a5750]">
        RumaQ tidak menggunakan pelacak iklan pihak ketiga maupun analitik perilaku lintas situs.
        Data tamu disimpan lokal di perangkat hingga kamu memilih masuk dan menyinkronkannya.
      </p>
    </section>
  )
}

export const Route = createFileRoute('/privacy')({
  component: PrivacyStaticPage,
})
