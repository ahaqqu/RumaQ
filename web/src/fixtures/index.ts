import {
  ADMIN_REVIEW_FIXTURE_DEFAULT,
  ADMIN_REVIEW_FIXTURE_MISSING_COST,
  type AdminPublicationPreviewFixture,
  type AdminQueueItem,
  type AdminQueueTab,
  type AdminReviewFixtureSet,
} from './admin-fixtures'
import {
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  buildFixtureMarketBenchmarkDetail,
  fixtureCategoryCounts,
  getCatalogFixture,
  type CatalogFixtureSet,
  type PublicCampaignDetailDto,
  type PublicCampaignSummaryDto,
  type PublicCampaignsDto,
  type PublicHomeDto,
  type PublicMarketBenchmarkCommodityDto,
  type PublicMarketBenchmarkDetailDto,
  type PublicMarketBenchmarkHistoryPointDto,
  type PublicMarketBenchmarksDto,
  type PublicMetaDto,
  type PublicOfferDto,
  type PublicOffersDto,
  type PublicProductDetailDto,
  type PublicProductMarketBenchmarkDto,
} from './catalog-fixtures'
import { FIXTURE_KEYS, type FixtureErrorSubMode, type FixtureKey } from './types'

export {
  ADMIN_REVIEW_FIXTURE_DEFAULT,
  ADMIN_REVIEW_FIXTURE_MISSING_COST,
  FIXTURE_KEYS,
  FIXTURE_REGION_JKT_ID,
  FIXTURE_REGION_SBY_ID,
  buildFixtureMarketBenchmarkDetail,
  fixtureCategoryCounts,
  getCatalogFixture,
}
export type {
  AdminPublicationPreviewFixture,
  AdminQueueItem,
  AdminQueueTab,
  AdminReviewFixtureSet,
  CatalogFixtureSet,
  FixtureErrorSubMode,
  FixtureKey,
  PublicCampaignDetailDto,
  PublicCampaignSummaryDto,
  PublicCampaignsDto,
  PublicHomeDto,
  PublicMarketBenchmarkCommodityDto,
  PublicMarketBenchmarkDetailDto,
  PublicMarketBenchmarkHistoryPointDto,
  PublicMarketBenchmarksDto,
  PublicMetaDto,
  PublicOfferDto,
  PublicOffersDto,
  PublicProductDetailDto,
  PublicProductMarketBenchmarkDto,
}

export function getAdminFixture(key: FixtureKey | null): AdminReviewFixtureSet {
  if (key === 'missing-cost') {
    return ADMIN_REVIEW_FIXTURE_MISSING_COST
  }
  return ADMIN_REVIEW_FIXTURE_DEFAULT
}
