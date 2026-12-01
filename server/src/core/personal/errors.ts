import { newId, type PersonalLocale } from '../../domain'
import * as repository from './repository'
import type {
  ListSource,
  PersonalTx,
  ShoppingListItemRow,
  ShoppingListRow,
  UserSettingsRow,
  WatchlistItemRow,
  WatchlistRow,
} from './repository'

export const DEFAULT_WATCHLIST_NAME = 'Favorit'
export const DEFAULT_LIST_NAME = 'Belanja'
export const DEFAULT_SEPARATE_IMPORT_LIST_NAME = 'Impor Perangkat'

export class VersionConflictError extends Error {
  readonly name = 'VersionConflictError'
}

export class LimitExceededError extends Error {
  readonly name = 'LimitExceededError'
  readonly resource: 'lists' | 'list_items' | 'watchlist_items'
  constructor(resource: 'lists' | 'list_items' | 'watchlist_items', message: string) {
    super(message)
    this.resource = resource
  }
}

export class InvalidReferenceError extends Error {
  readonly name = 'InvalidReferenceError'
  readonly kind: 'region' | 'product' | 'offer'
  readonly referenceId: string
  constructor(kind: 'region' | 'product' | 'offer', referenceId: string) {
    super(`Unknown ${kind} reference: ${referenceId}`)
    this.kind = kind
    this.referenceId = referenceId
  }
}

export class PersonalNotFoundError extends Error {
  readonly name = 'PersonalNotFoundError'
}

export class CannotDeleteDefaultListError extends Error {
  readonly name = 'CannotDeleteDefaultListError'
}

export class InvalidListItemMutationError extends Error {
  readonly name = 'InvalidListItemMutationError'
}

export class InvalidKeywordError extends Error {
  readonly name = 'InvalidKeywordError'
}

export interface UserSettingsDto {
  locale: PersonalLocale
  retailerRegionId: string | null
  version: number
  updatedAt: string | null
}

export interface WatchlistWithItems {
  watchlist: WatchlistRow
  items: WatchlistItemRow[]
}

export interface ShoppingListWithItems {
  list: ShoppingListRow
  items: ShoppingListItemRow[]
}

export interface ImportCommitInput {
  snapshot: import('../../domain').GuestSnapshotInput
  applySettings: boolean
  importWatchlist: boolean
  shoppingStrategy: 'none' | 'merge_append' | 'separate_list'
  separateListName?: string
}

export interface ImportReceipt {
  settingsApplied: boolean
  skippedInvalidRetailerRegionId: string | null
  watchlist: {
    watchlistId: string | null
    addedCount: number
    skippedAlreadyPresentCount: number
    skippedInvalidProductIds: string[]
  }
  shopping: {
    strategy: 'none' | 'merge_append' | 'separate_list'
    listId: string | null
    addedCount: number
    skippedAlreadyPresentCount: number
    skippedInvalidOfferIds: string[]
    skippedInvalidProductIds: string[]
  }
}

export interface PersonalExportPayload {
  schemaVersion: 1
  exportedAt: string
  account: {
    userId: string
    email: string | null
    roles: string[]
  }
  settings: UserSettingsDto
  watchlists: Array<{
    id: string
    name: string
    isDefault: boolean
    version: number
    createdAt: string
    updatedAt: string
    items: Array<{
      id: string
      kind: 'product' | 'keyword'
      productId: string | null
      keyword: string | null
      keywordNormalized: string | null
      version: number
      createdAt: string
      updatedAt: string
    }>
  }>
  lists: Array<{
    id: string
    name: string
    isDefault: boolean
    source: ListSource
    version: number
    createdAt: string
    updatedAt: string
    items: Array<{
      id: string
      kind: 'offer' | 'product' | 'custom'
      offerId: string | null
      productId: string | null
      customLabel: string | null
      quantity: number
      unitLabel: string | null
      checked: boolean
      note: string | null
      version: number
      createdAt: string
      updatedAt: string
    }>
  }>
}

export function toSettingsDto(row: UserSettingsRow | null): UserSettingsDto {
  if (row === null) {
    return { locale: 'id', retailerRegionId: null, version: 0, updatedAt: null }
  }
  return {
    locale: row.locale,
    retailerRegionId: row.retailerRegionId,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const bucket = map.get(key) ?? []
    bucket.push(item)
    map.set(key, bucket)
  }
  return map
}

export async function ensureDefaultWatchlist(
  tx: PersonalTx,
  userId: string
): Promise<WatchlistRow> {
  const existing = await repository.findDefaultWatchlist(tx, userId)
  if (existing !== null) return existing
  return repository.insertDefaultWatchlistIfMissing(tx, {
    id: newId(),
    userId,
    name: DEFAULT_WATCHLIST_NAME,
  })
}

export async function ensureDefaultList(tx: PersonalTx, userId: string): Promise<ShoppingListRow> {
  const existing = await repository.findDefaultList(tx, userId)
  if (existing !== null) return existing
  return repository.insertDefaultListIfMissing(tx, {
    id: newId(),
    userId,
    name: DEFAULT_LIST_NAME,
  })
}
