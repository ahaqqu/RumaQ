import { describe, expect, it } from 'bun:test'
import { parse, safeParse } from 'valibot'
import {
  campaignRevisionStateSchema,
  campaignRevisionTransitions,
  type CampaignRevisionState,
} from './campaigns'
import { InvalidTransitionError, assertTransition, canTransition, nextStates } from './machine'

describe('campaign revision machine (design §5.2)', () => {
  const machine = 'campaign_revision'
  const table = campaignRevisionTransitions

  function expectPermitted(from: CampaignRevisionState, to: CampaignRevisionState): void {
    expect(canTransition(table, from, to)).toBe(true)
    expect(nextStates(table, from)).toContain(to)
    expect(() => assertTransition(machine, table, from, to)).not.toThrow()
  }

  function expectRefused(from: CampaignRevisionState, to: CampaignRevisionState): void {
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

  it('discovered → capturing is permitted', () => expectPermitted('discovered', 'capturing'))
  it('capturing → complete is permitted', () => expectPermitted('capturing', 'complete'))
  it('capturing → coverage_failed is permitted', () =>
    expectPermitted('capturing', 'coverage_failed'))
  it('capturing → review_required is permitted', () =>
    expectPermitted('capturing', 'review_required'))

  it('capturing → discovered is refused', () => expectRefused('capturing', 'discovered'))
  it('complete → capturing is refused', () => expectRefused('complete', 'capturing'))
  it('coverage_failed → capturing is refused', () => expectRefused('coverage_failed', 'capturing'))
  it('review_required → capturing is refused', () => expectRefused('review_required', 'capturing'))

  it('accepts every designed state', () => {
    for (const state of campaignRevisionStateSchema.options) {
      expect(parse(campaignRevisionStateSchema, state)).toBe(state)
    }
  })

  it('refuses an unknown state with a validation error', () => {
    const result = safeParse(campaignRevisionStateSchema, 'captured')
    expect(result.success).toBe(false)
    expect(result.success ? 0 : result.issues.length).toBeGreaterThan(0)
  })

  it('the table is well formed: keys and targets are designed states', () => {
    const states = [...campaignRevisionStateSchema.options].sort()
    expect(Object.keys(table).sort()).toEqual(states)
    for (const targets of Object.values(table)) {
      for (const target of targets) expect(states).toContain(target)
    }
  })
})
