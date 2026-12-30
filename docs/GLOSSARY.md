# RumaQ Glossary

One term per concept, across every screen. Update this file before introducing a
new synonym; the `web/src/i18n/glossary.test.ts` guard enforces the rules below.

## Canonical terms

| Istilah (id)          | English                | Arti                                                                                                                                              | Dipakai di                                                                                                                                                                                                                                                 |
| --------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Produk**            | Product                | Identitas barang katalog: merek, nama, ukuran, kemasan. Bisa muncul di banyak promo.                                                              | Kartu promo, pencarian, detail produk, "Produk dipantau", daftar produk pada brosur                                                                                                                                                                        |
| **Barang**            | Item                   | Satu baris di Daftar Belanja: produk yang akan dibeli, beserta jumlah dan status centangnya.                                                      | Daftar Belanja, impor data lokal, ringkasan belanja, ekspor WhatsApp                                                                                                                                                                                       |
| **Promo**             | Promo                  | Promo terverifikasi dari brosur: harga, toko, periode berlaku.                                                                                    | Beranda, Promo, detail produk, riwayat, laporan, ekspor WhatsApp                                                                                                                                                                                           |
| **Rentang tanggal**   | Date range             | Mode filter tanggal inklusif berisi tanggal mulai dan selesai pada Pemilih tanggal Promo (§5.4).                                                  | Modal tanggal Promo, chip filter tanggal, baris jumlah hasil, salinan hasil kosong                                                                                                                                                                         |
| **Brosur / Katalog**  | Brochure / Catalog     | Halaman brosur resmi yang menjadi bukti promo.                                                                                                    | Brosur Aktif, detail kampanye                                                                                                                                                                                                                              |
| **Pantau / Pantauan** | Watch                  | Menyimpan produk atau kata kunci agar kecocokannya muncul di Favorit.                                                                             | Favorit & Pantauan, tombol Pantau                                                                                                                                                                                                                          |
| **Harga umum**        | General price          | Harga tanpa syarat keanggotaan.                                                                                                                   | Kartu produk (mode non-member)                                                                                                                                                                                                                             |
| **Harga member**      | Member price           | Harga khusus anggota toko.                                                                                                                        | Kartu produk (mode member), detail toko, Tambah barang                                                                                                                                                                                                     |
| **Khusus member**     | Member only            | Syarat promo yang hanya berlaku untuk anggota toko; additive dengan syarat lain. Bandingkan dengan **Harga member** (basis harga).                | Kartu produk, Favorit, Daftar Belanja, Tambah barang                                                                                                                                                                                                       |
| **Beli N**            | Buy N                  | Syarat bundel multi-beli: total paket berlaku untuk N unit, dengan harga per unit turunan `Rp X/pcs` / `Rp X/ea`.                                 | Kartu produk, Favorit, detail produk                                                                                                                                                                                                                       |
| **Min. beli N**       | Buy min. N             | Harga promo per unit yang berlaku saat membeli minimal N unit (tanpa total paket).                                                                | Kartu produk, Favorit                                                                                                                                                                                                                                      |
| **PWP**               | Purchase with Purchase | Promo beli dengan syarat minimal belanja; kartu memakai chip `PWP`, detail produk menggabungkannya dengan minimal belanja dan maksimum transaksi. | Kartu produk, detail produk                                                                                                                                                                                                                                |
| **Maks N**            | Max N                  | Batas jumlah per transaksi untuk satu promo.                                                                                                      | Kartu produk non-PWP (Home, Promo, brosur, Favorit, pemilih Belanja) dan Daftar Belanja (`Maksimal N barang`); promo PWP memakai chip `PWP` di kartu dan satu badge gabungan `Tebus Murah (PWP) · Min. belanja … · Maks. N pcs/transaksi` di detail produk |
| **Harga per pcs**     | Price per ea           | Harga satuan turunan dari total bundel yang ditampilkan, mis. `Rp 18.495/pcs` / `Rp 18.495/ea`.                                                   | Kartu produk, Favorit                                                                                                                                                                                                                                      |
| **Toko**              | Store                  | Cabang supermarket penerbit promo.                                                                                                                | Filter toko, label toko di kartu                                                                                                                                                                                                                           |
| **Wilayah**           | Region                 | Cakupan promo (mis. Jabodetabek–Palembang).                                                                                                       | Preferensi, filter wilayah                                                                                                                                                                                                                                 |
| **Login / Logout**    | Log in / Log out       | Tindakan masuk/keluar akun.                                                                                                                       | Tombol akun, Favorit, Privasi                                                                                                                                                                                                                              |
| **Urungkan**          | Undo                   | Tindakan membatalkan penghapusan sementara dari toast (mis. "Pantauan dihapus — Urungkan").                                                       | Toast undo Favorit                                                                                                                                                                                                                                         |
| **Batal**             | Cancel                 | Menutup dialog atau membatalkan tindakan sebelum disimpan; tidak pernah berarti undo.                                                             | Tombol batal pada dialog dan modal                                                                                                                                                                                                                         |

