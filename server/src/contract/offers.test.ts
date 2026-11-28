import { describe, expect, it } from 'bun:test'
import { parse, safeParse } from 'valibot'
import { offerVersionStateSchema, offerVersionTransitions, type OfferVersionState } from './offers'
import { InvalidTransitionError, assertTransition, canTransition, nextStates } from './machine'

describe('offer version machine (design §5.2)', () => {
  const machine = 'offer_version'
  const table = offerVersionTransitions

  function expectPermitted(from: OfferVersionState, to: OfferVersionState): void {
    expect(canTransition(table, from, to)).toBe(true)
    expect(nextStates(table, from)).toContain(to)
    expect(() => assertTransition(machine, table, from, to)).not.toThrow()
  }

  function expectRefused(from: OfferVersionState, to: OfferVersionState): void {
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

  it('draft → pending_review is permitted', () => expectPermitted('draft', 'pending_review'))
  it('pending_review → accepted is permitted', () => expectPermitted('pending_review', 'accepted'))
  it('pending_review → rejected is permitted', () => expectPermitted('pending_review', 'rejected'))
  it('accepted → superseded is permitted', () => expectPermitted('accepted', 'superseded'))

  it('pending_review → draft is refused', () => expectRefused('pending_review', 'draft'))
  it('accepted → pending_review is refused', () => expectRefused('accepted', 'pending_review'))
  it('rejected → pending_review is refused', () => expectRefused('rejected', 'pending_review'))
  it('superseded → accepted is refused', () => expectRefused('superseded', 'accepted'))

  it('accepts every designed state', () => {
    for (const state of offerVersionStateSchema.options) {
      expect(parse(offerVersionStateSchema, state)).toBe(state)
    }
  })

  it('refuses an unknown state with a validation error', () => {
    const result = safeParse(offerVersionStateSchema, 'reviewed')
    expect(result.success).toBe(false)
    expect(result.success ? 0 : result.issues.length).toBeGreaterThan(0)
  })

  it('the table is well formed: keys and targets are designed states', () => {
    const states = [...offerVersionStateSchema.options].sort()
    expect(Object.keys(table).sort()).toEqual(states)
    for (const targets of Object.values(table)) {
      for (const target of targets) expect(states).toContain(target)
    }
  })
})
