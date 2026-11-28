import { describe, expect, it } from 'bun:test'
import { parse, safeParse } from 'valibot'
import {
  publicationStateSchema,
  publicationTransitions,
  type PublicationState,
} from './publication'
import { InvalidTransitionError, assertTransition, canTransition, nextStates } from './machine'

describe('publication machine (design §5.2)', () => {
  const machine = 'publication'
  const table = publicationTransitions

  function expectPermitted(from: PublicationState, to: PublicationState): void {
    expect(canTransition(table, from, to)).toBe(true)
    expect(nextStates(table, from)).toContain(to)
    expect(() => assertTransition(machine, table, from, to)).not.toThrow()
  }

  function expectRefused(from: PublicationState, to: PublicationState): void {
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

  it('draft → blocked is permitted', () => expectPermitted('draft', 'blocked'))
  it('draft → awaiting_approval is permitted', () => expectPermitted('draft', 'awaiting_approval'))
  it('blocked → approved is permitted', () => expectPermitted('blocked', 'approved'))
  it('awaiting_approval → approved is permitted', () =>
    expectPermitted('awaiting_approval', 'approved'))
  it('approved → publishing is permitted', () => expectPermitted('approved', 'publishing'))
  it('publishing → published is permitted', () => expectPermitted('publishing', 'published'))
  it('published → withdrawn is permitted', () => expectPermitted('published', 'withdrawn'))

  it('blocked → draft is refused', () => expectRefused('blocked', 'draft'))
  it('awaiting_approval → draft is refused', () => expectRefused('awaiting_approval', 'draft'))
  it('approved → blocked is refused', () => expectRefused('approved', 'blocked'))
  it('approved → awaiting_approval is refused', () =>
    expectRefused('approved', 'awaiting_approval'))
  it('publishing → approved is refused', () => expectRefused('publishing', 'approved'))
  it('published → publishing is refused', () => expectRefused('published', 'publishing'))
  it('withdrawn → published is refused', () => expectRefused('withdrawn', 'published'))

  it('accepts every designed state', () => {
    for (const state of publicationStateSchema.options) {
      expect(parse(publicationStateSchema, state)).toBe(state)
    }
  })

  it('refuses an unknown state with a validation error', () => {
    const result = safeParse(publicationStateSchema, 'current')
    expect(result.success).toBe(false)
    expect(result.success ? 0 : result.issues.length).toBeGreaterThan(0)
  })

  it('the table is well formed: keys and targets are designed states', () => {
    const states = [...publicationStateSchema.options].sort()
    expect(Object.keys(table).sort()).toEqual(states)
    for (const targets of Object.values(table)) {
      for (const target of targets) expect(states).toContain(target)
    }
  })
})
