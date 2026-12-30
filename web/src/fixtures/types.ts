export const FIXTURE_KEYS = [
  'empty',
  'one',
  'long',
  'missing-image',
  'tile-proof',
  'null-category',
  'no-reference',
  'member',
  'multi-buy',
  'quantity-cap',
  'pwp',
  'upcoming',
  'expired',
  'stale',
  'two-region',
  'paged',
  'partial-total',
  'offline',
  'error',
  'missing-cost',
] as const

export type FixtureKey = (typeof FIXTURE_KEYS)[number]

export type FixtureErrorSubMode = '500' | '429'
