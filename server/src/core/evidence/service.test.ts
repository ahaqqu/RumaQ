import { afterAll, beforeAll, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  EvidenceCorruptionError,
  type R2StorageConfig,
  type RetentionDeps,
  type StoragePort,
} from '../../platform/storage/port'
import { createR2Client, createR2Storage, sha256Hex } from '../../platform/storage/r2'
import { runRetention } from '../../platform/storage/retention'
import {
  getVerifiedAsset,
  pinAsset,
  isPinned,
  listRetentionCandidates,
  registerVerifiedAsset,
  verifyRegisteredAsset,
} from './index'

// Synthetic byte sources only — nothing here is fetched from any external
// system; the fake's socket is loopback-only.
const PRIVATE_BYTES = new TextEncoder().encode('rumaq-r6-service-test-private-v1\n')
const OTHER_BYTES = new TextEncoder().encode('rumaq-r6-service-test-other-v1\n')
const CORRUPT_BYTES = new TextEncoder().encode('rumaq-r6-service-test-corrupted\n')
const MIME_TYPE = 'image/webp'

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

const rejectingStorage: StoragePort = {
  putIfAbsent: async () => {
    throw new Error('storage down')
  },
  getVerified: async () => null,
  exists: async () => false,
  verifyAsset: async () => false,
}

