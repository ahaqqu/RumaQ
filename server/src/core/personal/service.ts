import {
  MAX_ITEMS_PER_LIST,
  MAX_ITEMS_PER_WATCHLIST,
  MAX_LISTS_PER_USER,
  computeImportDiff,
  newId,
  normalizeWatchKeyword,
  type GuestSnapshotInput,
  type ImportDiffResult,
  type PersonalLocale,
} from '../../domain'
import { withTenant, type TenantActor } from '../../platform/db'
import * as repository from './repository'
import type {
  ListSource,
  PersonalSql,
  PersonalTx,
  ShoppingListItemRow,
  ShoppingListRow,
  UserSettingsRow,
  WatchlistItemRow,
  WatchlistRow,
} from './repository'

const DEFAULT_WATCHLIST_NAME = 'Favorit'
const DEFAULT_LIST_NAME = 'Belanja'
const DEFAULT_SEPARATE_IMPORT_LIST_NAME = 'Impor Perangkat'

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
  snapshot: GuestSnapshotInput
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

function toSettingsDto(row: UserSettingsRow | null): UserSettingsDto {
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

async function ensureDefaultWatchlist(tx: PersonalTx, userId: string): Promise<WatchlistRow> {
  const existing = await repository.findDefaultWatchlist(tx, userId)
  if (existing !== null) return existing
  return repository.insertDefaultWatchlistIfMissing(tx, {
    id: newId(),
    userId,
    name: DEFAULT_WATCHLIST_NAME,
  })
}

async function ensureDefaultList(tx: PersonalTx, userId: string): Promise<ShoppingListRow> {
  const existing = await repository.findDefaultList(tx, userId)
  if (existing !== null) return existing
  return repository.insertDefaultListIfMissing(tx, {
    id: newId(),
    userId,
    name: DEFAULT_LIST_NAME,
  })
}

async function collectSnapshotReferenceSets(
  tx: PersonalTx,
  snapshot: GuestSnapshotInput
): Promise<{
  validRegionIds: Set<string>
  validProductIds: Set<string>
  validOfferIds: Set<string>
}> {
  const regionIds: string[] = []
  if (typeof snapshot.settings?.retailerRegionId === 'string') {
    regionIds.push(snapshot.settings.retailerRegionId)
  }
  const productIdSet = new Set<string>()
  const offerIdSet = new Set<string>()
  for (const w of snapshot.watchlist ?? []) {
    if (w.kind === 'product' && w.productId !== undefined) productIdSet.add(w.productId)
  }
  for (const item of snapshot.shoppingList ?? []) {
    if (item.kind === 'offer' && item.offerId !== undefined) {
      offerIdSet.add(item.offerId)
      if (typeof item.productId === 'string') productIdSet.add(item.productId)
    } else if (item.kind === 'product' && typeof item.productId === 'string') {
      productIdSet.add(item.productId)
    }
  }
  const [validRegionIds, validProductIds, validOfferIds] = await Promise.all([
    repository.findExistingRegionIds(tx, regionIds),
    repository.findExistingProductIds(tx, [...productIdSet]),
    repository.findExistingOfferIds(tx, [...offerIdSet]),
  ])
  return { validRegionIds, validProductIds, validOfferIds }
}

/** Reads the user's saved settings (returning defaults when no row exists yet). */
export async function getUserSettings(
  sql: PersonalSql,
  actor: TenantActor
): Promise<UserSettingsDto> {
  return sql.begin('read only', (tx) =>
    withTenant(tx, actor, async (tx2) => {
      const row = await repository.findUserSettings(tx2, actor.userId)
      return toSettingsDto(row)
    })
  )
}

/** Upserts or updates user settings with optional optimistic concurrency check. */
export async function patchUserSettings(
  sql: PersonalSql,
  actor: TenantActor,
  input: {
    locale?: PersonalLocale
    retailerRegionId?: string | null
    expectedVersion?: number
  }
): Promise<UserSettingsDto> {
  return sql.begin((tx) =>
    withTenant(tx, actor, async (tx2) => {
      if (typeof input.retailerRegionId === 'string') {
        const valid = await repository.findExistingRegionIds(tx2, [input.retailerRegionId])
        if (!valid.has(input.retailerRegionId)) {
          throw new InvalidReferenceError('region', input.retailerRegionId)
        }
      }
      await repository.lockUserRow(tx2, actor.userId)
      const existing = await repository.findUserSettings(tx2, actor.userId)
      if (existing === null) {
        if (input.expectedVersion !== undefined && input.expectedVersion !== 0) {
          throw new VersionConflictError('Settings row does not exist for expectedVersion')
        }
        const inserted = await repository.insertUserSettings(tx2, {
          userId: actor.userId,
          locale: input.locale ?? 'id',
          retailerRegionId: input.retailerRegionId ?? null,
        })
        if (inserted === null) {
          throw new VersionConflictError('Concurrent settings creation conflict')
        }
        return toSettingsDto(inserted)
      }
      if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
        throw new VersionConflictError('Settings version mismatch')
      }
      const nextLocale = input.locale ?? existing.locale
      const nextRegionId =
        input.retailerRegionId !== undefined ? input.retailerRegionId : existing.retailerRegionId
      const updated = await repository.updateUserSettings(tx2, {
        userId: actor.userId,
        locale: nextLocale,
        retailerRegionId: nextRegionId,
        expectedVersion: input.expectedVersion,
      })
      if (updated === null) {
        throw new VersionConflictError('Settings version mismatch')
      }
      return toSettingsDto(updated)
    })
  )
}

