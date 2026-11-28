import { describe, expect, test } from 'bun:test'
import { startFakeS3 } from '../../../test-support/fake-s3'
import { describePg, pgDb } from '../../../test-support/pg'
import { start } from './main'

describe('worker start', () => {
  test('an empty env resolves', async () => {
    const handle = await start({})
    await handle.stop()
    await handle.done
  })

  test('RUMAQ_OIDC_CLIENT_SECRET is rejected and named', async () => {
    expect(start({ RUMAQ_OIDC_CLIENT_SECRET: 'x' })).rejects.toThrow('RUMAQ_OIDC_CLIENT_SECRET')
  })

  test('RUMAQ_MIGRATOR_DATABASE_URL is rejected and named', async () => {
    expect(start({ RUMAQ_MIGRATOR_DATABASE_URL: 'x' })).rejects.toThrow(
      'RUMAQ_MIGRATOR_DATABASE_URL'
    )
  })

  test('SIGTERM resolves done', async () => {
    const handle = await start({})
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

describe('the worker retention env split', () => {
  test('retention disabled is the default boot shape (only a log level, no storage vars)', async () => {
    const handle = await start({ RUMAQ_LOG_LEVEL: 'error' })
    await handle.stop()
    await handle.done
  })

  test('enabled without each of the six required variables names that variable', async () => {
    const required: Record<string, string> = {
      RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
      RUMAQ_R2_ENDPOINT: 'https://r2.example.invalid',
      RUMAQ_R2_PUBLIC_BUCKET: 'evidence-public-test',
      RUMAQ_R2_PRIVATE_BUCKET: 'evidence-private-test',
      RUMAQ_R2_ACCESS_KEY_ID: 'test-access-key-id',
      RUMAQ_R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
    }
    for (const missing of Object.keys(required)) {
      const env: Record<string, string> = {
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
      RUMAQ_RETENTION_ENABLED: 'true',
      RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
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

  test('disabled mode refuses every storage variable, including the grace and batch keys', async () => {
    // Schema-valid values, so the rejection is the disabled-mode rule (the
    // strict-env contract) and not a format error.
    const values: Record<string, string> = {
      RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
      RUMAQ_R2_ENDPOINT: 'https://r2.example.invalid',
      RUMAQ_R2_PUBLIC_BUCKET: 'evidence-public-test',
      RUMAQ_R2_PRIVATE_BUCKET: 'evidence-private-test',
      RUMAQ_R2_ACCESS_KEY_ID: 'test-access-key-id',
      RUMAQ_R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
      RUMAQ_RETENTION_GRACE_DAYS: '30',
      RUMAQ_RETENTION_BATCH_LIMIT: '10',
    }
    for (const key of Object.keys(values)) {
      const error = await start({ [key]: values[key] }).catch((e) => e)
      expect(error.message).toContain(
        `${key}: not allowed for this unit (RUMAQ_RETENTION_ENABLED is not true)`
      )
    }
  })
})

describePg('the worker retention pass at boot', () => {
  test('enabled with all six variables runs one pass and logs retention pass complete with considered 0', async () => {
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
        RUMAQ_RETENTION_ENABLED: 'true',
        RUMAQ_DATABASE_URL: db.urls.app,
        RUMAQ_R2_ENDPOINT: fake.url,
        RUMAQ_R2_PUBLIC_BUCKET: 'evidence-public-test',
        RUMAQ_R2_PRIVATE_BUCKET: 'evidence-private-test',
        RUMAQ_R2_ACCESS_KEY_ID: 'test-access-key-id',
        RUMAQ_R2_SECRET_ACCESS_KEY: 'test-secret-access-key',
      })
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
      deleted: number
      failures: number
    }
    expect(report.considered).toBe(0)
    expect(report.skippedPinned).toBe(0)
    expect(report.deleted).toBe(0)
    expect(report.failures).toBe(0)
    await handle.stop()
    await handle.done
    await fake.stop()
  })
})
