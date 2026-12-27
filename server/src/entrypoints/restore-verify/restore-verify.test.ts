import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import postgres from 'postgres'
import { verifyEvidenceAssetIntegrity } from '../../core/evidence'
import { listMigrations } from '../../platform/db/migrate'
import { createTestDatabase, describePg, pgDb } from '../../../test-support/pg'
import { assertSafeRestoreDatabaseUrl, formatErrorProblems, start } from './main'

const SERVER_ROOT = join(import.meta.dir, '..', '..', '..')
const MIGRATIONS_DIR = join(SERVER_ROOT, 'migrations')

function copyMigrations(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rumaq-restore-verify-mig-'))
  cpSync(MIGRATIONS_DIR, dir, { recursive: true })
  return dir
}

describePg('restore-verify entrypoint', () => {
  test('passes on a migrated scratch database as rumaq_readonly with a valid evidence asset and empty catalog', async () => {
    const db = pgDb()
    const payload = Buffer.from('rumaq-restore-verify-valid-asset')
    const digest = createHash('sha256').update(payload).digest()

    await db.migrator`
      insert into app.evidence_assets
        (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
      values
        (${digest}::bytea, ${payload.byteLength}::bigint, 'image/webp', 'brochure_page', 'public', 'https://example.test/page-1.webp', 'Test Source', now(), now())`

    const expectedHead = listMigrations(MIGRATIONS_DIR).at(-1)?.name ?? null
    const summary = await start({
      RUMAQ_RESTORE_DATABASE_URL: db.urls.readonly,
      RUMAQ_MIGRATIONS_DIR: MIGRATIONS_DIR,
    })

    expect(summary).toEqual({
      migrateHead: expectedHead,
      evidenceAssetCount: 1,
      publicStoreCount: 0,
      campaignCount: 0,
      offerCount: 0,
    })
  })

  test('refuses live database name, libpq override params, multi-segment paths, and non-postgres URLs without leaking credentials', async () => {
    expect(() =>
      assertSafeRestoreDatabaseUrl('postgres://secret_user:secret_pass@127.0.0.1:5432/rumaq')
    ).toThrow(/live database name 'rumaq'/)

    expect(() =>
      assertSafeRestoreDatabaseUrl('postgresql://secret_user:secret_pass@127.0.0.1:5432/RUMAQ/')
    ).toThrow(/live database name 'rumaq'/)

    expect(() =>
      assertSafeRestoreDatabaseUrl('postgres://secret_user:secret_pass@127.0.0.1:5432/%72umaq')
    ).toThrow(/live database name 'rumaq'/)

    expect(() =>
      assertSafeRestoreDatabaseUrl('postgres://secret_user:secret_pass@127.0.0.1:5432/')
    ).toThrow(/empty or live database name/)

    expect(() =>
      assertSafeRestoreDatabaseUrl(
        'postgres://secret_user:secret_pass@127.0.0.1:5432/scratch?database=rumaq'
      )
    ).toThrow(/forbidden query parameter 'database'/)

    expect(() =>
      assertSafeRestoreDatabaseUrl(
        'postgres://secret_user:secret_pass@127.0.0.1:5432/scratch?dbname=rumaq'
      )
    ).toThrow(/forbidden query parameter 'dbname'/)

    expect(() =>
      assertSafeRestoreDatabaseUrl(
        'postgres://secret_user:secret_pass@127.0.0.1:5432/scratch?service=prod'
      )
    ).toThrow(/forbidden query parameter 'service'/)

    expect(() =>
      assertSafeRestoreDatabaseUrl(
        'postgres://secret_user:secret_pass@127.0.0.1:5432/scratch?servicefile=/tmp/x'
      )
    ).toThrow(/forbidden query parameter 'servicefile'/)

    expect(() =>
      assertSafeRestoreDatabaseUrl('postgres://secret_user:secret_pass@127.0.0.1:5432/foo/rumaq')
    ).toThrow(/multi-segment database path/)

    expect(() =>
      assertSafeRestoreDatabaseUrl('postgres://secret_user:secret_pass@127.0.0.1:5432/foo%2frumaq')
    ).toThrow(/multi-segment database path/)

    expect(() =>
      assertSafeRestoreDatabaseUrl('https://secret_user:secret_pass@example.test/scratch')
    ).toThrow(/non-postgres protocol/)

    try {
      await start({
        RUMAQ_RESTORE_DATABASE_URL: 'postgres://secret_user:secret_pass@127.0.0.1:5432/rumaq',
        RUMAQ_MIGRATIONS_DIR: MIGRATIONS_DIR,
      })
      throw new Error('expected live database URL to be rejected')
    } catch (error) {
      const message = String(error)
      expect(message).toContain("live database name 'rumaq'")
      expect(message).not.toContain('secret_pass')
      expect(message).not.toContain('secret_user')
    }
  })

  test('never leaks passwords from malformed URLs in EnvError or CLI output', async () => {
    const fakeUrl = 'not-a-url://secretpass@bad'
    try {
      await start({
        RUMAQ_RESTORE_DATABASE_URL: fakeUrl,
        RUMAQ_MIGRATIONS_DIR: MIGRATIONS_DIR,
      })
      throw new Error('expected malformed URL to fail validation')
    } catch (error) {
      expect(String(error)).not.toContain('secretpass')
      expect(formatErrorProblems(error).join('\n')).not.toContain('secretpass')
    }

    const sanitized = formatErrorProblems(
      new Error('Invalid URL: Received "postgres://u:secretpass@host/db" and ftp://u:pw@x')
    )
    expect(sanitized.join('\n')).not.toContain('secretpass')
    expect(sanitized.join('\n')).not.toContain('pw@x')

    const result = Bun.spawnSync([process.execPath, 'src/entrypoints/restore-verify/main.ts'], {
      cwd: SERVER_ROOT,
      env: {
        RUMAQ_RESTORE_DATABASE_URL: fakeUrl,
        RUMAQ_MIGRATIONS_DIR: MIGRATIONS_DIR,
      },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    expect(result.exitCode).toBe(1)
    expect(result.stdout.toString()).not.toContain('secretpass')
    expect(result.stderr.toString()).not.toContain('secretpass')
    expect(result.stderr.toString()).toContain('restore verification failed')
  })

  test('fails when an evidence asset has an invalid sha256 or a dangling pin reference', async () => {
    const scratch = await createTestDatabase()
    try {
      const admin = postgres(scratch.urls.admin, { max: 1, onnotice() {} })
      try {
        // Drop the sha256 length check constraint on this throwaway DB to
        // simulate corrupted metadata surviving a restore.
        const constraints = await admin`
          select conname
          from pg_constraint
          where conrelid = 'app.evidence_assets'::regclass
            and contype = 'c'
            and pg_get_constraintdef(oid) like '%octet_length(sha256)%'`
        for (const row of constraints) {
          await admin.unsafe(
            `alter table app.evidence_assets drop constraint "${String(row.conname).replaceAll('"', '""')}"`
          )
        }
        await admin`
          insert into app.evidence_assets
            (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
          values
            (${Buffer.alloc(31, 0xaa)}::bytea, 128::bigint, 'image/webp', 'brochure_page', 'public', 'https://example.test/bad.webp', null, now(), now())`
      } finally {
        await admin.end({ timeout: 5 })
      }

      const invalidReport = await verifyEvidenceAssetIntegrity(scratch.readonly)
      expect(invalidReport.assetCount).toBe(1)
      expect(invalidReport.invalidAssetCount).toBe(1)
      expect(invalidReport.brokenRefCount).toBe(0)

      await expect(
        start({
          RUMAQ_RESTORE_DATABASE_URL: scratch.urls.readonly,
          RUMAQ_MIGRATIONS_DIR: MIGRATIONS_DIR,
        })
      ).rejects.toThrow(/invalidAssetCount=1/)
    } finally {
      await scratch.drop()
    }

    const pinScratch = await createTestDatabase()
    try {
      const digest = createHash('sha256').update('valid-bytes-for-dangling-pin').digest()
      await pinScratch.migrator`
        insert into app.evidence_assets
          (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
        values
          (${digest}::bytea, 64::bigint, 'image/webp', 'brochure_page', 'public', 'https://example.test/ok.webp', null, now(), now())`
      await pinScratch.migrator`
        insert into app.evidence_pins (sha256, owner_type, owner_id)
        values (${digest}::bytea, 'campaign_page', '00000000-0000-4000-8000-000000000999'::uuid)`

      const pinReport = await verifyEvidenceAssetIntegrity(pinScratch.readonly)
      expect(pinReport).toEqual({
        assetCount: 1,
        invalidAssetCount: 0,
        brokenRefCount: 1,
      })

      await expect(
        start({
          RUMAQ_RESTORE_DATABASE_URL: pinScratch.urls.readonly,
          RUMAQ_MIGRATIONS_DIR: MIGRATIONS_DIR,
        })
      ).rejects.toThrow(/brokenRefCount=1/)
    } finally {
      await pinScratch.drop()
    }
  })

  test('integrity report accepts valid source_tile pins and counts dangling source_tile pins and broken tile_sha256 refs', async () => {
    const scratch = await createTestDatabase()
    try {
      const digest = createHash('sha256').update('restore-verify-tile-page').digest()
      const pageSha = digest.toString('hex')
      const campId = '01930000-0000-7000-8000-000000004001'
      const revId = '01930000-0000-7000-8000-000000004002'
      const pageId = '01930000-0000-7000-8000-000000004003'
      const tileId = '01930000-0000-7000-8000-000000004004'
      const ghostTileId = '01930000-0000-7000-8000-000000004005'

      await scratch.migrator`
        insert into app.evidence_assets
          (sha256, size_bytes, mime_type, kind, visibility, source_url, attribution, first_seen_at, verified_at)
        values
          (${digest}::bytea, 256::bigint, 'image/webp', 'campaign_page', 'public', 'https://example.test/page.webp', 'fixture', now(), now())`
      await scratch.migrator`
        insert into app.campaigns (id, store_source_id, source_campaign_ref)
        values (${campId}::uuid, '01930000-0000-7000-8000-000000000201'::uuid, 'restore-verify-tile-camp')`
      await scratch.migrator`
        insert into app.campaign_revisions (id, campaign_id, revision_no, manifest, coverage_state, discovered_pages)
        values (${revId}::uuid, ${campId}::uuid, 1, '{}'::jsonb, 'capturing'::app.campaign_revision_state, 1)`
      await scratch.migrator`
        insert into app.campaign_pages (id, campaign_revision_id, page_no, evidence_sha256)
        values (${pageId}::uuid, ${revId}::uuid, 1, ${digest}::bytea)`
      await scratch.migrator`
        insert into app.source_tiles (id, campaign_revision_id, page_id, tile_no, disposition, evidence_bbox)
        values (${tileId}::uuid, ${revId}::uuid, ${pageId}::uuid, 1, 'accepted'::app.disposition, array[0.1,0.2,0.8,0.9]::real[])`

      // A valid source_tile pin (owner tile exists) is not a broken reference.
      await scratch.migrator`
        insert into app.evidence_pins (sha256, owner_type, owner_id)
        values (${digest}::bytea, 'source_tile', ${tileId}::uuid)`
      expect(await verifyEvidenceAssetIntegrity(scratch.readonly)).toEqual({
        assetCount: 1,
        invalidAssetCount: 0,
        brokenRefCount: 0,
      })

      // A source_tile pin whose owner does not exist is a broken reference.
      await scratch.migrator`
        insert into app.evidence_pins (sha256, owner_type, owner_id)
        values (${digest}::bytea, 'source_tile', ${ghostTileId}::uuid)`
      expect(await verifyEvidenceAssetIntegrity(scratch.readonly)).toEqual({
        assetCount: 1,
        invalidAssetCount: 0,
        brokenRefCount: 1,
      })

      // Drop the FK on tile_sha256 and disable the pin trigger so a corrupted
      // restore can carry a source_tiles.tile_sha256 naming no asset row.
      const constraints = await scratch.migrator`
        select conname
        from pg_constraint
        where conrelid = 'app.source_tiles'::regclass
          and contype = 'f'
          and pg_get_constraintdef(oid) like '%tile_sha256%'`
      for (const row of constraints) {
        await scratch.migrator.unsafe(
          `alter table app.source_tiles drop constraint "${String(row.conname).replaceAll('"', '""')}"`
        )
      }
      await scratch.migrator`
        alter table app.source_tiles disable trigger source_tiles_pin_tile_evidence`
      const missingSha = createHash('sha256').update('missing-tile-asset').digest()
      await scratch.migrator`
        update app.source_tiles set tile_sha256 = ${missingSha}::bytea
        where id = ${tileId}::uuid`
      expect(pageSha).not.toBe(missingSha.toString('hex'))
      expect(await verifyEvidenceAssetIntegrity(scratch.readonly)).toEqual({
        assetCount: 1,
        invalidAssetCount: 0,
        brokenRefCount: 2,
      })
    } finally {
      await scratch.drop()
    }
  })

  test('fails when a migration is pending or a migration checksum is tampered', async () => {
    const db = pgDb()
    const pendingDir = copyMigrations()
    const tamperedDir = copyMigrations()
    try {
      writeFileSync(join(pendingDir, '20990101000001_pending_drill.sql'), 'select 1;\n', 'utf8')
      await expect(
        start({
          RUMAQ_RESTORE_DATABASE_URL: db.urls.readonly,
          RUMAQ_MIGRATIONS_DIR: pendingDir,
        })
      ).rejects.toThrow(/pending migration/)

      const firstFile = listMigrations(tamperedDir)[0]
      if (!firstFile) throw new Error('expected at least one migration file')
      const firstPath = join(tamperedDir, firstFile.name)
      writeFileSync(firstPath, `${readFileSync(firstPath, 'utf8')}\n-- tampered\n`, 'utf8')

      await expect(
        start({
          RUMAQ_RESTORE_DATABASE_URL: db.urls.readonly,
          RUMAQ_MIGRATIONS_DIR: tamperedDir,
        })
      ).rejects.toThrow(/checksum mismatch/)
    } finally {
      rmSync(pendingDir, { recursive: true, force: true })
      rmSync(tamperedDir, { recursive: true, force: true })
    }
  })
})
