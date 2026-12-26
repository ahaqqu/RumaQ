import { describe, expect, it } from 'vite-plus/test'
import { asOptionalSearchString, asOptionalUuid } from './search-params'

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
