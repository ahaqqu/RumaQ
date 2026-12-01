import {
  MAX_ITEMS_PER_LIST,
  MAX_ITEMS_PER_WATCHLIST,
  MAX_LISTS_PER_USER,
  computeImportDiff,
  newId,
  type GuestSnapshotInput,
  type ImportDiffResult,
  type ShoppingDiffAdd,
} from '../../domain'
import { withTenant, type TenantActor } from '../../platform/db'
import {
  DEFAULT_SEPARATE_IMPORT_LIST_NAME,
  LimitExceededError,
  ensureDefaultList,
  ensureDefaultWatchlist,
  groupBy,
  toSettingsDto,
  type ImportCommitInput,
  type ImportReceipt,
  type PersonalExportPayload,
} from './errors'
import * as repository from './repository'
import type { PersonalSql, PersonalTx } from './repository'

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

async function insertShoppingDiffItems(
  tx: PersonalTx,
  userId: string,
  listId: string,
  items: readonly ShoppingDiffAdd[]
): Promise<number> {
  let added = 0
  for (const item of items) {
    await repository.insertListItem(tx, {
      id: newId(),
      userId,
      listId,
      kind: item.kind,
      offerId: item.kind === 'offer' ? item.offerId : null,
      productId: item.kind === 'custom' ? null : item.productId,
      customLabel: item.kind === 'custom' ? item.customLabel : null,
      quantity: item.quantity,
      unitLabel: item.unitLabel,
      checked: item.checked,
      note: item.note,
    })
    added += 1
  }
  return added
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
      // Strict lock ordering: users -> watchlists -> lists (deadlock-free with add*Item).
      await repository.lockUserRow(tx2, actor.userId)
      const targetWatchlist = input.importWatchlist
        ? await ensureDefaultWatchlist(tx2, actor.userId)
        : await repository.findDefaultWatchlist(tx2, actor.userId)
      if (targetWatchlist !== null && input.importWatchlist) {
        await repository.lockWatchlist(tx2, actor.userId, targetWatchlist.id)
      }
      const targetDefaultList =
        input.shoppingStrategy === 'merge_append'
          ? await ensureDefaultList(tx2, actor.userId)
          : await repository.findDefaultList(tx2, actor.userId)
      if (targetDefaultList !== null && input.shoppingStrategy === 'merge_append') {
        await repository.lockList(tx2, actor.userId, targetDefaultList.id)
      }

      const [refs, settings, existingWatchItems, existingDefaultListItems] = await Promise.all([
        collectSnapshotReferenceSets(tx2, input.snapshot),
        repository.findUserSettings(tx2, actor.userId),
        targetWatchlist !== null
          ? repository.listWatchlistItemsByWatchlist(tx2, targetWatchlist.id)
          : Promise.resolve([]),
        targetDefaultList !== null
          ? repository.listShoppingListItemsByList(tx2, targetDefaultList.id)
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

      // 1. Settings (never overwrites existing account rows or creates empty rows)
      let settingsApplied = false
      if (input.applySettings && input.snapshot.settings !== undefined) {
        if (settings === null) {
          if (
            diff.settings.wouldApplyLocale !== null ||
            diff.settings.wouldApplyRegionId !== null
          ) {
            await repository.insertUserSettings(tx2, {
              userId: actor.userId,
              locale: diff.settings.wouldApplyLocale ?? 'id',
              retailerRegionId: diff.settings.wouldApplyRegionId,
            })
            settingsApplied = true
          }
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
      if (input.importWatchlist && targetWatchlist !== null) {
        watchlistId = targetWatchlist.id
        if (existingWatchItems.length + diff.watchlist.toAdd.length > MAX_ITEMS_PER_WATCHLIST) {
          throw new LimitExceededError(
            'watchlist_items',
            `Watchlist import would exceed ${MAX_ITEMS_PER_WATCHLIST} items`
          )
        }
        for (const item of diff.watchlist.toAdd) {
          const inserted =
            item.kind === 'product'
              ? await repository.insertWatchlistProductItem(tx2, {
                  id: newId(),
                  userId: actor.userId,
                  watchlistId: targetWatchlist.id,
                  productId: item.productId,
                })
              : await repository.insertWatchlistKeywordItem(tx2, {
                  id: newId(),
                  userId: actor.userId,
                  watchlistId: targetWatchlist.id,
                  keyword: item.keyword,
                  keywordNormalized: item.keywordNormalized,
                })
          if (inserted !== null) watchAdded += 1
        }
      }

      // 3. Shopping list
      let shoppingListId: string | null = null
      let shoppingAdded = 0
      if (input.shoppingStrategy === 'merge_append' && targetDefaultList !== null) {
        shoppingListId = targetDefaultList.id
        if (existingDefaultListItems.length + diff.shoppingList.toAdd.length > MAX_ITEMS_PER_LIST) {
          throw new LimitExceededError(
            'list_items',
            `Shopping list import would exceed ${MAX_ITEMS_PER_LIST} items`
          )
        }
        shoppingAdded = await insertShoppingDiffItems(
          tx2,
          actor.userId,
          targetDefaultList.id,
          diff.shoppingList.toAdd
        )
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
        shoppingAdded = await insertShoppingDiffItems(
          tx2,
          actor.userId,
          createdList.id,
          diff.shoppingList.toAdd
        )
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
      const watchItemsByList = groupBy(watchlistItems, (item) => item.watchlistId)
      const listItemsByList = groupBy(listItems, (item) => item.listId)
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