/** Lists all personal watchlists and items, lazily creating the default watchlist on first access. */
export async function listUserWatchlistsWithItems(
  sql: PersonalSql,
  actor: TenantActor
): Promise<{ watchlists: WatchlistWithItems[]; settingsRegionId: string | null }> {
  const initial = await sql.begin('read only', (tx) =>
    withTenant(tx, actor, async (tx2) => {
      const [watchlists, items, settings] = await Promise.all([
        repository.listWatchlists(tx2, actor.userId),
        repository.listWatchlistItems(tx2, actor.userId),
        repository.findUserSettings(tx2, actor.userId),
      ])
      return { watchlists, items, settingsRegionId: settings?.retailerRegionId ?? null }
    })
  )
  let watchlists = initial.watchlists
  if (!watchlists.some((w) => w.isDefault)) {
    watchlists = await sql.begin((tx) =>
      withTenant(tx, actor, async (tx2) => {
        await repository.lockUserRow(tx2, actor.userId)
        await ensureDefaultWatchlist(tx2, actor.userId)
        return repository.listWatchlists(tx2, actor.userId)
      })
    )
  }
  const byWatchlist = new Map<string, WatchlistItemRow[]>()
  for (const item of initial.items) {
    const bucket = byWatchlist.get(item.watchlistId) ?? []
    bucket.push(item)
    byWatchlist.set(item.watchlistId, bucket)
  }
  return {
    watchlists: watchlists.map((watchlist) => ({
      watchlist,
      items: byWatchlist.get(watchlist.id) ?? [],
    })),
    settingsRegionId: initial.settingsRegionId,
  }
}

