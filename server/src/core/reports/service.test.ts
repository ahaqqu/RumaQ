import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import { makeCompleteCampaign, makeSource } from '../../../test-support/fixtures/registry'
import { describePg, pgDb } from '../../../test-support/pg'
import { newId } from '../../domain'
import { sha256Hex } from '../../platform/crypto'
import type { R2StorageConfig, StoragePort } from '../../platform/storage/port'
import { createR2Client, createR2Storage } from '../../platform/storage/r2'
import { insertOffer } from '../offers'
import { OfferIssueReportRateLimitedError, createPublicOfferIssueReport } from './index'

const MIGRATION_PATH = resolve(
  import.meta.dir,
  '../../../migrations/20261230002001_offer_issue_reports_ip_hash_required.sql'
)

describePg('offer issue report service limits', () => {
  let fake: FakeS3
  let storage: StoragePort

  beforeAll(async () => {
    fake = await startFakeS3()
    const config: R2StorageConfig = {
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

  async function makeOffers(count: number): Promise<string[]> {
    const db = pgDb()
    const source = await makeSource(db, { publicVisibility: 'public' })
    const campaign = await makeCompleteCampaign(db, storage, {
      storeSourceId: source.storeSourceId,
      pages: 1,
      tilesPerPage: count,
    })
    const offerIds: string[] = []
    for (const tileId of campaign.tileIds) {
      const offerId = newId()
      await insertOffer(db.app, { id: offerId, sourceTileId: tileId })
      offerIds.push(offerId)
    }
    return offerIds
  }

  test('a duplicate open report within 60 minutes is rate-limited with a bounded Retry-After', async () => {
    const db = pgDb()
    const [offerId] = await makeOffers(1)
    const created = await createPublicOfferIssueReport(db.app, {
      offerId: offerId!,
      reason: 'wrong_price',
      clientKey: '203.0.113.42',
    })
    expect(created.reporterIpHash).toBe(sha256Hex('203.0.113.42'))

    let caught: unknown
    try {
      await createPublicOfferIssueReport(db.app, {
        offerId: offerId!,
        reason: 'wrong_price',
        clientKey: '203.0.113.42',
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(OfferIssueReportRateLimitedError)
    const rateLimited = caught as OfferIssueReportRateLimitedError
    expect(rateLimited.reason).toBe('duplicate')
    expect(rateLimited.message).toContain('duplicate open report')
    expect(Number.isInteger(rateLimited.retryAfterSeconds)).toBe(true)
    expect(rateLimited.retryAfterSeconds).toBeGreaterThanOrEqual(1)
    expect(rateLimited.retryAfterSeconds).toBeLessThanOrEqual(3600)
  })

  test('the 11th report from one client key within 10 minutes is rate-limited with a bounded Retry-After', async () => {
    const db = pgDb()
    const offerIds = await makeOffers(11)
    for (let i = 0; i < 10; i += 1) {
      const created = await createPublicOfferIssueReport(db.app, {
        offerId: offerIds[i]!,
        reason: 'other',
        clientKey: '203.0.113.43',
      })
      expect(created.status).toBe('open')
    }

    let caught: unknown
    try {
      await createPublicOfferIssueReport(db.app, {
        offerId: offerIds[10]!,
        reason: 'other',
        clientKey: '203.0.113.43',
      })
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(OfferIssueReportRateLimitedError)
    const rateLimited = caught as OfferIssueReportRateLimitedError
    expect(rateLimited.reason).toBe('ip_rate')
    expect(rateLimited.message).toContain('too many issue reports')
    expect(Number.isInteger(rateLimited.retryAfterSeconds)).toBe(true)
    expect(rateLimited.retryAfterSeconds).toBeGreaterThanOrEqual(1)
    expect(rateLimited.retryAfterSeconds).toBeLessThanOrEqual(600)
  })

  test('a null reporter_ip_hash cannot be stored after the migration', async () => {
    const db = pgDb()
    const [offerId] = await makeOffers(1)
    let caught: unknown
    try {
      await db.app`
        insert into app.offer_issue_reports (id, offer_id, reason, reporter_ip_hash)
        values (${newId()}::uuid, ${offerId!}::uuid, 'other', null)`
    } catch (error) {
      caught = error
    }
    expect((caught as { code?: string } | undefined)?.code).toBe('23502')
  })

  test('the migration guard raises P0001 on a pre-existing null reporter_ip_hash row and rolls back', async () => {
    const db = pgDb()
    const [offerId] = await makeOffers(1)
    const migrationSql = readFileSync(MIGRATION_PATH, 'utf8')

    let caught: unknown
    try {
      await db.migrator.begin(async (tx) => {
        await tx.unsafe(
          'alter table app.offer_issue_reports alter column reporter_ip_hash drop not null'
        )
        await tx`
          insert into app.offer_issue_reports (id, offer_id, reason, reporter_ip_hash)
          values (${newId()}::uuid, ${offerId!}::uuid, 'other', null)`
        await tx.unsafe(migrationSql)
      })
    } catch (error) {
      caught = error
    }
    expect((caught as { code?: string } | undefined)?.code).toBe('P0001')
    expect((caught as { message?: string } | undefined)?.message).toContain('#1145')

    // The failed transaction rolled back: the column is NOT NULL again.
    const [column] = await db.migrator`
      select is_nullable
      from information_schema.columns
      where table_schema = 'app'
        and table_name = 'offer_issue_reports'
        and column_name = 'reporter_ip_hash'`
    expect((column as { is_nullable: string } | undefined)?.is_nullable).toBe('NO')
  })
})
