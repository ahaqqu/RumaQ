import {
  isRecordablePublicSearchTerm,
  normalizePublicSearchTerm,
  purgePublicSearchTerms,
  recordPublicSearchTerms,
  type PublicationSql,
  type PublicSearchTermBatchEntry,
} from '../../core/publication'
import type { Logger } from '../../platform/log'

// W5 §3.2 — bounded search-term recording off the request path. The route
// only calls record() (never awaits, never throws); the recorder buffers in
// memory, admits at most maxDistinctTermsPerDay terms per Asia/Jakarta day,
// and flushes at most one batch statement every flushIntervalMs.
export const SEARCH_TERM_MAX_DISTINCT_TERMS_PER_DAY = 2_000
export const SEARCH_TERM_FLUSH_INTERVAL_MS = 10_000
export const SEARCH_TERM_MAX_FLUSH_ROWS = 500
export const SEARCH_TERM_RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000
export const SEARCH_TERM_FAILURE_LOG_INTERVAL_MS = 60_000
export const SEARCH_TERM_DISPOSE_FLUSH_BUDGET_MS = 2_000

export interface SearchTermRecorderOptions {
  sql: PublicationSql
  log: Logger
  now?: () => number
  maxDistinctTermsPerDay?: number
  flushIntervalMs?: number
  maxFlushRows?: number
}

export interface SearchTermRecorder {
  record(q: string, resultCount: number): void
  flush(): Promise<void>
  dispose(): Promise<void>
  readonly droppedTerms: number
}

type BufferedTerm = PublicSearchTermBatchEntry

const jakartaDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

// `en-CA` formats parts as year/month/day; joining the numeric parts yields the
// `YYYY-MM-DD` date literal the batch upsert casts to `date`.
export function jakartaDay(nowMs: number): string {
  let year = ''
  let month = ''
  let day = ''
  for (const part of jakartaDateFormatter.formatToParts(new Date(nowMs))) {
    if (part.type === 'year') year = part.value
    else if (part.type === 'month') month = part.value
    else if (part.type === 'day') day = part.value
  }
  return `${year}-${month}-${day}`
}

function withTimeout(promise: Promise<void>, timeoutMs: number): Promise<'done' | 'timeout'> {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve('timeout')
    }, timeoutMs)
    ;(timer as unknown as { unref?: () => void }).unref?.()
    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve('done')
    }
    promise.then(finish, finish)
  })
}

