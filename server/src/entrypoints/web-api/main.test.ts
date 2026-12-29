import { describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import {
  FAKE_ISSUER_CLIENT_ID,
  startFakeOidcIssuer,
  type FakeOidcIssuer,
} from '../../../test-support/fake-oidc-issuer'
import { startFakeS3 } from '../../../test-support/fake-s3'
import { describePg, pgDb } from '../../../test-support/pg'
import { listMigrations } from '../../platform/db/migrate'
import { sha256Hex } from '../../platform/crypto'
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

  test('a bad RUMAQ_PUBLIC_ORIGIN is named in the rejection (W1 knob)', async () => {
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PUBLIC_ORIGIN: 'not-a-url',
      })
    ).rejects.toThrow('RUMAQ_PUBLIC_ORIGIN')
  })

  test('an empty RUMAQ_WEB_DIST_DIR is named in the rejection', async () => {
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_OIDC_ISSUER: 'https://issuer.example',
        RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
        RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
        RUMAQ_WEB_DIST_DIR: '',
      })
    ).rejects.toThrow('RUMAQ_WEB_DIST_DIR')
  })

  test('a bad RUMAQ_PUBLIC_EVIDENCE_BASE_URL is named in the rejection', async () => {
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PUBLIC_EVIDENCE_BASE_URL: 'not-a-url',
      })
    ).rejects.toThrow('RUMAQ_PUBLIC_EVIDENCE_BASE_URL')
  })

  test('RUMAQ_ADMIN_AGENT_TOKEN_HASH accepts 64-hex and rejects non-hex', async () => {
    const validHash = sha256Hex(randomBytes(32).toString('hex'))
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_OIDC_ISSUER: 'https://issuer.example',
        RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
        RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
        RUMAQ_ADMIN_AGENT_TOKEN_HASH: 'not-a-sha256-hex',
      })
    ).rejects.toThrow('RUMAQ_ADMIN_AGENT_TOKEN_HASH')
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_OIDC_ISSUER: 'https://issuer.example',
        RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
        RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
        RUMAQ_ADMIN_AGENT_TOKEN_HASH: validHash.toUpperCase(),
      })
    ).rejects.toThrow('RUMAQ_ADMIN_AGENT_TOKEN_HASH')
    // Valid lowercase 64-hex passes env parsing and fails only later at OIDC discovery / connect.
    const err = await start({
      RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
      RUMAQ_OIDC_ISSUER: 'http://127.0.0.1:1',
      RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
      RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
      RUMAQ_ADMIN_AGENT_TOKEN_HASH: validHash,
    }).then(
      () => {
        throw new Error('expected start() to fail at OIDC discovery')
      },
      (e: unknown) => e as Error
    )
    expect(err).toBeInstanceOf(Error)
    expect(err.message).not.toContain('RUMAQ_ADMIN_AGENT_TOKEN_HASH')
  })

  // Phase 4 decision 1 (Option A): RUMAQ_RETENTION_* is permanently forbidden on web-api;
  // RUMAQ_R2_* is forbidden without RUMAQ_INGEST_TOKEN_HASH and requires an
  // all-or-none 5-tuple with distinct buckets when ingest is enabled.
  test('RUMAQ_R2_* without RUMAQ_INGEST_TOKEN_HASH and RUMAQ_RETENTION_* are rejected', async () => {
    const tokenHash = sha256Hex(randomBytes(32).toString('hex'))
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PORT: '0',
        RUMAQ_OIDC_ISSUER: 'https://issuer.example',
        RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
        RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
        RUMAQ_R2_ENDPOINT: 'https://example.invalid',
      })
    ).rejects.toThrow('RUMAQ_R2_ENDPOINT: not allowed for this unit')
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PORT: '0',
        RUMAQ_OIDC_ISSUER: 'https://issuer.example',
        RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
        RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
        RUMAQ_INGEST_TOKEN_HASH: tokenHash,
        RUMAQ_RETENTION_ENABLED: 'true',
      })
    ).rejects.toThrow('RUMAQ_RETENTION_ENABLED: not allowed for this unit')
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PORT: '0',
        RUMAQ_OIDC_ISSUER: 'https://issuer.example',
        RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
        RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
        RUMAQ_INGEST_TOKEN_HASH: tokenHash,
        RUMAQ_R2_ENDPOINT: 'https://example.invalid',
      })
    ).rejects.toThrow('RUMAQ_R2_PUBLIC_BUCKET: required when RUMAQ_R2_* is configured')
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PORT: '0',
        RUMAQ_OIDC_ISSUER: 'https://issuer.example',
        RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
        RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
        RUMAQ_INGEST_TOKEN_HASH: tokenHash,
        RUMAQ_R2_ENDPOINT: 'https://example.invalid',
        RUMAQ_R2_PUBLIC_BUCKET: 'same-bucket',
        RUMAQ_R2_PRIVATE_BUCKET: 'same-bucket',
        RUMAQ_R2_ACCESS_KEY_ID: 'k',
        RUMAQ_R2_SECRET_ACCESS_KEY: 's',
      })
    ).rejects.toThrow('the public and private buckets must differ')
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
      expect((await fetch(`${started.url}/.well-known/assetlinks.json`)).status).toBe(404)
      await started.stop()
    } finally {
      issuer.stop()
    }
  })

  test('Android assetlinks env rejects invalid package names and malformed fingerprints', async () => {
    const validFp =
      '11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00'

    for (const badPackage of ['', 'single', '123.invalid', 'com.ahaqqu.rumaq-dev']) {
      await expect(
        start({
          RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
          RUMAQ_OIDC_ISSUER: 'https://issuer.example',
          RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
          RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
          RUMAQ_ANDROID_PACKAGE_NAME: badPackage,
          RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS: validFp,
        })
      ).rejects.toThrow('RUMAQ_ANDROID_PACKAGE_NAME')
    }

    for (const badFingerprints of [
      '',
      validFp.toLowerCase(),
      '11:22:33',
      `${validFp},`,
      `${validFp}, ${validFp}`,
      validFp.replaceAll(':', ''),
    ]) {
      await expect(
        start({
          RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
          RUMAQ_OIDC_ISSUER: 'https://issuer.example',
          RUMAQ_OIDC_CLIENT_ID: FAKE_ISSUER_CLIENT_ID,
          RUMAQ_OIDC_REDIRECT_URI: 'http://localhost:8095/account/callback',
          RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS: badFingerprints,
        })
      ).rejects.toThrow('RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS')
    }
  })

  test('Android assetlinks env defaults package_name to com.ahaqqu.rumaq when omitted', async () => {
    const fp1 =
      '11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00'
    const [handle, issuer] = await startWithIssuer({
      RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/postgres',
      RUMAQ_PORT: '0',
      RUMAQ_LOG_LEVEL: 'error',
      RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS: fp1,
    })
    try {
      const started = await handle
      const res = await fetch(`${started.url}/.well-known/assetlinks.json`)
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'com.ahaqqu.rumaq',
            sha256_cert_fingerprints: [fp1],
          },
        },
      ])
      await started.stop()
    } finally {
      issuer.stop()
    }
  })

  test('Android assetlinks env serves deduplicated fingerprints and custom package name', async () => {
    const fp1 =
      '11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00'
    const fp2 =
      'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99'
    const [handle, issuer] = await startWithIssuer({
      RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/postgres',
      RUMAQ_PORT: '0',
      RUMAQ_LOG_LEVEL: 'error',
      RUMAQ_ANDROID_PACKAGE_NAME: 'com.ahaqqu.rumaq.staging',
      RUMAQ_ANDROID_SHA256_CERT_FINGERPRINTS: `${fp1},${fp2},${fp1}`,
    })
    try {
      const started = await handle
      const res = await fetch(`${started.url}/.well-known/assetlinks.json`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8')
      expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=300')
      expect(res.headers.getSetCookie()).toEqual([])
      expect(await res.json()).toEqual([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'com.ahaqqu.rumaq.staging',
            sha256_cert_fingerprints: [fp1, fp2],
          },
        },
      ])
      await started.stop()
    } finally {
      issuer.stop()
    }
  })
})

