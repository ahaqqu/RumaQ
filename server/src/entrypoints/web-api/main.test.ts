import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import {
  FAKE_ISSUER_CLIENT_ID,
  startFakeOidcIssuer,
  type FakeOidcIssuer,
} from '../../../test-support/fake-oidc-issuer'
import { describePg, pgDb } from '../../../test-support/pg'
import { listMigrations } from '../../platform/db/migrate'
import { start } from './main'

// The artifact's real migrations directory, read at an absolute path (the
// entrypoint default resolves 'migrations' against the cwd), so the
// readiness expectations hold at any migration count.
const REAL_MIGRATIONS_DIR = join(import.meta.dir, '..', '..', '..', 'migrations')
const ARTIFACT_HEAD = listMigrations(REAL_MIGRATIONS_DIR).at(-1)?.name ?? null

// Discovery happens at boot (plan-R5 PR-2), so every start() that gets
// past env parsing points at the loopback fake issuer.
async function startWithIssuer(
  env: Record<string, string>
): Promise<[ReturnType<typeof start>, FakeOidcIssuer]> {
  const issuer = await startFakeOidcIssuer()
  const handle = start({
    RUMAQ_OIDC_ISSUER: issuer.url,
    RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
    RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
    ...env,
  })
  return [handle, issuer]
}

describe('web-api start env parsing', () => {
  test('an unexpected RUMAQ_* key is named in the rejection', async () => {
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PORT: '0',
        RUMAQ_LOG_LEVEL: 'error',
        RUMAQ_UNEXPECTED: 'x',
      })
    ).rejects.toThrow('RUMAQ_UNEXPECTED')
  })

  test('a missing RUMAQ_DATABASE_URL is named in the rejection', async () => {
    expect(start({ RUMAQ_PORT: '0' })).rejects.toThrow('RUMAQ_DATABASE_URL')
  })

  test('a missing RUMAQ_OIDC_ISSUER is named in the rejection', async () => {
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PORT: '0',
        RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
        RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
      })
    ).rejects.toThrow('RUMAQ_OIDC_ISSUER')
  })

  // The delete-capable variables never reach the Internet-facing unit: the
  // strict schema rejects every RUMAQ_R2_* and RUMAQ_RETENTION_* key.
  test('RUMAQ_R2_ENDPOINT is rejected and named: the storage variables are not web-api env', async () => {
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PORT: '0',
        RUMAQ_R2_ENDPOINT: 'https://example.invalid',
      })
    ).rejects.toThrow('RUMAQ_R2_ENDPOINT: not allowed for this unit')
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PORT: '0',
        RUMAQ_RETENTION_ENABLED: 'true',
      })
    ).rejects.toThrow('RUMAQ_RETENTION_ENABLED: not allowed for this unit')
  })

  test('/readyz is 503 and /healthz is 200 with an unreachable database', async () => {
    const [handle, issuer] = await startWithIssuer({
      RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/postgres',
      RUMAQ_PORT: '0',
      RUMAQ_LOG_LEVEL: 'error',
    })
    try {
      const started = await handle
      expect((await fetch(`${started.url}/readyz`)).status).toBe(503)
      expect((await fetch(`${started.url}/healthz`)).status).toBe(200)
      await started.stop()
    } finally {
      issuer.stop()
    }
  })
})

describePg('web-api start with a real database', () => {
  test('/healthz and /readyz answer and SIGTERM shuts the unit down', async () => {
    const db = pgDb()
    const [handle, issuer] = await startWithIssuer({
      RUMAQ_DATABASE_URL: db.urls.app,
      RUMAQ_PORT: '0',
      RUMAQ_LOG_LEVEL: 'error',
    })
    try {
      const started = await handle
      const healthz = await fetch(`${started.url}/healthz`)
      expect(healthz.status).toBe(200)
      expect(await healthz.text()).toBe('{"status":"ok"}')
      const readyz = await fetch(`${started.url}/readyz`)
      const body = (await readyz.json()) as {
        status: string
        checks: {
          migrations: {
            artifactHead: string | null
            databaseHead: string | null
            ahead: boolean
            behind: boolean
          }
        }
      }
      expect(readyz.status).toBe(200)
      expect(body.status).toBe('ready')
      expect(body.checks.migrations.artifactHead).toBe(ARTIFACT_HEAD)
      expect(body.checks.migrations.databaseHead).toBe(ARTIFACT_HEAD)
      expect(body.checks.migrations.ahead).toBe(false)
      expect(body.checks.migrations.behind).toBe(false)

      let timer: ReturnType<typeof setTimeout> | undefined
      const doneWithin5s = Promise.race([
        started.done,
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

      let refused = false
      try {
        await fetch(`${started.url}/healthz`)
      } catch {
        refused = true
      }
      expect(refused).toBe(true)

      await started.stop()

      const rows = await db.app`select 1 as one`
      expect(rows.length).toBe(1)
      expect(rows[0].one).toBe(1)
    } finally {
      issuer.stop()
    }
  })
})
