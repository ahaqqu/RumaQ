import { describe, expect, test } from 'bun:test'
import { createLogger, noopLogger } from './index'

describe('createLogger', () => {
  test('one call writes one JSON line with the fixed keys plus the fields', () => {
    const lines: string[] = []
    const log = createLogger({ service: 'rumaq-test', write: (line) => lines.push(line) })
    log.info('hello', { requestId: 'r-1' })
    expect(lines).toHaveLength(1)
    const parsed = JSON.parse(lines[0]) as Record<string, unknown>
    expect(Object.keys(parsed)).toEqual(['level', 'time', 'service', 'msg', 'requestId'])
    expect(parsed.level).toBe('info')
    expect(parsed.service).toBe('rumaq-test')
    expect(parsed.msg).toBe('hello')
    expect(parsed.requestId).toBe('r-1')
    expect(typeof parsed.time).toBe('string')
    expect(Number.isNaN(Date.parse(parsed.time as string))).toBe(false)
  })

  test('debug is not written at level info and is at level debug', () => {
    const infoLines: string[] = []
    const infoLog = createLogger({
      service: 'svc',
      level: 'info',
      write: (line) => infoLines.push(line),
    })
    infoLog.debug('quiet')
    infoLog.info('loud')
    expect(infoLines).toHaveLength(1)
    expect((JSON.parse(infoLines[0]) as Record<string, unknown>).msg).toBe('loud')

    const debugLines: string[] = []
    const debugLog = createLogger({
      service: 'svc',
      level: 'debug',
      write: (line) => debugLines.push(line),
    })
    debugLog.debug('chatty')
    expect(debugLines).toHaveLength(1)
    expect((JSON.parse(debugLines[0]) as Record<string, unknown>).level).toBe('debug')
  })

  test('a child field wins over the parent field and merges through every level', () => {
    const lines: string[] = []
    const log = createLogger({ service: 'svc', write: (line) => lines.push(line) })
    const child = log.child({ tenant: 't-1', scope: 'parent' })
    const grandchild = child.child({ scope: 'child' })
    child.info('from-child')
    grandchild.warn('from-grandchild')
    expect(lines).toHaveLength(2)
    expect((JSON.parse(lines[0]) as Record<string, unknown>).scope).toBe('parent')
    expect((JSON.parse(lines[0]) as Record<string, unknown>).tenant).toBe('t-1')
    expect((JSON.parse(lines[1]) as Record<string, unknown>).scope).toBe('child')
    expect((JSON.parse(lines[1]) as Record<string, unknown>).tenant).toBe('t-1')
  })

  test('an Error field is written as name, message and stack', () => {
    const lines: string[] = []
    const log = createLogger({ service: 'svc', write: (line) => lines.push(line) })
    const failure = new Error('boom')
    log.error('request failed', { failure })
    const parsed = JSON.parse(lines[0]) as Record<string, unknown>
    expect(parsed.failure).toEqual({ name: 'Error', message: 'boom', stack: failure.stack })
  })

  test('noopLogger writes nothing and its child stays silent', () => {
    const lines: string[] = []
    const spied = createLogger({ service: 'svc', write: (line) => lines.push(line) })
    const original = console.log
    let consoleWrites = 0
    console.log = () => {
      consoleWrites += 1
    }
    try {
      spied.info('recorded')
      noopLogger.debug('silent')
      noopLogger.child({ tenant: 't-1' }).error('silent')
    } finally {
      console.log = original
    }
    expect(lines).toHaveLength(1)
    expect(consoleWrites).toBe(0)
    expect(noopLogger.child({ tenant: 't-1' })).toBe(noopLogger)
  })
})
