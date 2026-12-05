import type { AppLocale } from '../../i18n'

export const CATALOG_COPY = {
  id: {
    homeHeroActiveStatus: (count: number) => `${count} promo terverifikasi aktif`,
    homeHeroEmptyStatus: 'Belum ada promo aktif terverifikasi untuk wilayah ini.',
    homeQuickWatchlist: 'Buka Favorit',
    homeQuickShopping: 'Buka Belanja',
    homeManageWatchlist: 'Kelola pantauan',
    homeCampaignsSubtitle: 'Brosur resmi yang sedang berlaku untuk wilayah terpilih.',
    homeSeeAllCampaigns: 'Semua brosur',
    promosScopeAllRegions: 'Semua wilayah',
    promosCategoryLabel: 'Kategori',
    promosStoreLabel: 'Toko',
    promosAllStores: 'Semua toko',
    promosConditionLabel: 'Kondisi harga',
    promosActiveDateChip: (dateText: string) => `Tanggal: ${dateText}`,
    promosClearDate: 'Semua promo aktif',
    promosApplyDate: 'Terapkan tanggal',
    promosDateModalTitle: 'Pilih tanggal berlaku',
    promosDateModalDesc: 'Tampilkan promo yang aktif pada tanggal WIB tertentu.',
    promosDateRangeTitle: 'Filter tanggal',
    promosDateRangeDesc: 'Pilih satu tanggal, atau ketuk dua tanggal untuk rentang hari.',
    promosToday: 'Hari ini',
    promosAllActive: 'Semua promo aktif',
    promosSelectedRangeLabel: (rangeText: string) => `Rentang dipilih: ${rangeText}`,
    promosPrevMonth: 'Bulan sebelumnya',
    promosNextMonth: 'Bulan berikutnya',
    promosSelectedDateLabel: (dateText: string) => `Tanggal dipilih: ${dateText}`,
    promosLoadingMore: 'Memuat promo lainnya…',
    campaignsEmptySection: 'Belum ada kampanye pada bagian ini.',
    campaignsViewDetail: 'Lihat detail & brosur',
    campaignCoveragePeriod: 'Periode berlaku',
    campaignStoreRegion: 'Toko & wilayah',
    campaignKeyboardHint: 'Gunakan tombol Panah Kiri / Kanan untuk berpindah halaman brosur.',
    campaignZoomDialogTitle: 'Pratinjau Brosur Penuh',
    campaignNoOffersYet: 'Belum ada penawaran aktif yang ditampilkan untuk kampanye ini.',
    campaignArchivedNotice:
      'Kampanye ini tidak sedang aktif sehingga penawaran tidak ditayangkan sebagai promo berlaku.',
    campaignBrochureUnavailable: 'Halaman brosur belum tersedia.',
    campaignAttributionFooter: (retailer: string) => `Sumber materi resmi: ${retailer}`,
    productCategoryLabel: 'Kategori',
    productActiveOffersCount: (count: number) => `${count} penawaran terverifikasi berlaku`,
    productArchivedSummary: 'Produk ini tidak memiliki penawaran promo yang sedang aktif saat ini.',
    productLastKnownEnd: (dateText: string) => `Berlaku terakhir hingga ${dateText}`,
    productAddDisabledNonCurrent: 'Penawaran tidak aktif (tidak dapat ditambahkan ke Belanja)',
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
      'Setiap penawaran yang tayang telah melalui pemeriksaan terhadap bukti halaman brosur resmi beserta syarat pembeliannya. Item yang belum lolos pemeriksaan tidak ditampilkan.',
    creditsExploreCampaigns: 'Telusuri brosur resmi',
    creditsExplorePromos: 'Cari promo terverifikasi',
    backToCampaigns: 'Kembali ke daftar brosur',
  },
  en: {
    homeHeroActiveStatus: (count: number) => `${count} active verified promos`,
    homeHeroEmptyStatus: 'No active verified promos published for this region yet.',
    homeQuickWatchlist: 'Open Watchlist',
    homeQuickShopping: 'Open Shopping',
    homeManageWatchlist: 'Manage watchlist',
    homeCampaignsSubtitle: 'Official brochures currently valid for the selected region.',
    homeSeeAllCampaigns: 'All brochures',
    promosScopeAllRegions: 'All regions',
    promosCategoryLabel: 'Category',
    promosStoreLabel: 'Store',
    promosAllStores: 'All stores',
    promosConditionLabel: 'Price condition',
    promosActiveDateChip: (dateText: string) => `Date: ${dateText}`,
    promosClearDate: 'All active promos',
    promosApplyDate: 'Apply date',
    promosDateModalTitle: 'Pick valid date',
    promosDateModalDesc: 'Show promos active on a specific WIB calendar date.',
    promosDateRangeTitle: 'Date filter',
    promosDateRangeDesc: 'Pick one date, or tap two dates for a day range.',
    promosToday: 'Today',
    promosAllActive: 'All active promos',
    promosSelectedRangeLabel: (rangeText: string) => `Selected range: ${rangeText}`,
    promosPrevMonth: 'Previous month',
    promosNextMonth: 'Next month',
    promosSelectedDateLabel: (dateText: string) => `Selected date: ${dateText}`,
    promosLoadingMore: 'Loading more promos…',
    campaignsEmptySection: 'No campaigns in this section yet.',
    campaignsViewDetail: 'View details & brochure',
    campaignCoveragePeriod: 'Validity window',
    campaignStoreRegion: 'Store & region',
    campaignKeyboardHint: 'Use Left / Right Arrow keys to move between brochure pages.',
    campaignZoomDialogTitle: 'Full Brochure View',
    campaignNoOffersYet: 'No active offers are currently displayed for this campaign.',
    campaignArchivedNotice:
      'This campaign is not currently active, so offers are not shown as live promos.',
    campaignBrochureUnavailable: 'Brochure pages are not available yet.',
    campaignAttributionFooter: (retailer: string) => `Official source attribution: ${retailer}`,
    productCategoryLabel: 'Category',
    productActiveOffersCount: (count: number) => `${count} current verified offers`,
    productArchivedSummary: 'This product has no currently active verified promos right now.',
    productLastKnownEnd: (dateText: string) => `Last valid through ${dateText}`,
    productAddDisabledNonCurrent: 'Offer inactive (cannot be added to Shopping)',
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
      'Every published offer is verified against official brochure page evidence and explicit purchase conditions. Unverified items are withheld.',
    creditsExploreCampaigns: 'Browse official brochures',
    creditsExplorePromos: 'Explore verified promos',
    backToCampaigns: 'Back to brochures',
  },
} as const

export function getCatalogCopy(locale: AppLocale) {
  return CATALOG_COPY[locale]
}

export function formatCategorySlugLabel(slug: string): string {
  return slug
    .split('-')
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ')
}