export function createSearchTermRecorder(options: SearchTermRecorderOptions): SearchTermRecorder {
  const { sql, log } = options
  const now = options.now ?? Date.now
  const maxDistinctTermsPerDay =
    options.maxDistinctTermsPerDay ?? SEARCH_TERM_MAX_DISTINCT_TERMS_PER_DAY
  const flushIntervalMs = options.flushIntervalMs ?? SEARCH_TERM_FLUSH_INTERVAL_MS
  const maxFlushRows = options.maxFlushRows ?? SEARCH_TERM_MAX_FLUSH_ROWS

  const buffer = new Map<string, BufferedTerm>()
  let admittedDay: string | null = null
  let admittedTerms = new Set<string>()
  let droppedTerms = 0
  let droppedLoggedDay: string | null = null

  let timer: ReturnType<typeof setTimeout> | null = null
  let flushInFlight: Promise<void> | null = null
  let disposed = false
  let disposePromise: Promise<void> | null = null
  let lastFailureLogAt: number | null = null
  let lastRetentionAt: number | null = null

  function safeWarn(message: string, fields: Record<string, unknown>): void {
    try {
      log.warn(message, fields)
    } catch {
      // Logging must never affect request-path recording or shutdown.
    }
  }

  function logRecordingFailure(error: unknown): void {
    try {
      const at = now()
      if (
        lastFailureLogAt !== null &&
        at - lastFailureLogAt < SEARCH_TERM_FAILURE_LOG_INTERVAL_MS
      ) {
        return
      }
      lastFailureLogAt = at
      safeWarn('public search term recording failed', { error })
    } catch {
      // Recording failures must never throw out of record() or a flush tick.
    }
  }

  // 400-day retention stays unchanged; it runs from the flush tick at most
  // once per day per recorder (one recorder per web-api process).
  function maybeRunRetention(): void {
    const at = now()
    if (lastRetentionAt !== null && at - lastRetentionAt < SEARCH_TERM_RETENTION_INTERVAL_MS) {
      return
    }
    lastRetentionAt = at
    void purgePublicSearchTerms(sql).catch((error: unknown) => {
      safeWarn('public search term retention failed', { error })
    })
  }

  function scheduleFlush(): void {
    if (disposed || timer !== null) return
    timer = setTimeout(() => {
      timer = null
      void flushOnce()
    }, flushIntervalMs)
    // The timer never holds the process open.
    ;(timer as unknown as { unref?: () => void }).unref?.()
  }

  function takeBatch(): PublicSearchTermBatchEntry[] {
    const batch: PublicSearchTermBatchEntry[] = []
    for (const [key, entry] of buffer) {
      batch.push(entry)
      buffer.delete(key)
      if (batch.length >= maxFlushRows) break
    }
    return batch
  }

  async function flushOnce(): Promise<void> {
    if (flushInFlight !== null) {
      await flushInFlight
      return
    }
    if (buffer.size === 0) {
      maybeRunRetention()
      return
    }
    const batch = takeBatch()
    const run = (async () => {
      try {
        await recordPublicSearchTerms(sql, batch)
      } catch (error) {
        // One warning per minute; the failed batch is dropped, never retried.
        logRecordingFailure(error)
      }
    })()
    flushInFlight = run
    try {
      await run
    } finally {
      if (flushInFlight === run) flushInFlight = null
    }
    maybeRunRetention()
    if (buffer.size > 0) scheduleFlush()
  }

  function record(q: string, resultCount: number): void {
    if (disposed) return
    try {
      const term = normalizePublicSearchTerm(q)
      if (!isRecordablePublicSearchTerm(term)) return
      const day = jakartaDay(now())
      if (admittedDay !== day) {
        admittedDay = day
        admittedTerms = new Set()
        droppedTerms = 0
      }
      if (!admittedTerms.has(term)) {
        if (admittedTerms.size >= maxDistinctTermsPerDay) {
          droppedTerms += 1
          if (droppedLoggedDay !== day) {
            droppedLoggedDay = day
            safeWarn('public search terms saturated', {
              day,
              admittedTerms: admittedTerms.size,
              maxDistinctTermsPerDay,
            })
          }
          return
        }
        admittedTerms.add(term)
      }
      const key = `${day}\u0000${term}`
      const existing = buffer.get(key)
      if (existing !== undefined) {
        existing.searches += 1
        if (resultCount === 0) existing.zeroResultSearches += 1
        existing.lastResultCount = resultCount
      } else {
        buffer.set(key, {
          term,
          day,
          searches: 1,
          zeroResultSearches: resultCount === 0 ? 1 : 0,
          lastResultCount: resultCount,
        })
      }
      scheduleFlush()
    } catch (error) {
      // Recording must never affect the response path.
      logRecordingFailure(error)
    }
  }

  async function flush(): Promise<void> {
    if (flushInFlight !== null) {
      await flushInFlight
    }
    await flushOnce()
  }

  async function dispose(): Promise<void> {
    if (disposePromise !== null) return disposePromise
    disposePromise = (async () => {
      disposed = true
      if (timer !== null) {
        clearTimeout(timer)
        timer = null
      }
      const deadline = Date.now() + SEARCH_TERM_DISPOSE_FLUSH_BUDGET_MS
      while (buffer.size > 0 || flushInFlight !== null) {
        const remaining = deadline - Date.now()
        if (remaining <= 0) break
        const outcome = await withTimeout(flushOnce(), remaining)
        if (outcome === 'timeout') break
      }
    })()
    return disposePromise
  }

  return {
    record,
    flush,
    dispose,
    get droppedTerms() {
      return droppedTerms
    },
  }
}
