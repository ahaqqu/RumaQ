import type { Hono } from 'hono'
import { describeRoute, resolver, validator } from 'hono-openapi'
import type { Sql } from '../../core/accounts'
import {
  emptyHouseholdModuleRegistry,
  exportHouseholdModule,
  getHouseholdOverview,
  purgeHouseholdModule,
  setModuleEnabled,
  type HouseholdModuleRegistry,
} from '../../core/households'
import { jsonBodyGuard } from '../../platform/http'
import {
  actorFromSession,
  errorResponse,
  mapHouseholdError,
  validationHook,
  type AccountEnv,
} from './helpers'
import {
  householdModuleExportResponseSchema,
  householdModuleKeyParamSchema,
  householdModuleMutationResponseSchema,
  householdOverviewResponseSchema,
  patchHouseholdModuleBodySchema,
  purgeHouseholdModuleBodySchema,
  purgeHouseholdModuleResponseSchema,
} from './schemas'

export function registerHouseholdRoutes(
  app: Hono<AccountEnv>,
  {
    sql,
    householdModuleRegistry,
  }: {
    sql: Sql
    householdModuleRegistry?: HouseholdModuleRegistry
  }
): void {
  const registry = householdModuleRegistry ?? emptyHouseholdModuleRegistry()

  app.get(
    '/account/household',
    describeRoute({
      description:
        'Returns the authenticated user primary household (lazily provisioning a solo default household on first visit) and only registered shipped optional modules.',
      responses: {
        200: {
          description: 'Household summary and registered module states.',
          content: {
            'application/json': { schema: resolver(householdOverviewResponseSchema) },
          },
        },
        401: errorResponse('Unauthenticated.'),
      },
    }),
    async (c) => {
      const overview = await getHouseholdOverview(sql, actorFromSession(c.get('session')), registry)
      return c.json(overview)
    }
  )

  app.patch(
    '/account/household/modules/:moduleKey',
    describeRoute({
      description:
        'Enables or disables a registered optional household module (owner/admin only). Disabling retains all stored module data.',
      responses: {
        200: {
          description: 'Updated module state.',
          content: {
            'application/json': { schema: resolver(householdModuleMutationResponseSchema) },
          },
        },
        400: errorResponse('Invalid request body or moduleKey parameter.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Only household owners or admins can toggle modules.'),
        404: errorResponse('Unknown or unregistered module key.'),
        409: errorResponse('Optimistic concurrency version conflict.'),
      },
    }),
    validator('param', householdModuleKeyParamSchema, validationHook),
    jsonBodyGuard,
    validator('json', patchHouseholdModuleBodySchema, validationHook),
    async (c) => {
      const { moduleKey } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const moduleState = await setModuleEnabled(sql, registry, {
          moduleKey,
          enabled: body.enabled,
          expectedVersion: body.expectedVersion,
          actor: actorFromSession(c.get('session')),
        })
        return c.json({ module: moduleState })
      } catch (error) {
        return mapHouseholdError(c, error)
      }
    }
  )

  app.get(
    '/account/household/modules/:moduleKey/export',
    describeRoute({
      description:
        'Downloads a JSON export of all household-scoped data for a registered module. Accessible to any household member even when the module is disabled.',
      responses: {
        200: {
          description: 'Downloadable JSON export of module data (schemaVersion 1).',
          content: {
            'application/json': { schema: resolver(householdModuleExportResponseSchema) },
          },
        },
        400: errorResponse('Invalid moduleKey parameter.'),
        401: errorResponse('Unauthenticated.'),
        404: errorResponse('Unknown or unregistered module key.'),
      },
    }),
    validator('param', householdModuleKeyParamSchema, validationHook),
    async (c) => {
      const { moduleKey } = c.req.valid('param')
      try {
        const payload = await exportHouseholdModule(sql, registry, {
          moduleKey,
          actor: actorFromSession(c.get('session')),
        })
        c.header(
          'content-disposition',
          `attachment; filename="rumaq-${payload.moduleKey}-export.json"`
        )
        c.header('cache-control', 'no-store')
        return c.json(payload)
      } catch (error) {
        return mapHouseholdError(c, error)
      }
    }
  )

  app.post(
    '/account/household/modules/:moduleKey/purge',
    describeRoute({
      description:
        'Permanently deletes all household-scoped data for a registered module (owner/admin only). Works whether the module is enabled or disabled and requires exact typed confirmation. Disabling is separate and only runs if disableAfterPurge is true.',
      responses: {
        200: {
          description: 'Purge receipt with deleted row count.',
          content: {
            'application/json': { schema: resolver(purgeHouseholdModuleResponseSchema) },
          },
        },
        400: errorResponse('Invalid request body or typed confirmation mismatch.'),
        401: errorResponse('Unauthenticated.'),
        403: errorResponse('Only household owners or admins can purge module data.'),
        404: errorResponse('Unknown or unregistered module key.'),
        409: errorResponse('Concurrent state conflict while disabling after purge.'),
      },
    }),
    validator('param', householdModuleKeyParamSchema, validationHook),
    jsonBodyGuard,
    validator('json', purgeHouseholdModuleBodySchema, validationHook),
    async (c) => {
      const { moduleKey } = c.req.valid('param')
      const body = c.req.valid('json')
      try {
        const receipt = await purgeHouseholdModule(sql, registry, {
          moduleKey,
          confirmModuleKey: body.confirmModuleKey,
          confirmText: body.confirmText,
          disableAfterPurge: body.disableAfterPurge,
          actor: actorFromSession(c.get('session')),
        })
        return c.json(receipt)
      } catch (error) {
        return mapHouseholdError(c, error)
      }
    }
  )
}
