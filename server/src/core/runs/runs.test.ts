import { afterAll, beforeAll, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage, sha256Hex } from '../../platform/storage/r2'
import {
  acceptArtifact,
  advanceRun,
  appendRunEvent,
  createRun,
  listLatestRunsByStoreCodes,
  ArtifactCorruptionError,
  IllegalTransitionError,
  RunQuarantinedError,
} from './index'

// Synthetic byte sources only — the fake's socket is loopback-only.
const SPOOL_BYTES = new TextEncoder().encode('rumaq-r7-runs-spool-v1\n')
const OTHER_BYTES = new TextEncoder().encode('rumaq-r7-runs-other-v1\n')
const CORRUPT_BYTES = new TextEncoder().encode('rumaq-r7-runs-corrupted\n')
const MIME_TYPE = 'image/webp'

// postgres.js 3.4.9 hands jsonb columns back as raw text, whatever the
// parameter side did — normalize both shapes for the assertions.
const jsonb = (value: unknown): unknown =>
  typeof value === 'string' ? JSON.parse(value as string) : value

let fake: FakeS3
let config: R2StorageConfig
let storage: StoragePort

beforeAll(async () => {
  fake = await startFakeS3()
  config = {
    endpoint: fake.url,
    publicBucket: 'evidence-public-test',
    privateBucket: 'evidence-private-test',
    accessKeyId: 'test-access-key-id',
    secretAccessKey: 'test-secret-access-key',
  }
  storage = createR2Storage(createR2Client(config), config)
})

afterAll(() => {
  return fake.stop()
})

// A run walked to capturing, where artifacts are accepted.
async function capturingRun(): Promise<{ runId: string }> {
  const db = pgDb()
  const { runId } = await db.app.begin(async (tx) =>
    createRun(tx, {
      commandKind: 'discover',
      pipelineReleaseRef: 'pipeline-test@1',
      config: {},
    })
  )
  await advanceRun(db.app, { runId, to: 'discovering' })
  await advanceRun(db.app, { runId, to: 'capturing' })
  return { runId }
}

describePg('the runs substrate', () => {
  test('seq is assigned by the trigger: two appends get 1 and 2, next_event_seq moves to 3, a supplied seq is overwritten', async () => {
    const db = pgDb()
    const { runId } = await db.app.begin(async (tx) =>
      createRun(tx, {
        commandKind: 'extract',
        pipelineReleaseRef: 'pipeline-test@1',
        config: { z: 1, a: 2 },
      })
    )
    await appendRunEvent(db.app, { runId, eventType: 'probe.one', payload: { n: 1 } })
    await appendRunEvent(db.app, { runId, eventType: 'probe.two', payload: { n: 2 } })
    const events =
      await db.app`select seq, event_type from app.run_events where run_id = ${runId}::uuid order by seq`
    expect(events.map((row) => row.event_type)).toEqual(['run.created', 'probe.one', 'probe.two'])
    expect(events.map((row) => Number(row.seq))).toEqual([1, 2, 3])
    const run = await db.app`select next_event_seq from app.pipeline_runs where id = ${runId}::uuid`
    expect(Number(run[0].next_event_seq)).toBe(4)

    // A client cannot pick a seq: the BEFORE INSERT trigger overwrites the
    // column with the counter's value, however the row is submitted.
    await db.app`
      insert into app.run_events (run_id, seq, event_type, payload)
      values (${runId}::uuid, 99, 'probe.bogus', '{"bogus":true}'::jsonb)`
    const bogus =
      await db.app`select seq from app.run_events where run_id = ${runId}::uuid and event_type = 'probe.bogus'`
    expect(Number(bogus[0].seq)).toBe(4)
  })

  test('the state machine advances queued→discovering→capturing, refuses discovering→normalizing with IllegalTransitionError, and orders the events', async () => {
    const db = pgDb()
    const { runId } = await db.app.begin(async (tx) =>
      createRun(tx, {
        commandKind: 'discover',
        pipelineReleaseRef: 'pipeline-test@1',
        config: {},
      })
    )
    const first = await advanceRun(db.app, { runId, to: 'discovering' })
    expect(first.status).toBe('discovering')

    const illegal = await advanceRun(db.app, { runId, to: 'normalizing' }).catch((e) => e)
    expect(illegal).toBeInstanceOf(IllegalTransitionError)

    const third = await advanceRun(db.app, { runId, to: 'capturing' })
    expect(third.status).toBe('capturing')

    const events =
      await db.app`select seq, event_type, payload from app.run_events where run_id = ${runId}::uuid order by seq`
    expect(events.map((row) => row.event_type)).toEqual([
      'run.created',
      'run.state_changed',
      'run.state_changed',
    ])
    expect(Number(events[1].seq)).toBe(2)
    expect(Number(events[2].seq)).toBe(3)
    expect(jsonb(events[1].payload)).toEqual({ from: 'queued', to: 'discovering' })
    expect(jsonb(events[2].payload)).toEqual({ from: 'discovering', to: 'capturing' })
    const count =
      await db.app`select count(*) as n from app.run_events where run_id = ${runId}::uuid`
    expect(Number(count[0].n)).toBe(3)
  })

  test('the app role cannot update a run_events row: the ledger denies mutation with 42501', async () => {
    const db = pgDb()
    const { runId } = await db.app.begin(async (tx) =>
      createRun(tx, {
        commandKind: 'discover',
        pipelineReleaseRef: 'pipeline-test@1',
        config: {},
      })
    )
    const error = await db.app`
      update app.run_events set event_type = 'tampered'
      where run_id = ${runId}::uuid and seq = 1`.catch((e) => e)
    expect((error as { code?: string }).code).toBe('42501')
    const untouched =
      await db.app`select event_type from app.run_events where run_id = ${runId}::uuid and seq = 1`
    expect(untouched[0].event_type).toBe('run.created')
  })
})

