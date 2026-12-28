import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import { makeSource } from '../../../test-support/fixtures/registry'
import { describePg, pgDb } from '../../../test-support/pg'
import { MAX_EVIDENCE_PAGE_BYTES } from '../../contract'
import {
  captureDiscoveryPage,
  failRevisionCoverage,
  IllegalRevisionStateError,
} from '../../core/campaigns'
import { newId } from '../../domain'
import { recordArtifactCorruption, RunQuarantinedError } from '../../core/runs'
import { buildInternalApp } from '../../entrypoints/web-api/app'
import { sha256Hex } from '../../platform/crypto'
import { noopLogger } from '../../platform/log'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'

const TEST_TOKEN = randomBytes(32).toString('hex')
const TOKEN_HASH = sha256Hex(TEST_TOKEN)
const AUTH_HEADER = { authorization: `Bearer ${TEST_TOKEN}` }

let fakeS3: FakeS3
let storage: StoragePort
const R2_PUBLIC_BUCKET = 'discovery-public-test'
const R2_PRIVATE_BUCKET = 'discovery-private-test'

beforeAll(async () => {
  fakeS3 = await startFakeS3()
  const config: R2StorageConfig = {
    endpoint: fakeS3.url,
    publicBucket: R2_PUBLIC_BUCKET,
    privateBucket: R2_PRIVATE_BUCKET,
    accessKeyId: 'test-access-key-id',
    secretAccessKey: 'test-secret-access-key',
  }
  storage = createR2Storage(createR2Client(config), config)
})

afterAll(() => fakeS3.stop())

function appWithStorage(withStorage = true) {
  return buildInternalApp({
    log: noopLogger,
    deps: {
      sql: pgDb().app,
      tokenHash: TOKEN_HASH,
      ...(withStorage ? { storage } : {}),
    },
  })
}

function dispatch(
  app: ReturnType<typeof buildInternalApp>,
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  return Promise.resolve(
    app.fetch(
      new Request(`http://127.0.0.1${path}`, {
        ...init,
        headers: {
          ...AUTH_HEADER,
          ...(init.headers as Record<string, string> | undefined),
        },
      }),
      { peerIp: '127.0.0.1' }
    )
  )
}

async function createDiscoverRun(
  app: ReturnType<typeof buildInternalApp>,
  suffix = randomBytes(4).toString('hex')
): Promise<string> {
  const res = await dispatch(app, '/internal/v1/runs', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': `run-${suffix}`,
    },
    body: JSON.stringify({
      commandKind: 'discover',
      pipelineReleaseRef: 'pipeline-test@1',
      config: {},
    }),
  })
  expect(res.status).toBe(201)
  return ((await res.json()) as { runId: string }).runId
}

async function registerRevision(
  app: ReturnType<typeof buildInternalApp>,
  input: {
    runId: string
    storeSourceId: string
    sourceCampaignRef?: string
    discoveredPages?: number
    key?: string
  }
) {
  const suffix = randomBytes(4).toString('hex')
  const res = await dispatch(app, '/internal/v1/campaigns/revisions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': input.key ?? `rev-${suffix}`,
    },
    body: JSON.stringify({
      runId: input.runId,
      storeSourceId: input.storeSourceId,
      sourceCampaignRef: input.sourceCampaignRef ?? `superindo:test:${suffix}`,
      title: 'Katalog Test',
      validDuring: { lower: '2026-12-03', upper: '2026-12-10' },
      discoveredPages: input.discoveredPages ?? 2,
      manifestSha256Hex: sha256Hex('manifest-fixture'),
      manifest: { hubSlug: 'katalog-super-hemat', pages: input.discoveredPages ?? 2 },
    }),
  })
  return res
}

function putPage(
  app: ReturnType<typeof buildInternalApp>,
  input: {
    revisionId: string
    pageNo: number | string
    runId: string
    bytes: Uint8Array
    declaredSha256?: string
    contentType?: string
    sourceUrl?: string
    omitContentLength?: boolean
  }
) {
  const sha = input.declaredSha256 ?? sha256Hex(input.bytes)
  const body: RequestInit['body'] = input.omitContentLength
    ? new ReadableStream({
        start(controller) {
          controller.enqueue(input.bytes)
          controller.close()
        },
      })
    : input.bytes
  return dispatch(
    app,
    `/internal/v1/campaigns/revisions/${input.revisionId}/pages/${input.pageNo}`,
    {
      method: 'PUT',
      headers: {
        'content-type': input.contentType ?? 'image/jpeg',
        'x-evidence-sha256': sha,
        'x-evidence-source-url':
          input.sourceUrl ?? 'https://www.superindo.co.id/promosi/katalog-super-hemat/',
        'x-evidence-attribution': 'Superindo Indonesia',
        'x-run-id': input.runId,
      },
      body,
    }
  )
}

