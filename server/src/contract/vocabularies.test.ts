import { describe, expect, it } from 'bun:test'
import { parse, safeParse } from 'valibot'
import { dispositionSchema } from './dispositions'
import {
  campaignRevisionTransitions,
  machines,
  offerVersionTransitions,
  publicationTransitions,
  runTransitions,
  vocabularies,
} from './index'
import { InvalidTransitionError } from './machine'
import { priceBasisSchema, referenceBasisSchema } from './prices'
import { sourceModeSchema } from './sources'

describe('source modes (design §5.1)', () => {
  it('accepts every designed mode', () => {
    for (const mode of sourceModeSchema.options) {
      expect(parse(sourceModeSchema, mode)).toBe(mode)
    }
  })

  it('refuses "enabled" — not a mode', () => {
    expect(safeParse(sourceModeSchema, 'enabled').success).toBe(false)
  })
})

describe('price bases (design §2.2)', () => {
  it('accepts member and shelf', () => {
    for (const basis of priceBasisSchema.options) {
      expect(parse(priceBasisSchema, basis)).toBe(basis)
    }
  })

  it('refuses "lowest" — the flattened number the design forbids', () => {
    expect(safeParse(priceBasisSchema, 'lowest').success).toBe(false)
  })
})

describe('reference bases (design §2.2)', () => {
  it('accepts printed_original and dated_prior_approved', () => {
    for (const basis of referenceBasisSchema.options) {
      expect(parse(referenceBasisSchema, basis)).toBe(basis)
    }
  })

  it('refuses "normal" — normal prices are never fabricated', () => {
    expect(safeParse(referenceBasisSchema, 'normal').success).toBe(false)
  })
})

describe('dispositions (design §2.1, §5.3)', () => {
  it('accepts all four dispositions', () => {
    for (const disposition of dispositionSchema.options) {
      expect(parse(dispositionSchema, disposition)).toBe(disposition)
    }
  })

  it('refuses "skipped" — accounting requires a disposition', () => {
    expect(safeParse(dispositionSchema, 'skipped').success).toBe(false)
  })
})

describe('the registries R4a consumes', () => {
  it('vocabularies names every kernel vocabulary once', () => {
    expect(Object.keys(vocabularies).sort()).toEqual([
      'campaign_revision_state',
      'disposition',
      'offer_version_state',
      'price_basis',
      'publication_state',
      'reference_basis',
      'run_state',
      'source_mode',
    ])
  })

  it('machines names every machine once', () => {
    expect(Object.keys(machines).sort()).toEqual([
      'campaign_revision',
      'offer_version',
      'publication',
      'run',
    ])
  })

  it('machines points at the designed tables', () => {
    expect(machines.run).toBe(runTransitions)
    expect(machines.campaign_revision).toBe(campaignRevisionTransitions)
    expect(machines.offer_version).toBe(offerVersionTransitions)
    expect(machines.publication).toBe(publicationTransitions)
  })

  it('InvalidTransitionError names machine, from and to', () => {
    const error = new InvalidTransitionError('run', 'queued', 'published')
    expect(error.message).toBe("invalid transition: run cannot move from 'queued' to 'published'")
    expect(error).toMatchObject({ machine: 'run', from: 'queued', to: 'published' })
  })
})
