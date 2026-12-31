import type { AppLocale } from '../../i18n'

export const CATALOG_COPY = {
  id: {
    homeHeroActiveStatus: (count: number) => `${count} promo terverifikasi aktif`,
    homeHeroEmptyStatus: 'Belum ada promo aktif terverifikasi untuk wilayah ini.',
    homeManageWatchlist: 'Kelola favorit',
    homeCampaignsSubtitle: 'Brosur resmi yang sedang berlaku untuk wilayah terpilih.',
    homeSeeAllCampaigns: 'Semua brosur',
    promosScopeAllRegions: 'Semua wilayah',
    promosCategoryLabel: 'Kategori',
    promosAllCategories: 'Semua kategori',
    promosStoreLabel: 'Toko',
    promosAllStores: 'Semua toko',
    promosConditionLabel: 'Kondisi harga',
    promosClearDate: 'Semua promo aktif',
    promosApplyDate: 'Terapkan',
    promosDateApplyRange: 'Terapkan rentang',
    promosDateModalTitle: 'Pilih tanggal berlaku',
    promosDateWindowLabel: (rangeText: string) => `Promo terbit: ${rangeText}`,
    promosDateRangeSummaryEmpty: 'Pilih tanggal mulai.',
    promosDateRangeSingleHint:
      'Pilih tanggal selesai untuk rentang, atau terapkan langsung untuk satu tanggal.',
    promosDateRangeSummaryComplete: (rangeText: string) => `Rentang dipilih: ${rangeText}`,
    promosStoresSelected: (count: number) => `${count} toko dipilih`,
    promosDatePresetNext7: '7 hari ke depan',
    promosToday: 'Hari ini',
    promosPrevMonth: 'Bulan sebelumnya',
    promosNextMonth: 'Bulan berikutnya',
    promosSelectedDateLabel: (dateText: string) => `Tanggal dipilih: ${dateText}`,
    promosLoadingMore: 'Memuat promo lainnya…',
    campaignsEmptySection: 'Belum ada brosur pada bagian ini.',
    campaignCoveragePeriod: 'Periode berlaku',
    campaignStoreRegion: 'Toko & wilayah',
    campaignZoomDialogTitle: 'Pratinjau Brosur Penuh',
    campaignNoOffersYet: 'Belum ada promo aktif yang ditampilkan untuk brosur ini.',
    campaignArchivedNotice:
      'Brosur ini tidak sedang aktif sehingga promonya tidak ditayangkan sebagai promo berlaku.',
    campaignBrochureUnavailable: 'Halaman brosur belum tersedia.',
    campaignAttributionFooter: (retailer: string) => `Sumber materi resmi: ${retailer}`,
    productCategoryLabel: 'Kategori',
    productActiveOffersCount: (count: number) => `${count} promo terverifikasi berlaku`,
    productArchivedSummary: 'Produk ini tidak memiliki promo yang sedang aktif saat ini.',
    productLastKnownEnd: (dateText: string) => `Berlaku terakhir hingga ${dateText}`,
    productAddDisabledNonCurrent: 'Promo tidak aktif (tidak dapat ditambahkan ke Belanja)',
    productBrowseCurrentPromos: 'Lihat promo aktif lainnya',
    privacyAnalyticsHeading: 'Analitik Pihak Pertama yang Menjaga Privasi',
    privacyAnalyticsBody:
      'Metrik penggunaan dasar hanya mencatat jumlah kunjungan halaman publik tanpa kata kunci pencarian mentah, catatan daftar belanja, maupun profil individu.',
    privacyControlHeading: 'Kendali Data & Penghapusan',
    privacyControlBody:
      'Kamu dapat menghapus data lokal perangkat kapan saja, mengekspor data akun dalam format JSON, atau mengelola preferensi di halaman Profil.',
    privacyOpenProfile: 'Kelola data di Profil',
    privacyLawHeading: 'Dasar hukum & pengendali data',
    privacyLawBody:
      'RumaQ memproses data pribadi mengikuti Undang-Undang No. 27 Tahun 2022 tentang Pelindungan Data Pribadi (UU PDP). Pengendali data adalah pengelola RumaQ di rumaq.id. Pemrosesan bertumpu pada persetujuanmu saat login (akun, sinkronisasi Favorit/Daftar Belanja) dan pada kepentingan yang sah untuk menampilkan promo serta harga pasar terverifikasi. RumaQ tidak menjual data pribadi dan tidak membangun profil iklan; bila suatu saat pemrosesan memerlukan transfer data ke luar negeri, transfer hanya dilakukan ke yurisdiksi dengan tingkat pelindungan yang setara sebagaimana diatur UU PDP.',
    privacyRightsHeading: 'Hak kamu sebagai subjek data',
    privacyRightsBody:
      'Sesuai UU PDP kamu berhak menarik persetujuan, mengakses dan memperoleh salinan data, meminta koreksi data yang tidak akurat, meminta penghapusan, serta mengajukan keberatan atau keluhan. Ekspor data akun di halaman Profil memenuhi hak akses dan salinan; penghapusan data perangkat tersedia langsung di sana; koreksi preferensi dan penghapusan akun diajukan melalui kanal dukungan RumaQ dan ditindaklanjuti tanpa penundaan yang tidak perlu. Keluhan juga dapat disampaikan kepada otoritas pengawas pelindungan data pribadi.',
    privacyRetentionHeading: 'Penyimpanan, keamanan, & retensi',
    privacyRetentionBody:
      'Data tamu tersimpan hanya di perangkatmu sampai kamu menghapusnya. Data akun disimpan selama akunmu aktif dan dihapus atau dianonimkan setelah permintaan penghapusan disetujui. Koneksi terenkripsi (HTTPS) serta kontrol akses sisi server menjaga data saat transit dan saat tersimpan, dan tidak ada pelacak pihak ketiga yang dapat membacanya.',
    creditsMethodologyHeading: 'Metodologi Verifikasi Publik',
    creditsMethodologyBody:
      'Setiap promo yang tayang telah melalui pemeriksaan terhadap bukti halaman brosur resmi beserta syarat pembeliannya. Barang yang belum lolos pemeriksaan tidak ditampilkan.',
    creditsExploreCampaigns: 'Telusuri brosur resmi',
    creditsExplorePromos: 'Cari promo terverifikasi',
    backToCampaigns: 'Kembali ke daftar brosur',
  },
  en: {
    homeHeroActiveStatus: (count: number) => `${count} active verified promos`,
    homeHeroEmptyStatus: 'No active verified promos published for this region yet.',
    homeManageWatchlist: 'Manage watchlist',
    homeCampaignsSubtitle: 'Official brochures currently valid for the selected region.',
    homeSeeAllCampaigns: 'All brochures',
    promosScopeAllRegions: 'All regions',
    promosCategoryLabel: 'Category',
    promosAllCategories: 'All categories',
    promosStoreLabel: 'Store',
    promosAllStores: 'All stores',
    promosConditionLabel: 'Price condition',
    promosClearDate: 'All active promos',
    promosApplyDate: 'Apply',
    promosDateApplyRange: 'Apply range',
    promosDateModalTitle: 'Pick valid date',
    promosDateWindowLabel: (rangeText: string) => `Published promos: ${rangeText}`,
    promosDateRangeSummaryEmpty: 'Pick a start date.',
    promosDateRangeSingleHint: 'Pick an end date for a range, or apply as a single date.',
    promosDateRangeSummaryComplete: (rangeText: string) => `Selected range: ${rangeText}`,
    promosStoresSelected: (count: number) =>
      count === 1 ? '1 store selected' : `${count} stores selected`,
    promosDatePresetNext7: 'Next 7 days',
    promosToday: 'Today',
    promosPrevMonth: 'Previous month',
    promosNextMonth: 'Next month',
    promosSelectedDateLabel: (dateText: string) => `Selected date: ${dateText}`,
    promosLoadingMore: 'Loading more promos…',
    campaignsEmptySection: 'No brochures in this section yet.',
    campaignCoveragePeriod: 'Validity window',
    campaignStoreRegion: 'Store & region',
    campaignZoomDialogTitle: 'Full Brochure View',
    campaignNoOffersYet: 'No active promos are currently displayed for this brochure.',
    campaignArchivedNotice:
      'This brochure is not currently active, so its promos are not shown as live promos.',
    campaignBrochureUnavailable: 'Brochure pages are not available yet.',
    campaignAttributionFooter: (retailer: string) => `Official source attribution: ${retailer}`,
    productCategoryLabel: 'Category',
    productActiveOffersCount: (count: number) => `${count} current verified promos`,
    productArchivedSummary: 'This product has no currently active verified promos right now.',
    productLastKnownEnd: (dateText: string) => `Last valid through ${dateText}`,
    productAddDisabledNonCurrent: 'Promo inactive (cannot be added to Shopping)',
    productBrowseCurrentPromos: 'Browse current verified promos',
    privacyAnalyticsHeading: 'Privacy-Safe First-Party Analytics',
    privacyAnalyticsBody:
      'Basic traffic metrics record public route visits without raw search queries, shopping list notes, or individual behavioral profiles.',
    privacyControlHeading: 'Your Data Controls & Deletion',
    privacyControlBody:
      'You can clear local device storage anytime, export your account data as JSON, or manage preferences on your Profile page.',
    privacyOpenProfile: 'Manage data in Profile',
    privacyLawHeading: 'Legal basis & data controller',
    privacyLawBody:
      'RumaQ processes personal data under Law No. 27 of 2022 on Personal Data Protection (UU PDP). The data controller is the operator of RumaQ at rumaq.id. Processing rests on your consent when you log in (account, Watchlist/Shopping List sync) and on the legitimate interest of showing verified promos and market prices. RumaQ never sells personal data and builds no advertising profiles; should processing ever require a cross-border transfer, it happens only to jurisdictions offering equivalent protection as the UU PDP requires.',
    privacyRightsHeading: 'Your rights as a data subject',
    privacyRightsBody:
      'Under the UU PDP you may withdraw consent, access and obtain a copy of your data, request correction of inaccurate data, request deletion, and raise objections or complaints. The account export on the Profile page fulfils access and copy rights; device-data deletion is available right there; preference corrections and account deletion can be requested through the RumaQ support channel and are handled without undue delay. Complaints can also be filed with the personal-data-protection supervisory authority.',
    privacyRetentionHeading: 'Storage, security, & retention',
    privacyRetentionBody:
      'Guest data lives only on your device until you clear it. Account data is kept while your account is active and is deleted or anonymised once a deletion request is approved. Encrypted connections (HTTPS) and server-side access controls protect data in transit and at rest, and no third-party tracker can read it.',
    creditsMethodologyHeading: 'Public Verification Methodology',
    creditsMethodologyBody:
      'Every published promo is verified against official brochure page evidence and explicit purchase conditions. Unverified items are withheld.',
    creditsExploreCampaigns: 'Browse official brochures',
    creditsExplorePromos: 'Explore verified promos',
    backToCampaigns: 'Back to brochures',
  },
} as const

