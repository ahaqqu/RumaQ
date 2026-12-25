import {
  MAX_PANTRY_ITEMS_PER_HOUSEHOLD,
  MAX_PANTRY_QUANTITY,
  MIN_ACTIVE_PANTRY_QUANTITY,
  PANTRY_SOON_DAYS,
  PANTRY_URGENT_DAYS,
  comparePantryItemsForDisplay,
  computePantryExpiry,
  currentWibDate,
  newId,
  type PantryItemStatus,
  type PantryStorageLocation,
} from '../../domain'
import { withTenant, type TenantActor } from '../../platform/db'
import { findCategoryBySlug } from '../categorization'
import {
  HouseholdModuleDisabledError,
  acquireHouseholdModuleWriteLock,
  assertModuleEnabled,
  findPrimaryHousehold,
  type HouseholdModuleHandler,
} from '../households'
import {
  findApprovedProductSummariesByIds,
  searchApprovedProducts,
  type PublicProductSummary,
} from '../publication'
import {
  PantryInvalidInputError,
  PantryInvalidReferenceError,
  PantryItemNotFoundError,
  PantryLimitExceededError,
  PantryVersionConflictError,
  type HydratedPantryItemDto,
  type PantryExportItemDto,
  type PantryListResultDto,
  type PantrySummaryDto,
} from './errors'
import * as repository from './repository'
import type { PantryItemRow, PantrySql, PantryTx } from './repository'

const CURRENT_TAXONOMY_VERSION = 'v0.4'