/** Adds a product or keyword watch item idempotently to the target or default watchlist. */
export async function addWatchlistItem(
  sql: PersonalSql,
  actor: TenantActor,
  input:
    | { kind: 'product'; productId: string; watchlistId?: string }
    | { kind: 'keyword'; keyword: string; watchlistId?: string }
): Promise<{ item: WatchlistItemRow; created: boolean }> {
  return sql.begin((tx) =>
    withTenant(tx, actor, async (tx2) => {
      let targetWatchlist: WatchlistRow | null
      if (input.watchlistId !== undefined) {
        targetWatchlist = await repository.lockWatchlist(tx2, actor.userId, input.watchlistId)
        if (targetWatchlist === null) {
          throw new PersonalNotFoundError('Watchlist not found')
        }
      } else {
        await repository.lockUserRow(tx2, actor.userId)
        const ensured = await ensureDefaultWatchlist(tx2, actor.userId)
        targetWatchlist = await repository.lockWatchlist(tx2, actor.userId, ensured.id)
        if (targetWatchlist === null) {
          throw new PersonalNotFoundError('Watchlist not found')
        }
      }

      if (input.kind === 'product') {
        const valid = await repository.findExistingProductIds(tx2, [input.productId])
        if (!valid.has(input.productId)) {
          throw new InvalidReferenceError('product', input.productId)
        }
        const existing = await repository.findWatchlistProductItem(
          tx2,
          targetWatchlist.id,
          input.productId
        )
        if (existing !== null) {
          return { item: existing, created: false }
        }
        const count = await repository.countWatchlistItems(tx2, targetWatchlist.id)
        if (count >= MAX_ITEMS_PER_WATCHLIST) {
          throw new LimitExceededError(
            'watchlist_items',
            `Watchlist cannot exceed ${MAX_ITEMS_PER_WATCHLIST} items`
          )
        }
        const inserted = await repository.insertWatchlistProductItem(tx2, {
          id: newId(),
          userId: actor.userId,
          watchlistId: targetWatchlist.id,
          productId: input.productId,
        })
        if (inserted !== null) {
          return { item: inserted, created: true }
        }
        const raced = await repository.findWatchlistProductItem(
          tx2,
          targetWatchlist.id,
          input.productId
        )
        if (raced === null) {
          throw new Error('Watchlist product item insert conflicted but row missing')
        }
        return { item: raced, created: false }
      }

      const cleanedKeyword = input.keyword.trim().replace(/\s+/g, ' ')
      const normalized = normalizeWatchKeyword(input.keyword)
      if (cleanedKeyword === '' || normalized === '') {
        throw new InvalidKeywordError('Keyword must not be blank')
      }
      const existing = await repository.findWatchlistKeywordItem(
        tx2,
        targetWatchlist.id,
        normalized
      )
      if (existing !== null) {
        return { item: existing, created: false }
      }
      const count = await repository.countWatchlistItems(tx2, targetWatchlist.id)
      if (count >= MAX_ITEMS_PER_WATCHLIST) {
        throw new LimitExceededError(
          'watchlist_items',
          `Watchlist cannot exceed ${MAX_ITEMS_PER_WATCHLIST} items`
        )
      }
      const inserted = await repository.insertWatchlistKeywordItem(tx2, {
        id: newId(),
        userId: actor.userId,
        watchlistId: targetWatchlist.id,
        keyword: cleanedKeyword,
        keywordNormalized: normalized,
      })
      if (inserted !== null) {
        return { item: inserted, created: true }
      }
      const raced = await repository.findWatchlistKeywordItem(tx2, targetWatchlist.id, normalized)
      if (raced === null) {
        throw new Error('Watchlist keyword item insert conflicted but row missing')
      }
      return { item: raced, created: false }
    })
  )
}

/** Deletes a watchlist item owned by the user; returns false if absent. */
export async function removeWatchlistItem(
  sql: PersonalSql,
  actor: TenantActor,
  itemId: string
): Promise<boolean> {
  return sql.begin((tx) =>
    withTenant(tx, actor, (tx2) => repository.deleteWatchlistItem(tx2, actor.userId, itemId))
  )
}

