import { createFileRoute } from '@tanstack/react-router'
import { Check, ShieldAlert, Trash2, X } from 'lucide-react'

/**
 * /admin/ui-design — internal visual reference for the RumaQ button contract
 * (docs/UX_DESIGN_SYSTEM.md §3.6, owner refinements 2026-12-30). Rendered with
 * the real production classes so this page can never drift from the app.
 * Admin-only through the /admin layout's AdminRoleGate.
 */

const BTN_GOLD =
  'a1-gold-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-espresso'
const BTN_DARK =
  'a1-secondary-cta inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-cream'
const BTN_OUTLINE =
  'inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2'
const BTN_BERRY_SELECTED =
  'a1-berry-cta inline-flex min-h-[44px] items-center rounded-xl border border-berry px-4 text-sm font-bold text-white'
const BTN_BERRY_UNSELECTED =
  'inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink'
const BTN_DELETE_TRIGGER =
  'inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-berry/20 bg-berry-soft px-4 text-sm font-bold text-berry-deep hover:bg-berry-soft/80'
const BTN_DELETE_CONFIRM =
  'inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-danger px-4 text-sm font-bold text-white'

interface ButtonFamily {
  key: string
  title: string
  className: string
  klass: string
  when: string[]
  examples: string[]
  avoid: string[]
}

const FAMILIES: ButtonFamily[] = [
  {
    key: 'gold',
    title: 'Primary gold — aksi utama',
    className: '.a1-gold-cta',
    klass: BTN_GOLD,
    when: [
      'Satu aksi afirmatif utama per permukaan atau per modal — langkah yang mengantar alur belanja maju.',
      'Konfirmasi simpan di modal (buat, ganti nama, impor).',
      'CTA StatePanel (Coba lagi) dan CTA pertama kali (Buat daftar baru, Salin untuk WhatsApp).',
    ],
    examples: ['Login', 'Impor data perangkat ini', 'Salin untuk WhatsApp', 'Buat daftar baru'],
    avoid: [
      'Lebih dari satu per tampilan — kalau semua seremoni, tidak ada yang utama.',
      'Aksi yang jarang dipakai atau berisiko (pindah akun, hapus) — naikkan ke gold hanya bila memang alur utama.',
    ],
  },
  {
    key: 'dark',
    title: 'Secondary dark — aksi resmi alternatif',
    className: '.a1-secondary-cta',
    klass: BTN_DARK,
    when: [
      'Pintu masuk resmi yang bukan langkah utama alur belanja: admin, modul, perangkat.',
      'Aksi sesi yang jarang (Logout) — penting, tapi tidak boleh jadi tombol paling menarik.',
      'CTA di kartu hint agar kartu tetap tenang (Pasang).',
      'Tautan "Lanjut tanpa login" di gerbang.',
    ],
    examples: ['Logout', 'Buka Tinjauan Admin', 'Buka Stok Dapur', 'Pasang', 'Lanjut tanpa login'],
    avoid: ['Menggantikan satu-satunya aksi utama di sebuah permukaan.', 'Aksi destruktif.'],
  },
  {
    key: 'outline',
    title: 'Outline putih — netral, tidak menonjol',
    className: 'border-line-control + bg-surface + text-ink',
    klass: BTN_OUTLINE,
    when: [
      'Aksi penunjang atau jarang yang tidak boleh bersaing dengan CTA utama.',
      'Tautan navigasi eksternal/informasi (Privasi, Kredit).',
      'Sisi tidak-terpilih pada kontrol segmented.',
    ],
    examples: ['Ganti akun', 'Ekspor data akun', 'Ekspor data', 'Privasi', 'Kredit'],
    avoid: [
      'Aksi destruktif — meski styling-nya netral, merah lembut tetap wajib.',
      'Status terpilih.',
    ],
  },
  {
    key: 'berry',
    title: 'Berry — hanya status terpilih',
    className: '.a1-berry-cta + border-berry',
    klass: BTN_BERRY_SELECTED,
    when: [
      'Status selected/active pada kontrol segmented (bahasa, tipe harga, tampilan kartu).',
      'State aktif pada aksi berporosi (Favorit aktif, Di Belanja, card add saat terpilih).',
    ],
    examples: ['Bahasa Indonesia (terpilih)', 'Member (terpilih)', 'Ringkas (terpilih)'],
    avoid: [
      'Sebagai tombol CTA default — berry bukan warna aksi.',
      'Lupa sisi tidak-terpilih: pasangan berry selalu outline putih, bukan gold.',
    ],
  },
  {
    key: 'delete',
    title: 'Hapus — merah lembut (pemicu) & merah penuh (konfirmasi)',
    className: 'bg-berry-soft (pemicu) · bg-danger (konfirmasi dialog)',
    klass: BTN_DELETE_TRIGGER,
    when: [
      'Semua tombol hapus di halaman memakai pemicu merah lembut (soft berry) — sekali tekan membuka dialog konfirmasi, tidak pernah langsung menghapus.',
      'Konfirmasi di dalam dialog memakai merah penuh (bg-danger, teks putih).',
      'Checkpoint setelah pemicu: pilih item yang dihapus atau ketik kunci modul (Hapus Permanen Data).',
    ],
    examples: [
      'Hapus semua (Belanja)',
      'Hapus Permanen Data (modul)',
      'Logout dan hapus data lokal perangkat ini',
      'Konfirmasi dialog: bg-danger',
    ],
    avoid: [
      'Merah penuh di luar dialog konfirmasi.',
      'Hapus tanpa dialog konfirmasi, atau ikon X kecil yang menghapus langsung.',
      'Menyembunyikan data perangkat secara senyap — selalu ada status/toast.',
    ],
  },
]

