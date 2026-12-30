import { describe, expect, it } from 'bun:test'
import type { PublicationSql } from '../../core/publication'
import { createLogger } from '../../platform/log'
import { SEARCH_TERM_DISPOSE_FLUSH_BUDGET_MS, createSearchTermRecorder } from './search-terms'

interface SqlCall {
  text: string
  values: unknown[]
}

function createFakeSql(options: { failInsert?: boolean; hangInsert?: boolean } = {}): {
  sql: PublicationSql
  calls: SqlCall[]
} {
  const calls: SqlCall[] = []
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const call: SqlCall = { text: strings.join('?'), values }
    calls.push(call)
    if (call.text.includes('insert into app.public_search_term_daily')) {
      if (options.failInsert === true) {
        return Promise.reject(new Error('permission denied for table public_search_term_daily'))
      }
      if (options.hangInsert === true) {
        return new Promise<{ count: number }>(() => {})
      }
      const searches = (values[2] as number[] | undefined) ?? []
      return Promise.resolve({ count: searches.length })
    }
    return Promise.resolve({ count: 0 })
  }) as unknown as PublicationSql
  return { sql, calls }
}

function insertCalls(calls: SqlCall[]): SqlCall[] {
  return calls.filter((call) => call.text.includes('insert into app.public_search_term_daily'))
}

function capturedLines(): {
  lines: string[]
  log: ReturnType<typeof createLogger>
} {
  const lines: string[] = []
  const log = createLogger({
    level: 'warn',
    service: 'search-terms-test',
    write: (line) => lines.push(line),
  })
  return { lines, log }
}

const DAY_ONE = Date.parse('2026-12-03T05:00:00.000Z') // 12:00 Asia/Jakarta

