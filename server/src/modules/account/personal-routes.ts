import type { Hono } from 'hono'
import { describeRoute, resolver, validator } from 'hono-openapi'
import type { Sql } from '../../core/accounts'
import {
  addShoppingListItem,
  addWatchlistItem,
  buildPersonalExport,
  commitGuestImport,
  createShoppingList,
  getUserSettings,
  listUserShoppingListsWithItems,
  listUserWatchlistsWithItems,
  patchUserSettings,
  previewGuestImport,
  removeShoppingList,
  removeShoppingListItem,
  removeWatchlistItem,
  renameShoppingList,
  updateShoppingListItem,
} from '../../core/personal'
import {
  countCurrentKeywordMatches,
  resolvePublicOffersByIds,
  resolvePublicProductsByIds,
} from '../../core/publication'
import { jsonBodyGuard, noStoreJson } from '../../platform/http'
import {
  actorFromSession,
  errorResponse,
  mapPersonalError,
  toListItemDto,
  toListSummaryDto,
  toWatchlistItemDto,
  validationHook,
  type AccountEnv,
} from './helpers'
import {
  addListItemBodySchema,
  addWatchlistItemBodySchema,
  addWatchlistItemResponseSchema,
  createListBodySchema,
  guestSnapshotSchema,
  hydrationQuerySchema,
  importCommitBodySchema,
  importCommitResponseSchema,
  importPreviewResponseSchema,
  itemIdParamSchema,
  listIdParamSchema,
  listItemMutationResponseSchema,
  listItemParamsSchema,
  listMutationResponseSchema,
  listsResponseSchema,
  patchListBodySchema,
  patchListItemBodySchema,
  patchUserSettingsSchema,
  personalExportResponseSchema,
  userSettingsResponseSchema,
  watchlistsResponseSchema,
} from './schemas'

