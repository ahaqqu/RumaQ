# RumaQ Glossary

One term per concept, across every screen. Update this file before introducing a
new synonym; the `web/src/i18n/glossary.test.ts` guard enforces the rules below.

## Canonical terms

| Istilah (id)          | English            | Arti                                                                                                                               | Dipakai di                                                                          |
| --------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Produk**            | Product            | Identitas barang katalog: merek, nama, ukuran, kemasan. Bisa muncul di banyak promo.                                               | Kartu promo, pencarian, detail produk, "Produk dipantau", daftar produk pada brosur |
| **Barang**            | Item               | Satu baris di Daftar Belanja: produk yang akan dibeli, beserta jumlah dan status centangnya.                                       | Daftar Belanja, impor data lokal, ringkasan belanja                                 |
| **Promo**             | Promo / Offer      | Penawaran terverifikasi dari brosur: harga, toko, periode berlaku.                                                                 | Beranda, Promo, detail produk                                                       |
| **Brosur / Katalog**  | Brochure / Catalog | Halaman brosur resmi yang menjadi bukti promo.                                                                                     | Brosur Aktif, detail kampanye                                                       |
| **Pantau / Pantauan** | Watch              | Menyimpan produk atau kata kunci agar kecocokannya muncul di Favorit.                                                              | Favorit & Pantauan, tombol Pantau                                                   |
| **Harga umum**        | General price      | Harga tanpa syarat keanggotaan.                                                                                                    | Kartu produk (mode non-member)                                                      |
| **Harga member**      | Member price       | Harga khusus anggota toko.                                                                                                         | Kartu produk (mode member), detail toko                                             |
| **Khusus member**     | Member only        | Syarat promo yang hanya berlaku untuk anggota toko; additive dengan syarat lain. Bandingkan dengan **Harga member** (basis harga). | Kartu produk, Favorit, Daftar Belanja                                               |
| **Beli N**            | Buy N              | Syarat bundel multi-beli: total paket berlaku untuk N unit, dengan harga per unit turunan `Rp X/pcs` / `Rp X/ea`.                  | Kartu produk, Favorit, detail produk                                                |
| **Min. beli N**       | Buy min. N         | Harga promo per unit yang berlaku saat membeli minimal N unit (tanpa total paket).                                                 | Kartu produk, Favorit                                                               |
| **Maks. N**           | Max N              | Batas jumlah per transaksi untuk satu promo.                                                                                       | Favorit (baris produk/kata kunci), detail produk, Daftar Belanja                    |
| **Harga per pcs**     | Price per ea       | Harga satuan turunan dari total bundel yang ditampilkan, mis. `Rp 18.495/pcs` / `Rp 18.495/ea`.                                    | Kartu produk, Favorit                                                               |
| **Toko**              | Store              | Cabang supermarket penerbit promo.                                                                                                 | Filter toko, label toko di kartu                                                    |
| **Wilayah**           | Region             | Cakupan promo (mis. Jabodetabek–Palembang).                                                                                        | Preferensi, filter wilayah                                                          |
| **Login / Logout**    | Log in / Log out   | Tindakan masuk/keluar akun.                                                                                                        | Tombol akun, Favorit, Privasi                                                       |

## Rules

1. **Katalog = produk.** Jangan pakai "barang" atau "item" untuk entitas katalog
   (kartu promo, pencarian, jumlah produk pada brosur, daftar produk, pantauan produk).
2. **Daftar Belanja = barang.** "Item" hanya boleh muncul di copy Inggris untuk
   Daftar Belanja; versi Indonesia memakai "barang".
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
