import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as v from 'valibot'
import {
  advanceRunRequestSchema,
  advanceRunResponseSchema,
  errorBodySchema,
  ingestRunRequestSchema,
  ingestRunResponseSchema,
  type IngestRunRequest,
} from './wire'

// The wire contract is frozen with fixtures (M4; the cut): every fixture
// parses with exactly one named schema, no fixture is orphaned, and a
// tampered fixture is refused by the same schema — so a schema drift
// breaks this test instead of reaching the pipeline's vendored copy
// silently.

const FIXTURES_DIR = join(import.meta.dir, 'fixtures', 'internal')

const FIXTURE_SCHEMAS = {
  'ingest-run-request.json': ingestRunRequestSchema,
  'ingest-run-response.json': ingestRunResponseSchema,
  'advance-run-request.json': advanceRunRequestSchema,
  'advance-run-response.json': advanceRunResponseSchema,
  'error-body.json': errorBodySchema,
} as const

type FixtureName = keyof typeof FIXTURE_SCHEMAS

function readFixture(name: FixtureName): unknown {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, name), 'utf8'))
}

describe('the frozen internal wire fixtures', () => {
  it('every fixture parses with its schema', () => {
    for (const [name, schema] of Object.entries(FIXTURE_SCHEMAS)) {
      const parsed = v.safeParse(schema, readFixture(name as FixtureName))
      expect({ fixture: name, ok: parsed.success }).toEqual({ fixture: name, ok: true })
    }
  })

  it('every fixture file has a schema — an orphaned fixture fails the freeze', () => {
    const onDisk = readdirSync(FIXTURES_DIR)
      .filter((name) => name.endsWith('.json'))
      .sort()
    expect(onDisk).toEqual(Object.keys(FIXTURE_SCHEMAS).sort())
  })

  it('a tampered ingest request is refused (strict: no extra fields, no unknown verbs)', () => {
    const base = readFixture('ingest-run-request.json') as IngestRunRequest
    const withExtra = { ...base, unexpected: true }
    expect(v.safeParse(ingestRunRequestSchema, withExtra).success).toBe(false)
    const withBadVerb = { ...base, commandKind: 'scrape' }
    expect(v.safeParse(ingestRunRequestSchema, withBadVerb).success).toBe(false)
    const missingRelease = { commandKind: base.commandKind }
    expect(v.safeParse(ingestRunRequestSchema, missingRelease).success).toBe(false)
  })

  it('a tampered advance request or response is refused', () => {
    const advance = readFixture('advance-run-request.json') as { to: string }
    expect(v.safeParse(advanceRunRequestSchema, { to: advance.to, extra: 1 }).success).toBe(false)
    expect(v.safeParse(advanceRunRequestSchema, { to: 'done' }).success).toBe(false)
    const response = readFixture('advance-run-response.json') as { runId: string; status: string }
    expect(
      v.safeParse(advanceRunResponseSchema, { runId: response.runId, status: 'done' }).success
    ).toBe(false)
  })

  it('the error body carries a string error field; the type is frozen, extras are tolerated', () => {
    expect(v.safeParse(errorBodySchema, { error: 'bad_request' }).success).toBe(true)
    expect(v.safeParse(errorBodySchema, { error: 400 }).success).toBe(false)
    // Non-strict on purpose: the server may add detail without a wire break.
    expect(v.safeParse(errorBodySchema, { error: 'bad_request', detail: 'x' }).success).toBe(true)
  })
})
