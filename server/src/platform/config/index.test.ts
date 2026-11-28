import { describe, expect, test } from 'bun:test'
import * as v from 'valibot'
import { EnvError, parseEnv, readUnitEnv } from './index'

describe('readUnitEnv', () => {
  test('keeps only the RUMAQ_-prefixed string values', () => {
    expect(readUnitEnv({ PATH: '/bin', RUMAQ_PORT: '8095', RUMAQ_EMPTY: undefined })).toEqual({
      RUMAQ_PORT: '8095',
    })
  })
})

describe('parseEnv', () => {
  const schema = v.object({
    RUMAQ_LEVEL: v.optional(v.picklist(['debug', 'info', 'warn', 'error']), 'info'),
    RUMAQ_PORT: v.string(),
  })

  test('a valid env parses with the defaults filled in', () => {
    expect(parseEnv(schema, { RUMAQ_PORT: '8095' })).toEqual({
      RUMAQ_LEVEL: 'info',
      RUMAQ_PORT: '8095',
    })
  })

  test('a missing required key is named', () => {
    try {
      parseEnv(schema, {})
      expect.unreachable()
    } catch (error) {
      const envError = error as EnvError
      expect(envError.name).toBe('EnvError')
      expect(envError.message).toContain('RUMAQ_PORT')
    }
  })

  test('an unexpected RUMAQ_* key is named with not allowed for this unit', () => {
    const strictSchema = v.strictObject({ RUMAQ_PORT: v.string() })
    try {
      parseEnv(strictSchema, { RUMAQ_PORT: '8095', RUMAQ_EXTRA: 'x' })
      expect.unreachable()
    } catch (error) {
      expect((error as EnvError).message).toContain('RUMAQ_EXTRA: not allowed for this unit')
    }
  })

  test('two problems produce two lines in one message', () => {
    try {
      parseEnv(schema, { RUMAQ_LEVEL: 'loud' })
      expect.unreachable()
    } catch (error) {
      const envError = error as EnvError
      expect(envError.name).toBe('EnvError')
      expect(envError.problems).toHaveLength(2)
      expect(envError.message.split('\n')).toHaveLength(2)
    }
  })
})
