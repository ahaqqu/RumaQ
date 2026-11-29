import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import type { RetentionCandidate, RetentionDeps, R2StorageConfig } from './port'
import { createR2Client, createR2Storage, sha256Hex } from './r2'
import { runRetention } from './retention'
import { isPinned, listRetentionCandidates } from '../../core/evidence'

// Synthetic byte sources only; the fake's socket is loopback-only.
const OLD_UNPINNED_BYTES = new TextEncoder().encode('rumaq-r6-retention-old-unpinned\n')
const OLD_PINNED_BYTES = new TextEncoder().encode('rumaq-r6-retention-old-pinned\n')
const OLD_PUBLIC_BYTES = new TextEncoder().encode('rumaq-r6-retention-old-public\n')
const FRESH_BYTES = new TextEncoder().encode('rumaq-r6-retention-fresh\n')
const MIME_TYPE = 'image/webp'

let fake: FakeS3
let config: R2StorageConfig

beforeAll(async () => {
  fake = await startFakeS3()
  config = {
    endpoint: fake.url,
    publicBucket: 'evidence-public-test',
    privateBucket: 'evidence-private-test',
    accessKeyId: 'test-access-key-id',
    secretAccessKey: 'test-secret-access-key',
  }
})

afterAll(() => {
  return fake.stop()
})

describe('the retention race: the isPinned re-check spares an object pinned after selection', () => {
  test('only the unpinned candidate is deleted, the pinned one is skipped', async () => {
    const pinnedCandidate: RetentionCandidate = {
      sha256Hex: sha256Hex(OLD_PINNED_BYTES),
      visibility: 'private',
    }
    const unpinnedCandidate: RetentionCandidate = {
      sha256Hex: sha256Hex(OLD_UNPINNED_BYTES),
      visibility: 'private',
    }
    const store = fake.store
    store.set(`evidence-private-test/private/${pinnedCandidate.sha256Hex}`, {
      bytes: OLD_PINNED_BYTES,
      contentType: MIME_TYPE,
    })
    store.set(`evidence-private-test/private/${unpinnedCandidate.sha256Hex}`, {
      bytes: OLD_UNPINNED_BYTES,
      contentType: MIME_TYPE,
    })
    const deps: RetentionDeps = {
      listCandidates: async () => [pinnedCandidate, unpinnedCandidate],
      isPinned: async (sha256HexValue) => sha256HexValue === pinnedCandidate.sha256Hex,
      objectExists: async (candidate) =>
        store.has(`evidence-private-test/private/${candidate.sha256Hex}`),
    }
    const report = await runRetention(createR2Client(config), config, deps, {
      before: new Date(),
      limit: 100,
    })
    expect(report.considered).toBe(2)
    expect(report.skippedPinned).toBe(1)
    expect(report.skippedMissing).toBe(0)
    expect(report.deleted).toBe(1)
    expect(report.failures).toEqual([])
    expect(store.has(`evidence-private-test/private/${pinnedCandidate.sha256Hex}`)).toBe(true)
    expect(store.has(`evidence-private-test/private/${unpinnedCandidate.sha256Hex}`)).toBe(false)
  })
})