describe('createSearchTermRecorder', () => {
  it('buffers 50 searches into one row with no DB call on the request path', async () => {
    const { sql, calls } = createFakeSql()
    const { log } = capturedLines()
    const recorder = createSearchTermRecorder({ sql, log, now: () => DAY_ONE })
    try {
      for (let i = 0; i < 50; i += 1) recorder.record('  SAMPO  ', 3)
      expect(calls).toHaveLength(0)
      await recorder.flush()
      const inserts = insertCalls(calls)
      expect(inserts).toHaveLength(1)
      const values = inserts[0]!.values
      expect(values[0]).toEqual(['sampo'])
      expect(values[1]).toEqual(['2026-12-03'])
      expect(values[2]).toEqual([50])
      expect(values[3]).toEqual([0])
      expect(values[4]).toEqual([3])
      // A second flush with an empty buffer writes nothing.
      await recorder.flush()
      expect(insertCalls(calls)).toHaveLength(1)
    } finally {
      await recorder.dispose()
    }
  })

  it('drops terms beyond 2000 per Asia/Jakarta day, keeps admitted counts, and logs once per day', async () => {
    const { sql, calls } = createFakeSql()
    const { lines, log } = capturedLines()
    let clock = DAY_ONE
    const recorder = createSearchTermRecorder({ sql, log, now: () => clock })
    try {
      for (let i = 0; i < 2001; i += 1) recorder.record(`product ${i}`, 0)
      expect(recorder.droppedTerms).toBe(1)
      for (let i = 2001; i < 2010; i += 1) recorder.record(`product ${i}`, 0)
      expect(recorder.droppedTerms).toBe(10)
      // Admitted terms still increment after the cap.
      recorder.record('product 0', 1)

      const dropLogs = lines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((line) => line.msg === 'public search terms saturated')
      expect(dropLogs).toHaveLength(1)
      expect(dropLogs[0]).toMatchObject({
        level: 'warn',
        day: '2026-12-03',
        admittedTerms: 2000,
        maxDistinctTermsPerDay: 2000,
      })

      // Drain 2000 rows in four 500-row batches.
      for (let i = 0; i < 4; i += 1) await recorder.flush()
      const inserts = insertCalls(calls)
      expect(inserts).toHaveLength(4)
      const terms = inserts.flatMap((call) => call.values[0] as string[])
      const days = inserts.flatMap((call) => call.values[1] as string[])
      const searches = inserts.flatMap((call) => call.values[2] as number[])
      for (const call of inserts) {
        expect((call.values[0] as string[]).length).toBeLessThanOrEqual(500)
      }
      expect(terms).toHaveLength(2000)
      expect(new Set(terms).size).toBe(2000)
      expect(terms).not.toContain('product 2000')
      expect(days.every((day) => day === '2026-12-03')).toBe(true)
      expect(searches[0]).toBe(2) // product 0 was searched twice
      await recorder.flush()
      expect(insertCalls(calls)).toHaveLength(4)

      // A new day resets the admitted set and dropped counter.
      clock = DAY_ONE + 24 * 60 * 60 * 1000
      recorder.record('fresh term', 1)
      expect(recorder.droppedTerms).toBe(0)
      await recorder.flush()
      expect(insertCalls(calls)).toHaveLength(5)
      expect(insertCalls(calls)[4]!.values[1]).toEqual(['2026-12-04'])
    } finally {
      await recorder.dispose()
    }
  })

  it('caps rows per flush and carries the rest to the next batch', async () => {
    const { sql, calls } = createFakeSql()
    const { log } = capturedLines()
    const recorder = createSearchTermRecorder({ sql, log, now: () => DAY_ONE, maxFlushRows: 2 })
    try {
      for (const term of ['satu', 'dua', 'tiga', 'empat', 'lima']) {
        recorder.record(term, 0)
      }
      await recorder.flush()
      expect((insertCalls(calls)[0]!.values[0] as string[]).length).toBe(2)
      await recorder.flush()
      expect((insertCalls(calls)[1]!.values[0] as string[]).length).toBe(2)
      await recorder.flush()
      expect((insertCalls(calls)[2]!.values[0] as string[]).length).toBe(1)
      expect(insertCalls(calls)).toHaveLength(3)
    } finally {
      await recorder.dispose()
    }
  })

  it('attributes counts to the Asia/Jakarta day across midnight', async () => {
    const { sql, calls } = createFakeSql()
    const { log } = capturedLines()
    let clock = Date.parse('2026-12-03T16:50:00.000Z') // 23:50 WIB
    const recorder = createSearchTermRecorder({ sql, log, now: () => clock })
    try {
      recorder.record('sampo', 1)
      clock = Date.parse('2026-12-03T17:10:00.000Z') // 00:10 WIB next day
      recorder.record('sampo', 1)
      await recorder.flush()
      const insert = insertCalls(calls)[0]!
      expect(insert.values[0]).toEqual(['sampo', 'sampo'])
      expect(insert.values[1]).toEqual(['2026-12-03', '2026-12-04'])
    } finally {
      await recorder.dispose()
    }
  })

  it('contains flush failures: one warning per minute, batch dropped, no retry', async () => {
    const { sql, calls } = createFakeSql({ failInsert: true })
    const { lines, log } = capturedLines()
    let clock = DAY_ONE
    const recorder = createSearchTermRecorder({ sql, log, now: () => clock })
    try {
      recorder.record('rahasia', 0)
      await recorder.flush()
      expect(insertCalls(calls)).toHaveLength(1)
      const warnings = (): Record<string, unknown>[] =>
        lines
          .map((line) => JSON.parse(line) as Record<string, unknown>)
          .filter((line) => line.msg === 'public search term recording failed')
      expect(warnings()).toHaveLength(1)
      expect(lines.join('\n')).not.toContain('rahasia')

      // The failed batch was dropped: flushing again writes nothing.
      await recorder.flush()
      expect(insertCalls(calls)).toHaveLength(1)

      // A second failure inside the same minute logs no new warning.
      clock += 30_000
      recorder.record('rahasia dua', 0)
      await recorder.flush()
      expect(insertCalls(calls)).toHaveLength(2)
      expect(warnings()).toHaveLength(1)

      // After a minute another warning is allowed.
      clock += 60_000
      recorder.record('rahasia tiga', 0)
      await recorder.flush()
      expect(insertCalls(calls)).toHaveLength(3)
      expect(warnings()).toHaveLength(2)
    } finally {
      await recorder.dispose()
    }
  })

  it('never throws from record when the logger write itself throws', async () => {
    const { sql, calls } = createFakeSql()
    const throwingLog = createLogger({
      level: 'warn',
      service: 'search-terms-test',
      write: () => {
        throw new Error('closed stdout')
      },
    })
    const recorder = createSearchTermRecorder({
      sql,
      log: throwingLog,
      now: () => DAY_ONE,
      maxDistinctTermsPerDay: 1,
    })
    try {
      expect(() => recorder.record('sampo', 1)).not.toThrow()
      expect(() => recorder.record('sampo', 1)).not.toThrow()
      // Saturation logs through the throwing writer.
      expect(() => recorder.record('sabun', 1)).not.toThrow()
      // A throw inside record enters the catch path, which logs the failure
      // through the same throwing writer.
      expect(() => recorder.record(undefined as unknown as string, 1)).not.toThrow()
      await recorder.flush()
      const inserts = insertCalls(calls)
      expect(inserts).toHaveLength(1)
      expect(inserts[0]!.values[0]).toEqual(['sampo'])
      expect(inserts[0]!.values[2]).toEqual([2])
    } finally {
      await recorder.dispose()
    }
  })

  it('contains a failed flush even when the failure logger write throws', async () => {
    const { sql, calls } = createFakeSql({ failInsert: true })
    const throwingLog = createLogger({
      level: 'warn',
      service: 'search-terms-test',
      write: () => {
        throw new Error('closed stdout')
      },
    })
    const recorder = createSearchTermRecorder({ sql, log: throwingLog, now: () => DAY_ONE })
    try {
      recorder.record('sampo', 1)
      await recorder.flush()
      expect(insertCalls(calls)).toHaveLength(1)
    } finally {
      await recorder.dispose()
    }
  })

  it('flushes on the timer and runs retention from the flush tick once per day', async () => {
    const { sql, calls } = createFakeSql()
    const { log } = capturedLines()
    let clock = DAY_ONE
    const deleteCalls = (): SqlCall[] =>
      calls.filter((call) => call.text.includes('delete from app.public_search_term_daily'))
    const recorder = createSearchTermRecorder({
      sql,
      log,
      now: () => clock,
      flushIntervalMs: 10,
    })
    try {
      recorder.record('timer term', 1)
      for (let i = 0; i < 100 && insertCalls(calls).length === 0; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      expect(insertCalls(calls)).toHaveLength(1)
      expect(deleteCalls()).toHaveLength(1)

      clock += 30_000
      recorder.record('later term', 1)
      await recorder.flush()
      expect(insertCalls(calls)).toHaveLength(2)
      expect(deleteCalls()).toHaveLength(1)

      clock += 24 * 60 * 60 * 1000
      recorder.record('next day', 1)
      await recorder.flush()
      expect(insertCalls(calls)).toHaveLength(3)
      expect(deleteCalls()).toHaveLength(2)
    } finally {
      await recorder.dispose()
    }
  })

  it('dispose clears the timer and performs the final flush', async () => {
    const { sql, calls } = createFakeSql()
    const { log } = capturedLines()
    const recorder = createSearchTermRecorder({
      sql,
      log,
      now: () => DAY_ONE,
      flushIntervalMs: 10_000,
    })
    recorder.record('dispose term', 1)
    await recorder.dispose()
    expect(insertCalls(calls)).toHaveLength(1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(insertCalls(calls)).toHaveLength(1)
    // dispose is idempotent.
    await recorder.dispose()
    expect(insertCalls(calls)).toHaveLength(1)
  })

  it('dispose gives a hanging final flush at most the 2s budget', async () => {
    const { sql } = createFakeSql({ hangInsert: true })
    const { log } = capturedLines()
    const recorder = createSearchTermRecorder({ sql, log, now: () => DAY_ONE })
    recorder.record('slow term', 1)
    const startedAt = Date.now()
    await recorder.dispose()
    const elapsed = Date.now() - startedAt
    expect(elapsed).toBeGreaterThanOrEqual(SEARCH_TERM_DISPOSE_FLUSH_BUDGET_MS - 100)
    expect(elapsed).toBeLessThan(3_000)
  })
})
