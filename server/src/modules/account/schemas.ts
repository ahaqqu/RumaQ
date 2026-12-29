import * as v from 'valibot'
import { isStrictIsoDate } from '../../core/publication'

export const uuidSchema = v.pipe(v.string(), v.uuid())

export const strictDateSchema = v.pipe(
  v.string(),
  v.check(isStrictIsoDate, 'must be a valid YYYY-MM-DD calendar date')
)

export const signinQuerySchema = v.object({
  return_to: v.optional(v.string()),
  // Profile's switch-account entry (#1218): the only accepted prompt spelling,
  // forwarded so the provider shows its account picker over an existing SSO
  // session. Any other value fails validation.
  prompt: v.optional(v.picklist(['select_account'])),
})

export const hydrationQuerySchema = v.object({
  regionId: v.optional(uuidSchema),
  asOf: v.optional(strictDateSchema),
})

export const itemIdParamSchema = v.object({
  itemId: uuidSchema,
})

export const listIdParamSchema = v.object({
  listId: uuidSchema,
})

export const listItemParamsSchema = v.object({
  listId: uuidSchema,
  itemId: uuidSchema,
})

export const accountErrorSchema = v.object({
  error: v.string(),
  message: v.optional(v.string()),
  kind: v.optional(v.string()),
  moduleKey: v.optional(v.string()),
  referenceId: v.optional(v.string()),
  issues: v.optional(
    v.array(
      v.object({
        path: v.optional(v.string()),
        message: v.string(),
      })
    )
  ),
})

export const localeSchema = v.picklist(['id', 'en'])

export const userSettingsResponseSchema = v.object({
  locale: localeSchema,
  retailerRegionId: v.nullable(v.string()),
  version: v.number(),
  updatedAt: v.nullable(v.string()),
})

export const patchUserSettingsSchema = v.strictObject({
  locale: v.optional(localeSchema),
  retailerRegionId: v.optional(v.nullable(uuidSchema)),
  expectedVersion: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
})

const publicProductImageSchema = v.object({
  sha256Hex: v.string(),
  url: v.nullable(v.string()),
  mimeType: v.string(),
  attribution: v.nullable(v.string()),
  kind: v.picklist(['exact_packshot', 'illustrative_placeholder']),
})

const publicProductSummarySchema = v.object({
  id: v.string(),
  name: v.string(),
  brand: v.nullable(v.string()),
  sizeLabel: v.nullable(v.string()),
  packLabel: v.nullable(v.string()),
  variant: v.nullable(v.string()),
  categorySlug: v.nullable(v.string()),
  image: v.nullable(publicProductImageSchema),
})

const publicPriceSchema = v.object({
  basis: v.picklist(['shelf', 'member']),
  amount: v.string(),
})

const publicEvidenceRefSchema = v.object({
  sha256Hex: v.string(),
  url: v.nullable(v.string()),
  mimeType: v.string(),
  sourceUrl: v.nullable(v.string()),
  attribution: v.nullable(v.string()),
  bbox: v.nullable(v.tuple([v.number(), v.number(), v.number(), v.number()])),
  tileUrl: v.nullable(v.string()),
  pageNo: v.nullable(v.number()),
})

const publicOfferSchema = v.object({
  offerId: v.string(),
  offerVersionId: v.string(),
  publishedByBatchId: v.string(),
  campaignId: v.string(),
  campaignRevisionId: v.string(),
  campaignTitle: v.string(),
  storeSourceId: v.string(),
  storeName: v.string(),
  retailerId: v.string(),
  retailerSlug: v.string(),
  retailerName: v.string(),
  product: publicProductSummarySchema,
  validFrom: v.string(),
  validUntil: v.string(),
  validUntilInclusive: v.string(),
  memberRequired: v.boolean(),
  multiBuyQuantity: v.nullable(v.number()),
  multiBuyTotal: v.nullable(v.boolean()),
  quantityLimit: v.nullable(v.number()),
  referenceBasis: v.nullable(v.picklist(['printed_original', 'dated_prior_approved'])),
  referenceAmount: v.nullable(v.string()),
  pwpMinSpendIdr: v.nullable(v.number()),
  prices: v.array(publicPriceSchema),
  regionIds: v.array(v.string()),
  evidence: v.array(publicEvidenceRefSchema),
  decidedAt: v.nullable(v.string()),
})