function UiDesignRouteComponent() {
  return (
    <div className="space-y-6">
      <section className="space-y-2 rounded-2xl border border-line-2 bg-surface p-6">
        <h1 className="font-display text-2xl font-bold text-ink">UI Design — Kontrak Tombol</h1>
        <p className="text-sm text-ink-2">
          Referensi visual internal untuk gaya tombol RumaQ (docs/UX_DESIGN_SYSTEM.md §3.6,
          penyempurnaan pemilik 2026-12-30). Semua contoh di bawah dirender dengan class produksi
          yang sama dengan aplikasi. Aturan dasar: <strong>gold = aksi utama</strong>,{' '}
          <strong>dark = aksi resmi alternatif</strong>, <strong>outline = netral</strong>,{' '}
          <strong>berry = terpilih</strong>, <strong>merah = hapus</strong>.
        </p>
        <ul className="space-y-1.5 text-sm text-ink">
          <li className="flex items-start gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald" aria-hidden="true" />
            <span>Satu gold per permukaan/modal; sisanya turun ke dark atau outline.</span>
          </li>
          <li className="flex items-start gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald" aria-hidden="true" />
            <span>
              Semua target sentuh minimal 44px; hit area tetap 44px meski visual lebih kecil (pseudo{' '}
              <code className="rounded bg-surface-2 px-1">after</code>).
            </span>
          </li>
          <li className="flex items-start gap-2">
            <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald" aria-hidden="true" />
            <span>
              Chip kondisi kartu hanya dua gaya: info (gold kalem) dan peringatan (teks warn-ink).
            </span>
          </li>
        </ul>
      </section>

      {FAMILIES.map((family) => (
        <section
          key={family.key}
          className="space-y-3 rounded-2xl border border-line-2 bg-surface p-6"
        >
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="font-display text-lg font-bold text-ink">{family.title}</h2>
            <code className="rounded bg-surface-2 px-1.5 py-0.5 text-xs font-semibold text-ink-2">
              {family.className}
            </code>
          </div>

          <div className="rounded-xl border border-line-2 bg-bg p-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className={family.klass}>Contoh tombol</span>
              {family.key === 'berry' ? (
                <span className={BTN_BERRY_UNSELECTED}>Tidak terpilih</span>
              ) : null}
              {family.key === 'delete' ? (
                <>
                  <span className={BTN_DELETE_CONFIRM}>Konfirmasi hapus</span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-2">
                    <X className="h-4 w-4" aria-hidden="true" /> bukan tombol hapus langsung
                  </span>
                </>
              ) : null}
              {family.key === 'gold' ? (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-2">
                  <ShieldAlert className="h-4 w-4" aria-hidden="true" /> jangan dua gold per
                  permukaan
                </span>
              ) : null}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-emerald-ink">
                Kapan dipakai
              </h3>
              <ul className="mt-1.5 space-y-1.5 text-sm text-ink">
                {family.when.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <Check
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald"
                      aria-hidden="true"
                    />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-ink-2">
                Contoh di aplikasi
              </h3>
              <ul className="mt-1.5 space-y-1.5 text-sm text-ink-2">
                {family.examples.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-danger">Jangan</h3>
              <ul className="mt-1.5 space-y-1.5 text-sm text-ink-2">
                {family.avoid.map((item) => (
                  <li key={item} className="flex items-start gap-2">
                    <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" aria-hidden="true" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>
      ))}

      <section className="rounded-2xl border border-line-2 bg-surface p-6">
        <h2 className="font-display text-lg font-bold text-ink">Kuis cepat: Pasang vs Logout?</h2>
        <p className="mt-1 text-sm text-ink-2">
          Keduanya <strong>secondary dark</strong>. Logout mengakhiri sesi — jarang dan tidak boleh
          paling menarik. Pasang ada di kartu hint yang sengaja tenang. Gold hanya untuk aksi yang
          memajukan pekerjaan belanja (Login, Impor data). Bila nanti konversi install jadi
          prioritas, <em>Pasang</em> adalah kandidat naik ke gold — bukan Logout.
        </p>
      </section>

      <section className="rounded-2xl border border-danger/30 bg-danger-soft p-6 text-ink">
        <div className="flex items-start gap-3">
          <Trash2 className="mt-0.5 h-5 w-5 shrink-0 text-danger" aria-hidden="true" />
          <p className="text-sm text-ink">
            Ingat: semua hapus = pemicu merah lembut di halaman + konfirmasi merah penuh di dialog.
            Tidak ada penghapusan satu-tap di RumaQ.
          </p>
        </div>
      </section>
    </div>
  )
}

export const Route = createFileRoute('/admin/ui-design')({
  component: UiDesignRouteComponent,
})