/** Lists all personal shopping lists and items, lazily creating the default list on first access. */
export async function listUserShoppingListsWithItems(
  sql: PersonalSql,
  actor: TenantActor
): Promise<{ lists: ShoppingListWithItems[]; settingsRegionId: string | null }> {
  const initial = await sql.begin('read only', (tx) =>
    withTenant(tx, actor, async (tx2) => {
      const [lists, items, settings] = await Promise.all([
        repository.listShoppingLists(tx2, actor.userId),
        repository.listShoppingListItems(tx2, actor.userId),
        repository.findUserSettings(tx2, actor.userId),
      ])
      return { lists, items, settingsRegionId: settings?.retailerRegionId ?? null }
    })
  )
  let lists = initial.lists
  if (!lists.some((l) => l.isDefault)) {
    lists = await sql.begin((tx) =>
      withTenant(tx, actor, async (tx2) => {
        await repository.lockUserRow(tx2, actor.userId)
        await ensureDefaultList(tx2, actor.userId)
        return repository.listShoppingLists(tx2, actor.userId)
      })
    )
  }
  const byList = new Map<string, ShoppingListItemRow[]>()
  for (const item of initial.items) {
    const bucket = byList.get(item.listId) ?? []
    bucket.push(item)
    byList.set(item.listId, bucket)
  }
  return {
    lists: lists.map((list) => ({
      list,
      items: byList.get(list.id) ?? [],
    })),
    settingsRegionId: initial.settingsRegionId,
  }
}

/** Creates a non-default personal shopping list up to MAX_LISTS_PER_USER. */
export async function createShoppingList(
  sql: PersonalSql,
  actor: TenantActor,
  input: { name: string }
): Promise<ShoppingListRow> {
  return sql.begin((tx) =>
    withTenant(tx, actor, async (tx2) => {
      await repository.lockUserRow(tx2, actor.userId)
      await ensureDefaultList(tx2, actor.userId)
      const count = await repository.countUserLists(tx2, actor.userId)
      if (count >= MAX_LISTS_PER_USER) {
        throw new LimitExceededError(
          'lists',
          `Users cannot have more than ${MAX_LISTS_PER_USER} lists`
        )
      }
      return repository.insertList(tx2, {
        id: newId(),
        userId: actor.userId,
        name: input.name,
        source: 'manual',
      })
    })
  )
}

/** Renames a shopping list with optional optimistic concurrency check. */
export async function renameShoppingList(
  sql: PersonalSql,
  actor: TenantActor,
  input: { listId: string; name: string; expectedVersion?: number }
): Promise<ShoppingListRow> {
  return sql.begin((tx) =>
    withTenant(tx, actor, async (tx2) => {
      const existing = await repository.findListById(tx2, actor.userId, input.listId)
      if (existing === null) {
        throw new PersonalNotFoundError('List not found')
      }
      if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
        throw new VersionConflictError('List version mismatch')
      }
      const updated = await repository.updateListName(tx2, {
        userId: actor.userId,
        listId: input.listId,
        name: input.name,
        expectedVersion: input.expectedVersion,
      })
      if (updated === null) {
        throw new VersionConflictError('List version mismatch')
      }
      return updated
    })
  )
}

/** Deletes a non-default shopping list (refuses default list deletion). */
export async function removeShoppingList(
  sql: PersonalSql,
  actor: TenantActor,
  listId: string
): Promise<void> {
  return sql.begin((tx) =>
    withTenant(tx, actor, async (tx2) => {
      const existing = await repository.findListById(tx2, actor.userId, listId)
      if (existing === null) {
        throw new PersonalNotFoundError('List not found')
      }
      if (existing.isDefault) {
        throw new CannotDeleteDefaultListError('Cannot delete the default shopping list')
      }
      await repository.deleteList(tx2, actor.userId, listId)
    })
  )
}