export const watchlistItemDtoSchema = v.object({
  id: v.string(),
  watchlistId: v.string(),
  kind: v.picklist(['product', 'keyword']),
  productId: v.nullable(v.string()),
  keyword: v.nullable(v.string()),
  keywordNormalized: v.nullable(v.string()),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
})

export const hydratedWatchlistItemSchema = v.object({
  id: v.string(),
  watchlistId: v.string(),
  kind: v.picklist(['product', 'keyword']),
  productId: v.nullable(v.string()),
  keyword: v.nullable(v.string()),
  keywordNormalized: v.nullable(v.string()),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
  productState: v.nullable(
    v.object({
      exists: v.boolean(),
      status: v.picklist(['current', 'expired', 'withdrawn', 'unknown']),
      product: v.nullable(publicProductSummarySchema),
      currentOfferCount: v.number(),
      currentOffers: v.array(publicOfferSchema),
    })
  ),
  keywordMatch: v.nullable(
    v.object({
      matchCount: v.number(),
      examples: v.array(publicOfferSchema),
    })
  ),
})

export const watchlistsResponseSchema = v.object({
  watchlists: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      isDefault: v.boolean(),
      version: v.number(),
      createdAt: v.string(),
      updatedAt: v.string(),
      items: v.array(hydratedWatchlistItemSchema),
    })
  ),
})

export const addWatchlistItemBodySchema = v.variant('kind', [
  v.strictObject({
    kind: v.literal('product'),
    productId: uuidSchema,
    watchlistId: v.optional(uuidSchema),
  }),
  v.strictObject({
    kind: v.literal('keyword'),
    keyword: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
    watchlistId: v.optional(uuidSchema),
  }),
])

export const addWatchlistItemResponseSchema = v.object({
  item: watchlistItemDtoSchema,
  created: v.boolean(),
})

export const listSummarySchema = v.object({
  id: v.string(),
  name: v.string(),
  isDefault: v.boolean(),
  source: v.picklist(['manual', 'guest_import']),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
})

export const listItemDtoSchema = v.object({
  id: v.string(),
  listId: v.string(),
  kind: v.picklist(['offer', 'product', 'custom']),
  offerId: v.nullable(v.string()),
  productId: v.nullable(v.string()),
  customLabel: v.nullable(v.string()),
  quantity: v.number(),
  unitLabel: v.nullable(v.string()),
  checked: v.boolean(),
  note: v.nullable(v.string()),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
})

export const hydratedListItemSchema = v.object({
  id: v.string(),
  listId: v.string(),
  kind: v.picklist(['offer', 'product', 'custom']),
  offerId: v.nullable(v.string()),
  productId: v.nullable(v.string()),
  customLabel: v.nullable(v.string()),
  quantity: v.number(),
  unitLabel: v.nullable(v.string()),
  checked: v.boolean(),
  note: v.nullable(v.string()),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
  offerStatus: v.nullable(v.picklist(['current', 'expired', 'withdrawn', 'hidden'])),
  offer: v.nullable(publicOfferSchema),
  currentPrices: v.array(publicPriceSchema),
  productState: v.nullable(
    v.object({
      exists: v.boolean(),
      status: v.picklist(['current', 'expired', 'withdrawn', 'unknown']),
      product: v.nullable(publicProductSummarySchema),
      currentOfferCount: v.number(),
      currentOffers: v.array(publicOfferSchema),
    })
  ),
})

export const listsResponseSchema = v.object({
  lists: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      isDefault: v.boolean(),
      source: v.picklist(['manual', 'guest_import']),
      version: v.number(),
      createdAt: v.string(),
      updatedAt: v.string(),
      items: v.array(hydratedListItemSchema),
    })
  ),
})

export const createListBodySchema = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120)),
})

export const patchListBodySchema = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120)),
  expectedVersion: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
})

export const listMutationResponseSchema = v.object({
  list: listSummarySchema,
})

const listItemOptionalFields = {
  quantity: v.optional(v.pipe(v.number(), v.finite(), v.minValue(0.001), v.maxValue(999999))),
  unitLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(40)))),
  checked: v.optional(v.boolean()),
  note: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(300)))),
}

