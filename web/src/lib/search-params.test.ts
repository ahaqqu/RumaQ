import { describe, expect, it } from 'vite-plus/test'
import {
  asOptionalSearchString,
  asOptionalStrictIsoDate,
  asOptionalUuid,
  isStrictIsoDate,
} from './search-params'

const UUID_V7 = '01930000-0000-7000-8000-000000000101'

describe('asOptionalUuid (#1098)', () => {
  it('keeps trimmed accepted UUIDs unchanged, including uppercase', () => {
    expect(asOptionalUuid(UUID_V7)).toBe(UUID_V7)
    expect(asOptionalUuid(`  ${UUID_V7}  `)).toBe(UUID_V7)
    expect(asOptionalUuid(UUID_V7.toUpperCase())).toBe(UUID_V7.toUpperCase())
    expect(asOptionalUuid('6ba7b810-9dad-11d1-80b4-00c04fd430c8')).toBe(
      '6ba7b810-9dad-11d1-80b4-00c04fd430c8'
    )
    expect(asOptionalUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(
      '550e8400-e29b-41d4-a716-446655440000'
    )
    expect(asOptionalUuid('00000000-0000-0000-0000-000000000000')).toBe(
      '00000000-0000-0000-0000-000000000000'
    )
    expect(asOptionalUuid('ffffffff-ffff-ffff-ffff-ffffffffffff')).toBe(
      'ffffffff-ffff-ffff-ffff-ffffffffffff'
    )
  })

  it('drops RFC-invalid UUID-shaped version/variant values', () => {
    expect(asOptionalUuid('11111111-1111-1111-1111-111111111111')).toBeUndefined()
    expect(asOptionalUuid('12345678-1234-1234-1234-123456789012')).toBeUndefined()
    expect(asOptionalUuid('00000000-0000-0000-0000-000000000001')).toBeUndefined()
    expect(asOptionalUuid('01930000-0000-0000-8000-000000000101')).toBeUndefined()
    expect(asOptionalUuid('01930000-0000-9000-8000-000000000101')).toBeUndefined()
    expect(asOptionalUuid('01930000-0000-7000-c000-000000000101')).toBeUndefined()
  })

  it('drops non-UUID strings, numbers, and empty values', () => {
    expect(asOptionalUuid('123')).toBeUndefined()
    expect(asOptionalUuid('abc')).toBeUndefined()
    expect(asOptionalUuid(123)).toBeUndefined()
    expect(asOptionalUuid('')).toBeUndefined()
    expect(asOptionalUuid('   ')).toBeUndefined()
    expect(asOptionalUuid(undefined)).toBeUndefined()
    expect(asOptionalUuid(null)).toBeUndefined()
    expect(asOptionalUuid('01930000-0000-7000-8000-00000000000')).toBeUndefined()
    expect(asOptionalUuid('01930000-0000-7000-8000-00000000000g')).toBeUndefined()
    expect(asOptionalUuid('01930000-0000-7000-8000-000000000101x')).toBeUndefined()
  })

  it('leaves asOptionalSearchString coercion unchanged', () => {
    expect(asOptionalSearchString(365)).toBe('365')
    expect(asOptionalSearchString(' 365 ')).toBe('365')
  })
})

describe('strict ISO calendar dates (#1247)', () => {
  it('accepts valid calendar dates including leap days', () => {
    expect(isStrictIsoDate('2024-02-29')).toBe(true)
    expect(isStrictIsoDate('2028-02-29')).toBe(true)
    expect(isStrictIsoDate('2026-12-26')).toBe(true)
    expect(isStrictIsoDate('0001-01-01')).toBe(true)
    expect(isStrictIsoDate('9999-12-31')).toBe(true)
  })

  it('rejects impossible dates and malformed shapes', () => {
    for (const value of [
      '2025-02-29',
      '2026-02-29',
      '2026-02-31',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
      '2026-01-00',
      '2026-01-32',
      '0000-01-01',
      '2026-1-01',
      '2026-01-1',
      '2026/01/01',
      '2026-01-01T00:00:00Z',
      '',
      'not-a-date',
    ]) {
      expect(isStrictIsoDate(value), value).toBe(false)
    }
  })

  it('normalises strings and numbers through asOptionalStrictIsoDate', () => {
    expect(asOptionalStrictIsoDate(' 2026-12-26 ')).toBe('2026-12-26')
    expect(asOptionalStrictIsoDate('"2026-12-26"')).toBeUndefined()
    expect(asOptionalStrictIsoDate(20261226)).toBeUndefined()
    expect(asOptionalStrictIsoDate(123)).toBeUndefined()
    expect(asOptionalStrictIsoDate('2026-02-31')).toBeUndefined()
    expect(asOptionalStrictIsoDate('')).toBeUndefined()
    expect(asOptionalStrictIsoDate('   ')).toBeUndefined()
    expect(asOptionalStrictIsoDate(undefined)).toBeUndefined()
    expect(asOptionalStrictIsoDate(null)).toBeUndefined()
  })
})