describePg('the evidence feature, lived against real PostgreSQL and the fake', () => {
  test('verify-then-record: the register writes the verified row with the byte-derived address', async () => {
    const db = pgDb()
    const now = new Date('2026-11-29T12:00:00.000Z')
    const asset = await registerVerifiedAsset(
      db.app,
      storage,
      { bytes: PRIVATE_BYTES, mimeType: MIME_TYPE, kind: 'brochure-page', visibility: 'private' },
      now
    )
    expect(asset.sha256Hex).toBe(sha256Hex(PRIVATE_BYTES))
    expect(asset.sizeBytes).toBe(PRIVATE_BYTES.length)
    expect(asset.mimeType).toBe(MIME_TYPE)
    expect(asset.kind).toBe('brochure-page')
    expect(asset.visibility).toBe('private')
    expect(asset.sourceUrl).toBeNull()
    expect(asset.attribution).toBeNull()
    expect(asset.firstSeenAt.toISOString()).toBe(now.toISOString())
    expect(asset.verifiedAt.toISOString()).toBe(now.toISOString())
    expect(
      await db.app`select count(*) as n from app.evidence_assets`.then((r) => Number(r[0].n))
    ).toBe(1)
  })

  test('verify-then-record: a storage failure leaves no row — the order is structural', async () => {
    const db = pgDb()
    const before = await db.app`select count(*) as n from app.evidence_assets`
    const error = await registerVerifiedAsset(db.app, rejectingStorage, {
      bytes: OTHER_BYTES,
      mimeType: MIME_TYPE,
      kind: 'brochure-page',
      visibility: 'private',
    }).catch((e) => e)
    expect(error.message).toBe('storage down')
    const after = await db.app`select count(*) as n from app.evidence_assets`
    expect(Number(after[0].n)).toBe(Number(before[0].n))
  })

  test('a corrupted read-back refuses the re-register and leaves the verified row unchanged', async () => {
    const db = pgDb()
    fake.corrupt('evidence-private-test', `private/${sha256Hex(PRIVATE_BYTES)}`, CORRUPT_BYTES)
    const error = await registerVerifiedAsset(db.app, storage, {
      bytes: PRIVATE_BYTES,
      mimeType: MIME_TYPE,
      kind: 'brochure-page',
      visibility: 'private',
    }).catch((e) => e)
    expect(error).toBeInstanceOf(EvidenceCorruptionError)
    const rows =
      await db.app`select size_bytes, kind from app.evidence_assets where sha256 = ${Buffer.from(sha256Hex(PRIVATE_BYTES), 'hex')}::bytea`
    expect(rows.length).toBe(1)
    expect(Number(rows[0].size_bytes)).toBe(PRIVATE_BYTES.length)
    expect(rows[0].kind).toBe('brochure-page')
    // Restore the real bytes so later cases read cleanly.
    fake.corrupt('evidence-private-test', `private/${sha256Hex(PRIVATE_BYTES)}`, PRIVATE_BYTES)
  })

  test('the same content twice → one row, the same asset returned', async () => {
    const db = pgDb()
    const first = await registerVerifiedAsset(db.app, storage, {
      bytes: OTHER_BYTES,
      mimeType: MIME_TYPE,
      kind: 'brochure-page',
      visibility: 'private',
    })
    const second = await registerVerifiedAsset(db.app, storage, {
      bytes: OTHER_BYTES,
      mimeType: MIME_TYPE,
      kind: 'brochure-page',
      visibility: 'private',
    })
    expect(second.sha256Hex).toBe(first.sha256Hex)
    expect(second.firstSeenAt.toISOString()).toBe(first.firstSeenAt.toISOString())
    expect(
      await db.app`select count(*) as n from app.evidence_assets`.then((r) => Number(r[0].n))
    ).toBe(2)
  })

  test('the public-source rule: the service refuses first, the DB CHECK refuses a direct insert', async () => {
    const db = pgDb()
    const serviceError = await registerVerifiedAsset(db.app, storage, {
      bytes: OTHER_BYTES,
      mimeType: MIME_TYPE,
      kind: 'brochure-page',
      visibility: 'public',
    }).catch((e) => e)
    expect(serviceError.message).toContain('must name its source_url')
    const checkError = await db.app`
      insert into app.evidence_assets
        (sha256, size_bytes, mime_type, kind, visibility, source_url, first_seen_at, verified_at)
      values (${Buffer.from(sha256Hex(CORRUPT_BYTES), 'hex')}::bytea, 5::bigint, 'image/webp', 'brochure-page', 'public', null, now(), now())
    `.catch((e) => e)
    expect(checkError.code).toBe('23514')
  })

  test('the immutability trigger: denied as the app role, denied for the owner without the escape, allowed with it', async () => {
    const db = pgDb()
    const appError = await db.app`update app.evidence_assets set kind = 'x'`.catch((e) => e)
    expect(appError.code).toBe('42501')
    const ownerError = await db.migrator`update app.evidence_assets set kind = 'x'`.catch((e) => e)
    expect(ownerError.code).toBe('42501')
    expect(ownerError.message).toContain('append-only')
    // The repair escape: the update succeeds, then the transaction is rolled
    // back so the row keeps its verified values (rows are permanent).
    let repaired = false
    try {
      await db.migrator.begin(async (tx) => {
        await tx`select set_config('rumaq.allow_mutation', 'repair-test', true)`
        await tx`update app.evidence_assets set kind = 'x'`
        repaired = true
        throw new Error('rollback the repair')
      })
    } catch {
      // expected rollback
    }
    expect(repaired).toBe(true)
    const rows = await db.app`select distinct kind from app.evidence_assets`
    expect(rows.every((row) => (row as { kind: string }).kind !== 'x')).toBe(true)
  })

  test('the privilege shape on the evidence tables', async () => {
    const db = pgDb()
    const deleteError = await db.app`delete from app.evidence_assets`.catch((e) => e)
    expect(deleteError.code).toBe('42501')
    const updatePinError =
      await db.app`update app.evidence_pins set owner_id = '00000000-0000-4000-8000-000000000001'::uuid`.catch(
        (e) => e
      )
    expect(updatePinError.code).toBe('42501')
    const deletePinError = await db.app`delete from app.evidence_pins`.catch((e) => e)
    expect(deletePinError.code).toBe('42501')
    const readonlyRows = await db.readonly`select sha256 from app.evidence_assets`
    expect(Array.isArray(readonlyRows)).toBe(true)
    const readonlyInsertError = await db.readonly`
      insert into app.evidence_assets
        (sha256, size_bytes, mime_type, kind, visibility, first_seen_at, verified_at)
      values ('\\x0000000000000000000000000000000000000000000000000000000000000000'::bytea, 1::bigint, 'text/plain', 'probe', 'private', now(), now())
    `.catch((e) => e)
    expect(readonlyInsertError.code).toBe('42501')
  })

  test('pins: pinned is visible, a repeat pin deduplicates, the re-verify sees the row and the object', async () => {
    const db = pgDb()
    const hex = sha256Hex(PRIVATE_BYTES)
    // The owner id is a fixed synthetic uuid — no random identifier (R8).
    await pinAsset(db.app, {
      sha256Hex: hex,
      ownerType: 'campaign_page',
      ownerId: '00000000-0000-4000-8000-000000000002',
    })
    expect(await isPinned(db.app, hex)).toBe(true)
    await pinAsset(db.app, {
      sha256Hex: hex,
      ownerType: 'campaign_page',
      ownerId: '00000000-0000-4000-8000-000000000002',
    })
    const pins =
      await db.app`select count(*) as n from app.evidence_pins where sha256 = ${Buffer.from(hex, 'hex')}::bytea`
    expect(Number(pins[0].n)).toBe(1)
    expect(await verifyRegisteredAsset(db.app, storage, hex)).toBe(true)
    const read = await getVerifiedAsset(db.app, storage, { visibility: 'private', sha256Hex: hex })
    expect(read?.asset.sha256Hex).toBe(hex)
    expect(read?.bytes).toEqual(PRIVATE_BYTES)
  })

  test('a deleted object behind a surviving row reads as null (the phantom read, unpinned)', async () => {
    // R6 obligation 2 (#788 #issuecomment-7247390967): the object is swept
    // through the production path (one retention pass), the row survives
    // (rows are permanent — deletion exists only for objects), and the
    // read fails closed to null instead of surfacing the phantom.
    const db = pgDb()
    const phantomBytes = new TextEncoder().encode('rumaq-r6-phantom-read\n')
    const hex = sha256Hex(phantomBytes)
    await registerVerifiedAsset(db.app, storage, {
      bytes: phantomBytes,
      mimeType: 'image/webp',
      kind: 'brochure-page',
      visibility: 'private',
    })
    expect(await storage.exists({ visibility: 'private', sha256Hex: hex })).toBe(true)

    const deps: RetentionDeps = {
      listCandidates: (options) => listRetentionCandidates(db.app, options),
      isPinned: (h) => isPinned(db.app, h),
      objectExists: (candidate) =>
        storage.exists({ visibility: candidate.visibility, sha256Hex: candidate.sha256Hex }),
    }
    const report = await runRetention(createR2Client(config), config, deps, {
      before: new Date(Date.now() + 1000),
      limit: 100,
    })
    // The suite database holds earlier suites' unpinned private assets too,
    // so the pass may sweep more than one object — the phantom's own object
    // must be among the swept.
    expect(report.deleted).toBeGreaterThanOrEqual(1)
    expect(await storage.exists({ visibility: 'private', sha256Hex: hex })).toBe(false)

    const rows =
      await db.app`select count(*) as n from app.evidence_assets where sha256 = ${Buffer.from(hex, 'hex')}::bytea`
    expect(Number(rows[0].n)).toBe(1) // the row survives
    expect(
      await getVerifiedAsset(db.app, storage, { visibility: 'private', sha256Hex: hex })
    ).toBeNull()
  })
})