function normalizeOptionalUnitLabel(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

function normalizeOptionalNote(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  return value.length === 0 ? null : value
}

function toExportItemDto(row: PantryItemRow): PantryExportItemDto {
  return {
    id: row.id,
    productId: row.productId,
    name: row.name,
    quantity: row.quantity,
    unitLabel: row.unitLabel,
    storageLocation: row.storageLocation,
    categorySlug: row.categorySlug,
    taxonomyVersion: row.taxonomyVersion,
    expiresOn: row.expiresOn,
    status: row.status,
    consumedAt: row.consumedAt === null ? null : row.consumedAt.toISOString(),
    note: row.note,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

function toHydratedDto(
  row: PantryItemRow,
  product: PublicProductSummary | null,
  asOfDate: string
): HydratedPantryItemDto {
  const expiry = computePantryExpiry(row.expiresOn, asOfDate)
  return {
    id: row.id,
    householdId: row.householdId,
    productId: row.productId,
    product,
    name: row.name,
    quantity: row.quantity,
    unitLabel: row.unitLabel,
    storageLocation: row.storageLocation,
    categorySlug: row.categorySlug,
    taxonomyVersion: row.taxonomyVersion,
    expiresOn: row.expiresOn,
    expiryStatus: expiry.status,
    daysUntilExpiry: expiry.daysUntilExpiry,
    status: row.status,
    consumedAt: row.consumedAt === null ? null : row.consumedAt.toISOString(),
    note: row.note,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

async function resolveEnabledHouseholdForRead(tx: PantryTx, userId: string): Promise<string> {
  const household = await findPrimaryHousehold(tx, userId)
  if (household === null) {
    throw new HouseholdModuleDisabledError('pantry')
  }
  await assertModuleEnabled(tx, household.id, 'pantry')
  return household.id
}

async function resolveEnabledHouseholdForWrite(tx: PantryTx, userId: string): Promise<string> {
  const household = await findPrimaryHousehold(tx, userId)
  if (household === null) {
    throw new HouseholdModuleDisabledError('pantry')
  }
  // Serialize pantry writes for all member roles with module disable/purge and the 500-item cap check.
  await acquireHouseholdModuleWriteLock(tx, household.id, 'pantry')
  await assertModuleEnabled(tx, household.id, 'pantry')
  return household.id
}

/**
 * Household module lifecycle handler wired into `HouseholdModuleRegistry`
 * at `modules/account` composition time (zero `core/households <-> core/pantry` cycle).
 */
export const pantryModuleHandler: HouseholdModuleHandler = {
  key: 'pantry',
  async countRows(tx, householdId) {
    return repository.countPantryItems(tx, householdId)
  },
  async exportData(tx, householdId) {
    const rows = await repository.listPantryItemsForExport(tx, householdId)
    return {
      schemaVersion: 1,
      items: rows.map(toExportItemDto),
    }
  },
  async purgeData(tx, householdId) {
    const deletedCount = await repository.deleteAllPantryItemsForHousehold(tx, householdId)
    return { deletedCount }
  },
}

export async function listPantryItems(
  sql: PantrySql,
  input: {
    actor: TenantActor
    status?: 'active' | 'consumed' | 'all'
    location?: PantryStorageLocation
    q?: string
    asOf?: string
    publicEvidenceBaseUrl?: string | null
  }
): Promise<PantryListResultDto> {
  const asOfDate = input.asOf ?? currentWibDate()
  const statusFilter = input.status ?? 'active'
  const queryLower = input.q?.trim().toLowerCase() ?? ''

  return sql.begin('read only', (tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const householdId = await resolveEnabledHouseholdForRead(tx2, input.actor.userId)
      const rows = await repository.listPantryItemsForHousehold(tx2, householdId)

      const productIds = rows.map((r) => r.productId).filter((id): id is string => id !== null)
      const productsById =
        productIds.length > 0
          ? await findApprovedProductSummariesByIds(tx2, {
              productIds,
              publicEvidenceBaseUrl: input.publicEvidenceBaseUrl,
            })
          : new Map<string, PublicProductSummary>()

      const summary: PantrySummaryDto = {
        activeCount: 0,
        expiredCount: 0,
        expiringUrgentCount: 0,
        expiringSoonCount: 0,
        consumedCount: 0,
      }

      const items: HydratedPantryItemDto[] = []
      for (const row of rows) {
        const product = row.productId === null ? null : (productsById.get(row.productId) ?? null)
        const dto = toHydratedDto(row, product, asOfDate)

        if (dto.status === 'active') {
          summary.activeCount += 1
          if (dto.expiryStatus === 'expired') summary.expiredCount += 1
          else if (dto.expiryStatus === 'expiring_urgent') summary.expiringUrgentCount += 1
          else if (dto.expiryStatus === 'expiring_soon') summary.expiringSoonCount += 1
        } else {
          summary.consumedCount += 1
        }

        if (statusFilter !== 'all' && dto.status !== statusFilter) continue
        if (input.location !== undefined && dto.storageLocation !== input.location) continue
        if (queryLower.length > 0) {
          const haystack = [
            dto.name,
            dto.note ?? '',
            dto.unitLabel ?? '',
            dto.product?.name ?? '',
            dto.product?.brand ?? '',
          ]
            .join(' ')
            .toLowerCase()
          if (!haystack.includes(queryLower)) continue
        }

        items.push(dto)
      }

      items.sort(comparePantryItemsForDisplay)

      return {
        items,
        summary,
        urgentThresholdDays: PANTRY_URGENT_DAYS,
        expiringThresholdDays: PANTRY_SOON_DAYS,
        asOfDate,
      }
    })
  )
}

export async function createPantryItem(
  sql: PantrySql,
  input: {
    actor: TenantActor
    name: string
    productId?: string | null
    quantity?: number
    unitLabel?: string | null
    storageLocation?: PantryStorageLocation
    categorySlug?: string | null
    expiresOn?: string | null
    note?: string | null
    asOf?: string
    publicEvidenceBaseUrl?: string | null
  }
): Promise<HydratedPantryItemDto> {
  const name = input.name.trim()
  if (name.length === 0 || name.length > 160) {
    throw new PantryInvalidInputError('name must be between 1 and 160 characters')
  }
  const quantity = input.quantity ?? 1
  if (
    !Number.isFinite(quantity) ||
    quantity < MIN_ACTIVE_PANTRY_QUANTITY ||
    quantity > MAX_PANTRY_QUANTITY
  ) {
    throw new PantryInvalidInputError(
      `quantity must be between ${MIN_ACTIVE_PANTRY_QUANTITY} and ${MAX_PANTRY_QUANTITY}`
    )
  }
  const asOfDate = input.asOf ?? currentWibDate()

  return sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const householdId = await resolveEnabledHouseholdForWrite(tx2, input.actor.userId)
      const count = await repository.countPantryItems(tx2, householdId)
      if (count >= MAX_PANTRY_ITEMS_PER_HOUSEHOLD) {
        throw new PantryLimitExceededError(
          `Pantry item limit (${MAX_PANTRY_ITEMS_PER_HOUSEHOLD}) reached for this household`
        )
      }

      const productId = input.productId ?? null
      let product: PublicProductSummary | null = null
      if (productId !== null) {
        const products = await findApprovedProductSummariesByIds(tx2, {
          productIds: [productId],
          publicEvidenceBaseUrl: input.publicEvidenceBaseUrl,
        })
        product = products.get(productId) ?? null
        if (product === null) {
          throw new PantryInvalidReferenceError(
            'product',
            productId,
            'Referenced product does not exist or is not approved'
          )
        }
      }

      let categorySlug: string | null = null
      let taxonomyVersion: string | null = null
      if (input.categorySlug !== undefined) {
        if (input.categorySlug !== null) {
          const cat = await findCategoryBySlug(tx2, input.categorySlug, CURRENT_TAXONOMY_VERSION)
          if (cat === null) {
            throw new PantryInvalidReferenceError(
              'category',
              input.categorySlug,
              `Unknown category slug for taxonomy ${CURRENT_TAXONOMY_VERSION}`
            )
          }
          categorySlug = cat.slug
          taxonomyVersion = cat.taxonomyVersion
        }
      } else if (product !== null && product.categorySlug !== null) {
        categorySlug = product.categorySlug
        taxonomyVersion = CURRENT_TAXONOMY_VERSION
      }

      const inserted = await repository.insertPantryItem(tx2, {
        id: newId(),
        householdId,
        productId,
        name,
        quantity,
        unitLabel: normalizeOptionalUnitLabel(input.unitLabel) ?? null,
        storageLocation: input.storageLocation ?? 'pantry',
        categorySlug,
        taxonomyVersion,
        expiresOn: input.expiresOn ?? null,
        note: normalizeOptionalNote(input.note) ?? null,
        createdByUserId: input.actor.userId,
      })

      return toHydratedDto(inserted, product, asOfDate)
    })
  )
}

export async function updatePantryItem(
  sql: PantrySql,
  input: {
    actor: TenantActor
    itemId: string
    name?: string
    productId?: string | null
    quantity?: number
    unitLabel?: string | null
    storageLocation?: PantryStorageLocation
    categorySlug?: string | null
    expiresOn?: string | null
    status?: PantryItemStatus
    note?: string | null
    expectedVersion?: number
    asOf?: string
    publicEvidenceBaseUrl?: string | null
  }
): Promise<HydratedPantryItemDto> {
  if (input.name !== undefined) {
    const trimmed = input.name.trim()
    if (trimmed.length === 0 || trimmed.length > 160) {
      throw new PantryInvalidInputError('name must be between 1 and 160 characters')
    }
  }
  if (
    input.quantity !== undefined &&
    (!Number.isFinite(input.quantity) ||
      input.quantity < 0 ||
      (input.quantity > 0 && input.quantity < MIN_ACTIVE_PANTRY_QUANTITY) ||
      input.quantity > MAX_PANTRY_QUANTITY)
  ) {
    throw new PantryInvalidInputError(
      `quantity must be 0 or between ${MIN_ACTIVE_PANTRY_QUANTITY} and ${MAX_PANTRY_QUANTITY}`
    )
  }
  const asOfDate = input.asOf ?? currentWibDate()

  return sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const householdId = await resolveEnabledHouseholdForWrite(tx2, input.actor.userId)
      const existing = await repository.findPantryItemById(tx2, householdId, input.itemId, {
        forUpdate: true,
      })
      if (existing === null) {
        throw new PantryItemNotFoundError()
      }
      if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
        throw new PantryVersionConflictError()
      }

      const nextProductId = input.productId === undefined ? existing.productId : input.productId
      let product: PublicProductSummary | null = null
      if (nextProductId !== null) {
        const products = await findApprovedProductSummariesByIds(tx2, {
          productIds: [nextProductId],
          publicEvidenceBaseUrl: input.publicEvidenceBaseUrl,
        })
        product = products.get(nextProductId) ?? null
        if (input.productId !== undefined && input.productId !== null && product === null) {
          throw new PantryInvalidReferenceError(
            'product',
            nextProductId,
            'Referenced product does not exist or is not approved'
          )
        }
      }

      let nextCategorySlug = existing.categorySlug
      let nextTaxonomyVersion = existing.taxonomyVersion
      if (input.categorySlug !== undefined) {
        if (input.categorySlug === null) {
          nextCategorySlug = null
          nextTaxonomyVersion = null
        } else {
          const cat = await findCategoryBySlug(tx2, input.categorySlug, CURRENT_TAXONOMY_VERSION)
          if (cat === null) {
            throw new PantryInvalidReferenceError(
              'category',
              input.categorySlug,
              `Unknown category slug for taxonomy ${CURRENT_TAXONOMY_VERSION}`
            )
          }
          nextCategorySlug = cat.slug
          nextTaxonomyVersion = cat.taxonomyVersion
        }
      } else if (
        input.productId !== undefined &&
        input.productId !== null &&
        existing.categorySlug === null &&
        product !== null &&
        product.categorySlug !== null
      ) {
        nextCategorySlug = product.categorySlug
        nextTaxonomyVersion = CURRENT_TAXONOMY_VERSION
      }

      let nextStatus: PantryItemStatus = existing.status
      let nextQuantity: number = existing.quantity
      let nextConsumedAt: Date | null = existing.consumedAt

      if (input.status === 'active') {
        nextStatus = 'active'
        nextConsumedAt = null
        if (input.quantity !== undefined) {
          if (input.quantity < MIN_ACTIVE_PANTRY_QUANTITY) {
            throw new PantryInvalidInputError(
              `Active pantry items must have quantity at least ${MIN_ACTIVE_PANTRY_QUANTITY}`
            )
          }
          nextQuantity = input.quantity
        } else if (existing.status === 'consumed') {
          nextQuantity = 1
        }
      } else if (input.status === 'consumed') {
        if (input.quantity !== undefined && input.quantity > 0) {
          throw new PantryInvalidInputError('Consumed pantry items must have quantity 0')
        }
        nextStatus = 'consumed'
        nextQuantity = 0
        nextConsumedAt = existing.consumedAt ?? new Date()
      } else if (input.quantity !== undefined) {
        if (existing.status === 'consumed' && input.quantity > 0) {
          throw new PantryInvalidInputError(
            'Consumed pantry items require status: "active" to restock'
          )
        }
        if (existing.status === 'active' && input.quantity === 0) {
          nextStatus = 'consumed'
          nextQuantity = 0
          nextConsumedAt = new Date()
        } else {
          nextQuantity = input.quantity
        }
      }

      const nextName = input.name === undefined ? existing.name : input.name.trim()
      const nextUnitLabel =
        input.unitLabel === undefined
          ? existing.unitLabel
          : (normalizeOptionalUnitLabel(input.unitLabel) ?? null)
      const nextNote =
        input.note === undefined ? existing.note : (normalizeOptionalNote(input.note) ?? null)
      const nextExpiresOn = input.expiresOn === undefined ? existing.expiresOn : input.expiresOn
      const nextLocation =
        input.storageLocation === undefined ? existing.storageLocation : input.storageLocation

      const committed = await repository.updatePantryItem(tx2, {
        householdId,
        itemId: existing.id,
        expectedVersion: existing.version,
        productId: nextProductId,
        name: nextName,
        quantity: nextQuantity,
        unitLabel: nextUnitLabel,
        storageLocation: nextLocation,
        categorySlug: nextCategorySlug,
        taxonomyVersion: nextTaxonomyVersion,
        expiresOn: nextExpiresOn,
        status: nextStatus,
        consumedAt: nextConsumedAt,
        note: nextNote,
        updatedByUserId: input.actor.userId,
      })

      if (committed === null) {
        throw new PantryVersionConflictError()
      }

      return toHydratedDto(committed, product, asOfDate)
    })
  )
}

