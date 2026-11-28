import * as v from 'valibot'
import { EnvError, parseEnv, readUnitEnv } from '../../platform/config'
import { createLogger } from '../../platform/log'
import { runMigrations } from '../../platform/db/migrate'

export const migrateEnv = v.strictObject({
  RUMAQ_MIGRATOR_DATABASE_URL: v.pipe(v.string(), v.url()),
  RUMAQ_MIGRATIONS_DIR: v.optional(v.string(), 'migrations'),
})

const COMMANDS = ['up', 'status', 'verify'] as const
export type MigrateCommand = (typeof COMMANDS)[number]

export async function start(env: Record<string, string | undefined>, command: string = 'up') {
  if (!(COMMANDS as readonly string[]).includes(command)) {
    throw new Error(`unknown command '${command}' — expected one of ${COMMANDS.join(', ')}`)
  }
  const selected = command as MigrateCommand
  const parsed = parseEnv(migrateEnv, env)
  const log = createLogger({ level: 'info', service: 'migrate' })
  const result = await runMigrations(parsed.RUMAQ_MIGRATOR_DATABASE_URL, {
    dir: parsed.RUMAQ_MIGRATIONS_DIR ?? 'migrations',
    command: selected,
  })
  for (const warning of result.warnings) {
    log.warn(warning)
  }
  log.info('migrate done', {
    command,
    head: result.head,
    applied: result.applied.length,
    pending: result.pending.length,
  })
  return result
}

if (import.meta.main) {
  const arg = process.argv[2] ?? 'up'
  try {
    await start(readUnitEnv(), arg)
    process.exit(0)
  } catch (error) {
    console.log(
      JSON.stringify({
        level: 'error',
        time: new Date().toISOString(),
        service: 'migrate',
        msg: 'migration failed',
        problems: error instanceof EnvError ? error.problems : [String(error)],
      })
    )
    process.exit(1)
  }
}
