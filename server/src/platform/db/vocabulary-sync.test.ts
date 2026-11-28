import { expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { machines, vocabularies } from '../../contract'

// The mirror (design §5.1, §6): every kernel vocabulary is a PostgreSQL enum
// and every machine a row set of app.state_transitions. Order-blind on
// purpose; the symmetric difference is named on either side.
function diffSets(expected: readonly string[], actual: readonly string[]): string[] {
  const diffs: string[] = []
  for (const value of expected) {
    if (!actual.includes(value)) diffs.push(`only in the kernel: ${value}`)
  }
  for (const value of actual) {
    if (!expected.includes(value)) diffs.push(`only in PostgreSQL: ${value}`)
  }
  return diffs
}

describePg('the kernel-to-PostgreSQL vocabulary sync', () => {
  test('every kernel vocabulary equals its app enum, both directions', async () => {
    const db = pgDb()
    for (const [key, schema] of Object.entries(vocabularies)) {
      const rows = await db.app`
        select e.enumlabel as label
        from pg_enum e
        join pg_type t on t.oid = e.enumtypid
        join pg_namespace n on n.oid = t.typnamespace
        where t.typname = ${key} and n.nspname = 'app'
      `
      const diffs = diffSets(
        [...schema.options],
        rows.map((row) => row.label)
      )
      expect(diffs).toEqual([])
    }
  })

  test('the app schema holds exactly the kernel vocabularies, no more', async () => {
    const db = pgDb()
    const rows = await db.app`
      select distinct t.typname as name
      from pg_type t
      join pg_namespace n on n.oid = t.typnamespace
      where n.nspname = 'app' and t.typtype = 'e'
    `
    const names = rows.map((row) => row.name).sort()
    expect(names).toEqual(Object.keys(vocabularies).sort())
  })

  test('app.state_transitions mirrors the kernel machines row for row', async () => {
    const db = pgDb()
    const rows = await db.app`
      select machine, from_state, to_state from app.state_transitions
    `
    const databaseSide = rows
      .map((row) => `${row.machine}|${row.from_state}|${row.to_state}`)
      .sort()
    const kernelSide: string[] = []
    for (const [machine, transitions] of Object.entries(machines)) {
      for (const [from, targets] of Object.entries(transitions)) {
        for (const to of targets) {
          kernelSide.push(`${machine}|${from}|${to}`)
        }
      }
    }
    expect(diffSets(kernelSide, databaseSide)).toEqual([])
    expect(kernelSide.length).toBe(37)
    expect(databaseSide.length).toBe(37)
  })

  test('a drifted PostgreSQL value is named', async () => {
    const db = pgDb()
    // Outside any transaction: the clone is dropped afterwards, the drift is
    // the proof that the test fails when the database side drifts.
    await db.migrator`alter type app.disposition add value 'drifted'`
    const rows = await db.app`
      select e.enumlabel as label
      from pg_enum e
      join pg_type t on t.oid = e.enumtypid
      join pg_namespace n on n.oid = t.typnamespace
      where t.typname = 'disposition' and n.nspname = 'app'
    `
    const diffs = diffSets(
      [...vocabularies.disposition.options],
      rows.map((row) => row.label)
    )
    expect(diffs).toEqual(['only in PostgreSQL: drifted'])
  })

  test('a drifted kernel vocabulary is named', () => {
    expect(
      diffSets(
        ['accepted', 'rejected', 'blocker'],
        ['accepted', 'rejected', 'blocker', 'quarantined']
      )
    ).toEqual(['only in PostgreSQL: quarantined'])
    expect(
      diffSets(
        ['accepted', 'rejected', 'blocker', 'quarantined'],
        ['accepted', 'rejected', 'blocker']
      )
    ).toEqual(['only in the kernel: quarantined'])
  })
})
