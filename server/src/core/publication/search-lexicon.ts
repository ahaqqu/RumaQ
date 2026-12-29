// Reviewed Indonesian search terms (#999). Two small constants — word
// synonyms and category terms — plus the pure expansion helpers. Only the
// public offer search (queryPublicOffers) expands through this module:
// keyword watches and the admin lists keep the exact tokenizeSearch
// behaviour on purpose.

/**
 * Indonesian query word → the English word a brochure is likely to print.
 * Values are single lowercase words; synonyms are OR-ed inside a token.
 */
export const SEARCH_WORD_SYNONYMS = {
  sampo: 'shampoo',
  keripik: 'chips',
  sarden: 'sardines',
  tisue: 'tissue',
  baterai: 'battery',
  masker: 'mask',
  permen: 'candy',
} as const satisfies Readonly<Record<string, string>>

/**
 * Query term → category slug. `direct` terms pull the whole category into the
 * result set as a match; `fallbackOnly` terms never match a product directly
 * and are offered only as a labelled fallback when the query has no matches.
 */
export const SEARCH_CATEGORY_TERMS = {
  direct: {
    camilan: 'snack',
  },
  fallbackOnly: {
    'sikat gigi': 'perawatan-mulut',
    odol: 'perawatan-mulut',
  },
} as const satisfies {
  direct: Readonly<Record<string, string>>
  fallbackOnly: Readonly<Record<string, string>>
}

/**
 * Curated display label for each lexicon term (#1136). The lookup term stays
 * the query key — `tisue` still expands to `tissue` and matches brochure text —
 * while the suggestion chip shows the human spelling (`Tisu`).
 */
export const SEARCH_TERM_LABELS = {
  sampo: 'Sampo',
  keripik: 'Keripik',
  sarden: 'Sarden',
  tisue: 'Tisu',
  baterai: 'Baterai',
  masker: 'Masker',
  permen: 'Permen',
  camilan: 'Camilan',
  'sikat gigi': 'Sikat Gigi',
  odol: 'Pasta Gigi',
} as const satisfies Readonly<Record<string, string>>

/**
 * Human label for a suggested lexicon term. Unknown terms and
 * Object.prototype names fall back to the term itself (hasOwn, same reason as
 * the expanders below).
 */
export function searchTermLabel(term: string): string {
  const labels = SEARCH_TERM_LABELS as Readonly<Record<string, string>>
  return Object.hasOwn(labels, term) ? labels[term] : term
}

export interface ExpandedSearchToken {
  /** Lowercased query token as typed. */
  term: string
  /** Text patterns the token matches: the token itself plus any word synonym. */
  patterns: readonly string[]
  /** Category slug when this token names a category directly. */
  directCategorySlug: string | null
}

/** Trim, lowercase, and collapse internal whitespace for lexicon lookups. */
export function normalizeSearchTerm(term: string): string {
  return term.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** The category slug when the full trimmed query is a fallback-only term. */
export function fallbackCategoryForQuery(q: string | undefined): string | null {
  const normalized = normalizeSearchTerm(q ?? '')
  if (normalized.length === 0) return null
  const fallbackOnly = SEARCH_CATEGORY_TERMS.fallbackOnly as Readonly<Record<string, string>>
  // hasOwn: a query such as `constructor` or `__proto__` must not read an
  // Object.prototype member as a category slug.
  return Object.hasOwn(fallbackOnly, normalized) ? fallbackOnly[normalized] : null
}

/** Every lexicon term, normalized and de-duplicated, in a stable order. */
export function lexiconSearchTerms(): string[] {
  const terms: string[] = []
  const seen = new Set<string>()
  for (const rawTerm of [
    ...Object.keys(SEARCH_WORD_SYNONYMS),
    ...Object.keys(SEARCH_CATEGORY_TERMS.direct),
    ...Object.keys(SEARCH_CATEGORY_TERMS.fallbackOnly),
  ]) {
    const term = normalizeSearchTerm(rawTerm)
    if (!seen.has(term)) {
      seen.add(term)
      terms.push(term)
    }
  }
  return terms
}

/**
 * Expand a query into its per-token text patterns and direct category match.
 * Tokens are AND-ed by the caller; patterns within a token are OR-ed.
 */
export function expandSearchTokens(q: string | undefined): ExpandedSearchToken[] {
  const normalized = normalizeSearchTerm(q ?? '')
  if (normalized.length === 0) return []
  const synonyms = SEARCH_WORD_SYNONYMS as Readonly<Record<string, string>>
  const directCategories = SEARCH_CATEGORY_TERMS.direct as Readonly<Record<string, string>>
  return normalized.split(' ').map((term) => {
    // hasOwn on every lookup: `constructor`, `__proto__`, `toString` and the
    // other Object.prototype names must resolve to no synonym and no category,
    // never to an inherited member.
    const synonym = Object.hasOwn(synonyms, term) ? synonyms[term] : undefined
    const directCategorySlug = Object.hasOwn(directCategories, term) ? directCategories[term] : null
    return {
      term,
      patterns: synonym === undefined ? [term] : [term, synonym],
      directCategorySlug,
    }
  })
}
