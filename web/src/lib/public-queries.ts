import { QueryClient, queryOptions } from '@tanstack/react-query'

export interface PublicOfferPrice {
  basis: 'shelf' | 'member'
  amount: string
}

export interface PublicOfferSummary {
  offerId: string
  offerVersionId: string
  campaignRevisionId: string
  storeSourceId: string
  validFrom: string
  validUntil: string
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  prices: PublicOfferPrice[]
  regionIds: string[]
  evidenceSha256Hex: string[]
}

export interface PublicHomeData {
  nextTransitionAt: string
  verifiedOfferCount: number
  offers: PublicOfferSummary[]
}

export interface PublicCampaignDetailData {
  status: 'current' | 'not_found'
  campaignId: string
  nextTransitionAt: string
  offers: PublicOfferSummary[]
}

export interface PublicProductDetailData {
  status: 'current' | 'not_found'
  productId: string
  nextTransitionAt: string
  offers: PublicOfferSummary[]
}

export function createWebQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        retry: false,
      },
    },
  })
}

export const publicHomeQueryKey = ['public', 'home'] as const

export function publicHomeQueryOptions() {
  return queryOptions<PublicHomeData>({
    queryKey: publicHomeQueryKey,
    queryFn: async () => ({
      nextTransitionAt: '',
      verifiedOfferCount: 0,
      offers: [],
    }),
  })
}

export function publicCampaignQueryOptions(campaignId: string) {
  return queryOptions<PublicCampaignDetailData>({
    queryKey: ['public', 'campaign', campaignId] as const,
    queryFn: async () => ({
      status: 'not_found',
      campaignId,
      nextTransitionAt: '',
      offers: [],
    }),
  })
}

export function publicProductQueryOptions(productId: string) {
  return queryOptions<PublicProductDetailData>({
    queryKey: ['public', 'product', productId] as const,
    queryFn: async () => ({
      status: 'not_found',
      productId,
      nextTransitionAt: '',
      offers: [],
    }),
  })
}
