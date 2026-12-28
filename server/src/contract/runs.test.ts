import { describe, expect, it } from 'bun:test'
import { parse, safeParse } from 'valibot'
import { runStateSchema, runTransitions, type RunState } from './runs'
import { InvalidTransitionError, assertTransition, canTransition, nextStates } from './machine'

describe('run machine (design §5.2)', () => {
  const machine = 'run'
  const table = runTransitions

  function expectPermitted(from: RunState, to: RunState): void {
    expect(canTransition(table, from, to)).toBe(true)
    expect(nextStates(table, from)).toContain(to)
    expect(() => assertTransition(machine, table, from, to)).not.toThrow()
  }

  function expectRefused(from: RunState, to: RunState): void {
    expect(canTransition(table, from, to)).toBe(false)
    let thrown: unknown
    try {
      assertTransition(machine, table, from, to)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(InvalidTransitionError)
    expect(thrown).toMatchObject({ machine, from, to })
  }

  it('queued → discovering is permitted', () => expectPermitted('queued', 'discovering'))
  it('queued → extracting is permitted', () => expectPermitted('queued', 'extracting'))
  it('queued → failed is permitted', () => expectPermitted('queued', 'failed'))
  it('queued → cancelled is permitted', () => expectPermitted('queued', 'cancelled'))
  it('discovering → capturing is permitted', () => expectPermitted('discovering', 'capturing'))
  it('discovering → succeeded is permitted', () => expectPermitted('discovering', 'succeeded'))
  it('discovering → failed is permitted', () => expectPermitted('discovering', 'failed'))
  it('discovering → cancelled is permitted', () => expectPermitted('discovering', 'cancelled'))
  it('capturing → extracting is permitted', () => expectPermitted('capturing', 'extracting'))
  it('capturing → succeeded is permitted', () => expectPermitted('capturing', 'succeeded'))
  it('capturing → failed is permitted', () => expectPermitted('capturing', 'failed'))
  it('capturing → cancelled is permitted', () => expectPermitted('capturing', 'cancelled'))
  it('extracting → normalizing is permitted', () => expectPermitted('extracting', 'normalizing'))
  it('extracting → succeeded is permitted', () => expectPermitted('extracting', 'succeeded'))
  it('extracting → failed is permitted', () => expectPermitted('extracting', 'failed'))
  it('extracting → cancelled is permitted', () => expectPermitted('extracting', 'cancelled'))
  it('normalizing → identity_review is permitted', () =>
    expectPermitted('normalizing', 'identity_review'))
  it('normalizing → failed is permitted', () => expectPermitted('normalizing', 'failed'))
  it('normalizing → cancelled is permitted', () => expectPermitted('normalizing', 'cancelled'))
  it('identity_review → release_review is permitted', () =>
    expectPermitted('identity_review', 'release_review'))
  it('identity_review → failed is permitted', () => expectPermitted('identity_review', 'failed'))
  it('identity_review → cancelled is permitted', () =>
    expectPermitted('identity_review', 'cancelled'))
  it('release_review → publishing is permitted', () =>
    expectPermitted('release_review', 'publishing'))
  it('release_review → failed is permitted', () => expectPermitted('release_review', 'failed'))
  it('release_review → cancelled is permitted', () =>
    expectPermitted('release_review', 'cancelled'))
  it('publishing → published is permitted', () => expectPermitted('publishing', 'published'))
  it('publishing → failed is permitted', () => expectPermitted('publishing', 'failed'))
  it('publishing → cancelled is permitted', () => expectPermitted('publishing', 'cancelled'))

  it('discovering → queued is refused', () => expectRefused('discovering', 'queued'))
  it('capturing → discovering is refused', () => expectRefused('capturing', 'discovering'))
  it('failed → discovering is refused', () => expectRefused('failed', 'discovering'))
  it('cancelled → discovering is refused', () => expectRefused('cancelled', 'discovering'))
  it('extracting → capturing is refused', () => expectRefused('extracting', 'capturing'))
  it('failed → capturing is refused', () => expectRefused('failed', 'capturing'))
  it('cancelled → capturing is refused', () => expectRefused('cancelled', 'capturing'))
  it('normalizing → extracting is refused', () => expectRefused('normalizing', 'extracting'))
  it('failed → extracting is refused', () => expectRefused('failed', 'extracting'))
  it('cancelled → extracting is refused', () => expectRefused('cancelled', 'extracting'))
  it('identity_review → normalizing is refused', () =>
    expectRefused('identity_review', 'normalizing'))
  it('failed → normalizing is refused', () => expectRefused('failed', 'normalizing'))
  it('cancelled → normalizing is refused', () => expectRefused('cancelled', 'normalizing'))
  it('release_review → identity_review is refused', () =>
    expectRefused('release_review', 'identity_review'))
  it('failed → identity_review is refused', () => expectRefused('failed', 'identity_review'))
  it('cancelled → identity_review is refused', () => expectRefused('cancelled', 'identity_review'))
  it('publishing → release_review is refused', () => expectRefused('publishing', 'release_review'))
  it('failed → release_review is refused', () => expectRefused('failed', 'release_review'))
  it('cancelled → release_review is refused', () => expectRefused('cancelled', 'release_review'))
  it('published → publishing is refused', () => expectRefused('published', 'publishing'))
  it('succeeded is terminal', () => {
    expectRefused('succeeded', 'discovering')
    expectRefused('succeeded', 'capturing')
    expectRefused('succeeded', 'extracting')
    expectRefused('succeeded', 'failed')
    expectRefused('succeeded', 'cancelled')
  })
  it('failed → publishing is refused', () => expectRefused('failed', 'publishing'))
  it('cancelled → publishing is refused', () => expectRefused('cancelled', 'publishing'))

  it('accepts every designed state', () => {
    for (const state of runStateSchema.options) {
      expect(parse(runStateSchema, state)).toBe(state)
    }
  })

  it('refuses an unknown state with a validation error', () => {
    const result = safeParse(runStateSchema, 'scraping')
    expect(result.success).toBe(false)
    expect(result.success ? 0 : result.issues.length).toBeGreaterThan(0)
  })

  it('the table is well formed: keys and targets are designed states', () => {
    const states = [...runStateSchema.options].sort()
    expect(Object.keys(table).sort()).toEqual(states)
    for (const targets of Object.values(table)) {
      for (const target of targets) expect(states).toContain(target)
    }
  })
})