export const addListItemBodySchema = v.variant('kind', [
  v.strictObject({
    kind: v.literal('offer'),
    offerId: uuidSchema,
    productId: v.optional(v.nullable(uuidSchema)),
    ...listItemOptionalFields,
  }),
  v.strictObject({
    kind: v.literal('product'),
    productId: uuidSchema,
    ...listItemOptionalFields,
  }),
  v.strictObject({
    kind: v.literal('custom'),
    customLabel: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(160)),
    ...listItemOptionalFields,
  }),
])

export const patchListItemBodySchema = v.strictObject({
  customLabel: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(160))),
  quantity: v.optional(v.pipe(v.number(), v.finite(), v.minValue(0.001), v.maxValue(999999))),
  unitLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(40)))),
  checked: v.optional(v.boolean()),
  note: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(300)))),
  expectedVersion: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
})

export const listItemMutationResponseSchema = v.object({
  item: listItemDtoSchema,
})

const guestWatchItemSchema = v.variant('kind', [
  v.strictObject({
    kind: v.literal('product'),
    productId: uuidSchema,
  }),
  v.strictObject({
    kind: v.literal('keyword'),
    keyword: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
  }),
])

const guestShoppingItemSchema = v.variant('kind', [
  v.strictObject({
    kind: v.literal('offer'),
    offerId: uuidSchema,
    productId: v.optional(v.nullable(uuidSchema)),
    ...listItemOptionalFields,
  }),
  v.strictObject({
    kind: v.literal('product'),
    productId: uuidSchema,
    ...listItemOptionalFields,
  }),
  v.strictObject({
    kind: v.literal('custom'),
    customLabel: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(160)),
    ...listItemOptionalFields,
  }),
])

export const guestSnapshotSchema = v.strictObject({
  schemaVersion: v.literal(1),
  settings: v.optional(
    v.strictObject({
      locale: v.optional(localeSchema),
      retailerRegionId: v.optional(v.nullable(uuidSchema)),
    })
  ),
  watchlist: v.optional(v.pipe(v.array(guestWatchItemSchema), v.maxLength(200))),
  shoppingList: v.optional(v.pipe(v.array(guestShoppingItemSchema), v.maxLength(200))),
})

const watchDiffEntrySchema = v.variant('kind', [
  v.strictObject({ kind: v.literal('product'), productId: v.string() }),
  v.strictObject({
    kind: v.literal('keyword'),
    keyword: v.string(),
    keywordNormalized: v.string(),
  }),
])

const shoppingDiffEntrySchema = v.variant('kind', [
  v.strictObject({
    kind: v.literal('offer'),
    offerId: v.string(),
    productId: v.nullable(v.string()),
    quantity: v.number(),
    unitLabel: v.nullable(v.string()),
    checked: v.boolean(),
    note: v.nullable(v.string()),
  }),
  v.strictObject({
    kind: v.literal('product'),
    productId: v.string(),
    quantity: v.number(),
    unitLabel: v.nullable(v.string()),
    checked: v.boolean(),
    note: v.nullable(v.string()),
  }),
  v.strictObject({
    kind: v.literal('custom'),
    customLabel: v.string(),
    quantity: v.number(),
    unitLabel: v.nullable(v.string()),
    checked: v.boolean(),
    note: v.nullable(v.string()),
  }),
])

export const importPreviewResponseSchema = v.object({
  settings: v.object({
    hasExistingSettings: v.boolean(),
    wouldApplyLocale: v.nullable(localeSchema),
    wouldApplyRegionId: v.nullable(v.string()),
    invalidRetailerRegionId: v.nullable(v.string()),
  }),
  watchlist: v.object({
    toAdd: v.array(watchDiffEntrySchema),
    alreadyPresent: v.array(watchDiffEntrySchema),
    invalidProductIds: v.array(v.string()),
    existingCount: v.number(),
    capacityRemaining: v.number(),
  }),
  shoppingList: v.object({
    toAdd: v.array(shoppingDiffEntrySchema),
    alreadyPresent: v.array(shoppingDiffEntrySchema),
    invalidOfferIds: v.array(v.string()),
    invalidProductIds: v.array(v.string()),
    serverDefaultItemCount: v.number(),
    guestItemCount: v.number(),
    hasMaterialConflict: v.boolean(),
    recommendedStrategy: v.picklist(['create_separate_list', 'merge_append']),
  }),
})

export const importCommitBodySchema = v.strictObject({
  snapshot: guestSnapshotSchema,
  applySettings: v.boolean(),
  importWatchlist: v.boolean(),
  shoppingStrategy: v.picklist(['none', 'merge_append', 'separate_list']),
  separateListName: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(120))),
})

