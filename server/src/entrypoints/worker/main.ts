import * as v from 'valibot'
import { EnvError, parseEnv, readUnitEnv } from '../../platform/config'
import { createLogger } from '../../platform/log'

export const workerEnv = v.strictObject({
  RUMAQ_LOG_LEVEL: v.optional(v.picklist(['debug', 'info', 'warn', 'error']), 'info'),
})

export interface WorkerHandle {
  stop(): Promise<void>
  done: Promise<void>
}

export async function start(env: Record<string, string | undefined>): Promise<WorkerHandle> {
  const parsed = parseEnv(workerEnv, env)
  const log = createLogger({ level: parsed.RUMAQ_LOG_LEVEL, service: 'worker' })
  log.info('worker started')
  let resolveDone!: () => void
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve
  })
  let stopPromise: Promise<void> | undefined
  const stop = async (): Promise<void> => {
    stopPromise ??= (async () => {
      process.removeListener('SIGTERM', onSigterm)
      log.info('worker stopped')
      resolveDone()
    })()
    return stopPromise
  }
  const onSigterm = (): void => {
    void stop()
  }
  process.on('SIGTERM', onSigterm)
  return { stop, done }
}

if (import.meta.main) {
  try {
    const handle = await start(readUnitEnv())
    await handle.done
    process.exit(0)
  } catch (error) {
    console.log(
      JSON.stringify({
        level: 'error',
        time: new Date().toISOString(),
        service: 'worker',
        msg: 'boot failed',
        problems: error instanceof EnvError ? error.problems : [String(error)],
      })
    )
    process.exit(1)
  }
}
