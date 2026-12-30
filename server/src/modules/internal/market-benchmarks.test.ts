import { expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { describePg, pgDb } from '../../../test-support/pg'
import { buildInternalApp } from '../../entrypoints/web-api/app'
import { sha256Hex } from '../../platform/crypto'
import { noopLogger } from '../../platform/log'

const TEST_TOKEN = randomBytes(32).toString('hex')
const TOKEN_HASH = sha256Hex(TEST_TOKEN)
const AUTH_HEADER = { authorization: `Bearer ${TEST_TOKEN}` }

function internalApp() {
  return buildInternalApp({ log: noopLogger, deps: { sql: pgDb().app, tokenHash: TOKEN_HASH } })
}

function postBenchmarks(
  app: ReturnType<typeof buildInternalApp>,
  opts: {
    body?: unknown
    headers?: Record<string, string>
    peerIp?: string | null
    key?: string | null
  } = {}
): Promise<Response> {
  const { body = {}, headers = {}, peerIp = '127.0.0.1', key = 'mb-http-1' } = opts
  const reqHeaders: Record<string, string> = {
    'content-type': 'application/json',
    ...AUTH_HEADER,
    ...headers,
  }
  if (key !== null) {
    reqHeaders['idempotency-key'] = key
  }
  const req = new Request('http://127.0.0.1/internal/v1/market-benchmarks/ingest', {
    method: 'POST',
    headers: reqHeaders,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  return Promise.resolve(peerIp == null ? app.fetch(req) : app.fetch(req, { peerIp }))
}

describePg('POST /internal/v1/market-benchmarks/ingest', () => {
  test('enforces loopback peer, bearer token, Idempotency-Key, and strict Valibot schema', async () => {
    const app = internalApp()
    const [row] = await pgDb().app`
      select (now() at time zone 'Asia/Jakarta')::date::text as today_wib`
    const todayWib = (row as { today_wib: string }).today_wib

    const validBody = {
      sourceRunRef: 'pipeline-sync-1',
      observations: [
        {
          sourceCode: 'info_pangan_jakarta',
          commoditySlug: 'minyakita',
          areaCode: 'dki-jakarta',
          marketTier: 'market_retail',
          observedDate: todayWib,
          priceIdr: 15800,
          prevPriceIdr: 15700,
          sourceRawMinIdr: 14000,
          sourceRawMaxIdr: 22000,
          sourceUrl: 'https://infopangan.jakarta.go.id/api2/v1/public/master-data/commodities',
        },
      ],
    }

    const nonLoopback = await postBenchmarks(app, { body: validBody, peerIp: '10.0.0.5' })
    expect(nonLoopback.status).toBe(403)

    const badToken = await postBenchmarks(app, {
      body: validBody,
      headers: { authorization: 'Bearer wrong-token' },
    })
    expect(badToken.status).toBe(401)

    const missingKey = await postBenchmarks(app, { body: validBody, key: null })
    expect(missingKey.status).toBe(400)

    const badBody = await postBenchmarks(app, { body: { observations: [] } })
    expect(badBody.status).toBe(400)

    const first = await postBenchmarks(app, { body: validBody, key: 'mb-route-key-1' })
    expect(first.status).toBe(200)
    const firstJson = (await first.json()) as { acceptedCount: number; receivedCount: number }
    expect(firstJson.receivedCount).toBe(1)
    expect(firstJson.acceptedCount).toBe(1)

    const replay = await postBenchmarks(app, { body: validBody, key: 'mb-route-key-1' })
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(firstJson)

    const conflict = await postBenchmarks(app, {
      body: { ...validBody, sourceRunRef: 'changed-ref' },
      key: 'mb-route-key-1',
    })
    expect(conflict.status).toBe(409)
  })
})