describePg('internal discovery API routes', () => {
  test('GET /internal/v1/sources/:storeCode resolves Superindo, disabled/suspended, 404 unseeded, and 400 invalid', async () => {
    const db = pgDb()
    const app = appWithStorage()

    const superindo = await dispatch(app, '/internal/v1/sources/superindo-jabodetabek-palembang')
    expect(superindo.status).toBe(200)
    const superindoBody = (await superindo.json()) as Record<string, unknown>
    expect(superindoBody.storeSourceId).toBe('01930000-0000-7000-8000-000000000201')
    expect(superindoBody.runMode).toBe('manual_only')
    expect(superindoBody.publicVisibility).toBe('hidden')
    expect(superindoBody.certificationState).toBe('uncertified')
    expect(superindoBody.runnable).toBe(true)

    const disabledCode = `disabled-${randomBytes(3).toString('hex')}`
    await makeSource(db, { storeCode: disabledCode, runMode: 'disabled' })
    const disabledRes = await dispatch(app, `/internal/v1/sources/${disabledCode}`)
    expect(disabledRes.status).toBe(200)
    expect(((await disabledRes.json()) as { runnable: boolean }).runnable).toBe(false)

    const missing = await dispatch(app, '/internal/v1/sources/hypermart-jabodetabek')
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'source_not_found' })

    const invalid = await dispatch(app, '/internal/v1/sources/Bad_Code')
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toEqual({ error: 'bad_request' })
  })

  test('POST /internal/v1/runs/:runId/events appends seq-ordered events and refuses unknown/quarantined runs', async () => {
    const db = pgDb()
    const app = appWithStorage()
    const runId = await createDiscoverRun(app)

    const ev1 = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        eventType: 'discovery.hub_parsed',
        payload: { hubSlug: 'katalog-super-hemat', parsedSlideCount: 11 },
      }),
    })
    expect(ev1.status).toBe(201)
    const ev1Body = (await ev1.json()) as { runId: string; seq: number; eventType: string }
    expect(ev1Body.runId).toBe(runId)
    expect(ev1Body.seq).toBe(2)
    expect(ev1Body.eventType).toBe('discovery.hub_parsed')

    const ev2 = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        eventType: 'discovery.sentinel_tripped',
        payload: { code: 'empty_hub' },
      }),
    })
    expect(ev2.status).toBe(201)
    expect(((await ev2.json()) as { seq: number }).seq).toBe(3)

    const badType = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eventType: 'run.unknown', payload: {} }),
    })
    expect(badType.status).toBe(400)

    const unknownRun = await dispatch(
      app,
      '/internal/v1/runs/01930000-0000-7000-8000-000000009999/events',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ eventType: 'discovery.hub_parsed' }),
      }
    )
    expect(unknownRun.status).toBe(404)

    await db.app`
      insert into app.run_events (run_id, event_type, payload)
      values (${runId}::uuid, 'artifact.corrupted', '{"kind":"probe"}'::jsonb)`
    const quarantined = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eventType: 'discovery.completed' }),
    })
    expect(quarantined.status).toBe(409)
    expect(await quarantined.json()).toEqual({ error: 'run_quarantined' })
  })

  test('POST /internal/v1/campaigns/revisions enforces Idempotency-Key, runnable source, validDuring, and runId existence', async () => {
    const db = pgDb()
    const app = appWithStorage()
    const runId = await createDiscoverRun(app)

    const noKey = await dispatch(app, '/internal/v1/campaigns/revisions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(noKey.status).toBe(400)

    const { storeSourceId: disabledId } = await makeSource(db, { runMode: 'disabled' })
    const disabledRes = await registerRevision(app, { runId, storeSourceId: disabledId })
    expect(disabledRes.status).toBe(403)
    expect(await disabledRes.json()).toEqual({ error: 'source_not_runnable' })

    const { storeSourceId: suspendedId } = await makeSource(db, { runMode: 'suspended' })
    const suspendedRes = await registerRevision(app, { runId, storeSourceId: suspendedId })
    expect(suspendedRes.status).toBe(403)

    const unknownRun = await registerRevision(app, {
      runId: '01930000-0000-7000-8000-000000009998',
      storeSourceId: '01930000-0000-7000-8000-000000000201',
    })
    expect(unknownRun.status).toBe(404)

    const badDateRes = await dispatch(app, '/internal/v1/campaigns/revisions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'bad-date-1' },
      body: JSON.stringify({
        runId,
        storeSourceId: '01930000-0000-7000-8000-000000000201',
        sourceCampaignRef: 'superindo:bad-date',
        validDuring: { lower: '2026-12-10', upper: '2026-12-03' },
        discoveredPages: 1,
        manifestSha256Hex: sha256Hex('bad-date'),
        manifest: { pages: 1 },
      }),
    })
    expect(badDateRes.status).toBe(400)

    const idemKey = `rev-idem-${randomBytes(4).toString('hex')}`
    const campaignRef = `superindo:idem:${randomBytes(4).toString('hex')}`
    const payload = {
      runId,
      storeSourceId: '01930000-0000-7000-8000-000000000201',
      sourceCampaignRef: campaignRef,
      title: 'Katalog Super Hemat',
      validDuring: { lower: '2026-12-03', upper: '2026-12-10' },
      discoveredPages: 2,
      manifestSha256Hex: sha256Hex('manifest-1'),
      manifest: { pages: 2 },
    }
    const first = await dispatch(app, '/internal/v1/campaigns/revisions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idemKey },
      body: JSON.stringify(payload),
    })
    expect(first.status).toBe(201)
    const firstBody = (await first.json()) as {
      campaignId: string
      revisionId: string
      revisionNo: number
      coverageState: string
      version: number
    }
    expect(firstBody.revisionNo).toBe(1)
    expect(firstBody.coverageState).toBe('capturing')

    const replay = await dispatch(app, '/internal/v1/campaigns/revisions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idemKey },
      body: JSON.stringify(payload),
    })
    expect(replay.status).toBe(201)
    expect(await replay.json()).toEqual(firstBody)

    const conflict = await dispatch(app, '/internal/v1/campaigns/revisions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idemKey },
      body: JSON.stringify({ ...payload, discoveredPages: 3 }),
    })
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toEqual({ error: 'idempotency_conflict' })
  })

  test('PUT /pages/:pageNo handles 503 unconfigured, 413 oversize, 415 bad MIME, 422 hash mismatch quarantine, 201 capture, 200 replay, and 409 conflict', async () => {
    const db = pgDb()
    const noStorageApp = appWithStorage(false)
    const app = appWithStorage(true)
    const runId = await createDiscoverRun(app)
    const revRes = await registerRevision(app, {
      runId,
      storeSourceId: '01930000-0000-7000-8000-000000000201',
      discoveredPages: 2,
    })
    const { revisionId } = (await revRes.json()) as { revisionId: string }

    const page1Bytes = new TextEncoder().encode('page-1-jpeg-bytes')
    const page1Hash = sha256Hex(page1Bytes)

    // 503 when storage is not configured
    const unconfigured = await putPage(noStorageApp, {
      revisionId,
      pageNo: 1,
      runId,
      bytes: page1Bytes,
    })
    expect(unconfigured.status).toBe(503)
    expect(await unconfigured.json()).toEqual({ error: 'evidence_storage_unconfigured' })

    // 415 bad MIME
    const badMime = await putPage(app, {
      revisionId,
      pageNo: 1,
      runId,
      bytes: page1Bytes,
      contentType: 'application/pdf',
    })
    expect(badMime.status).toBe(415)
    expect(await badMime.json()).toEqual({ error: 'unsupported_media_type' })

    // 400 bad URL (http instead of https)
    const badUrl = await putPage(app, {
      revisionId,
      pageNo: 1,
      runId,
      bytes: page1Bytes,
      sourceUrl: 'http://www.superindo.co.id/page1.jpg',
    })
    expect(badUrl.status).toBe(400)

    // 413 oversize via Content-Length and via stream without Content-Length
    const oversizeHeader = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/pages/1`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'image/jpeg',
          'content-length': String(MAX_EVIDENCE_PAGE_BYTES + 1),
          'x-evidence-sha256': page1Hash,
          'x-evidence-source-url': 'https://www.superindo.co.id/p1.jpg',
          'x-evidence-attribution': 'Superindo Indonesia',
          'x-run-id': runId,
        },
        body: new Uint8Array([1, 2, 3]),
      }
    )
    expect(oversizeHeader.status).toBe(413)
    expect(await oversizeHeader.json()).toEqual({ error: 'payload_too_large' })

    const oversizedBytes = new Uint8Array(MAX_EVIDENCE_PAGE_BYTES + 1)
    const oversizeStream = await putPage(app, {
      revisionId,
      pageNo: 1,
      runId,
      bytes: oversizedBytes,
      declaredSha256: sha256Hex(oversizedBytes),
      omitContentLength: true,
    })
    expect(oversizeStream.status).toBe(413)

    // 201 first capture -> R2 + evidence_assets + campaign_pages + evidence_pins
    const captured = await putPage(app, { revisionId, pageNo: 1, runId, bytes: page1Bytes })
    expect(captured.status).toBe(201)
    const capturedBody = (await captured.json()) as {
      pageId: string
      sha256Hex: string
      outcome: string
    }
    expect(capturedBody.sha256Hex).toBe(page1Hash)
    expect(capturedBody.outcome).toBe('captured')
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${page1Hash}`)).toBe(true)
    const pins = await db.app`
      select owner_type, owner_id from app.evidence_pins
      where sha256 = ${Buffer.from(page1Hash, 'hex')}::bytea`
    expect(pins.length).toBe(1)
    expect(pins[0].owner_type).toBe('campaign_page')
    expect(pins[0].owner_id).toBe(capturedBody.pageId)

    // 200 idempotent replay
    const replayed = await putPage(app, { revisionId, pageNo: 1, runId, bytes: page1Bytes })
    expect(replayed.status).toBe(200)
    const replayedBody = (await replayed.json()) as { pageId: string; outcome: string }
    expect(replayedBody.pageId).toBe(capturedBody.pageId)
    expect(replayedBody.outcome).toBe('replayed')

    // 409 page_conflict when same (revisionId, pageNo) gets different bytes
    const otherBytes = new TextEncoder().encode('different-page-bytes')
    const conflict = await putPage(app, { revisionId, pageNo: 1, runId, bytes: otherBytes })
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toEqual({ error: 'page_conflict' })

    // 422 hash_mismatch quarantines run
    const quarantineRunId = await createDiscoverRun(app)
    const mismatch = await putPage(app, {
      revisionId,
      pageNo: 2,
      runId: quarantineRunId,
      bytes: new TextEncoder().encode('tampered-bytes'),
      declaredSha256: sha256Hex('expected-bytes'),
    })
    expect(mismatch.status).toBe(422)
    expect(await mismatch.json()).toEqual({ error: 'hash_mismatch' })

    const quarantineEvents = await db.app`
      select event_type from app.run_events where run_id = ${quarantineRunId}::uuid order by seq`
    expect(quarantineEvents.map((r) => r.event_type)).toEqual(['run.created', 'artifact.corrupted'])

    const blockedAdvance = await dispatch(app, `/internal/v1/runs/${quarantineRunId}/state`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ to: 'discovering' }),
    })
    expect(blockedAdvance.status).toBe(409)
    expect(await blockedAdvance.json()).toEqual({ error: 'run_quarantined' })
  })

  test('POST /coverage confirms complete page capture (keeping capturing + discovery.completed) and supports mark_blocked', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const runId = await createDiscoverRun(app)
    const revRes = await registerRevision(app, {
      runId,
      storeSourceId: '01930000-0000-7000-8000-000000000201',
      discoveredPages: 2,
    })
    const { revisionId, version } = (await revRes.json()) as {
      revisionId: string
      version: number
    }

    const p1 = new TextEncoder().encode('cov-page-1')
    const p2 = new TextEncoder().encode('cov-page-2')
    expect((await putPage(app, { revisionId, pageNo: 1, runId, bytes: p1 })).status).toBe(201)

    // Incomplete -> 422 coverage_incomplete
    const incomplete = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/coverage`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'confirm_captured', runId, expectedVersion: version }),
      }
    )
    expect(incomplete.status).toBe(422)
    expect(await incomplete.json()).toEqual({ error: 'coverage_incomplete' })

    expect((await putPage(app, { revisionId, pageNo: 2, runId, bytes: p2 })).status).toBe(201)

    // Complete pages -> 200, stays capturing, appends discovery.completed
    const confirmed = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/coverage`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'confirm_captured', runId, expectedVersion: version }),
      }
    )
    expect(confirmed.status).toBe(200)
    expect(await confirmed.json()).toEqual({
      revisionId,
      coverageState: 'capturing',
      discoveredPages: 2,
      capturedPages: 2,
      version,
    })

    // mark_blocked -> transitions to review_required and appends discovery.blocked
    const staleVersion = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${revisionId}/coverage`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'mark_blocked',
          runId,
          expectedVersion: version + 10,
          to: 'review_required',
          reasonCode: 'validity_ambiguous',
        }),
      }
    )
    expect(staleVersion.status).toBe(409)
    expect(await staleVersion.json()).toEqual({ error: 'revision_conflict' })

    const blocked = await dispatch(app, `/internal/v1/campaigns/revisions/${revisionId}/coverage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        action: 'mark_blocked',
        runId,
        expectedVersion: version,
        to: 'review_required',
        reasonCode: 'validity_ambiguous',
        details: { hubSlug: 'promo-koran' },
      }),
    })
    expect(blocked.status).toBe(200)
    expect(await blocked.json()).toEqual({
      revisionId,
      coverageState: 'review_required',
      discoveredPages: 2,
      capturedPages: 2,
      version: version + 1,
    })

    // Further page upload or coverage calls on terminal revision are refused 409
    const afterBlockPage = await putPage(app, {
      revisionId,
      pageNo: 3,
      runId,
      bytes: new TextEncoder().encode('late-page'),
    })
    expect(afterBlockPage.status).toBe(409)
    expect(await afterBlockPage.json()).toEqual({ error: 'illegal_revision_state' })

    const events = await db.app`
      select event_type from app.run_events where run_id = ${runId}::uuid order by seq`
    expect(events.map((r) => r.event_type)).toEqual([
      'run.created',
      'discovery.completed',
      'discovery.blocked',
    ])
  })

  test('frozen request fixtures are accepted by the new HTTP routes', async () => {
    const app = appWithStorage(true)
    const fixturesDir = join(import.meta.dir, '..', '..', 'contract', 'fixtures', 'internal')
    const readFixture = (name: string) =>
      JSON.parse(readFileSync(join(fixturesDir, name), 'utf8')) as Record<string, unknown>

    const runId = await createDiscoverRun(app, `fixture-${randomBytes(3).toString('hex')}`)

    const eventRes = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(readFixture('append-run-event-request.json')),
    })
    expect(eventRes.status).toBe(201)

    const revFixture = readFixture('register-revision-request.json')
    const revRes = await dispatch(app, '/internal/v1/campaigns/revisions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `fixture-rev-${randomBytes(3).toString('hex')}`,
      },
      body: JSON.stringify({
        ...revFixture,
        runId,
        sourceCampaignRef: `fixture-ref-${randomBytes(3).toString('hex')}`,
      }),
    })
    expect(revRes.status).toBe(201)
  })

  test('review regression guards: A1 pageNo bound, A2 quarantined PUT refusal, B1 locked TOCTOU, B2 whitespace title, C1 stored mimeType on replay', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const runId = await createDiscoverRun(app, `guards-${randomBytes(3).toString('hex')}`)

    // B2: whitespace-only title returns 400 (never unhandled 500 PG 23514)
    const wsTitleRes = await dispatch(app, '/internal/v1/campaigns/revisions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': `ws-title-${randomBytes(3).toString('hex')}`,
      },
      body: JSON.stringify({
        runId,
        storeSourceId: '01930000-0000-7000-8000-000000000201',
        sourceCampaignRef: `superindo:ws-title:${randomBytes(3).toString('hex')}`,
        title: '   ',
        discoveredPages: 2,
        manifestSha256Hex: sha256Hex('ws-title'),
        manifest: { pages: 2 },
      }),
    })
    expect(wsTitleRes.status).toBe(400)
    expect(await wsTitleRes.json()).toEqual({ error: 'bad_request' })

    const revRes = await registerRevision(app, {
      runId,
      storeSourceId: '01930000-0000-7000-8000-000000000201',
      discoveredPages: 2,
    })
    const { revisionId, version } = (await revRes.json()) as {
      revisionId: string
      version: number
    }

    // A1: pageNo > discoveredPages is rejected with 400 before touching R2 or campaign_pages
    const outOfRangeBytes = new TextEncoder().encode('out-of-range-page')
    const outOfRangeHash = sha256Hex(outOfRangeBytes)
    const outOfRangeRes = await putPage(app, {
      revisionId,
      pageNo: 3,
      runId,
      bytes: outOfRangeBytes,
    })
    expect(outOfRangeRes.status).toBe(400)
    expect(await outOfRangeRes.json()).toEqual({ error: 'bad_request' })
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${outOfRangeHash}`)).toBe(false)

    // C1: capture page 1 as image/jpeg, replay with image/png -> response & healed R2 keep stored image/jpeg
    const page1Bytes = new TextEncoder().encode(`c1-page-${randomBytes(4).toString('hex')}`)
    const page1Hash = sha256Hex(page1Bytes)
    const firstPut = await putPage(app, {
      revisionId,
      pageNo: 1,
      runId,
      bytes: page1Bytes,
      contentType: 'image/jpeg',
    })
    expect(firstPut.status).toBe(201)

    const replayDifferentMime = await putPage(app, {
      revisionId,
      pageNo: 1,
      runId,
      bytes: page1Bytes,
      contentType: 'image/png',
    })
    expect(replayDifferentMime.status).toBe(200)
    expect(((await replayDifferentMime.json()) as { mimeType: string }).mimeType).toBe('image/jpeg')

    fakeS3.store.delete(`${R2_PUBLIC_BUCKET}/public/${page1Hash}`)
    const healReplay = await putPage(app, {
      revisionId,
      pageNo: 1,
      runId,
      bytes: page1Bytes,
      contentType: 'image/png',
    })
    expect(healReplay.status).toBe(200)
    expect(fakeS3.store.get(`${R2_PUBLIC_BUCKET}/public/${page1Hash}`)?.contentType).toBe(
      'image/jpeg'
    )

    // B1: TOCTOU guard inside captureDiscoveryPage locked tx rejects concurrent terminal transition & quarantine
    const page2Bytes = new TextEncoder().encode(`b1-page-${randomBytes(4).toString('hex')}`)
    const toctouStateErr = await captureDiscoveryPage(
      db.app,
      storage,
      {
        revisionId,
        runId,
        pageNo: 2,
        bytes: page2Bytes,
        mimeType: 'image/jpeg',
        sourceUrl: 'https://www.superindo.co.id/p2.jpg',
        attribution: 'Superindo Indonesia',
      },
      {
        beforeCommitInsert: async () => {
          await failRevisionCoverage(db.app, {
            revisionId,
            to: 'coverage_failed',
            expectedVersion: version,
          })
        },
      }
    ).catch((e) => e)
    expect(toctouStateErr).toBeInstanceOf(IllegalRevisionStateError)
    const pagesAfterToctou =
      await db.app`select page_no from app.campaign_pages where campaign_revision_id = ${revisionId}::uuid`
    expect(pagesAfterToctou.map((r) => Number(r.page_no))).toEqual([1])

    // A2: quarantined run refuses subsequent PUT .../pages/:pageNo with 409 run_quarantined
    const activeRevRes = await registerRevision(app, {
      runId,
      storeSourceId: '01930000-0000-7000-8000-000000000201',
      discoveredPages: 2,
    })
    const { revisionId: activeRevId } = (await activeRevRes.json()) as { revisionId: string }

    // B1 quarantine race during commit
    const raceQuarantineBytes = new TextEncoder().encode(
      `b1-quar-${randomBytes(4).toString('hex')}`
    )
    const toctouQuarErr = await captureDiscoveryPage(
      db.app,
      storage,
      {
        revisionId: activeRevId,
        runId,
        pageNo: 1,
        bytes: raceQuarantineBytes,
        mimeType: 'image/jpeg',
        sourceUrl: 'https://www.superindo.co.id/p1.jpg',
        attribution: 'Superindo Indonesia',
      },
      {
        beforeCommitInsert: async () => {
          await recordArtifactCorruption(db.app, {
            runId,
            kind: 'declared_hash_mismatch',
            pageRef: 'race-probe',
            declaredSha256Hex: sha256Hex('a'),
            computedSha256Hex: sha256Hex('b'),
          })
        },
      }
    ).catch((e) => e)
    expect(toctouQuarErr).toBeInstanceOf(RunQuarantinedError)

    const afterQuarBytes = new TextEncoder().encode(`a2-page-${randomBytes(4).toString('hex')}`)
    const afterQuarHash = sha256Hex(afterQuarBytes)
    const blockedByQuarantine = await putPage(app, {
      revisionId: activeRevId,
      pageNo: 1,
      runId,
      bytes: afterQuarBytes,
    })
    expect(blockedByQuarantine.status).toBe(409)
    expect(await blockedByQuarantine.json()).toEqual({ error: 'run_quarantined' })
    expect(fakeS3.store.has(`${R2_PUBLIC_BUCKET}/public/${afterQuarHash}`)).toBe(false)
  })

  test('GET /internal/v1/sources/:storeCode/revisions returns latest non-failed per campaign plus recent open capturing revisions deduped', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const storeCode = `rev-list-${randomBytes(3).toString('hex')}`
    const { storeSourceId } = await makeSource(db, { storeCode })

    // 404 unknown / 400 invalid
    const missing = await dispatch(app, '/internal/v1/sources/unknown-store-xyz/revisions')
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'source_not_found' })

    const invalid = await dispatch(app, '/internal/v1/sources/Bad_Code/revisions')
    expect(invalid.status).toBe(400)

    // Empty store returns empty revisions array
    const emptyRes = await dispatch(app, `/internal/v1/sources/${storeCode}/revisions`)
    expect(emptyRes.status).toBe(200)
    expect(await emptyRes.json()).toEqual({ storeSourceId, storeCode, revisions: [] })

    const runId = await createDiscoverRun(app, `revlist-${randomBytes(3).toString('hex')}`)

    // Campaign A: rev 1 (old capturing, 20 days ago -> excluded), rev 2 (recent capturing, 2 days ago -> included), rev 3 (complete -> latest included)
    const campARef = `superindo:katalog-super-hemat:edisi-52`
    const aRev1 = (
      (await (
        await registerRevision(app, {
          runId,
          storeSourceId,
          sourceCampaignRef: campARef,
          discoveredPages: 1,
        })
      ).json()) as { revisionId: string }
    ).revisionId
    const aRev2 = (
      (await (
        await registerRevision(app, {
          runId,
          storeSourceId,
          sourceCampaignRef: campARef,
          discoveredPages: 2,
        })
      ).json()) as { revisionId: string }
    ).revisionId
    const aRev3 = (await (
      await registerRevision(app, {
        runId,
        storeSourceId,
        sourceCampaignRef: campARef,
        discoveredPages: 2,
      })
    ).json()) as { revisionId: string; version: number }

    const p1Bytes = new TextEncoder().encode(`revlist-p1-${randomBytes(4).toString('hex')}`)
    const p2Bytes = new TextEncoder().encode(`revlist-p2-${randomBytes(4).toString('hex')}`)
    const p1Hash = sha256Hex(p1Bytes)
    const p2Hash = sha256Hex(p2Bytes)

    // Put page 2 before page 1 to verify pageSha256Hexes is ordered by page_no ASC
    expect(
      (await putPage(app, { revisionId: aRev3.revisionId, pageNo: 2, runId, bytes: p2Bytes }))
        .status
    ).toBe(201)
    expect(
      (await putPage(app, { revisionId: aRev3.revisionId, pageNo: 1, runId, bytes: p1Bytes }))
        .status
    ).toBe(201)

    // Backdate aRev1 to 20 days ago (requires allow_mutation for immutable created_at)
    await db.app.begin(async (tx) => {
      await tx`select set_config('rumaq.allow_mutation', '1', true)`
      await tx`
        update app.campaign_revisions
        set created_at = now() - interval '20 days'
        where id = ${aRev1}::uuid`
    })

    // Mark aRev3 complete with declared discovered_tiles = 0 (no tiles)
    await db.app`
      update app.campaign_revisions
      set discovered_tiles = 0
      where id = ${aRev3.revisionId}::uuid`
    await db.app`
      update app.campaign_revisions
      set coverage_state = 'complete'
      where id = ${aRev3.revisionId}::uuid`

    // Record a parsed raw_extraction row for aRev3 page 2 to verify extractedPageNos
    const page2Row = await db.app`
      select id from app.campaign_pages
      where campaign_revision_id = ${aRev3.revisionId}::uuid and page_no = 2`
    const page2Id = String((page2Row[0] as { id: string }).id)
    const promptId = newId()
    const modelId = newId()
    const pipelineId = newId()
    await db.app`
      insert into app.prompt_versions (id, prompt_key, version, sha256, schema_version, schema_sha256)
      values (${promptId}::uuid, 'ocr-test', 'v1', ${Buffer.from(sha256Hex('prompt'), 'hex')}::bytea, 's1', ${Buffer.from(sha256Hex('schema'), 'hex')}::bytea)`
    await db.app`
      insert into app.model_releases (id, provider, model, thinking_level, pricing_version)
      values (${modelId}::uuid, 'google-ai-studio', 'gemini-test', '', 'p1')`
    await db.app`
      insert into app.pipeline_releases (id, release_ref, git_sha)
      values (${pipelineId}::uuid, ${`pipeline-revlist-${randomBytes(3).toString('hex')}`}, '0000000')`
    const rawSha = Buffer.from(sha256Hex('raw-json'), 'hex')
    await db.app`
      insert into app.evidence_assets
        (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
      values
        (${rawSha}::bytea, 10, 'application/json', 'raw_extraction', 'private', 'https://example.invalid/raw.json', 'test', now(), now())
      on conflict do nothing`
    await db.app`
      insert into app.raw_extractions
        (id, campaign_page_id, revision_id, run_id, prompt_version_id, model_release_id, pipeline_release_id, raw_response_sha256, parse_status)
      values
        (${newId()}::uuid, ${page2Id}::uuid, ${aRev3.revisionId}::uuid, ${runId}::uuid, ${promptId}::uuid, ${modelId}::uuid, ${pipelineId}::uuid, ${rawSha}::bytea, 'parsed')`

    // Campaign B: rev 1 (capturing -> included once, deduped), rev 2 (coverage_failed -> excluded)
    const campBRef = `superindo:promo-koran:4140`
    const bRev1 = (
      (await (
        await registerRevision(app, {
          runId,
          storeSourceId,
          sourceCampaignRef: campBRef,
          discoveredPages: 1,
        })
      ).json()) as { revisionId: string }
    ).revisionId
    const bRev2 = (await (
      await registerRevision(app, {
        runId,
        storeSourceId,
        sourceCampaignRef: campBRef,
        discoveredPages: 1,
      })
    ).json()) as { revisionId: string; version: number }
    await failRevisionCoverage(db.app, {
      revisionId: bRev2.revisionId,
      to: 'coverage_failed',
      expectedVersion: bRev2.version,
    })

    const res = await dispatch(app, `/internal/v1/sources/${storeCode}/revisions`)
    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      storeSourceId: string
      storeCode: string
      revisions: Array<{
        revisionId: string
        revisionNo: number
        sourceCampaignRef: string
        coverageState: string
        discoveredPages: number
        extractedPageNos: number[]
        discoveredTiles: number | null
        pageSha256Hexes: string[]
        createdAt: string
      }>
    }
    expect(body.storeSourceId).toBe(storeSourceId)
    expect(body.storeCode).toBe(storeCode)

    const returnedIds = body.revisions.map((r) => r.revisionId)
    expect(new Set(returnedIds).size).toBe(returnedIds.length)
    expect(returnedIds).toContain(aRev3.revisionId)
    expect(returnedIds).toContain(aRev2)
    expect(returnedIds).toContain(bRev1)
    expect(returnedIds).not.toContain(aRev1)
    expect(returnedIds).not.toContain(bRev2.revisionId)

    const aRev3Summary = body.revisions.find((r) => r.revisionId === aRev3.revisionId)!
    expect(aRev3Summary.coverageState).toBe('complete')
    expect(aRev3Summary.revisionNo).toBe(3)
    expect(aRev3Summary.discoveredPages).toBe(2)
    expect(aRev3Summary.discoveredTiles).toBe(0)
    expect(aRev3Summary.pageSha256Hexes).toEqual([p1Hash, p2Hash])
    expect(aRev3Summary.extractedPageNos).toEqual([2])
    expect(Number.isNaN(Date.parse(aRev3Summary.createdAt))).toBe(false)

    const bRev1Summary = body.revisions.find((r) => r.revisionId === bRev1)!
    expect(bRev1Summary.coverageState).toBe('capturing')
    expect(bRev1Summary.discoveredTiles).toBeNull()
    expect(bRev1Summary.extractedPageNos).toEqual([])
  })

  test('extraction.non_promo_detected idempotently records auto_zero_tiles flags with authoritative store lookup and strict validation', async () => {
    const db = pgDb()
    const app = appWithStorage()
    const { storeSourceId } = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'hidden',
    })
    const otherSource = await makeSource(db, {
      runMode: 'manual_only',
      publicVisibility: 'hidden',
    })
    const runId = await createDiscoverRun(app)
    const sourceCampaignRef = `ig:test:${newId()}`
    const rev1Res = await registerRevision(app, {
      runId,
      storeSourceId,
      sourceCampaignRef,
      discoveredPages: 1,
    })
    expect(rev1Res.status).toBe(201)
    const rev1 = (await rev1Res.json()) as { revisionId: string }
    const rev2Res = await registerRevision(app, {
      runId,
      storeSourceId,
      sourceCampaignRef: `ig:test:${newId()}`,
      discoveredPages: 1,
    })
    expect(rev2Res.status).toBe(201)
    const rev2 = (await rev2Res.json()) as { revisionId: string }
    const page1Bytes = Buffer.from('non-promo-page-1')
    const cap1 = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${rev1.revisionId}/pages/1`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'image/jpeg',
          'x-evidence-sha256': sha256Hex(page1Bytes),
          'x-evidence-source-url': 'https://cdn.example.com/non-promo-1.jpg',
          'x-evidence-attribution': 'Official Store IG',
          'x-run-id': runId,
        },
        body: page1Bytes,
      }
    )
    expect(cap1.status).toBe(201)
    const page1Id = ((await cap1.json()) as { pageId: string }).pageId

    const page2Bytes = Buffer.from('non-promo-page-2')
    const cap2 = await dispatch(
      app,
      `/internal/v1/campaigns/revisions/${rev2.revisionId}/pages/1`,
      {
        method: 'PUT',
        headers: {
          'content-type': 'image/jpeg',
          'x-evidence-sha256': sha256Hex(page2Bytes),
          'x-evidence-source-url': 'https://cdn.example.com/non-promo-2.jpg',
          'x-evidence-attribution': 'Official Store IG',
          'x-run-id': runId,
        },
        body: page2Bytes,
      }
    )
    expect(cap2.status).toBe(201)
    const page2Id = ((await cap2.json()) as { pageId: string }).pageId

    const beforeEvents = await db.app`
      select count(*)::int as cnt from app.run_events where run_id = ${runId}::uuid`
    const beforeAudit = await db.app`
      select count(*)::int as cnt from private.audit_events`

    // Malformed payloads (missing campaignRevisionId, negative/overflow spendUsd, foreign pageId) -> 400 and no run_event written
    const badPayloads = [
      { shortCode: 'ABC' },
      { campaignRevisionId: rev1.revisionId, spendUsd: -0.01 },
      { campaignRevisionId: rev1.revisionId, spendUsd: 10000 },
      { campaignRevisionId: rev1.revisionId, pageId: page2Id },
    ]
    for (const payload of badPayloads) {
      const badRes = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ eventType: 'extraction.non_promo_detected', payload }),
      })
      expect(badRes.status).toBe(400)
    }
    const afterBadEvents = await db.app`
      select count(*)::int as cnt from app.run_events where run_id = ${runId}::uuid`
    expect(Number((afterBadEvents[0] as { cnt: number }).cnt)).toBe(
      Number((beforeEvents[0] as { cnt: number }).cnt)
    )

    // Unknown revision -> 404
    const missingRevRes = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        eventType: 'extraction.non_promo_detected',
        payload: { campaignRevisionId: newId() },
      }),
    })
    expect(missingRevRes.status).toBe(404)

    // Valid revision-level event (bogus storeSourceId ignored, unsafe permalink stripped, caption/notes capped)
    const revPayload = {
      campaignRevisionId: rev1.revisionId,
      storeSourceId: otherSource.storeSourceId,
      sourceCampaignRef: 'spoofed:ref',
      shortCode: '  Cxyz123  ',
      permalink: 'http://insecure.example.com/post',
      caption: 'x'.repeat(4200),
      matchedSignals: ['  resep  ', 'resep', '', 'ucapan selamat'],
      spendUsd: 0.0042,
      notes: 'n'.repeat(600),
    }
    const firstRevRes = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eventType: 'extraction.non_promo_detected', payload: revPayload }),
    })
    expect(firstRevRes.status).toBe(201)

    // Duplicate revision-level event -> 201 run event, still only 1 flag row
    const secondRevRes = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eventType: 'extraction.non_promo_detected', payload: revPayload }),
    })
    expect(secondRevRes.status).toBe(201)

    const revFlags = await db.readonly`
      select store_source_id, source_campaign_ref, short_code, permalink,
             char_length(caption) as cap_len, char_length(notes) as notes_len,
             matched_signals, detection_source, spend_usd::text as spend_usd, status
      from app.non_promo_ocr_flags
      where campaign_revision_id = ${rev1.revisionId}::uuid and page_id is null`
    expect(revFlags).toHaveLength(1)
    expect(revFlags[0]).toMatchObject({
      store_source_id: storeSourceId,
      source_campaign_ref: sourceCampaignRef,
      short_code: 'Cxyz123',
      permalink: null,
      cap_len: 4000,
      notes_len: 500,
      matched_signals: ['resep', 'ucapan selamat'],
      detection_source: 'auto_zero_tiles',
      spend_usd: '0.004200',
      status: 'open',
    })

    // Valid page-level event posted twice -> 1 row with https permalink preserved
    for (let i = 0; i < 2; i++) {
      const pageRes = await dispatch(app, `/internal/v1/runs/${runId}/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          eventType: 'extraction.non_promo_detected',
          payload: {
            campaignRevisionId: rev1.revisionId,
            pageId: page1Id,
            permalink: 'https://www.instagram.com/p/Cxyz123/',
            matchedSignals: ['lowongan kerja'],
          },
        }),
      })
      expect(pageRes.status).toBe(201)
    }

    const pageFlags = await db.readonly`
      select page_id, permalink, spend_usd
      from app.non_promo_ocr_flags
      where campaign_revision_id = ${rev1.revisionId}::uuid and page_id = ${page1Id}::uuid`
    expect(pageFlags).toHaveLength(1)
    expect(pageFlags[0]).toMatchObject({
      page_id: page1Id,
      permalink: 'https://www.instagram.com/p/Cxyz123/',
      spend_usd: null,
    })

    // Internal ingest must NOT write private.audit_events
    const afterAudit = await db.app`
      select count(*)::int as cnt from private.audit_events`
    expect(Number((afterAudit[0] as { cnt: number }).cnt)).toBe(
      Number((beforeAudit[0] as { cnt: number }).cnt)
    )
  })

  test('POST /internal/v1/sources/:storeCode/scheduled-status enforces auth/loopback/validation and appends heartbeat rows (#1193 Slice 2a)', async () => {
    const db = pgDb()
    const app = appWithStorage(true)
    const fixturesDir = join(import.meta.dir, '..', '..', 'contract', 'fixtures', 'internal')
    const fixtureReq = JSON.parse(
      readFileSync(join(fixturesDir, 'scheduled-status-request.json'), 'utf8')
    ) as Record<string, unknown>
    const storeCode = `tick-route-${randomBytes(3).toString('hex')}`
    const { storeSourceId } = await makeSource(db, { storeCode, runMode: 'scheduled' })

    // 403 non-loopback
    const nonLoopback = await app.fetch(
      new Request(`http://127.0.0.1/internal/v1/sources/${storeCode}/scheduled-status`, {
        method: 'POST',
        headers: { ...AUTH_HEADER, 'content-type': 'application/json' },
        body: JSON.stringify(fixtureReq),
      }),
      { peerIp: '203.0.113.10' }
    )
    expect(nonLoopback.status).toBe(403)

    // 401 bad token
    const badToken = await app.fetch(
      new Request(`http://127.0.0.1/internal/v1/sources/${storeCode}/scheduled-status`, {
        method: 'POST',
        headers: { authorization: 'Bearer wrong', 'content-type': 'application/json' },
        body: JSON.stringify(fixtureReq),
      }),
      { peerIp: '127.0.0.1' }
    )
    expect(badToken.status).toBe(401)

    // 400 invalid storeCode, extra field, invalid calendar date, malformed JSON
    expect(
      (
        await dispatch(app, '/internal/v1/sources/Bad_Code/scheduled-status', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(fixtureReq),
        })
      ).status
    ).toBe(400)
    expect(
      (
        await dispatch(app, `/internal/v1/sources/${storeCode}/scheduled-status`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...fixtureReq, extraField: true }),
        })
      ).status
    ).toBe(400)
    expect(
      (
        await dispatch(app, `/internal/v1/sources/${storeCode}/scheduled-status`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...fixtureReq, recordedAt: '2026-02-30T00:00:00Z' }),
        })
      ).status
    ).toBe(400)
    expect(
      (
        await dispatch(app, `/internal/v1/sources/${storeCode}/scheduled-status`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{not-json',
        })
      ).status
    ).toBe(400)

    // 404 unknown storeCode
    const missing = await dispatch(app, '/internal/v1/sources/no-such-store-xyz/scheduled-status', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(fixtureReq),
    })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({ error: 'source_not_found' })

    // 201 valid heartbeat with ASCII control chars in errorMessage stripped
    const okRes = await dispatch(app, `/internal/v1/sources/${storeCode}/scheduled-status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...fixtureReq,
        status: 'error',
        exitCode: 1,
        reason: 'ocr_failed',
        sentinelOrErrorCode: 'ocr_failed',
        errorMessage: 'boom\u0000\n\tmsg\x7f',
      }),
    })
    expect(okRes.status).toBe(201)
    const okBody = (await okRes.json()) as {
      id: string
      storeSourceId: string
      storeCode: string
      status: string
      recordedAt: string
    }
    expect(okBody.storeSourceId).toBe(storeSourceId)
    expect(okBody.storeCode).toBe(storeCode)
    expect(okBody.status).toBe('error')
    expect(okBody.recordedAt).toBe('2026-12-28T05:30:00.123Z')

    const rows = await db.readonly`
      select error_message, spend_usd::text as spend_usd, max_spend_usd::text as max_spend_usd
      from app.scheduled_tick_events
      where id = ${okBody.id}::uuid`
    expect([...rows]).toEqual([
      {
        error_message: 'boommsg',
        spend_usd: '0.123456',
        max_spend_usd: '1.500000',
      },
    ])
  })
})
