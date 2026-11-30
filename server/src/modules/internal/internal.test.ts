import { describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describePg, pgDb } from '../../../test-support/pg'
import { noopLogger } from '../../platform/log'
import { sha256Hex } from '../../platform/crypto'
import type { StoragePort } from '../../platform/storage/port'
import { acceptArtifact } from '../../core/runs'
import type { ProviderPort } from '../../platform/auth'
import { buildInternalApp } from '../../entrypoints/web-api/app'
import { buildWebApiApp } from '../../entrypoints/web-api/app'

// The bearer token is random per run: no token value is committed; only
// its hash reaches the wiring.
const TEST_TOKEN = randomBytes(32).toString('hex')
const TOKEN_HASH = sha256Hex(TEST_TOKEN)
const bearer = { authorization: `Bearer ${TEST_TOKEN}` }

const INGEST_BODY = {
  commandKind: 'discover',
  pipelineReleaseRef: 'pipeline-test@1',
  config: { z: 1, a: 2 },
}

const rejectingStorage: StoragePort = {
  putIfAbsent: async () => {
    throw new Error('storage down')
  },
  getVerified: async () => null,
  exists: async () => false,
  verifyAsset: async () => false,
}

// Requests go through app.fetch with the socket peer in Hono's env — the
// same shape serveHttp builds for the running unit. A null peer dispatches
// WITHOUT the env (Hono then sees no peerIp at all).
function fetchWithPeer(
  app: ReturnType<typeof buildInternalApp>,
  request: Request,
  peerIp: string | null | undefined
): Promise<Response> {
  return Promise.resolve(peerIp == null ? app.fetch(request) : app.fetch(request, { peerIp }))
}

function internalApp() {
  return buildInternalApp({ log: noopLogger, deps: { sql: pgDb().app, tokenHash: TOKEN_HASH } })
}

function postIngest(
  overrides?: {
    body?: unknown
    headers?: Record<string, string>
    peerIp?: string | null
    key?: string
  },
  app = internalApp()
): Promise<Response> {
  const {
    body = INGEST_BODY,
    headers = {},
    peerIp = '127.0.0.1',
    key = 'http-gate-1',
  } = overrides ?? {}
  return fetchWithPeer(
    app,
    new Request('http://127.0.0.1/internal/v1/runs', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': key,
        ...bearer,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
    peerIp
  )
}

describePg('the internal API refusals', () => {
  test('a non-loopback socket peer is refused with 403 loopback_only, even with a valid token', async () => {
    const response = await postIngest({ peerIp: '10.1.2.3' })
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'loopback_only' })
  })

  test('an absent peer refuses: fail closed on a dispatch without the socket env', async () => {
    const response = await postIngest({ peerIp: null })
    expect(response.status).toBe(403)
    expect(await response.json()).toEqual({ error: 'loopback_only' })
  })

  test('header forgery is never consulted: a forged X-Forwarded-For loopback is still refused', async () => {
    const response = await postIngest({
      peerIp: '10.1.2.3',
      headers: { 'x-forwarded-for': '127.0.0.1' },
    })
    expect(response.status).toBe(403)
  })

  test('a loopback peer with a foreign X-Forwarded-For is still served', async () => {
    const response = await postIngest({
      key: 'http-xff-served',
      headers: { 'x-forwarded-for': '8.8.8.8' },
    })
    expect(response.status).toBe(201)
  })

  test('a wrong bearer token is 401 unauthorized: missing, wrong value, and a wrong-length digest', async () => {
    const missing = await postIngest({ key: 'k1', headers: { authorization: '' } })
    expect(missing.status).toBe(401)
    expect(await missing.json()).toEqual({ error: 'unauthorized' })

    const wrong = await postIngest({
      key: 'k2',
      headers: { authorization: `Bearer ${randomBytes(32).toString('hex')}` },
    })
    expect(wrong.status).toBe(401)

    const short = await postIngest({ key: 'k3', headers: { authorization: 'Bearer abc' } })
    expect(short.status).toBe(401)
  })

  test('a malformed Authorization shape is 401 (no scheme, foreign scheme)', async () => {
    const bare = await postIngest({ key: 'k4', headers: { authorization: TEST_TOKEN } })
    expect(bare.status).toBe(401)
    const basic = await postIngest({ key: 'k5', headers: { authorization: `Basic ${TEST_TOKEN}` } })
    expect(basic.status).toBe(401)
  })
})

