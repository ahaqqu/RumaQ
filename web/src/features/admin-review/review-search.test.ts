import { describe, expect, it } from 'vite-plus/test'
import { validateAdminReviewSearch } from './review-search'

const UUID_V7 = '01930000-0000-7000-8000-000000008001'

describe('validateAdminReviewSearch (#1248)', () => {
  it('keeps valid UUID revisionIds unchanged, including trimmed and uppercase values', () => {
    expect(validateAdminReviewSearch({ revisionId: UUID_V7 })).toEqual({ revisionId: UUID_V7 })
    expect(validateAdminReviewSearch({ revisionId: `  ${UUID_V7}  ` })).toEqual({
      revisionId: UUID_V7,
    })
    expect(validateAdminReviewSearch({ revisionId: UUID_V7.toUpperCase() })).toEqual({
      revisionId: UUID_V7.toUpperCase(),
    })
    expect(
      validateAdminReviewSearch({ revisionId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8' })
    ).toEqual({ revisionId: '6ba7b810-9dad-11d1-80b4-00c04fd430c8' })
    expect(
      validateAdminReviewSearch({ revisionId: '00000000-0000-0000-0000-000000000000' })
    ).toEqual({ revisionId: '00000000-0000-0000-0000-000000000000' })
    expect(
      validateAdminReviewSearch({ revisionId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' })
    ).toEqual({ revisionId: 'ffffffff-ffff-ffff-ffff-ffffffffffff' })
  })

  it('returns revisionId undefined for absent, empty, malformed, numeric, and RFC-invalid values', () => {
    for (const raw of [
      {},
      { revisionId: undefined },
      { revisionId: null },
      { revisionId: '' },
      { revisionId: '   ' },
      { revisionId: 'not-a-uuid' },
      { revisionId: 123 },
      { revisionId: '01930000-0000-7000-8000-00000000800' },
      { revisionId: '01930000-0000-7000-8000-000000008001x' },
      { revisionId: '11111111-1111-1111-1111-111111111111' },
      { revisionId: '01930000-0000-0000-8000-000000000101' },
      { revisionId: '01930000-0000-7000-c000-000000000101' },
    ]) {
      const result = validateAdminReviewSearch(raw as Record<string, unknown>)
      expect(result).toEqual({ revisionId: undefined })
      expect(result).toHaveProperty('revisionId')
    }
  })

  it('does not copy ambient keys into the validated object', () => {
    expect(validateAdminReviewSearch({ revisionId: UUID_V7, lang: 'en', extra: 'keep' })).toEqual({
      revisionId: UUID_V7,
    })
  })
})