describePg('the artifact quarantine', () => {
  test('a declared hash mismatch quarantines: artifact.corrupted is committed, the run stays capturing, every advance is refused', async () => {
    const db = pgDb()
    const { runId } = await capturingRun()
    const declared = sha256Hex(OTHER_BYTES) // not the bytes' hash
    const error = await acceptArtifact(db.app, storage, {
      runId,
      pageRef: 'page-1',
      declaredSha256Hex: declared,
      bytes: SPOOL_BYTES,
      mimeType: MIME_TYPE,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(ArtifactCorruptionError)
    expect(error.reason).toBe('declared_hash_mismatch')
    expect(error.declaredSha256Hex).toBe(declared)
    expect(error.computedSha256Hex).toBe(sha256Hex(SPOOL_BYTES))

    const run = await db.app`select status from app.pipeline_runs where id = ${runId}::uuid`
    expect(run[0].status).toBe('capturing')

    const events =
      await db.app`select event_type, payload from app.run_events where run_id = ${runId}::uuid and event_type = 'artifact.corrupted'`
    expect(events.length).toBe(1)
    expect(jsonb(events[0].payload)).toEqual({
      kind: 'declared_hash_mismatch',
      pageRef: 'page-1',
      declaredSha256Hex: declared,
      computedSha256Hex: sha256Hex(SPOOL_BYTES),
    })

    // capturing→extracting is legal for the machine, but the quarantine
    // blocks every advance — there is no retirement path in Phase 2.
    const refused = await advanceRun(db.app, { runId, to: 'extracting' }).catch((e) => e)
    expect(refused).toBeInstanceOf(RunQuarantinedError)
  })

  test('a later valid artifact appends artifact.accepted and does not unblock the run', async () => {
    const db = pgDb()
    const { runId } = await capturingRun()
    const declared = sha256Hex(OTHER_BYTES)
    await acceptArtifact(db.app, storage, {
      runId,
      pageRef: 'page-1',
      declaredSha256Hex: declared,
      bytes: SPOOL_BYTES,
      mimeType: MIME_TYPE,
    }).catch(() => undefined)

    const accepted = await acceptArtifact(db.app, storage, {
      runId,
      pageRef: 'page-2',
      declaredSha256Hex: sha256Hex(OTHER_BYTES),
      bytes: OTHER_BYTES,
      mimeType: MIME_TYPE,
    })
    expect(accepted.sha256Hex).toBe(sha256Hex(OTHER_BYTES))
    expect(accepted.sizeBytes).toBe(OTHER_BYTES.length)
    const asset =
      await db.app`select count(*) as n from app.evidence_assets where sha256 = ${Buffer.from(sha256Hex(OTHER_BYTES), 'hex')}::bytea`
    expect(Number(asset[0].n)).toBe(1)
    const kinds = await db.app`
      select event_type from app.run_events where run_id = ${runId}::uuid order by seq`
    expect(kinds.map((row) => row.event_type)).toEqual([
      'run.created',
      'run.state_changed',
      'run.state_changed',
      'artifact.corrupted',
      'artifact.accepted',
    ])

    const stillRefused = await advanceRun(db.app, { runId, to: 'extracting' }).catch((e) => e)
    expect(stillRefused).toBeInstanceOf(RunQuarantinedError)
  })

  test('a read-back mismatch (the object corrupted out of band) quarantines with kind readback_mismatch', async () => {
    const db = pgDb()
    const { runId } = await capturingRun()
    // Register the asset first, then corrupt its object out of band.
    await storage.putIfAbsent({
      visibility: 'private',
      bytes: SPOOL_BYTES,
      mimeType: MIME_TYPE,
    })
    fake.corrupt('evidence-private-test', `private/${sha256Hex(SPOOL_BYTES)}`, CORRUPT_BYTES)
    const error = await acceptArtifact(db.app, storage, {
      runId,
      pageRef: 'page-1',
      declaredSha256Hex: sha256Hex(SPOOL_BYTES), // the declared hash matches; the stored bytes do not
      bytes: SPOOL_BYTES,
      mimeType: MIME_TYPE,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(ArtifactCorruptionError)
    expect(error.reason).toBe('readback_mismatch')
    expect(error.computedSha256Hex).toBe('')
    const events =
      await db.app`select payload from app.run_events where run_id = ${runId}::uuid and event_type = 'artifact.corrupted'`
    expect(events.length).toBe(1)
    expect(jsonb(events[0].payload)).toEqual({
      kind: 'readback_mismatch',
      pageRef: 'page-1',
      declaredSha256Hex: sha256Hex(SPOOL_BYTES),
      computedSha256Hex: '',
    })
    const refused = await advanceRun(db.app, { runId, to: 'extracting' }).catch((e) => e)
    expect(refused).toBeInstanceOf(RunQuarantinedError)
    // Restore the object so sibling suites (cloned databases share nothing,
    // but the fake's store is process-wide) read cleanly afterwards.
    fake.corrupt('evidence-private-test', `private/${sha256Hex(SPOOL_BYTES)}`, SPOOL_BYTES)
  })

  test('listLatestRunsByStoreCodes returns newest discover/extract/reprocess run per store with latestEvent, UUID revisionId guard, and quarantined flag', async () => {
    const db = pgDb()
    const storeCode = 'health-runs-store-1'
    const otherCode = 'health-runs-store-2'
    const validRevId = '01930000-0000-7000-8000-000000000999'

    const { runId: oldDiscover } = await db.app.begin((tx) =>
      createRun(tx, {
        commandKind: 'discover',
        pipelineReleaseRef: 'pipeline-old@1',
        config: { storeCode },
      })
    )
    const { runId: newDiscover } = await db.app.begin((tx) =>
      createRun(tx, {
        commandKind: 'discover',
        pipelineReleaseRef: 'pipeline-new@2',
        config: { storeCode, revisionId: 'not-a-uuid' },
      })
    )
    await advanceRun(db.app, { runId: newDiscover, to: 'discovering' })
    await appendRunEvent(db.app, {
      runId: newDiscover,
      eventType: 'discovery.completed',
      payload: { revisionsRegistered: 2 },
    })

    const { runId: extractRun } = await db.app.begin((tx) =>
      createRun(tx, {
        commandKind: 'extract',
        pipelineReleaseRef: 'pipeline-ext@1',
        config: { storeCode, revisionId: validRevId },
      })
    )
    await appendRunEvent(db.app, {
      runId: extractRun,
      eventType: 'artifact.corrupted',
      payload: { kind: 'hash_mismatch' },
    })

    // A publish run must be ignored by health diagnostics.
    await db.app.begin((tx) =>
      createRun(tx, {
        commandKind: 'publish',
        pipelineReleaseRef: 'pipeline-pub@1',
        config: { storeCode },
      })
    )

    // Ensure distinct created_at ordering so oldDiscover is definitely older than newDiscover.
    await db.migrator.begin(async (tx) => {
      await tx`select set_config('rumaq.allow_mutation', 'on', true)`
      await tx`update app.pipeline_runs set created_at = now() - interval '2 hours' where id = ${oldDiscover}::uuid`
    })

    const rows = await listLatestRunsByStoreCodes(db.app, [storeCode, otherCode])
    expect(rows).toHaveLength(2)

    const discover = rows.find((r) => r.commandKind === 'discover')!
    expect(discover.runId).toBe(newDiscover)
    expect(discover.storeCode).toBe(storeCode)
    expect(discover.status).toBe('discovering')
    expect(discover.pipelineReleaseRef).toBe('pipeline-new@2')
    expect(discover.revisionId).toBeNull()
    expect(discover.quarantined).toBe(false)
    expect(discover.latestEvent?.eventType).toBe('discovery.completed')
    expect(discover.latestEvent?.payload).toEqual({ revisionsRegistered: 2 })

    const extract = rows.find((r) => r.commandKind === 'extract')!
    expect(extract.runId).toBe(extractRun)
    expect(extract.revisionId).toBe(validRevId)
    expect(extract.quarantined).toBe(true)
    expect(extract.latestEvent?.eventType).toBe('artifact.corrupted')

    expect(await listLatestRunsByStoreCodes(db.app, [])).toEqual([])
  })
})
