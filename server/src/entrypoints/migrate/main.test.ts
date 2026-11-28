import { describe, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { start } from './main'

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
    expect(result.head).toBe('20261129000002_state_transitions.sql')
  })

  test('verify is green at head', async () => {
    const db = pgDb()
    const result = await start({ RUMAQ_MIGRATOR_DATABASE_URL: db.urls.migrator }, 'verify')
    expect(result.applied.length).toBe(2)
  })
})