/** Adds an offer, product, or custom item to a shopping list (bounded to 200 items/list). */
export async function addShoppingListItem(
  sql: PersonalSql,
  actor: TenantActor,
  input: {
    listId: string
    kind: 'offer' | 'product' | 'custom'
    offerId?: string
    productId?: string | null
    customLabel?: string
    quantity?: number
    unitLabel?: string | null
    checked?: boolean
    note?: string | null
  }
): Promise<ShoppingListItemRow> {
  return sql.begin((tx) =>
    withTenant(tx, actor, async (tx2) => {
      const list = await repository.lockList(tx2, actor.userId, input.listId)
      if (list === null) {
        throw new PersonalNotFoundError('List not found')
      }
      const count = await repository.countListItems(tx2, list.id)
      if (count >= MAX_ITEMS_PER_LIST) {
        throw new LimitExceededError(
          'list_items',
          `Shopping list cannot exceed ${MAX_ITEMS_PER_LIST} items`
        )
      }
      let offerId: string | null = null
      let productId: string | null = null
      let customLabel: string | null = null

      if (input.kind === 'offer') {
        offerId = input.offerId ?? null
        if (offerId === null) throw new InvalidReferenceError('offer', '')
        const validOffers = await repository.findExistingOfferIds(tx2, [offerId])
        if (!validOffers.has(offerId)) {
          throw new InvalidReferenceError('offer', offerId)
        }
        if (typeof input.productId === 'string') {
          const validProducts = await repository.findExistingProductIds(tx2, [input.productId])
          if (!validProducts.has(input.productId)) {
            throw new InvalidReferenceError('product', input.productId)
          }
          productId = input.productId
        }
      } else if (input.kind === 'product') {
        productId = input.productId ?? null
        if (productId === null) throw new InvalidReferenceError('product', '')
        const validProducts = await repository.findExistingProductIds(tx2, [productId])
        if (!validProducts.has(productId)) {
          throw new InvalidReferenceError('product', productId)
        }
      } else {
        customLabel = (input.customLabel ?? '').trim().replace(/\s+/g, ' ')
        if (customLabel === '') {
          throw new InvalidListItemMutationError('customLabel must not be blank')
        }
      }

      return repository.insertListItem(tx2, {
        id: newId(),
        userId: actor.userId,
        listId: list.id,
        kind: input.kind,
        offerId,
        productId,
        customLabel,
        quantity: input.quantity ?? 1,
        unitLabel: input.unitLabel ?? null,
        checked: input.checked ?? false,
        note: input.note ?? null,
      })
    })
  )
}

/** Updates a shopping list item with optional optimistic concurrency check. */
export async function updateShoppingListItem(
  sql: PersonalSql,
  actor: TenantActor,
  input: {
    listId: string
    itemId: string
    customLabel?: string
    quantity?: number
    unitLabel?: string | null
    checked?: boolean
    note?: string | null
    expectedVersion?: number
  }
): Promise<ShoppingListItemRow> {
  return sql.begin((tx) =>
    withTenant(tx, actor, async (tx2) => {
      const existing = await repository.findListItem(tx2, actor.userId, input.listId, input.itemId)
      if (existing === null) {
        throw new PersonalNotFoundError('List item not found')
      }
      if (input.customLabel !== undefined && existing.kind !== 'custom') {
        throw new InvalidListItemMutationError('customLabel can only be updated on custom items')
      }
      if (input.expectedVersion !== undefined && existing.version !== input.expectedVersion) {
        throw new VersionConflictError('List item version mismatch')
      }
      const nextCustomLabel =
        input.customLabel !== undefined
          ? input.customLabel.trim().replace(/\s+/g, ' ')
          : existing.customLabel
      if (existing.kind === 'custom' && (!nextCustomLabel || nextCustomLabel === '')) {
        throw new InvalidListItemMutationError('customLabel must not be blank')
      }
      const updated = await repository.updateListItem(tx2, {
        userId: actor.userId,
        listId: input.listId,
        itemId: input.itemId,
        customLabel: nextCustomLabel,
        quantity: input.quantity ?? existing.quantity,
        unitLabel: input.unitLabel !== undefined ? input.unitLabel : existing.unitLabel,
        checked: input.checked ?? existing.checked,
        note: input.note !== undefined ? input.note : existing.note,
        expectedVersion: input.expectedVersion,
      })
      if (updated === null) {
        throw new VersionConflictError('List item version mismatch')
      }
      return updated
    })
  )
}

