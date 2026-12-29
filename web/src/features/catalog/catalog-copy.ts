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
    promosApplyDate: 'Terapkan tanggal',
    promosDateApplyRange: 'Terapkan rentang',
    promosDateModalTitle: 'Pilih tanggal berlaku',
    promosDateModalDesc: 'Tampilkan promo yang aktif pada tanggal WIB tertentu.',
    promosDateModalDescRange: 'Tampilkan promo yang berlaku di rentang tanggal WIB.',
    promosDateModeLabel: 'Mode tanggal',
    promosDateModeSingle: 'Satu tanggal',
    promosDateModeRange: 'Rentang tanggal',
    promosDateRangeSummaryEmpty: 'Pilih tanggal mulai.',
    promosDateRangeSummaryStart: (dateText: string) => `Mulai ${dateText}. Pilih tanggal selesai.`,
    promosDateRangeSummaryComplete: (rangeText: string) => `Rentang dipilih: ${rangeText}`,
    promosDatePresetNext7: '7 hari ke depan',
    promosToday: 'Hari ini',
    promosPrevMonth: 'Bulan sebelumnya',
    promosNextMonth: 'Bulan berikutnya',
    promosSelectedDateLabel: (dateText: string) => `Tanggal dipilih: ${dateText}`,
    promosLoadingMore: 'Memuat promo lainnya…',
    campaignsEmptySection: 'Belum ada kampanye pada bagian ini.',
    campaignCoveragePeriod: 'Periode berlaku',
    campaignStoreRegion: 'Toko & wilayah',
    campaignKeyboardHint: 'Gunakan tombol Panah Kiri / Kanan untuk berpindah halaman brosur.',
    campaignZoomDialogTitle: 'Pratinjau Brosur Penuh',
    campaignNoOffersYet: 'Belum ada promo aktif yang ditampilkan untuk kampanye ini.',
    campaignArchivedNotice:
      'Kampanye ini tidak sedang aktif sehingga promonya tidak ditayangkan sebagai promo berlaku.',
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
    promosApplyDate: 'Apply date',
    promosDateApplyRange: 'Apply range',
    promosDateModalTitle: 'Pick valid date',
    promosDateModalDesc: 'Show promos active on a specific WIB calendar date.',
    promosDateModalDescRange: 'Show promos running across a range of WIB dates.',
    promosDateModeLabel: 'Date mode',
    promosDateModeSingle: 'Single date',
    promosDateModeRange: 'Date range',
    promosDateRangeSummaryEmpty: 'Pick a start date.',
    promosDateRangeSummaryStart: (dateText: string) => `Start ${dateText}. Pick an end date.`,
    promosDateRangeSummaryComplete: (rangeText: string) => `Selected range: ${rangeText}`,
    promosDatePresetNext7: 'Next 7 days',
    promosToday: 'Today',
    promosPrevMonth: 'Previous month',
    promosNextMonth: 'Next month',
    promosSelectedDateLabel: (dateText: string) => `Selected date: ${dateText}`,
    promosLoadingMore: 'Loading more promos…',
    campaignsEmptySection: 'No campaigns in this section yet.',
    campaignCoveragePeriod: 'Validity window',
    campaignStoreRegion: 'Store & region',
    campaignKeyboardHint: 'Use Left / Right Arrow keys to move between brochure pages.',
    campaignZoomDialogTitle: 'Full Brochure View',
    campaignNoOffersYet: 'No active promos are currently displayed for this campaign.',
    campaignArchivedNotice:
      'This campaign is not currently active, so its promos are not shown as live promos.',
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