export async function deletePantryItem(
  sql: PantrySql,
  input: {
    actor: TenantActor
    itemId: string
    expectedVersion?: number
  }
): Promise<void> {
  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const householdId = await resolveEnabledHouseholdForWrite(tx2, input.actor.userId)
      const existing = await repository.findPantryItemById(tx2, householdId, input.itemId, {
        forUpdate: true,
      })
      if (existing === null) {
        throw new PantryItemNotFoundError()
      }
      if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
        throw new PantryVersionConflictError()
      }
      const deleted = await repository.deletePantryItem(
        tx2,
        householdId,
        existing.id,
        existing.version
      )
      if (!deleted) {
        throw new PantryVersionConflictError()
      }
    })
  )
}

export async function searchPantryCatalog(
  sql: PantrySql,
  input: {
    actor: TenantActor
    q: string
    limit: number
    publicEvidenceBaseUrl?: string | null
  }
): Promise<{ products: PublicProductSummary[] }> {
  return sql.begin('read only', (tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      await resolveEnabledHouseholdForRead(tx2, input.actor.userId)
      const products = await searchApprovedProducts(tx2, {
        q: input.q,
        limit: input.limit,
        publicEvidenceBaseUrl: input.publicEvidenceBaseUrl,
      })
      return { products }
    })
  )
}