export const importCommitResponseSchema = v.object({
  settingsApplied: v.boolean(),
  skippedInvalidRetailerRegionId: v.nullable(v.string()),
  watchlist: v.object({
    watchlistId: v.nullable(v.string()),
    addedCount: v.number(),
    skippedAlreadyPresentCount: v.number(),
    skippedInvalidProductIds: v.array(v.string()),
  }),
  shopping: v.object({
    strategy: v.picklist(['none', 'merge_append', 'separate_list']),
    listId: v.nullable(v.string()),
    addedCount: v.number(),
    skippedAlreadyPresentCount: v.number(),
    skippedInvalidOfferIds: v.array(v.string()),
    skippedInvalidProductIds: v.array(v.string()),
  }),
})

export const personalExportResponseSchema = v.object({
  schemaVersion: v.literal(1),
  exportedAt: v.string(),
  account: v.object({
    userId: v.string(),
    email: v.nullable(v.string()),
    roles: v.array(v.string()),
  }),
  settings: userSettingsResponseSchema,
  watchlists: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      isDefault: v.boolean(),
      version: v.number(),
      createdAt: v.string(),
      updatedAt: v.string(),
      items: v.array(
        v.object({
          id: v.string(),
          kind: v.picklist(['product', 'keyword']),
          productId: v.nullable(v.string()),
          keyword: v.nullable(v.string()),
          keywordNormalized: v.nullable(v.string()),
          version: v.number(),
          createdAt: v.string(),
          updatedAt: v.string(),
        })
      ),
    })
  ),
  lists: v.array(
    v.object({
      id: v.string(),
      name: v.string(),
      isDefault: v.boolean(),
      source: v.picklist(['manual', 'guest_import']),
      version: v.number(),
      createdAt: v.string(),
      updatedAt: v.string(),
      items: v.array(
        v.object({
          id: v.string(),
          kind: v.picklist(['offer', 'product', 'custom']),
          offerId: v.nullable(v.string()),
          productId: v.nullable(v.string()),
          customLabel: v.nullable(v.string()),
          quantity: v.number(),
          unitLabel: v.nullable(v.string()),
          checked: v.boolean(),
          note: v.nullable(v.string()),
          version: v.number(),
          createdAt: v.string(),
          updatedAt: v.string(),
        })
      ),
    })
  ),
})

// --- Household & optional modules (Milestone 8.1) ---

export const householdModuleKeyParamSchema = v.object({
  moduleKey: v.pipe(v.string(), v.minLength(1), v.maxLength(40)),
})

export const householdMemberRoleSchema = v.picklist(['owner', 'admin', 'member'])

export const shippedHouseholdModuleKeySchema = v.picklist(['pantry'])

export const householdSummarySchema = v.object({
  id: v.string(),
  name: v.string(),
  role: householdMemberRoleSchema,
  version: v.number(),
})

export const householdModuleStateSchema = v.object({
  moduleKey: shippedHouseholdModuleKeySchema,
  enabled: v.boolean(),
  enabledAt: v.nullable(v.string()),
  disabledAt: v.nullable(v.string()),
  retainedItemCount: v.number(),
  version: v.number(),
})

export const householdOverviewResponseSchema = v.object({
  household: householdSummarySchema,
  modules: v.array(householdModuleStateSchema),
})

export const patchHouseholdModuleBodySchema = v.strictObject({
  enabled: v.boolean(),
  expectedVersion: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
})

export const householdModuleMutationResponseSchema = v.object({
  module: householdModuleStateSchema,
})

export const householdModuleExportResponseSchema = v.object({
  schemaVersion: v.literal(1),
  moduleKey: shippedHouseholdModuleKeySchema,
  householdId: v.string(),
  exportedAt: v.string(),
  data: v.record(v.string(), v.unknown()),
})

export const purgeHouseholdModuleBodySchema = v.strictObject({
  confirmModuleKey: v.pipe(v.string(), v.minLength(1), v.maxLength(40)),
  confirmText: v.pipe(v.string(), v.minLength(1), v.maxLength(40)),
  disableAfterPurge: v.optional(v.boolean()),
})