describePg('web-api start with the internal API mounted', () => {
  test('RUMAQ_INGEST_TOKEN_HASH accepts a 64-hex value and mounts the internal routes', async () => {
    const db = pgDb()
    // The token is random per run; only its hash reaches the env (no token
    // value is committed anywhere).
    const token = randomBytes(32).toString('hex')
    // Discovery happens at boot, so the unit points at the loopback fake
    // issuer (the helper from R5 PR-2); the internal API itself is
    // bearer-token and never touches the session spine.
    const [handlePromise, issuer] = await startWithIssuer({
      RUMAQ_DATABASE_URL: db.urls.app,
      RUMAQ_PORT: '0',
      RUMAQ_LOG_LEVEL: 'error',
      RUMAQ_INGEST_TOKEN_HASH: sha256Hex(token),
    })
    try {
      const handle = await handlePromise
      // A real loopback fetch: serveHttp supplies the socket peer
      // (127.0.0.1), so the loopback middleware passes and the ingest gate
      // runs end-to-end through the running unit.
      const response = await fetch(`${handle.url}/internal/v1/runs`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'e2e-internal-mount',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          commandKind: 'discover',
          pipelineReleaseRef: 'pipeline-test@1',
          config: {},
        }),
      })
      expect(response.status).toBe(201)
      const body = (await response.json()) as { runId: string; status: string }
      expect(body.status).toBe('queued')
      const rows =
        await db.app`select count(*) as n from app.ingest_requests where idempotency_key = 'e2e-internal-mount'`
      expect(Number(rows[0].n)).toBe(1)

      // The refusals hold through the mounted surface too: a wrong bearer
      // is 401 (the loopback peer passes, the token does not).
      const unauthorized = await fetch(`${handle.url}/internal/v1/runs`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'e2e-internal-mount',
          authorization: `Bearer ${randomBytes(32).toString('hex')}`,
        },
        body: JSON.stringify({
          commandKind: 'discover',
          pipelineReleaseRef: 'pipeline-test@1',
          config: {},
        }),
      })
      expect(unauthorized.status).toBe(401)
      await handle.stop()
    } finally {
      issuer.stop()
    }
  })

  test('a non-hex RUMAQ_INGEST_TOKEN_HASH is named in the boot rejection', async () => {
    expect(
      start({
        RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/db',
        RUMAQ_PORT: '0',
        RUMAQ_INGEST_TOKEN_HASH: 'not-a-hash',
      })
    ).rejects.toThrow('RUMAQ_INGEST_TOKEN_HASH')
  })

  test('RUMAQ_INGEST_TOKEN_HASH + 5-tuple RUMAQ_R2_* wires StoragePort into internal page uploads', async () => {
    const db = pgDb()
    const fakeS3 = await startFakeS3()
    const token = randomBytes(32).toString('hex')
    const [handlePromise, issuer] = await startWithIssuer({
      RUMAQ_DATABASE_URL: db.urls.app,
      RUMAQ_PORT: '0',
      RUMAQ_LOG_LEVEL: 'error',
      RUMAQ_INGEST_TOKEN_HASH: sha256Hex(token),
      RUMAQ_R2_ENDPOINT: fakeS3.url,
      RUMAQ_R2_PUBLIC_BUCKET: 'pub-bucket-test',
      RUMAQ_R2_PRIVATE_BUCKET: 'priv-bucket-test',
      RUMAQ_R2_ACCESS_KEY_ID: 'test-access-key',
      RUMAQ_R2_SECRET_ACCESS_KEY: 'test-secret-key',
    })
    try {
      const handle = await handlePromise
      const authHeaders = { authorization: `Bearer ${token}` }
      const runResp = await fetch(`${handle.url}/internal/v1/runs`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `web-api-r2-run-${randomBytes(4).toString('hex')}`,
          ...authHeaders,
        },
        body: JSON.stringify({
          commandKind: 'discover',
          pipelineReleaseRef: 'pipeline-test@1',
          config: {},
        }),
      })
      expect(runResp.status).toBe(201)
      const { runId } = (await runResp.json()) as { runId: string }

      const sourceResp = await fetch(
        `${handle.url}/internal/v1/sources/superindo-jabodetabek-palembang`,
        { headers: authHeaders }
      )
      expect(sourceResp.status).toBe(200)
      const source = (await sourceResp.json()) as { storeSourceId: string }

      const revResp = await fetch(`${handle.url}/internal/v1/campaigns/revisions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': `web-api-r2-rev-${randomBytes(4).toString('hex')}`,
          ...authHeaders,
        },
        body: JSON.stringify({
          runId,
          storeSourceId: source.storeSourceId,
          sourceCampaignRef: `superindo:test:${randomBytes(4).toString('hex')}`,
          discoveredPages: 1,
          manifestSha256Hex: sha256Hex('manifest'),
          manifest: { pages: 1 },
        }),
      })
      expect(revResp.status).toBe(201)
      const { revisionId } = (await revResp.json()) as { revisionId: string }

      const pageBytes = new TextEncoder().encode('synthetic-jpeg-page-bytes')
      const pageHash = sha256Hex(pageBytes)
      const pageResp = await fetch(
        `${handle.url}/internal/v1/campaigns/revisions/${revisionId}/pages/1`,
        {
          method: 'PUT',
          headers: {
            'content-type': 'image/jpeg',
            'x-evidence-sha256': pageHash,
            'x-evidence-source-url': 'https://www.superindo.co.id/promosi/katalog-super-hemat/',
            'x-evidence-attribution': 'Superindo Indonesia',
            'x-run-id': runId,
            ...authHeaders,
          },
          body: pageBytes,
        }
      )
      expect(pageResp.status).toBe(201)
      const pageBody = (await pageResp.json()) as { sha256Hex: string; outcome: string }
      expect(pageBody.sha256Hex).toBe(pageHash)
      expect(pageBody.outcome).toBe('captured')
      expect(fakeS3.store.has(`pub-bucket-test/public/${pageHash}`)).toBe(true)

      await handle.stop()
    } finally {
      issuer.stop()
      await fakeS3.stop()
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