## Rules

1. **Katalog = produk.** Jangan pakai "barang" atau "item" untuk entitas katalog
   (kartu promo, pencarian, jumlah produk pada brosur, daftar produk, pantauan produk).
2. **Daftar Belanja = barang.** "Item" hanya boleh muncul di copy Inggris untuk
   Daftar Belanja; versi Indonesia memakai "barang", termasuk string ekspor
   WhatsApp yang ditulis langsung (hard-coded) dan tidak melewati i18n.
3. **Auth = Login / Logout.** Jangan memakai "Masuk" atau "Keluar" sebagai CTA
   autentikasi. "Masuk" hanya boleh bermakna fisik (mis. "masuk ke akun" → ganti
   dengan "login ke akun").
4. **Pencarian** memakai "produk": "Cari merek atau nama produk…" (bukan "barang",
   bukan "merk").
5. **Hitungan** mengikuti konteks: `N produk` untuk katalog, `N barang` untuk
   Daftar Belanja.
6. **Judul fitur** memakai Title Case ringan dan konsisten: "Favorit & Pantauan",
   "Daftar Belanja", "Kampanye & Brosur", "Cari & Filter Promo".
7. **Hindari sinonim ganda** dalam satu layar: pilih satu istilah kanonik, jangan
   campur "item/produk/barang" pada konteks yang sama.
8. **Urungkan ≠ Batal.** Urungkan = Undo (membatalkan penghapusan); Batal = Cancel
   (menutup dialog/membatalkan tindakan). Keduanya tidak boleh memakai kata yang
   sama dalam satu locale.
9. **Promo di copy publik.** Copy publik berbahasa Indonesia memakai **Promo**
   (bukan "penawaran"); copy publik Inggris memakai **promo** (satu istilah, bukan
   "offer"). Kosakata internal `admin.*` dikecualikan. String publik hard-coded di
   `web/src/features/catalog/catalog-copy.ts` ikut dijaga oleh `glossary.test.ts`.
10. **Ekspor WhatsApp** (string hard-coded) mengikuti aturan glosarium yang sama;
    `web/src/i18n/glossary.test.ts` dan `WhatsAppExport.test.ts` menjaga hasilnya.

## What "Produk dipantau" means

`Favorit & Pantauan` stores two kinds of watch items:

- **Produk** — created by "Pantau produk ini" on a product detail page (or the
  bookmark affordance on a promo). The watchlist then looks up current offers for
  that product and shows each matching promo with its store, verified price, and
  validity period. Removing the watch removes the matches.
- **Kata kunci** — free-text keywords added from the Favorit field; each keyword
  lists matching promos the same way.

Guest watches live in `localStorage` (`rumaq:v2:guest:v1`); signing in syncs them to
the account. The bell in the Favorit header explains that storage mode and offers
Login.
