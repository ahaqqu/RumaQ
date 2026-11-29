import { describe, expect, test } from 'bun:test'
import { startFakeS3 } from '../../../test-support/fake-s3'
import { describePg, pgDb } from '../../../test-support/pg'
import { start } from './main'

describe('worker start env parsing', () => {
  test('an empty env is rejected naming RUMAQ_DATABASE_URL', async () => {
    // The outbox loop's primary duty: an R7 worker cannot start without the
    // database (plan-R7 Decided reading 18, the A1 amendment).
    expect(start({})).rejects.toThrow('RUMAQ_DATABASE_URL')
  })

  test('RUMAQ_OIDC_CLIENT_SECRET is rejected and named', async () => {
    expect(
      start({ RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db', RUMAQ_OIDC_CLIENT_SECRET: 'x' })
    ).rejects.toThrow('RUMAQ_OIDC_CLIENT_SECRET')
  })

  test('RUMAQ_MIGRATOR_DATABASE_URL is rejected and named', async () => {
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_MIGRATOR_DATABASE_URL: 'x',
      })
    ).rejects.toThrow('RUMAQ_MIGRATOR_DATABASE_URL')
  })

  test('the outbox keys resolve with their defaults on only a database url', async () => {
    const handle = await start({ RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db' })
    await handle.stop()
    await handle.done
  })

  test('a bad RUMAQ_OUTBOX_LEASE_SECONDS is named', async () => {
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_OUTBOX_LEASE_SECONDS: 'soon',
      })
    ).rejects.toThrow('RUMAQ_OUTBOX_LEASE_SECONDS')
  })

  test('RUMAQ_OUTBOX_MAX_ATTEMPTS zero is refused: a zero ceiling would dead-letter every event', async () => {
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_OUTBOX_MAX_ATTEMPTS: '0',
      })
    ).rejects.toThrow('RUMAQ_OUTBOX_MAX_ATTEMPTS')
  })

  test('SIGTERM resolves done (the loop survives an unreachable database)', async () => {
    const handle = await start({
      RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
      RUMAQ_LOG_LEVEL: 'error',
    })
    let timer: ReturnType<typeof setTimeout> | undefined
    const doneWithin5s = Promise.race([
      handle.done,
      new Promise<void>((_, reject) => {
        timer = setTimeout(() => reject(new Error('done did not resolve within 5s')), 5000)
      }),
    ])
    process.emit('SIGTERM')
    try {
      await doneWithin5s
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
    }
  })
})

describe('the worker storage-maintenance env split', () => {
  test('disabled is the default boot shape (a database url only)', async () => {
    const handle = await start({
      RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
      RUMAQ_LOG_LEVEL: 'error',
    })
    await handle.stop()
    await handle.done
  })

  test('enabled without each of the five required storage variables names that variable', async () => {
    const required: Record<string, string> = {
      RUMAQ_R2_ENDPOINT: 'https://r2.example.invalid',
      RUMAQ_R2_PUBLIC_BUCKET: 'evidence-public-test',
      RUMAQ_R2_PRIVATE_BUCKET: 'evidence-private-test',
      RUMAQ_R2_ACCESS_KEY_ID: 'test-access-key-id',
      RUMAQ_R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
    }
    for (const missing of Object.keys(required)) {
      const env: Record<string, string> = {
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_RETENTION_ENABLED: 'true',
        ...required,
      }
      delete env[missing]
      const error = await start(env).catch((e) => e)
      expect(error.message).toContain(`${missing}: required when RUMAQ_RETENTION_ENABLED=true`)
    }
  })

  test('enabled with equal buckets is refused: the private namespace has no public URL', async () => {
    const error = await start({
      RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
      RUMAQ_RETENTION_ENABLED: 'true',
      RUMAQ_R2_ENDPOINT: 'https://r2.example.invalid',
      RUMAQ_R2_PUBLIC_BUCKET: 'evidence-public-test',
      RUMAQ_R2_PRIVATE_BUCKET: 'evidence-public-test',
      RUMAQ_R2_ACCESS_KEY_ID: 'test-access-key-id',
      RUMAQ_R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
    }).catch((e) => e)
    expect(error.message).toContain(
      'RUMAQ_R2_PUBLIC_BUCKET: the public and private buckets must differ (the private namespace has no public URL)'
    )
  })

  test('disabled mode refuses every storage and maintenance knob, presence read from raw env', async () => {
    // Schema-valid values, so the rejection is the disabled-mode rule (the
    // strict-env contract) and not a format error. RUMAQ_DATABASE_URL is
    // not in the set: it is base-required since R7.
    const values: Record<string, string> = {
      RUMAQ_R2_ENDPOINT: 'https://r2.example.invalid',
      RUMAQ_R2_PUBLIC_BUCKET: 'evidence-public-test',
      RUMAQ_R2_PRIVATE_BUCKET: 'evidence-private-test',
      RUMAQ_R2_ACCESS_KEY_ID: 'test-access-key-id',
      RUMAQ_R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
      RUMAQ_RETENTION_GRACE_DAYS: '30',
      RUMAQ_RETENTION_BATCH_LIMIT: '10',
      RUMAQ_RETENTION_INTERVAL_MS: '3600000',
      RUMAQ_REVERIFY_INTERVAL_MS: '3600000',
      RUMAQ_REVERIFY_BATCH_LIMIT: '10',
    }
    for (const key of Object.keys(values)) {
      const error = await start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        [key]: values[key],
      }).catch((e) => e)
      expect(error.message).toContain(
        `${key}: not allowed for this unit (RUMAQ_RETENTION_ENABLED is not true)`
      )
    }
  })
})

describePg('the maintenance boot pass inside the loop first tick', () => {
  test('enabled with all variables runs the retention pass on the first tick and logs the report with skippedMissing', async () => {
    const db = pgDb()
    const fake = await startFakeS3()
    const lines: string[] = []
    const originalLog = console.log
    console.log = (line: string): void => {
      lines.push(String(line))
    }
    let handle
    try {
      handle = await start({
        RUMAQ_LOG_LEVEL: 'info',
        RUMAQ_DATABASE_URL: db.urls.app,
        RUMAQ_RETENTION_ENABLED: 'true',
        RUMAQ_R2_ENDPOINT: fake.url,
        RUMAQ_R2_PUBLIC_BUCKET: 'evidence-public-test',
        RUMAQ_R2_PRIVATE_BUCKET: 'evidence-private-test',
        RUMAQ_R2_ACCESS_KEY_ID: 'test-access-key-id',
        RUMAQ_R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
      })
      // The boot pass rides the loop's first tick — wait for the log line
      // instead of assuming the tick has completed when start() returns.
      const deadline = Date.now() + 5000
      while (!lines.some((line) => line.includes('retention pass complete'))) {
        if (Date.now() > deadline) {
          throw new Error('the retention pass completion log line was not emitted within 5s')
        }
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
    } finally {
      console.log = originalLog
    }
    const completion = lines.find((line) => line.includes('retention pass complete'))
    if (completion === undefined) {
      throw new Error('the retention pass completion log line was not emitted')
    }
    const report = JSON.parse(completion) as {
      considered: number
      skippedPinned: number
      skippedMissing: number
      deleted: number
      failures: number
    }
    expect(report.considered).toBe(0)
    expect(report.skippedPinned).toBe(0)
    expect(report.skippedMissing).toBe(0)
    expect(report.deleted).toBe(0)
    expect(report.failures).toBe(0)
    await handle.stop()
    await handle.done
    await fake.stop()
  })
})