describePg('the internal API — the ingest gates over HTTP', () => {
  test('gate 1 over HTTP: the same Idempotency-Key and body replays the identical receipt', async () => {
    const first = await postIngest()
    expect(first.status).toBe(201)
    const firstBody = (await first.json()) as { runId: string; status: string }
    expect(firstBody.status).toBe('queued')

    const again = await postIngest()
    expect(again.status).toBe(201)
    expect(await again.json()).toEqual(firstBody)

    const db = pgDb()
    expect(
      Number(
        (
          await db.app`select count(*) as n from app.ingest_requests where idempotency_key = 'http-gate-1'`
        )[0].n
      )
    ).toBe(1)
  })

  test('gate 2 over HTTP: the same key with a different body is 409 idempotency_conflict', async () => {
    const first = await postIngest({ key: 'http-gate-2' })
    expect(first.status).toBe(201)
    const conflict = await postIngest({
      key: 'http-gate-2',
      body: { ...INGEST_BODY, pipelineReleaseRef: 'pipeline-test@2' },
    })
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toEqual({ error: 'idempotency_conflict' })
  })

  test('a missing or oversized Idempotency-Key and an invalid body are 400 bad_request', async () => {
    const noKey = await fetchWithPeer(
      internalApp(),
      new Request('http://127.0.0.1/internal/v1/runs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bearer },
        body: JSON.stringify(INGEST_BODY),
      }),
      '127.0.0.1'
    )
    expect(noKey.status).toBe(400)
    expect(await noKey.json()).toEqual({ error: 'bad_request' })

    const oversized = await fetchWithPeer(
      internalApp(),
      new Request('http://127.0.0.1/internal/v1/runs', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'k'.repeat(201),
          ...bearer,
        },
        body: JSON.stringify(INGEST_BODY),
      }),
      '127.0.0.1'
    )
    expect(oversized.status).toBe(400)
    expect(await oversized.json()).toEqual({ error: 'bad_request' })

    const badKind = await postIngest({
      key: 'http-bad-kind',
      body: { ...INGEST_BODY, commandKind: 'crawl' },
    })
    expect(badKind.status).toBe(400)

    const badRef = await postIngest({
      key: 'http-bad-ref',
      body: { ...INGEST_BODY, pipelineReleaseRef: '' },
    })
    expect(badRef.status).toBe(400)
  })

  test('no Origin needed: through the web-api app with the internal mounted, a bare POST (valid bearer, loopback peer) is served', async () => {
    const db = pgDb()
    // R5 PR-2's sign-in surface shares the app; the provider is never
    // exercised here (the internal API is bearer-token, not the session).
    const stubProvider: ProviderPort = {
      authorizationUrl: () => 'https://issuer.example.invalid/auth',
      exchangeCode: async () => {
        throw new Error('not exercised in this test')
      },
    }
    const app = buildWebApiApp({
      log: noopLogger,
      ready: async () => ({
        ok: false,
        checks: {
          database: false,
          privileges: false,
          migrations: { artifactHead: null, databaseHead: null, ahead: false, behind: false },
        },
      }),
      sql: db.app,
      provider: stubProvider,
      redirectUri: 'https://rumaq.test/account/callback',
      internal: { tokenHash: TOKEN_HASH },
    })
    const response = await app.fetch(
      new Request('http://127.0.0.1/internal/v1/runs', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': 'http-no-origin',
          ...bearer,
        },
        body: JSON.stringify(INGEST_BODY),
      }),
      { peerIp: '127.0.0.1' }
    )
    expect(response.status).toBe(201)
  })
})