describePg('the retention selection rule against real PostgreSQL', () => {
  test('only the old unpinned private object is deleted; the pinned, the public and the fresh survive; all rows remain', async () => {
    const db = pgDb()
    const storage = createR2Storage(createR2Client(config), config)
    const now = Date.now()
    const day = 86_400_000
    const seeds = [
      {
        bytes: OLD_UNPINNED_BYTES,
        visibility: 'private' as const,
        verifiedAt: new Date(now - 100 * day),
        pinned: false,
      },
      {
        bytes: OLD_PINNED_BYTES,
        visibility: 'private' as const,
        verifiedAt: new Date(now - 95 * day),
        pinned: true,
      },
      {
        bytes: OLD_PUBLIC_BYTES,
        visibility: 'public' as const,
        verifiedAt: new Date(now - 100 * day),
        pinned: false,
      },
      {
        bytes: FRESH_BYTES,
        visibility: 'private' as const,
        verifiedAt: new Date(now - 1 * day),
        pinned: false,
      },
    ]
    for (const seed of seeds) {
      // The objects land through the adapter (the verified write path); the
      // rows are seeded directly with the controlled verified_at.
      await storage.putIfAbsent({
        visibility: seed.visibility,
        bytes: seed.bytes,
        mimeType: MIME_TYPE,
      })
      const hex = sha256Hex(seed.bytes)
      await db.app`
        insert into app.evidence_assets
          (sha256, size_bytes, mime_type, kind, visibility, source_url, first_seen_at, verified_at)
        values (
          ${Buffer.from(hex, 'hex')}::bytea,
          ${seed.bytes.length}::bigint,
          ${MIME_TYPE},
          'brochure-page',
          ${seed.visibility},
          ${seed.visibility === 'public' ? 'https://official-source.example.invalid/page' : null},
          ${seed.verifiedAt}::timestamptz,
          ${seed.verifiedAt}::timestamptz
        )
        on conflict (sha256) do nothing`
      if (seed.pinned) {
        // The owner id is a fixed synthetic uuid — no random identifier (R8).
        await db.app`
          insert into app.evidence_pins (sha256, owner_type, owner_id)
          values (${Buffer.from(hex, 'hex')}::bytea, 'campaign_page', '00000000-0000-4000-8000-000000000003'::uuid)
          on conflict do nothing`
      }
    }

    const before = new Date(now - 30 * day)
    const deps: RetentionDeps = {
      listCandidates: (options) => listRetentionCandidates(db.app, options),
      isPinned: (hex) => isPinned(db.app, hex),
      objectExists: (candidate) =>
        storage.exists({ visibility: candidate.visibility, sha256Hex: candidate.sha256Hex }),
    }
    const report = await runRetention(createR2Client(config), config, deps, { before, limit: 100 })
    expect(report).toEqual({
      considered: 1,
      skippedPinned: 0,
      skippedMissing: 0,
      deleted: 1,
      failures: [],
    })

    expect(fake.store.has(`evidence-private-test/private/${sha256Hex(OLD_UNPINNED_BYTES)}`)).toBe(
      false
    )
    expect(fake.store.has(`evidence-private-test/private/${sha256Hex(OLD_PINNED_BYTES)}`)).toBe(
      true
    )
    expect(fake.store.has(`evidence-public-test/public/${sha256Hex(OLD_PUBLIC_BYTES)}`)).toBe(true)
    expect(fake.store.has(`evidence-private-test/private/${sha256Hex(FRESH_BYTES)}`)).toBe(true)

    const rows = await db.app`select count(*) as n from app.evidence_assets`
    expect(Number(rows[0].n)).toBe(4)

    // The pin is removed; the next pass selects and deletes the now-unpinned
    // object. The pin row is deleted as the migrator (the app role has no
    // delete grant — rows are permanent). The second pass sees TWO
    // candidates: the now-unpinned asset (object present) and the permanent
    // row of the already-deleted old-unpinned asset (rows outlive objects —
    // the R6 plan's Decided reading 1). Under the HEAD-skip semantics the
    // phantom is skipped missing with NO delete call: the report stays
    // truthful (deleted counts objects this pass actually removed) and no
    // failure entry appears.
    await db.migrator`delete from app.evidence_pins where sha256 = ${Buffer.from(sha256Hex(OLD_PINNED_BYTES), 'hex')}::bytea`
    const secondReport = await runRetention(createR2Client(config), config, deps, {
      before,
      limit: 100,
    })
    expect(secondReport).toEqual({
      considered: 2,
      skippedPinned: 0,
      skippedMissing: 1,
      deleted: 1,
      failures: [],
    })
    expect(fake.store.has(`evidence-private-test/private/${sha256Hex(OLD_PINNED_BYTES)}`)).toBe(
      false
    )
    const rowsAfter = await db.app`select count(*) as n from app.evidence_assets`
    expect(Number(rowsAfter[0].n)).toBe(4)
  })
})

describePg('the retention HEAD-skip on a phantom row', () => {
  test('a candidate row whose object never existed is HEAD-skipped with no delete call', async () => {
    const db = pgDb()
    const storage = createR2Storage(createR2Client(config), config)
    // A phantom from birth: the row is seeded without ever writing an
    // object (the migrator would seed it; here the app role inserts
    // directly with a fixed synthetic hash).
    const PHANTOM_HEX = 'ab'.repeat(32)
    const now = Date.now()
    await db.app`
      insert into app.evidence_assets
        (sha256, size_bytes, mime_type, kind, visibility, source_url, first_seen_at, verified_at)
      values (
        ${Buffer.from(PHANTOM_HEX, 'hex')}::bytea,
        10::bigint,
        'image/webp',
        'brochure-page',
        'private',
        null,
        ${new Date(now - 100 * 86_400_000)}::timestamptz,
        ${new Date(now - 100 * 86_400_000)}::timestamptz
      )
      on conflict (sha256) do nothing`
    const deps: RetentionDeps = {
      listCandidates: (options) => listRetentionCandidates(db.app, options),
      isPinned: (hex) => isPinned(db.app, hex),
      objectExists: (candidate) =>
        storage.exists({ visibility: candidate.visibility, sha256Hex: candidate.sha256Hex }),
    }
    const storeSizeBefore = fake.store.size
    const report = await runRetention(createR2Client(config), config, deps, {
      before: new Date(now),
      limit: 100,
    })
    expect(report).toEqual({
      considered: 1,
      skippedPinned: 0,
      skippedMissing: 1,
      deleted: 0,
      failures: [],
    })
    expect(fake.store.size).toBe(storeSizeBefore) // no delete call touched the store
  })
})