export const purgeHouseholdModuleResponseSchema = v.object({
  moduleKey: shippedHouseholdModuleKeySchema,
  deletedCount: v.number(),
  purgedAt: v.string(),
  enabled: v.boolean(),
})

// --- Household Pantry (Milestone 8.2) ---

export const pantryStorageLocationSchema = v.picklist(['fridge', 'freezer', 'pantry', 'other'])
export const pantryItemStatusSchema = v.picklist(['active', 'consumed'])
export const pantryExpiryStatusSchema = v.picklist([
  'expired',
  'expiring_urgent',
  'expiring_soon',
  'safe',
  'undated',
])

export const pantryItemsQuerySchema = v.object({
  status: v.optional(v.picklist(['active', 'consumed', 'all'])),
  location: v.optional(pantryStorageLocationSchema),
  q: v.optional(v.pipe(v.string(), v.maxLength(120))),
  asOf: v.optional(strictDateSchema),
})

export const pantryCatalogSearchQuerySchema = v.object({
  q: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
  limit: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^\d+$/),
      v.check((raw) => {
        const n = Number(raw)
        return n >= 1 && n <= 15
      }, 'must be an integer between 1 and 15')
    )
  ),
})

export const deletePantryItemQuerySchema = v.object({
  expectedVersion: v.optional(
    v.pipe(
      v.string(),
      v.regex(/^[1-9]\d*$/),
      v.check((raw) => Number.isSafeInteger(Number(raw)), 'must be a positive integer')
    )
  ),
})

export const createPantryItemBodySchema = v.strictObject({
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(160)),
  productId: v.optional(v.nullable(uuidSchema)),
  quantity: v.optional(v.pipe(v.number(), v.finite(), v.minValue(0.001), v.maxValue(999999))),
  unitLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(40)))),
  storageLocation: v.optional(pantryStorageLocationSchema),
  categorySlug: v.optional(
    v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)))
  ),
  expiresOn: v.optional(v.nullable(strictDateSchema)),
  note: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(300)))),
  asOf: v.optional(strictDateSchema),
})

export const patchPantryItemBodySchema = v.strictObject({
  name: v.optional(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(160))),
  productId: v.optional(v.nullable(uuidSchema)),
  quantity: v.optional(
    v.pipe(
      v.number(),
      v.finite(),
      v.maxValue(999999),
      v.check((n) => n === 0 || n >= 0.001, 'must be 0 or at least 0.001')
    )
  ),
  unitLabel: v.optional(v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(40)))),
  storageLocation: v.optional(pantryStorageLocationSchema),
  categorySlug: v.optional(
    v.nullable(v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)))
  ),
  expiresOn: v.optional(v.nullable(strictDateSchema)),
  status: v.optional(pantryItemStatusSchema),
  note: v.optional(v.nullable(v.pipe(v.string(), v.maxLength(300)))),
  expectedVersion: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
  asOf: v.optional(strictDateSchema),
})

export const hydratedPantryItemSchema = v.object({
  id: v.string(),
  householdId: v.string(),
  productId: v.nullable(v.string()),
  product: v.nullable(publicProductSummarySchema),
  name: v.string(),
  quantity: v.number(),
  unitLabel: v.nullable(v.string()),
  storageLocation: pantryStorageLocationSchema,
  categorySlug: v.nullable(v.string()),
  taxonomyVersion: v.nullable(v.string()),
  expiresOn: v.nullable(v.string()),
  expiryStatus: pantryExpiryStatusSchema,
  daysUntilExpiry: v.nullable(v.number()),
  status: pantryItemStatusSchema,
  consumedAt: v.nullable(v.string()),
  note: v.nullable(v.string()),
  version: v.number(),
  createdAt: v.string(),
  updatedAt: v.string(),
})

export const pantrySummarySchema = v.object({
  activeCount: v.number(),
  expiredCount: v.number(),
  expiringUrgentCount: v.number(),
  expiringSoonCount: v.number(),
  consumedCount: v.number(),
})

export const pantryListResponseSchema = v.object({
  items: v.array(hydratedPantryItemSchema),
  summary: pantrySummarySchema,
  urgentThresholdDays: v.number(),
  expiringThresholdDays: v.number(),
  asOfDate: v.string(),
})

export const pantryItemMutationResponseSchema = v.object({
  item: hydratedPantryItemSchema,
})

export const pantryCatalogSearchResponseSchema = v.object({
  products: v.array(publicProductSummarySchema),
})
