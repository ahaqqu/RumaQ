import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { generateSpecs } from 'hono-openapi'
import { noopLogger } from '../platform/log'
import { buildInternalApp, buildWebApiApp } from './web-api/app'

export async function generateOpenApiDocuments(): Promise<Record<'web-api' | 'internal', unknown>> {
  const { version } = JSON.parse(
    readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
  ) as { version: string }
  const [webApi, internal] = await Promise.all([
    generateSpecs(
      buildWebApiApp({
        log: noopLogger,
        ready: async () => ({
          ok: false,
          checks: {
            database: false,
            privileges: false,
            migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
          },
        }),
        // no-op wiring: handlers never execute during generation (design §3.5)
        sql: undefined as unknown as Parameters<typeof buildWebApiApp>[0]['sql'],
        provider: undefined as unknown as Parameters<typeof buildWebApiApp>[0]['provider'],
        redirectUri: undefined as unknown as Parameters<typeof buildWebApiApp>[0]['redirectUri'],
      }),
      {
        documentation: { info: { title: 'RumaQ web API', version } },
      }
    ),
    generateSpecs(buildInternalApp({ log: noopLogger }), {
      documentation: {
        info: { title: 'RumaQ internal API', version },
        components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
      },
    }),
  ])
  return { 'web-api': webApi, internal }
}

export async function writeOpenApiDocuments(
  dir: string = new URL('../../openapi', import.meta.url).pathname
): Promise<string[]> {
  const documents = await generateOpenApiDocuments()
  mkdirSync(dir, { recursive: true })
  const paths: string[] = []
  for (const name of ['web-api', 'internal'] as const) {
    const path = `${dir}/${name}.json`
    writeFileSync(path, `${JSON.stringify(documents[name], null, 2)}\n`)
    paths.push(path)
  }
  return paths
}

if (import.meta.main) {
  for (const path of await writeOpenApiDocuments()) {
    console.log(path)
  }
}