/** Deletes a shopping list item owned by the user; returns false if absent. */
export async function removeShoppingListItem(
  sql: PersonalSql,
  actor: TenantActor,
  listId: string,
  itemId: string
): Promise<boolean> {
  return sql.begin((tx) =>
    withTenant(tx, actor, (tx2) => repository.deleteListItem(tx2, actor.userId, listId, itemId))
  )
}

/** Read-only dry run computing guest snapshot dedupe diff and conflict recommendation. */
export async function previewGuestImport(
  sql: PersonalSql,
  actor: TenantActor,
  snapshot: GuestSnapshotInput
): Promise<ImportDiffResult> {
  return sql.begin('read only', (tx) =>
    withTenant(tx, actor, async (tx2) => {
      const [settings, defaultWatchlist, defaultList, refs] = await Promise.all([
        repository.findUserSettings(tx2, actor.userId),
        repository.findDefaultWatchlist(tx2, actor.userId),
        repository.findDefaultList(tx2, actor.userId),
        collectSnapshotReferenceSets(tx2, snapshot),
      ])
      const [existingWatchItems, existingDefaultListItems] = await Promise.all([
        defaultWatchlist !== null
          ? repository.listWatchlistItemsByWatchlist(tx2, defaultWatchlist.id)
          : Promise.resolve([]),
        defaultList !== null
          ? repository.listShoppingListItemsByList(tx2, defaultList.id)
          : Promise.resolve([]),
      ])
      return computeImportDiff({
        snapshot,
        existingSettings: settings
          ? { locale: settings.locale, retailerRegionId: settings.retailerRegionId }
          : null,
        existingWatchItems,
        existingDefaultListItems,
        ...refs,
      })
    })
  )
}

