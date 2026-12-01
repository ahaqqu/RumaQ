export type AdminQueueTab = 'coverage' | 'extraction' | 'identity' | 'category' | 'publication'

export interface AdminQueueItem {
  id: string
  queue: AdminQueueTab
  title: string
  storeName: string
  campaignTitle: string
  pageNo: number
  officialSourceUrl: string
  evidenceImageUrl: string | null
  tileBox: { xPct: number; yPct: number; wPct: number; hPct: number }
  rawModelJson: Record<string, unknown>
  normalizedFields: Record<string, string | number | boolean | null>
  candidateIdentities: Array<{
    productId: string
    brand: string | null
    name: string
    sizeLabel: string | null
    confidenceLabel: string
  }>
}

export interface AdminPublicationPreviewFixture {
  batchId: string
  campaignTitle: string
  storeName: string
  validFrom: string
  validUntilInclusive: string
  additions: number
  removals: number
  corrections: number
  acceptedOffers: number
  providerCostIdr: number | null
  excludedItems: Array<{ label: string; reasonCode: string }>
}

export interface AdminReviewFixtureSet {
  items: AdminQueueItem[]
  publicationPreview: AdminPublicationPreviewFixture
}

const ADMIN_PAGE_SVG =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560"><rect width="400" height="560" fill="#FAF6F0"/><rect x="20" y="20" width="360" height="80" rx="8" fill="#211C19"/><text x="36" y="68" fill="#FAF6F0" font-family="sans-serif" font-size="22" font-weight="700">Brosur Superindo Hal. 1</text><rect x="28" y="130" width="164" height="180" rx="8" fill="#FFFFFF" stroke="#C20E56" stroke-width="3"/><text x="40" y="170" fill="#211C19" font-family="sans-serif" font-size="16" font-weight="700">Sania 2L</text><text x="40" y="210" fill="#980942" font-family="sans-serif" font-size="22" font-weight="800">Rp 34.900</text></svg>'
  )

export const ADMIN_REVIEW_FIXTURE_DEFAULT: AdminReviewFixtureSet = {
  items: [
    {
      id: 'cov-1',
      queue: 'coverage',
      title: 'Katalog Mingguan Superindo — kelengkapan halaman 1–2',
      storeName: 'Superindo',
      campaignTitle: 'Katalog Mingguan Superindo',
      pageNo: 1,
      officialSourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
      evidenceImageUrl: ADMIN_PAGE_SVG,
      tileBox: { xPct: 7, yPct: 23, wPct: 41, hPct: 32 },
      rawModelJson: { detectedPages: 2, declaredPages: 2, missingPages: [] },
      normalizedFields: { coverageState: 'complete', pageCount: 2, missingPages: 0 },
      candidateIdentities: [],
    },
    {
      id: 'ext-1',
      queue: 'extraction',
      title: 'Sania Minyak Goreng Pouch 2 L — verifikasi harga & batas beli',
      storeName: 'Superindo',
      campaignTitle: 'Katalog Mingguan Superindo',
      pageNo: 1,
      officialSourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
      evidenceImageUrl: ADMIN_PAGE_SVG,
      tileBox: { xPct: 7, yPct: 23, wPct: 41, hPct: 32 },
      rawModelJson: {
        rawTitle: 'SANIA MINYAK GORENG PCH 2L',
        rawPrice: '34900',
        rawNote: 'Maks. 2 pcs/transaksi',
      },
      normalizedFields: {
        brand: 'Sania',
        name: 'Minyak Goreng Pouch',
        sizeLabel: '2 L',
        shelfPrice: '34900',
        quantityLimit: 2,
      },
      candidateIdentities: [],
    },
    {
      id: 'id-1',
      queue: 'identity',
      title: 'Kandidat identitas baru: Topi Koki Beras Setra Ramos 5 kg',
      storeName: 'Superindo',
      campaignTitle: 'Katalog Mingguan Superindo',
      pageNo: 1,
      officialSourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
      evidenceImageUrl: ADMIN_PAGE_SVG,
      tileBox: { xPct: 52, yPct: 23, wPct: 41, hPct: 32 },
      rawModelJson: {
        proposedBrand: 'Topi Koki',
        proposedName: 'Beras Setra Ramos Premium',
        proposedSize: '5 kg',
      },
      normalizedFields: {
        brand: 'Topi Koki',
        name: 'Beras Setra Ramos Premium',
        sizeLabel: '5 kg',
        packLabel: 'Sak',
      },
      candidateIdentities: [
        {
          productId: '01930000-0000-7000-8000-000000002003',
          brand: 'Topi Koki',
          name: 'Beras Setra Ramos',
          sizeLabel: '5 kg',
          confidenceLabel: 'Kandidat baru — butuh verifikasi manual',
        },
      ],
    },
    {
      id: 'cat-1',
      queue: 'category',
      title: '365 Tisu Wajah 200 sheets — kategori opsional belum ditetapkan',
      storeName: 'Superindo',
      campaignTitle: 'Katalog Mingguan Superindo',
      pageNo: 1,
      officialSourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
      evidenceImageUrl: ADMIN_PAGE_SVG,
      tileBox: { xPct: 7, yPct: 58, wPct: 41, hPct: 28 },
      rawModelJson: { proposedCategorySlug: null },
      normalizedFields: { brand: '365', name: 'Tisu Wajah Lembut', categorySlug: null },
      candidateIdentities: [],
    },
    {
      id: 'pub-1',
      queue: 'publication',
      title: 'Batch Publikasi Superindo 1 Des 2026',
      storeName: 'Superindo',
      campaignTitle: 'Katalog Mingguan Superindo',
      pageNo: 1,
      officialSourceUrl: 'https://www.superindo.co.id/promosi/promo-mingguan',
      evidenceImageUrl: ADMIN_PAGE_SVG,
      tileBox: { xPct: 7, yPct: 23, wPct: 41, hPct: 32 },
      rawModelJson: { batchState: 'pending_approval', acceptedOffers: 4 },
      normalizedFields: {
        additions: 4,
        removals: 0,
        corrections: 1,
        providerCostIdr: 12500,
      },
      candidateIdentities: [],
    },
  ],
  publicationPreview: {
    batchId: '01930000-0000-7000-8000-000000000501',
    campaignTitle: 'Katalog Mingguan Superindo',
    storeName: 'Superindo',
    validFrom: '2026-11-28',
    validUntilInclusive: '2026-12-04',
    additions: 4,
    removals: 0,
    corrections: 1,
    acceptedOffers: 4,
    providerCostIdr: 12500,
    excludedItems: [{ label: 'Tile #12 — harga buram', reasonCode: 'unreadable_price' }],
  },
}

export const ADMIN_REVIEW_FIXTURE_MISSING_COST: AdminReviewFixtureSet = {
  items: ADMIN_REVIEW_FIXTURE_DEFAULT.items,
  publicationPreview: {
    batchId: '01930000-0000-7000-8000-000000000502',
    campaignTitle: 'Katalog Mingguan Superindo (Biaya Belum Tercatat)',
    storeName: 'Superindo',
    validFrom: '2026-11-28',
    validUntilInclusive: '2026-12-04',
    additions: 0,
    removals: 0,
    corrections: 0,
    acceptedOffers: 0,
    providerCostIdr: null,
    excludedItems: [
      { label: 'Tile #3 — batas tanggal tidak valid', reasonCode: 'invalid_validity_window' },
    ],
  },
}
