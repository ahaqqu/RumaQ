import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { describePg, pgDb } from '../../../test-support/pg'
import { listMigrations } from '../../platform/db/migrate'
import { start } from './main'

// The artifact's real migrations directory, read at an absolute path (the
// entrypoint default resolves 'migrations' against the cwd), so the
// expectations hold at any migration count.
const REAL_MIGRATIONS_DIR = join(import.meta.dir, '..', '..', '..', 'migrations')
const ARTIFACT = listMigrations(REAL_MIGRATIONS_DIR)

describe('migrate start env and command parsing', () => {
  test('RUMAQ_DATABASE_URL is rejected and named', async () => {
    expect(start({ RUMAQ_DATABASE_URL: 'x' })).rejects.toThrow('RUMAQ_DATABASE_URL')
  })

  test('an unknown command is refused with the usage message', async () => {
    await expect(
      start({ RUMAQ_MIGRATOR_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/postgres' }, 'down')
    ).rejects.toThrow("unknown command 'down'")
  })
})

describePg('migrate start against a real database at head', () => {
  test('up is a no-op at head and reports the ledger', async () => {
    const db = pgDb()
    const result = await start({ RUMAQ_MIGRATOR_DATABASE_URL: db.urls.migrator })
    expect(result.applied).toEqual([])
    expect(result.pending).toEqual([])
    expect(result.warnings).toEqual([])
    expect(result.head).toBe(ARTIFACT.at(-1)?.name ?? null)
  })

  test('verify is green at head', async () => {
    const db = pgDb()
    const result = await start({ RUMAQ_MIGRATOR_DATABASE_URL: db.urls.migrator }, 'verify')
    expect(result.applied.length).toBe(ARTIFACT.length)
  })
})