describePg('the internal API — the state route', () => {
  async function createRunThroughHttp(key: string): Promise<string> {
    const response = await postIngest({ key })
    expect(response.status).toBe(201)
    const body = (await response.json()) as { runId: string }
    return body.runId
  }

  test('the advance walks the machine and answers 200 with the new status', async () => {
    const runId = await createRunThroughHttp('state-ok')
    const app = internalApp()
    const state = async (to: string): Promise<Response> =>
      fetchWithPeer(
        app,
        new Request(`http://127.0.0.1/internal/v1/runs/${runId}/state`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...bearer },
          body: JSON.stringify({ to }),
        }),
        '127.0.0.1'
      )

    const discovering = await state('discovering')
    expect(discovering.status).toBe(200)
    expect(await discovering.json()).toEqual({ runId, status: 'discovering' })
    const capturing = await state('capturing')
    expect(capturing.status).toBe(200)
    expect(await capturing.json()).toEqual({ runId, status: 'capturing' })

    const events = await pgDb().app`
      select event_type from app.run_events where run_id = ${runId}::uuid order by seq`
    expect(events.map((row) => row.event_type)).toEqual([
      'run.created',
      'run.state_changed',
      'run.state_changed',
    ])
  })

  test('an illegal transition is 422 illegal_transition', async () => {
    const runId = await createRunThroughHttp('state-illegal')
    await fetchWithPeer(
      internalApp(),
      new Request(`http://127.0.0.1/internal/v1/runs/${runId}/state`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bearer },
        body: JSON.stringify({ to: 'discovering' }),
      }),
      '127.0.0.1'
    )
    const illegal = await fetchWithPeer(
      internalApp(),
      new Request(`http://127.0.0.1/internal/v1/runs/${runId}/state`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bearer },
        body: JSON.stringify({ to: 'normalizing' }),
      }),
      '127.0.0.1'
    )
    expect(illegal.status).toBe(422)
    expect(await illegal.json()).toEqual({ error: 'illegal_transition' })
  })

  test('a quarantined run refuses every advance with 409 run_quarantined', async () => {
    const db = pgDb()
    const runId = await createRunThroughHttp('state-quarantine')
    const state = async (to: string): Promise<Response> =>
      fetchWithPeer(
        internalApp(),
        new Request(`http://127.0.0.1/internal/v1/runs/${runId}/state`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', ...bearer },
          body: JSON.stringify({ to }),
        }),
        '127.0.0.1'
      )
    await state('discovering')
    await state('capturing')
    // The declared-hash mismatch quarantines the run (the storage port is
    // never reached on this branch).
    await acceptArtifact(db.app, rejectingStorage, {
      runId,
      pageRef: 'page-1',
      declaredSha256Hex: sha256Hex(new TextEncoder().encode('other-bytes')),
      bytes: new TextEncoder().encode('spool-bytes'),
      mimeType: 'image/webp',
    }).catch(() => undefined)
    const refused = await state('extracting')
    expect(refused.status).toBe(409)
    expect(await refused.json()).toEqual({ error: 'run_quarantined' })
  })

  test('an unknown run is 404 not_found and a bad `to` value is 400 bad_request', async () => {
    const unknown = await fetchWithPeer(
      internalApp(),
      new Request('http://127.0.0.1/internal/v1/runs/00000000-0000-4000-8000-000000000000/state', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bearer },
        body: JSON.stringify({ to: 'failed' }),
      }),
      '127.0.0.1'
    )
    expect(unknown.status).toBe(404)
    expect(await unknown.json()).toEqual({ error: 'not_found' })

    const badTo = await fetchWithPeer(
      internalApp(),
      new Request('http://127.0.0.1/internal/v1/runs/00000000-0000-4000-8000-000000000000/state', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bearer },
        body: JSON.stringify({ to: 'warp' }),
      }),
      '127.0.0.1'
    )
    expect(badTo.status).toBe(400)
    expect(await badTo.json()).toEqual({ error: 'bad_request' })
  })
})

describe('the internal routes without deps', () => {
  test('the routes register (OpenAPI generation) and a runtime call fails through onError as a 500', async () => {
    const app = buildInternalApp({ log: noopLogger })
    const response = await app.fetch(
      new Request('http://127.0.0.1/internal/v1/runs', { method: 'POST' }),
      { peerIp: '127.0.0.1' }
    )
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'internal' })
  })
})

describePg('the frozen wire fixtures are the requests the routes accept (M4)', () => {
  const fixturesDir = join(import.meta.dir, '..', '..', 'contract', 'fixtures', 'internal')
  const readFixture = (name: string): unknown =>
    JSON.parse(readFileSync(join(fixturesDir, name), 'utf8'))

  test('the ingest fixture body is accepted by the route, and the response has the frozen shape', async () => {
    const response = await postIngest({
      body: readFixture('ingest-run-request.json'),
      key: `fixture-ingest-${randomBytes(8).toString('hex')}`,
    })
    expect(response.status).toBe(201)
    const body = (await response.json()) as { runId: string; status: string }
    expect(Object.keys(body).sort()).toEqual(['runId', 'status'])
    expect(body.status).toBe('queued')
  })

  test('the advance fixture body is accepted by the state route', async () => {
    const ingest = await postIngest({ key: `fixture-advance-${randomBytes(8).toString('hex')}` })
    const { runId } = (await ingest.json()) as { runId: string }
    const response = await fetchWithPeer(
      internalApp(),
      new Request(`http://127.0.0.1/internal/v1/runs/${runId}/state`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...bearer },
        body: JSON.stringify(readFixture('advance-run-request.json')),
      }),
      '127.0.0.1'
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { runId: string; status: string }
    expect(body.runId).toBe(runId)
    expect(body.status).toBe('discovering')
  })
})