/** Executes an explicit, atomic guest-state import inside one transaction without overwriting existing account rows. */
export async function commitGuestImport(
  sql: PersonalSql,
  actor: TenantActor,
  input: ImportCommitInput
): Promise<ImportReceipt> {
  return sql.begin((tx) =>
    withTenant(tx, actor, async (tx2) => {
      await repository.lockUserRow(tx2, actor.userId)
      const refs = await collectSnapshotReferenceSets(tx2, input.snapshot)
      const [settings, existingDefaultWatchlist, existingDefaultList] = await Promise.all([
        repository.findUserSettings(tx2, actor.userId),
        repository.findDefaultWatchlist(tx2, actor.userId),
        repository.findDefaultList(tx2, actor.userId),
      ])
      const [existingWatchItems, existingDefaultListItems] = await Promise.all([
        existingDefaultWatchlist !== null
          ? repository.listWatchlistItemsByWatchlist(tx2, existingDefaultWatchlist.id)
          : Promise.resolve([]),
        existingDefaultList !== null
          ? repository.listShoppingListItemsByList(tx2, existingDefaultList.id)
          : Promise.resolve([]),
      ])

      const diff = computeImportDiff({
        snapshot: input.snapshot,
        existingSettings: settings
          ? { locale: settings.locale, retailerRegionId: settings.retailerRegionId }
          : null,
        existingWatchItems,
        existingDefaultListItems:
          input.shoppingStrategy === 'separate_list' ? [] : existingDefaultListItems,
        ...refs,
      })

      // 1. Settings (never overwrites existing account settings)
      let settingsApplied = false
      if (input.applySettings && input.snapshot.settings !== undefined) {
        if (settings === null) {
          await repository.insertUserSettings(tx2, {
            userId: actor.userId,
            locale: diff.settings.wouldApplyLocale ?? 'id',
            retailerRegionId: diff.settings.wouldApplyRegionId,
          })
          settingsApplied = true
        } else if (
          settings.retailerRegionId === null &&
          diff.settings.wouldApplyRegionId !== null
        ) {
          await repository.updateUserSettings(tx2, {
            userId: actor.userId,
            locale: settings.locale,
            retailerRegionId: diff.settings.wouldApplyRegionId,
          })
          settingsApplied = true
        }
      }

      // 2. Watchlist
      let watchlistId: string | null = null
      let watchAdded = 0
      if (input.importWatchlist) {
        const wl = existingDefaultWatchlist ?? (await ensureDefaultWatchlist(tx2, actor.userId))
        await repository.lockWatchlist(tx2, actor.userId, wl.id)
        watchlistId = wl.id
        if (existingWatchItems.length + diff.watchlist.toAdd.length > MAX_ITEMS_PER_WATCHLIST) {
          throw new LimitExceededError(
            'watchlist_items',
            `Watchlist import would exceed ${MAX_ITEMS_PER_WATCHLIST} items`
          )
        }
        for (const item of diff.watchlist.toAdd) {
          if (item.kind === 'product') {
            const inserted = await repository.insertWatchlistProductItem(tx2, {
              id: newId(),
              userId: actor.userId,
              watchlistId: wl.id,
              productId: item.productId,
            })
            if (inserted !== null) watchAdded += 1
          } else {
            const inserted = await repository.insertWatchlistKeywordItem(tx2, {
              id: newId(),
              userId: actor.userId,
              watchlistId: wl.id,
              keyword: item.keyword,
              keywordNormalized: item.keywordNormalized,
            })
            if (inserted !== null) watchAdded += 1
          }
        }
      }

      // 3. Shopping list
      let shoppingListId: string | null = null
      let shoppingAdded = 0
      if (input.shoppingStrategy === 'merge_append') {
        const list = existingDefaultList ?? (await ensureDefaultList(tx2, actor.userId))
        await repository.lockList(tx2, actor.userId, list.id)
        shoppingListId = list.id
        if (existingDefaultListItems.length + diff.shoppingList.toAdd.length > MAX_ITEMS_PER_LIST) {
          throw new LimitExceededError(
            'list_items',
            `Shopping list import would exceed ${MAX_ITEMS_PER_LIST} items`
          )
        }
        for (const item of diff.shoppingList.toAdd) {
          await repository.insertListItem(tx2, {
            id: newId(),
            userId: actor.userId,
            listId: list.id,
            kind: item.kind,
            offerId: item.kind === 'offer' ? item.offerId : null,
            productId: item.kind === 'custom' ? null : item.productId,
            customLabel: item.kind === 'custom' ? item.customLabel : null,
            quantity: item.quantity,
            unitLabel: item.unitLabel,
            checked: item.checked,
            note: item.note,
          })
          shoppingAdded += 1
        }
      } else if (input.shoppingStrategy === 'separate_list') {
        await ensureDefaultList(tx2, actor.userId)
        const listCount = await repository.countUserLists(tx2, actor.userId)
        if (listCount >= MAX_LISTS_PER_USER) {
          throw new LimitExceededError(
            'lists',
            `Users cannot have more than ${MAX_LISTS_PER_USER} lists`
          )
        }
        if (diff.shoppingList.toAdd.length > MAX_ITEMS_PER_LIST) {
          throw new LimitExceededError(
            'list_items',
            `Shopping list import would exceed ${MAX_ITEMS_PER_LIST} items`
          )
        }
        const listName =
          input.separateListName && input.separateListName.trim() !== ''
            ? input.separateListName.trim()
            : DEFAULT_SEPARATE_IMPORT_LIST_NAME
        const createdList = await repository.insertList(tx2, {
          id: newId(),
          userId: actor.userId,
          name: listName,
          source: 'guest_import',
        })
        shoppingListId = createdList.id
        for (const item of diff.shoppingList.toAdd) {
          await repository.insertListItem(tx2, {
            id: newId(),
            userId: actor.userId,
            listId: createdList.id,
            kind: item.kind,
            offerId: item.kind === 'offer' ? item.offerId : null,
            productId: item.kind === 'custom' ? null : item.productId,
            customLabel: item.kind === 'custom' ? item.customLabel : null,
            quantity: item.quantity,
            unitLabel: item.unitLabel,
            checked: item.checked,
            note: item.note,
          })
          shoppingAdded += 1
        }
      }

      return {
        settingsApplied,
        skippedInvalidRetailerRegionId: input.applySettings
          ? diff.settings.invalidRetailerRegionId
          : null,
        watchlist: {
          watchlistId,
          addedCount: watchAdded,
          skippedAlreadyPresentCount: input.importWatchlist
            ? diff.watchlist.alreadyPresent.length
            : 0,
          skippedInvalidProductIds: input.importWatchlist ? diff.watchlist.invalidProductIds : [],
        },
        shopping: {
          strategy: input.shoppingStrategy,
          listId: shoppingListId,
          addedCount: shoppingAdded,
          skippedAlreadyPresentCount:
            input.shoppingStrategy === 'none' ? 0 : diff.shoppingList.alreadyPresent.length,
          skippedInvalidOfferIds:
            input.shoppingStrategy === 'none' ? [] : diff.shoppingList.invalidOfferIds,
          skippedInvalidProductIds:
            input.shoppingStrategy === 'none' ? [] : diff.shoppingList.invalidProductIds,
        },
      }
    })
  )
}

