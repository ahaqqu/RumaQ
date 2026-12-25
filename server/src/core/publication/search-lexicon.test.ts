import { describe, expect, test } from 'bun:test'
import {
  expandSearchTokens,
  fallbackCategoryForQuery,
  lexiconSearchTerms,
  normalizeSearchTerm,
} from './search-lexicon'

// Plain-object lookups in the lexicon must never resolve Object.prototype
// members (#1056 A1): `q=constructor` used to expand to the Object function
// and throw in the SQL builder.
const PROTOTYPE_NAMES = [
  'constructor',
  '__proto__',
  'toString',
  'hasOwnProperty',
  'valueOf',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__defineGetter__',
  '__lookupGetter__',
] as const

describe('search lexicon prototype-safe lookups (#999)', () => {
  test('expandSearchTokens treats every Object.prototype name as a literal token', () => {
    for (const name of PROTOTYPE_NAMES) {
      const term = normalizeSearchTerm(name)
      const tokens = expandSearchTokens(name)
      expect(tokens).toEqual([{ term, patterns: [term], directCategorySlug: null }])
      for (const token of tokens) {
        expect(token.patterns.every((pattern) => typeof pattern === 'string')).toBe(true)
        expect(token.directCategorySlug).toBeNull()
      }
    }
  })

  test('fallbackCategoryForQuery returns null for every Object.prototype name', () => {
    for (const name of PROTOTYPE_NAMES) {
      expect(fallbackCategoryForQuery(name)).toBeNull()
      expect(fallbackCategoryForQuery(name.toUpperCase())).toBeNull()
      expect(fallbackCategoryForQuery(`  ${name}  `)).toBeNull()
    }
  })

  test('lexicon terms still expand and map to categories, and the query is normalized', () => {
    expect(expandSearchTokens('sampo')).toEqual([
      { term: 'sampo', patterns: ['sampo', 'shampoo'], directCategorySlug: null },
    ])
    expect(expandSearchTokens('  Camilan  ')).toEqual([
      { term: 'camilan', patterns: ['camilan'], directCategorySlug: 'snack' },
    ])
    expect(fallbackCategoryForQuery('  SIKAT   GIGI ')).toBe('perawatan-mulut')
    expect(fallbackCategoryForQuery('odol')).toBe('perawatan-mulut')
    expect(fallbackCategoryForQuery('sampo')).toBeNull()
    expect(normalizeSearchTerm('  Corn   Chips  ')).toBe('corn chips')
    expect(lexiconSearchTerms()).toContain('sampo')
  })
})
