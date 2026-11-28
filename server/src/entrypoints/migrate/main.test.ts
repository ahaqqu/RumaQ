import { describe, expect, test } from 'bun:test'
import { start } from './main'

describe('migrate start', () => {
  test('a valid migrator URL resolves to no applied migrations without connecting', async () => {
    const result = await start({
      RUMAQ_MIGRATOR_DATABASE_URL: 'postgres://rumaq_migrator:x@127.0.0.1:1/postgres',
    })
    expect(result).toEqual({ applied: [] })
  })

  test('RUMAQ_DATABASE_URL is rejected and named', async () => {
    expect(start({ RUMAQ_DATABASE_URL: 'x' })).rejects.toThrow('RUMAQ_DATABASE_URL')
  })
})