export function getCatalogCopy(locale: AppLocale) {
  return CATALOG_COPY[locale]
}

// English display labels for the sealed v0.4 taxonomy buckets seeded in
// `server/migrations/20261212001001_phase5_extraction_matching_review.sql`
// (`app.categories`). Copied rather than imported because web has no runtime
// dependency on server internals; an unknown slug (a future taxonomy bucket or
// legacy fixture slug) falls back to the humanised slug so the label is never
// blank or broken. Indonesian keeps the humanised slug, which is already the
// display copy for that locale.
export const CATEGORY_LABELS_EN: Readonly<Record<string, string>> = {
  sayuran: 'Vegetables',
  buah: 'Fruits',
  telur: 'Eggs',
  'susu-uht': 'Milk',
  'susu-formula': 'Formula Milk',
  'makanan-bayi': 'Baby Food',
  'popok-perlengkapan-bayi': 'Diapers & Baby Care',
  'ayam-unggas': 'Chicken & Poultry',
  'sapi-beef': 'Beef',
  'ikan-seafood': 'Fish & Seafood',
  'makanan-beku': 'Frozen Food',
  'makanan-siap-saji': 'Ready Meals',
  'makanan-hewan': 'Pet Food',
  beras: 'Rice',
  'minyak-goreng': 'Cooking Oil',
  'mi-instan-pasta': 'Noodles & Pasta',
  'tepung-bahan-kue': 'Flour & Baking',
  'kacang-bijian': 'Nuts & Grains',
  'bumbu-bahan-masak': 'Spices & Seasonings',
  'saus-kecap': 'Sauces & Condiments',
  'keju-yogurt': 'Cheese & Yogurt',
  snack: 'Snacks',
  'es-krim-dessert': 'Ice Cream & Desserts',
  'roti-bakery-cake': 'Bakery & Cakes',
  'suplemen-herbal-obat': 'Vitamins & Medicine',
  'teh-kopi': 'Tea & Coffee',
  'minuman-lain': 'Beverages',
  kosmetik: 'Cosmetics',
  'alat-mandi': 'Bath & Toiletries',
  'parfum-deodoran': 'Perfume & Deodorant',
  'pewangi-ruangan': 'Air Fresheners',
  'perawatan-mulut': 'Oral Care',
  pembalut: 'Sanitary Pads',
  'alat-tulis-kantor': 'Stationery & Office',
  'tissue-towel': 'Tissues & Towels',
  'cuci-baju': 'Laundry',
  'cuci-piring': 'Dishwashing',
  'pembersih-rumah': 'Home Cleaners',
  elektronik: 'Electronics',
  'alat-makan': 'Tableware',
  'perlengkapan-rumah': 'Home Essentials',
  pakaian: 'Clothing',
  'pakaian-dalam': 'Underwear',
  'alas-kaki': 'Footwear',
  mainan: 'Toys',
  otomotif: 'Automotive',
  'cocok-tanam': 'Gardening',
  'pembasmi-serangga': 'Pest Control',
  lainnya: 'Others',
}

export function formatCategorySlugLabel(slug: string, locale: AppLocale = 'id'): string {
  if (locale === 'en' && Object.hasOwn(CATEGORY_LABELS_EN, slug)) {
    return CATEGORY_LABELS_EN[slug]
  }
  return slug
    .split('-')
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}
