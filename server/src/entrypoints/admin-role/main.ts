import { parseArgs } from 'node:util'
import * as v from 'valibot'
import {
  InvalidRoleOperationError,
  grantAdminRole,
  listAccountsForRoleAdmin,
  revokeAdminRole,
  type AccountRoleSummary,
  type GrantAdminRoleResult,
  type RevokeAdminRoleResult,
  type RoleAccountSelector,
} from '../../core/accounts'
import { EnvError, parseEnv, readUnitEnv } from '../../platform/config'
import { closeDatabase, createDatabase } from '../../platform/db'

export const adminRoleEnv = v.strictObject({
  RUMAQ_MIGRATOR_DATABASE_URL: v.pipe(v.string(), v.url()),
})

const COMMANDS = ['list', 'grant', 'revoke'] as const
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL_REFUSAL =
  "email is display-only and never a lookup key — run 'admin-role list' first and select by --user-id or --issuer + --subject"

export type ParsedAdminRoleCommand =
  | {
      readonly command: 'list'
      readonly issuer?: string
      readonly role?: 'admin'
    }
  | {
      readonly command: 'grant'
      readonly selector: RoleAccountSelector
      readonly reason: string
    }
  | {
      readonly command: 'revoke'
      readonly selector: RoleAccountSelector
      readonly reason: string
      readonly allowLastAdmin: boolean
      readonly revokeSessions: boolean
    }

export type AdminRoleOutput =
  | { readonly command: 'list'; readonly accounts: readonly AccountRoleSummary[] }
  | ({ readonly command: 'grant' } & GrantAdminRoleResult)
  | ({ readonly command: 'revoke' } & RevokeAdminRoleResult)

export function sanitizeErrorText(text: string): string {
  return text
    .replace(/postgres(?:ql)?:\/\/[^\s"'`<>]+/gi, '[REDACTED_DATABASE_URL]')
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^:\s"'`<>/@]+:[^@\s"'`<>/@]+@/gi, '$1[REDACTED]@')
}

function parseSelector(values: {
  'user-id'?: string
  issuer?: string
  subject?: string
}): RoleAccountSelector {
  const userId = values['user-id']
  const issuer = values.issuer
  const subject = values.subject

  if (userId !== undefined && (issuer !== undefined || subject !== undefined)) {
    throw new InvalidRoleOperationError(
      'conflicting selector: pass either --user-id or --issuer with --subject, not both'
    )
  }
  if ((issuer !== undefined) !== (subject !== undefined)) {
    throw new InvalidRoleOperationError(
      'incomplete identity selector: --issuer and --subject must both be provided'
    )
  }
  if (userId !== undefined) {
    if (!UUID_RE.test(userId)) {
      throw new InvalidRoleOperationError(`invalid --user-id '${userId}' — expected a UUID`)
    }
    return { userId }
  }
  if (issuer !== undefined && subject !== undefined) {
    if (issuer.trim().length === 0 || subject.trim().length === 0) {
      throw new InvalidRoleOperationError('--issuer and --subject must both be non-empty')
    }
    return { issuer, subject }
  }
  throw new InvalidRoleOperationError(
    'missing target selector: pass --user-id <uuid> or --issuer <url> --subject <sub>'
  )
}

function requireReason(reason: string | undefined): string {
  if (reason === undefined || reason.trim().length === 0) {
    throw new InvalidRoleOperationError('--reason is required and must not be empty')
  }
  return reason.trim()
}

export function parseAdminRoleArgs(argv: readonly string[]): ParsedAdminRoleCommand {
  let parsed: ReturnType<
    typeof parseArgs<{
      args: string[]
      allowPositionals: true
      strict: true
      options: {
        issuer: { type: 'string' }
        subject: { type: 'string' }
        'user-id': { type: 'string' }
        role: { type: 'string' }
        reason: { type: 'string' }
        email: { type: 'string' }
        'allow-last-admin': { type: 'boolean'; default: false }
        'revoke-sessions': { type: 'boolean'; default: false }
      }
    }>
  >

  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        issuer: { type: 'string' },
        subject: { type: 'string' },
        'user-id': { type: 'string' },
        role: { type: 'string' },
        reason: { type: 'string' },
        email: { type: 'string' },
        'allow-last-admin': { type: 'boolean', default: false },
        'revoke-sessions': { type: 'boolean', default: false },
      },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('--email')) {
      throw new InvalidRoleOperationError(EMAIL_REFUSAL)
    }
    throw new InvalidRoleOperationError(message)
  }

  const { values, positionals } = parsed
  if (values.email !== undefined) {
    throw new InvalidRoleOperationError(EMAIL_REFUSAL)
  }
  if (positionals.length === 0) {
    throw new InvalidRoleOperationError(`missing command — expected one of ${COMMANDS.join(', ')}`)
  }
  if (positionals.length > 1) {
    throw new InvalidRoleOperationError(
      `unexpected positional arguments: ${positionals.slice(1).join(' ')}`
    )
  }

  const command = positionals[0]!
  if (!(COMMANDS as readonly string[]).includes(command)) {
    throw new InvalidRoleOperationError(
      `unknown command '${command}' — expected one of ${COMMANDS.join(', ')}`
    )
  }

  if (command === 'list') {
    if (
      values['user-id'] !== undefined ||
      values.subject !== undefined ||
      values.reason !== undefined ||
      values['allow-last-admin'] ||
      values['revoke-sessions']
    ) {
      throw new InvalidRoleOperationError('list accepts only --issuer and --role')
    }
    if (values.issuer !== undefined && values.issuer.trim().length === 0) {
      throw new InvalidRoleOperationError('--issuer must not be empty')
    }
    if (values.role !== undefined && values.role !== 'admin') {
      throw new InvalidRoleOperationError(
        `invalid --role '${values.role}' — only 'admin' is supported`
      )
    }
    return {
      command: 'list',
      issuer: values.issuer,
      role: values.role === 'admin' ? 'admin' : undefined,
    }
  }

  if (values.role !== undefined) {
    throw new InvalidRoleOperationError('--role is only valid with list')
  }

  const selector = parseSelector(values)
  const reason = requireReason(values.reason)

  if (command === 'grant') {
    if (values['allow-last-admin'] || values['revoke-sessions']) {
      throw new InvalidRoleOperationError(
        '--allow-last-admin and --revoke-sessions are only valid with revoke'
      )
    }
    return { command: 'grant', selector, reason }
  }

  return {
    command: 'revoke',
    selector,
    reason,
    allowLastAdmin: values['allow-last-admin'],
    revokeSessions: values['revoke-sessions'],
  }
}

