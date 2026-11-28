export type Level = 'debug' | 'info' | 'warn' | 'error'

const levelRank: Record<Level, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
}

export interface Logger {
  debug(msg: string, fields?: Record<string, unknown>): void
  info(msg: string, fields?: Record<string, unknown>): void
  warn(msg: string, fields?: Record<string, unknown>): void
  error(msg: string, fields?: Record<string, unknown>): void
  child(fields: Record<string, unknown>): Logger
}

type Write = (line: string) => void

function serializeFields(fields: Record<string, unknown>): Record<string, unknown> {
  const serialized = { ...fields }
  for (const key of Object.keys(serialized)) {
    const value = serialized[key]
    if (value instanceof Error) {
      serialized[key] = { name: value.name, message: value.message, stack: value.stack }
    }
  }
  return serialized
}

function buildLogger(
  level: Level,
  service: string,
  write: Write,
  base: Record<string, unknown>
): Logger {
  const emit = (msgLevel: Level, msg: string, fields?: Record<string, unknown>): void => {
    if (levelRank[msgLevel] < levelRank[level]) {
      return
    }
    const line = JSON.stringify({
      level: msgLevel,
      time: new Date().toISOString(),
      service,
      msg,
      ...serializeFields({ ...base, ...fields }),
    })
    write(line)
  }
  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
    child: (fields) => buildLogger(level, service, write, { ...base, ...fields }),
  }
}

export function createLogger(options: { level?: Level; service: string; write?: Write }): Logger {
  return buildLogger(
    options.level ?? 'info',
    options.service,
    options.write ?? ((line) => console.log(line)),
    {}
  )
}

export const noopLogger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return noopLogger
  },
}
