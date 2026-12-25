import type { PantryExpiryState, PantryItemStatus, PantryStorageLocation } from '../../domain'
import type { PublicProductSummary } from '../publication'

export class PantryItemNotFoundError extends Error {
  readonly name = 'PantryItemNotFoundError'
  constructor(message = 'Pantry item not found') {
    super(message)
  }
}

export class PantryVersionConflictError extends Error {
  readonly name = 'PantryVersionConflictError'
  constructor(message = 'Pantry item version mismatch') {
    super(message)
  }
}

export class PantryLimitExceededError extends Error {
  readonly name = 'PantryLimitExceededError'
  constructor(message = 'Pantry item limit reached for this household') {
    super(message)
  }
}

export class PantryInvalidInputError extends Error {
  readonly name = 'PantryInvalidInputError'
  constructor(message: string) {
    super(message)
  }
}

export class PantryInvalidReferenceError extends Error {
  readonly name = 'PantryInvalidReferenceError'
  readonly kind: 'product' | 'category'
  readonly referenceId: string
  constructor(kind: 'product' | 'category', referenceId: string, message?: string) {
    super(message ?? `Invalid or unavailable ${kind} reference: ${referenceId}`)
    this.kind = kind
    this.referenceId = referenceId
  }
}

export interface HydratedPantryItemDto {
  id: string
  householdId: string
  productId: string | null
  product: PublicProductSummary | null
  name: string
  quantity: number
  unitLabel: string | null
  storageLocation: PantryStorageLocation
  categorySlug: string | null
  taxonomyVersion: string | null
  expiresOn: string | null
  expiryStatus: PantryExpiryState
  daysUntilExpiry: number | null
  status: PantryItemStatus
  consumedAt: string | null
  note: string | null
  version: number
  createdAt: string
  updatedAt: string
}

export interface PantrySummaryDto {
  activeCount: number
  expiredCount: number
  expiringUrgentCount: number
  expiringSoonCount: number
  consumedCount: number
}

export interface PantryListResultDto {
  items: HydratedPantryItemDto[]
  summary: PantrySummaryDto
  urgentThresholdDays: number
  expiringThresholdDays: number
  asOfDate: string
}

export interface PantryExportItemDto {
  id: string
  productId: string | null
  name: string
  quantity: number
  unitLabel: string | null
  storageLocation: PantryStorageLocation
  categorySlug: string | null
  taxonomyVersion: string | null
  expiresOn: string | null
  status: PantryItemStatus
  consumedAt: string | null
  note: string | null
  version: number
  createdAt: string
  updatedAt: string
}
