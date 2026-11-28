import * as v from 'valibot'
import { EnvError, parseEnv, readUnitEnv } from '../../platform/config'
import { createLogger } from '../../platform/log'

export const migrateEnv = v.strictObject({
  RUMAQ_MIGRATOR_DATABASE_URL: v.pipe(v.string(), v.url()),
})

export async function start(
  env: Record<string, string | undefined>
): Promise<{ applied: string[] }> {
  parseEnv(migrateEnv, env)
  const log = createLogger({ level: 'info', service: 'migrate' })
  log.info('migrate: nothing to run — the migration runner arrives with R4a')
  return { applied: [] as string[] }
}

if (import.meta.main) {
  try {
    await start(readUnitEnv())
    process.exit(0)
  } catch (error) {
    console.log(
      JSON.stringify({
        level: 'error',
        time: new Date().toISOString(),
        service: 'migrate',
        msg: 'boot failed',
        problems: error instanceof EnvError ? error.problems : [String(error)],
      })
    )
    process.exit(1)
  }
}
