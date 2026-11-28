import * as v from 'valibot'

export function readUnitEnv(
  source: Record<string, string | undefined> = Bun.env
): Record<string, string> {
  const unitEnv: Record<string, string> = {}
  for (const [key, value] of Object.entries(source)) {
    if (key.startsWith('RUMAQ_') && typeof value === 'string') {
      unitEnv[key] = value
    }
  }
  return unitEnv
}

export class EnvError extends Error {
  readonly name = 'EnvError'

  readonly problems: string[]

  constructor(problems: string[]) {
    super(problems.join('\n'))
    this.problems = problems
  }
}

function formatPath(path: v.BaseIssue<unknown>['path']): string {
  if (!path || path.length === 0) {
    return '(root)'
  }
  let formatted = ''
  for (const item of path) {
    if (typeof item.key === 'number') {
      formatted += `[${item.key}]`
    } else {
      formatted += formatted === '' ? String(item.key) : `.${String(item.key)}`
    }
  }
  return formatted
}

function formatIssue(issue: v.BaseIssue<unknown>): string {
  if (issue.type === 'strict_object') {
    return `${String(issue.path?.[0]?.key)}: not allowed for this unit`
  }
  return `${formatPath(issue.path)}: ${issue.message}`
}

export function parseEnv<T>(schema: v.GenericSchema<T>, env: unknown): T {
  const result = v.safeParser(schema)(env)
  if (result.success) {
    return result.output
  }
  throw new EnvError(result.issues.map((issue) => formatIssue(issue)))
}