export async function start(
  env: Record<string, string | undefined>,
  argv: readonly string[]
): Promise<AdminRoleOutput> {
  const command = parseAdminRoleArgs(argv)
  const parsedEnv = parseEnv(adminRoleEnv, env)
  const sql = createDatabase(parsedEnv.RUMAQ_MIGRATOR_DATABASE_URL, { max: 1 })
  try {
    switch (command.command) {
      case 'list': {
        const accounts = await listAccountsForRoleAdmin(sql, {
          issuer: command.issuer,
          role: command.role,
        })
        return { command: 'list', accounts }
      }
      case 'grant': {
        const result = await grantAdminRole(sql, {
          selector: command.selector,
          reason: command.reason,
        })
        return { command: 'grant', ...result }
      }
      case 'revoke': {
        const result = await revokeAdminRole(sql, {
          selector: command.selector,
          reason: command.reason,
          allowLastAdmin: command.allowLastAdmin,
          revokeSessions: command.revokeSessions,
        })
        return { command: 'revoke', ...result }
      }
    }
  } finally {
    await closeDatabase(sql)
  }
}

if (import.meta.main) {
  try {
    const result = await start(readUnitEnv(), process.argv.slice(2))
    console.log(JSON.stringify(result))
    process.exit(0)
  } catch (error) {
    const problems =
      error instanceof EnvError
        ? error.problems.map(sanitizeErrorText)
        : [sanitizeErrorText(error instanceof Error ? error.message : String(error))]
    console.log(
      JSON.stringify({
        level: 'error',
        time: new Date().toISOString(),
        service: 'admin-role',
        msg: 'admin-role failed',
        error: error instanceof Error ? error.name : 'Error',
        problems,
      })
    )
    process.exit(1)
  }
}