/** Builds a downloadable JSON export of account profile, settings, watchlists, and lists. */
export async function buildPersonalExport(
  sql: PersonalSql,
  actor: TenantActor,
  roles: string[]
): Promise<PersonalExportPayload | null> {
  return sql.begin('read only', (tx) =>
    withTenant(tx, actor, async (tx2) => {
      const profile = await repository.findAccountProfile(tx2, actor.userId)
      if (profile === null) return null
      const [settings, watchlists, watchlistItems, lists, listItems] = await Promise.all([
        repository.findUserSettings(tx2, actor.userId),
        repository.listWatchlists(tx2, actor.userId),
        repository.listWatchlistItems(tx2, actor.userId),
        repository.listShoppingLists(tx2, actor.userId),
        repository.listShoppingListItems(tx2, actor.userId),
      ])
      const watchItemsByList = new Map<string, WatchlistItemRow[]>()
      for (const item of watchlistItems) {
        const bucket = watchItemsByList.get(item.watchlistId) ?? []
        bucket.push(item)
        watchItemsByList.set(item.watchlistId, bucket)
      }
      const listItemsByList = new Map<string, ShoppingListItemRow[]>()
      for (const item of listItems) {
        const bucket = listItemsByList.get(item.listId) ?? []
        bucket.push(item)
        listItemsByList.set(item.listId, bucket)
      }
      return {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        account: {
          userId: profile.id,
          email: profile.email,
          roles: [...roles],
        },
        settings: toSettingsDto(settings),
        watchlists: watchlists.map((wl) => ({
          id: wl.id,
          name: wl.name,
          isDefault: wl.isDefault,
          version: wl.version,
          createdAt: wl.createdAt.toISOString(),
          updatedAt: wl.updatedAt.toISOString(),
          items: (watchItemsByList.get(wl.id) ?? []).map((item) => ({
            id: item.id,
            kind: item.kind,
            productId: item.productId,
            keyword: item.keyword,
            keywordNormalized: item.keywordNormalized,
            version: item.version,
            createdAt: item.createdAt.toISOString(),
            updatedAt: item.updatedAt.toISOString(),
          })),
        })),
        lists: lists.map((list) => ({
          id: list.id,
          name: list.name,
          isDefault: list.isDefault,
          source: list.source,
          version: list.version,
          createdAt: list.createdAt.toISOString(),
          updatedAt: list.updatedAt.toISOString(),
          items: (listItemsByList.get(list.id) ?? []).map((item) => ({
            id: item.id,
            kind: item.kind,
            offerId: item.offerId,
            productId: item.productId,
            customLabel: item.customLabel,
            quantity: item.quantity,
            unitLabel: item.unitLabel,
            checked: item.checked,
            note: item.note,
            version: item.version,
            createdAt: item.createdAt.toISOString(),
            updatedAt: item.updatedAt.toISOString(),
          })),
        })),
      }
    })
  )
}