export function registerPersonalRoutes(
  app: Hono<AccountEnv>,
  { sql, publicEvidenceBaseUrl }: { sql: Sql; publicEvidenceBaseUrl?: string }
): void {
  // --- Personal Settings ---

  app.get(
    '/account/settings',
    describeRoute({
      description:
        'Reads the authenticated account preferences (locale and preferred retailer region).',
      responses: {
        200: {
          description: 'Current user settings or defaults when none saved yet.',
          content: { 'application/json': { schema: resolver(userSettingsResponseSchema) } },
        },
        401: errorResponse('Unauthenticated.'),
      },
    }),
    async (c) => {
      const settings = await getUserSettings(sql, actorFromSession(c.get('session')))
      return c.json(settings)
    }
  )

  app.patch(
    '/account/settings',
    describeRoute({
      description:
        'Upserts or updates user preferences (locale and retailerRegionId) with optional expectedVersion concurrency check.',
      responses: {
        200: {
          description: 'Updated user settings.',
          content: { 'application/json': { schema: resolver(userSettingsResponseSchema) } },
        },
        400: errorResponse('Invalid request body or unknown retailerRegionId.'),
        401: errorResponse('Unauthenticated.'),
        409: errorResponse('Optimistic concurrency version conflict.'),
      },
    }),
    jsonBodyGuard,
    validator('json', patchUserSettingsSchema, validationHook),
    async (c) => {
      const body = c.req.valid('json')
      try {
        const settings = await patchUserSettings(sql, actorFromSession(c.get('session')), body)
        return c.json(settings)
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  // --- Personal Watchlists ---

  app.get(
    '/account/watchlists',
    describeRoute({
      description:
        'Returns personal watchlists and items hydrated with live canonical product status and current keyword match counts/examples.',
      responses: {
        200: {
          description: 'Personal watchlists with hydrated items.',
          content: { 'application/json': { schema: resolver(watchlistsResponseSchema) } },
        },
        400: errorResponse('Invalid query parameters.'),
        401: errorResponse('Unauthenticated.'),
      },
    }),
    validator('query', hydrationQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      const { watchlists, settingsRegionId } = await listUserWatchlistsWithItems(
        sql,
        actorFromSession(c.get('session'))
      )
      const effectiveRegionId = query.regionId ?? settingsRegionId ?? undefined
      const productIds: string[] = []
      const keywords: string[] = []
      for (const entry of watchlists) {
        for (const item of entry.items) {
          if (item.kind === 'product' && item.productId !== null) productIds.push(item.productId)
          if (item.kind === 'keyword' && item.keyword !== null) keywords.push(item.keyword.trim())
        }
      }
      const [productStates, keywordMatches] = await Promise.all([
        resolvePublicProductsByIds(sql, {
          productIds,
          retailerRegionId: effectiveRegionId,
          asOf: query.asOf,
          publicEvidenceBaseUrl,
        }),
        countCurrentKeywordMatches(sql, {
          keywords,
          retailerRegionId: effectiveRegionId,
          asOf: query.asOf,
          exampleLimit: 3,
          publicEvidenceBaseUrl,
        }),
      ])

      return c.json({
        watchlists: watchlists.map(({ watchlist, items }) => ({
          id: watchlist.id,
          name: watchlist.name,
          isDefault: watchlist.isDefault,
          version: watchlist.version,
          createdAt: watchlist.createdAt.toISOString(),
          updatedAt: watchlist.updatedAt.toISOString(),
          items: items.map((item) => {
            const productState =
              item.kind === 'product' && item.productId !== null
                ? (productStates.get(item.productId) ?? null)
                : null
            const kwSummary =
              item.kind === 'keyword' && item.keyword !== null
                ? (keywordMatches.get(item.keyword.trim()) ?? null)
                : null
            return {
              ...toWatchlistItemDto(item),
              productState: productState
                ? {
                    exists: productState.exists,
                    status: productState.status,
                    product: productState.product,
                    currentOfferCount: productState.currentOfferCount,
                    currentOffers: productState.currentOffers,
                  }
                : null,
              keywordMatch:
                item.kind === 'keyword'
                  ? {
                      matchCount: kwSummary?.matchCount ?? 0,
                      examples: kwSummary?.examples ?? [],
                    }
                  : null,
            }
          }),
        })),
      })
    }
  )

  app.post(
    '/account/watchlists/items',
    describeRoute({
      description:
        'Idempotently adds a product or keyword item to the default (or specified) personal watchlist (max 200 items/watchlist).',
      responses: {
        200: {
          description: 'Item already existed in watchlist (idempotent return).',
          content: { 'application/json': { schema: resolver(addWatchlistItemResponseSchema) } },
        },
        201: {
          description: 'Item added to watchlist.',
          content: { 'application/json': { schema: resolver(addWatchlistItemResponseSchema) } },
        },
        400: errorResponse('Invalid request body or unknown productId.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('Target watchlist not found.'),
        409: errorResponse('Watchlist item limit (200) exceeded.'),
      },
    }),
    jsonBodyGuard,
    validator('json', addWatchlistItemBodySchema, validationHook),
    async (c) => {
      const body = c.req.valid('json')
      try {
        const result = await addWatchlistItem(sql, actorFromSession(c.get('session')), body)
        return c.json(
          { item: toWatchlistItemDto(result.item), created: result.created },
          result.created ? 201 : 200
        )
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.delete(
    '/account/watchlists/items/:itemId',
    describeRoute({
      description: 'Deletes a personal watchlist item owned by the user.',
      responses: {
        204: { description: 'Watchlist item deleted.' },
        400: errorResponse('Invalid itemId.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('Watchlist item not found.'),
      },
    }),
    validator('param', itemIdParamSchema, validationHook),
    async (c) => {
      const { itemId } = c.req.valid('param')
      const deleted = await removeWatchlistItem(sql, actorFromSession(c.get('session')), itemId)
      if (!deleted) return noStoreJson(c, { error: 'not_found' }, 404)
      return c.body(null, 204)
    }
  )

  // --- Personal Shopping Lists ---

  app.get(
    '/account/lists',
    describeRoute({
      description:
        'Returns all personal shopping lists and items hydrated with live offer truth status (current/expired/withdrawn/hidden; non-current offers return empty currentPrices) and product status.',
      responses: {
        200: {
          description: 'Personal shopping lists with hydrated items.',
          content: { 'application/json': { schema: resolver(listsResponseSchema) } },
        },
        400: errorResponse('Invalid query parameters.'),
        401: errorResponse('Unauthenticated.'),
      },
    }),
    validator('query', hydrationQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      const { lists, settingsRegionId } = await listUserShoppingListsWithItems(
        sql,
        actorFromSession(c.get('session'))
      )
      const effectiveRegionId = query.regionId ?? settingsRegionId ?? undefined
      const offerIds: string[] = []
      const productIds: string[] = []
      for (const entry of lists) {
        for (const item of entry.items) {
          if (item.kind === 'offer' && item.offerId !== null) offerIds.push(item.offerId)
          if (item.kind === 'product' && item.productId !== null) productIds.push(item.productId)
        }
      }
      const [offerStates, productStates] = await Promise.all([
        resolvePublicOffersByIds(sql, {
          offerIds,
          retailerRegionId: effectiveRegionId,
          asOf: query.asOf,
          publicEvidenceBaseUrl,
        }),
        resolvePublicProductsByIds(sql, {
          productIds,
          retailerRegionId: effectiveRegionId,
          asOf: query.asOf,
          publicEvidenceBaseUrl,
        }),
      ])

      return c.json({
        lists: lists.map(({ list, items }) => ({
          ...toListSummaryDto(list),
          items: items.map((item) => {
            const offerState =
              item.kind === 'offer' && item.offerId !== null
                ? (offerStates.get(item.offerId) ?? null)
                : null
            const productState =
              item.kind === 'product' && item.productId !== null
                ? (productStates.get(item.productId) ?? null)
                : null
            return {
              ...toListItemDto(item),
              offerStatus: offerState ? offerState.offerStatus : null,
              offer: offerState ? offerState.offer : null,
              currentPrices: offerState ? offerState.currentPrices : [],
              productState: productState
                ? {
                    exists: productState.exists,
                    status: productState.status,
                    product: productState.product,
                    currentOfferCount: productState.currentOfferCount,
                    currentOffers: productState.currentOffers,
                  }
                : null,
            }
          }),
        })),
      })
    }
  )

  app.post(
    '/account/lists',
    describeRoute({
      description: 'Creates a non-default personal shopping list (max 20 lists per user).',
      responses: {
        201: {
          description: 'List created.',
          content: { 'application/json': { schema: resolver(listMutationResponseSchema) } },
        },
        400: errorResponse('Invalid request body.'),
        401: errorResponse('Unauthenticated.'),
        409: errorResponse('User shopping list limit (20) exceeded.'),
      },
    }),
    jsonBodyGuard,
    validator('json', createListBodySchema, validationHook),
    async (c) => {
      const body = c.req.valid('json')
      try {
        const list = await createShoppingList(sql, actorFromSession(c.get('session')), body)
        return c.json({ list: toListSummaryDto(list) }, 201)
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.patch(
    '/account/lists/:listId',
    describeRoute({
      description:
        'Renames a personal shopping list with optional expectedVersion concurrency check.',
      responses: {
        200: {
          description: 'List updated.',
          content: { 'application/json': { schema: resolver(listMutationResponseSchema) } },
        },
        400: errorResponse('Invalid path or body.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('List not found.'),
        409: errorResponse('Optimistic concurrency version conflict.'),
      },
    }),
    validator('param', listIdParamSchema, validationHook),
    jsonBodyGuard,
    validator('json', patchListBodySchema, validationHook),
    async (c) => {
      const { listId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const list = await renameShoppingList(sql, actorFromSession(c.get('session')), {
          listId,
          ...body,
        })
        return c.json({ list: toListSummaryDto(list) })
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.delete(
    '/account/lists/:listId',
    describeRoute({
      description: 'Deletes a non-default personal shopping list (400 if targeting default list).',
      responses: {
        204: { description: 'List deleted.' },
        400: errorResponse('Invalid listId or cannot delete default list.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('List not found.'),
      },
    }),
    validator('param', listIdParamSchema, validationHook),
    async (c) => {
      const { listId } = c.req.valid('param')
      try {
        await removeShoppingList(sql, actorFromSession(c.get('session')), listId)
        return c.body(null, 204)
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.post(
    '/account/lists/:listId/items',
    describeRoute({
      description:
        'Adds an offer, product, or custom item to a personal shopping list (max 200 items/list).',
      responses: {
        201: {
          description: 'Item added.',
          content: { 'application/json': { schema: resolver(listItemMutationResponseSchema) } },
        },
        400: errorResponse('Invalid payload or unknown offerId/productId.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('List not found.'),
        409: errorResponse('Shopping list item limit (200) exceeded.'),
      },
    }),
    validator('param', listIdParamSchema, validationHook),
    jsonBodyGuard,
    validator('json', addListItemBodySchema, validationHook),
    async (c) => {
      const { listId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const item = await addShoppingListItem(sql, actorFromSession(c.get('session')), {
          listId,
          ...body,
        })
        return c.json({ item: toListItemDto(item) }, 201)
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.patch(
    '/account/lists/:listId/items/:itemId',
    describeRoute({
      description:
        'Updates quantity, unitLabel, checked, note, or customLabel (custom items only) with optional expectedVersion check.',
      responses: {
        200: {
          description: 'Item updated.',
          content: { 'application/json': { schema: resolver(listItemMutationResponseSchema) } },
        },
        400: errorResponse('Invalid params, body, or customLabel update on non-custom item.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('List item not found.'),
        409: errorResponse('Optimistic concurrency version conflict.'),
      },
    }),
    validator('param', listItemParamsSchema, validationHook),
    jsonBodyGuard,
    validator('json', patchListItemBodySchema, validationHook),
    async (c) => {
      const { listId, itemId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const item = await updateShoppingListItem(sql, actorFromSession(c.get('session')), {
          listId,
          itemId,
          ...body,
        })
        return c.json({ item: toListItemDto(item) })
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.delete(
    '/account/lists/:listId/items/:itemId',
    describeRoute({
      description: 'Deletes an item from a personal shopping list.',
      responses: {
        204: { description: 'Item deleted.' },
        400: errorResponse('Invalid listId or itemId.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('List item not found.'),
      },
    }),
    validator('param', listItemParamsSchema, validationHook),
    async (c) => {
      const { listId, itemId } = c.req.valid('param')
      const deleted = await removeShoppingListItem(
        sql,
        actorFromSession(c.get('session')),
        listId,
        itemId
      )
      if (!deleted) return noStoreJson(c, { error: 'not_found' }, 404)
      return c.body(null, 204)
    }
  )

  // --- Guest Import & Account Export ---

  app.post(
    '/account/import/preview',
    describeRoute({
      description:
        'Read-only dry run comparing a schemaVersion=1 guest snapshot against the signed-in account (zero DB writes).',
      responses: {
        200: {
          description: 'Deduplication diff and material-conflict recommendation.',
          content: { 'application/json': { schema: resolver(importPreviewResponseSchema) } },
        },
        400: errorResponse('Invalid guest snapshot.'),
        401: errorResponse('Unauthenticated.'),
      },
    }),
    jsonBodyGuard,
    validator('json', guestSnapshotSchema, validationHook),
    async (c) => {
      const snapshot = c.req.valid('json')
      const diff = await previewGuestImport(sql, actorFromSession(c.get('session')), snapshot)
      return c.json(diff)
    }
  )

  app.post(
    '/account/import',
    describeRoute({
      description:
        'Atomically imports selected guest state into the signed-in account in one transaction without overwriting existing account rows.',
      responses: {
        200: {
          description: 'Import receipt.',
          content: { 'application/json': { schema: resolver(importCommitResponseSchema) } },
        },
        400: errorResponse('Invalid import request.'),
        401: errorResponse('Unauthenticated.'),
        409: errorResponse('List or item capacity limit exceeded.'),
      },
    }),
    jsonBodyGuard,
    validator('json', importCommitBodySchema, validationHook),
    async (c) => {
      const body = c.req.valid('json')
      try {
        const receipt = await commitGuestImport(sql, actorFromSession(c.get('session')), body)
        return c.json(receipt)
      } catch (error) {
        return mapPersonalError(c, error)
      }
    }
  )

  app.get(
    '/account/export',
    describeRoute({
      description:
        'Downloads a JSON export of the authenticated account profile, settings, watchlists, and shopping lists.',
      responses: {
        200: {
          description: 'Downloadable JSON export of personal account state.',
          content: { 'application/json': { schema: resolver(personalExportResponseSchema) } },
        },
        401: errorResponse('Unauthenticated.'),
      },
    }),
    async (c) => {
      const session = c.get('session')
      const payload = await buildPersonalExport(sql, actorFromSession(session), session.roles)
      if (payload === null) return noStoreJson(c, { error: 'unauthorized' }, 401)
      c.header('content-disposition', 'attachment; filename="rumaq-account-export.json"')
      c.header('cache-control', 'no-store')
      return c.json(payload)
    }
  )
}
