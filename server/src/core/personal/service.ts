import {
  MAX_ITEMS_PER_LIST,
  MAX_ITEMS_PER_WATCHLIST,
  MAX_LISTS_PER_USER,
  newId,
  normalizeWatchKeyword,
  type PersonalLocale,
} from '../../domain'
import { withTenant, type TenantActor } from '../../platform/db'
import {
  CannotDeleteDefaultListError,
  InvalidKeywordError,
  InvalidListItemMutationError,
  InvalidReferenceError,
  LimitExceededError,
  PersonalNotFoundError,
  VersionConflictError,
  ensureDefaultList,
  ensureDefaultWatchlist,
  groupBy,
  toSettingsDto,
  type ShoppingListWithItems,
  type UserSettingsDto,
  type WatchlistWithItems,
} from './errors'
import * as repository from './repository'
import type {
  PersonalSql,
  ShoppingListItemRow,
  ShoppingListRow,
  WatchlistItemRow,
  WatchlistRow,
} from './repository'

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
      const updated = await repository.updateUserSettings(tx2, {
        userId: actor.userId,
        locale: input.locale ?? existing.locale,
        retailerRegionId:
          input.retailerRegionId !== undefined ? input.retailerRegionId : existing.retailerRegionId,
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
  const byWatchlist = groupBy(initial.items, (item) => item.watchlistId)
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
        if (existing !== null) return { item: existing, created: false }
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
        if (inserted !== null) return { item: inserted, created: true }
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
      if (existing !== null) return { item: existing, created: false }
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
      if (inserted !== null) return { item: inserted, created: true }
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
  const byList = groupBy(initial.items, (item) => item.listId)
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
