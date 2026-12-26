import type { Hono } from 'hono'
import { describeRoute, resolver, validator } from 'hono-openapi'
import type { Sql } from '../../core/accounts'
import {
  createPantryItem,
  deletePantryItem,
  listPantryItems,
  searchPantryCatalog,
  updatePantryItem,
} from '../../core/pantry'
import { jsonBodyGuard, noStoreJson } from '../../platform/http'
import {
  actorFromSession,
  errorResponse,
  mapPantryError,
  validationHook,
  type AccountEnv,
} from './helpers'
import {
  createPantryItemBodySchema,
  deletePantryItemQuerySchema,
  itemIdParamSchema,
  pantryCatalogSearchQuerySchema,
  pantryCatalogSearchResponseSchema,
  pantryItemMutationResponseSchema,
  pantryItemsQuerySchema,
  pantryListResponseSchema,
  patchPantryItemBodySchema,
} from './schemas'

export function registerPantryRoutes(
  app: Hono<AccountEnv>,
  { sql, publicEvidenceBaseUrl }: { sql: Sql; publicEvidenceBaseUrl?: string }
): void {
  app.get(
    '/account/household/pantry/items',
    describeRoute({
      description:
        'Lists household pantry items with two-tier WIB expiry urgency (0..3d urgent, 4..7d soon), summary counts, and approved catalog product hydration. Requires pantry module enabled.',
      responses: {
        200: {
          description: 'Filtered pantry items and household-wide summary counts.',
          content: { 'application/json': { schema: resolver(pantryListResponseSchema) } },
        },
        400: errorResponse('Invalid query parameters.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Pantry module is disabled for this household.'),
      },
    }),
    validator('query', pantryItemsQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      try {
        const result = await listPantryItems(sql, {
          actor: actorFromSession(c.get('session')),
          status: query.status,
          location: query.location,
          q: query.q,
          asOf: query.asOf,
          publicEvidenceBaseUrl,
        })
        return c.json(result)
      } catch (error) {
        return mapPantryError(c, error)
      }
    }
  )

  app.post(
    '/account/household/pantry/items',
    describeRoute({
      description:
        'Creates a pantry item inside the caller household (max 500 items). Optionally links an approved catalog product and inherits its v0.4 category when omitted. Requires pantry module enabled.',
      responses: {
        201: {
          description: 'Created pantry item.',
          content: { 'application/json': { schema: resolver(pantryItemMutationResponseSchema) } },
        },
        400: errorResponse('Invalid request body, productId, or categorySlug.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Pantry module is disabled for this household.'),
        409: errorResponse('Household pantry item cap (500) reached.'),
      },
    }),
    jsonBodyGuard,
    validator('json', createPantryItemBodySchema, validationHook),
    async (c) => {
      const body = c.req.valid('json')
      try {
        const item = await createPantryItem(sql, {
          actor: actorFromSession(c.get('session')),
          name: body.name,
          productId: body.productId,
          quantity: body.quantity,
          unitLabel: body.unitLabel,
          storageLocation: body.storageLocation,
          categorySlug: body.categorySlug,
          expiresOn: body.expiresOn,
          note: body.note,
          asOf: body.asOf,
          publicEvidenceBaseUrl,
        })
        return noStoreJson(c, { item }, 201)
      } catch (error) {
        return mapPantryError(c, error)
      }
    }
  )

  app.patch(
    '/account/household/pantry/items/:itemId',
    describeRoute({
      description:
        'Updates a pantry item with FOR UPDATE locking and optional optimistic concurrency (expectedVersion). Stepping quantity to 0 marks an active item consumed; restocking to active without explicit quantity resets quantity to 1 and clears consumedAt. Requires pantry module enabled.',
      responses: {
        200: {
          description: 'Updated pantry item.',
          content: { 'application/json': { schema: resolver(pantryItemMutationResponseSchema) } },
        },
        400: errorResponse('Invalid request body, quantity state, productId, or categorySlug.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Pantry module is disabled for this household.'),
        404: errorResponse('Pantry item not found in caller household.'),
        409: errorResponse('Optimistic concurrency version conflict.'),
      },
    }),
    validator('param', itemIdParamSchema, validationHook),
    jsonBodyGuard,
    validator('json', patchPantryItemBodySchema, validationHook),
    async (c) => {
      const { itemId } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const item = await updatePantryItem(sql, {
          actor: actorFromSession(c.get('session')),
          itemId,
          name: body.name,
          productId: body.productId,
          quantity: body.quantity,
          unitLabel: body.unitLabel,
          storageLocation: body.storageLocation,
          categorySlug: body.categorySlug,
          expiresOn: body.expiresOn,
          status: body.status,
          note: body.note,
          expectedVersion: body.expectedVersion,
          asOf: body.asOf,
          publicEvidenceBaseUrl,
        })
        return c.json({ item })
      } catch (error) {
        return mapPantryError(c, error)
      }
    }
  )

  app.delete(
    '/account/household/pantry/items/:itemId',
    describeRoute({
      description:
        'Permanently deletes a single pantry item inside the caller household (optional expectedVersion query check). Requires pantry module enabled.',
      responses: {
        204: { description: 'Pantry item deleted.' },
        400: errorResponse('Invalid itemId or expectedVersion parameter.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Pantry module is disabled for this household.'),
        404: errorResponse('Pantry item not found in caller household.'),
        409: errorResponse('Optimistic concurrency version conflict.'),
      },
    }),
    validator('param', itemIdParamSchema, validationHook),
    validator('query', deletePantryItemQuerySchema, validationHook),
    async (c) => {
      const { itemId } = c.req.valid('param')
      const query = c.req.valid('query')
      try {
        await deletePantryItem(sql, {
          actor: actorFromSession(c.get('session')),
          itemId,
          expectedVersion:
            query.expectedVersion !== undefined ? Number(query.expectedVersion) : undefined,
        })
        return c.body(null, 204)
      } catch (error) {
        return mapPantryError(c, error)
      }
    }
  )

  app.get(
    '/account/household/pantry/catalog-search',
    describeRoute({
      description:
        'Searches approved public catalog products (app.products with approved_at IS NOT NULL) for optional pantry linking. Requires pantry module enabled.',
      responses: {
        200: {
          description: 'Matching approved catalog products.',
          content: { 'application/json': { schema: resolver(pantryCatalogSearchResponseSchema) } },
        },
        400: errorResponse('Invalid search query or limit.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Pantry module is disabled for this household.'),
      },
    }),
    validator('query', pantryCatalogSearchQuerySchema, validationHook),
    async (c) => {
      const query = c.req.valid('query')
      try {
        const result = await searchPantryCatalog(sql, {
          actor: actorFromSession(c.get('session')),
          q: query.q,
          limit: query.limit !== undefined ? Number(query.limit) : 10,
          publicEvidenceBaseUrl,
        })
        return c.json(result)
      } catch (error) {
        return mapPantryError(c, error)
      }
    }
  )
}
