import { describe, expect, test } from 'bun:test'
import {
  SEARCH_TERM_LABELS,
  expandSearchTokens,
  fallbackCategoryForQuery,
  lexiconSearchTerms,
  normalizeSearchTerm,
  searchTermLabel,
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

  test('every lexicon term has a curated display label and prototype names fall back to the term', () => {
    const terms = lexiconSearchTerms()
    expect(new Set(Object.keys(SEARCH_TERM_LABELS))).toEqual(new Set(terms))
    for (const term of terms) {
      const label = searchTermLabel(term)
      expect(label.length, `${term} has no display label`).toBeGreaterThan(0)
      expect(label).toBe(label.trim())
      expect(label[0], `${term} label is not Title Case`).toBe(label[0]?.toUpperCase())
    }
    expect(searchTermLabel('tisue')).toBe('Tisu')
    expect(searchTermLabel('odol')).toBe('Pasta Gigi')
    expect(searchTermLabel('sikat gigi')).toBe('Sikat Gigi')
    for (const name of PROTOTYPE_NAMES) {
      expect(searchTermLabel(name)).toBe(name)
    }
    expect(searchTermLabel('unknown-term')).toBe('unknown-term')
  })
})
