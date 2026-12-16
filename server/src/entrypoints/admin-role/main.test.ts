import { describe, expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import {
  InvalidRoleOperationError,
  LastAdminRevocationError,
  OPERATOR_SYSTEM_ACTOR_ID,
  UserNotFoundError,
  createSessionForIdentity,
  grantAdminRole,
  resolveSession,
  revokeAdminRole,
} from '../../core/accounts'
import { parseAdminRoleArgs, sanitizeErrorText, start } from './main'

describe('admin-role CLI argument and env parsing', () => {
  test('parses valid list, grant, and revoke commands', () => {
    expect(parseAdminRoleArgs(['list'])).toEqual({
      command: 'list',
      issuer: undefined,
      role: undefined,
    })
    expect(
      parseAdminRoleArgs(['list', '--issuer', 'https://auth.example.test', '--role', 'admin'])
    ).toEqual({
      command: 'list',
      issuer: 'https://auth.example.test',
      role: 'admin',
    })

    const uid = '01930000-0000-7000-8000-000000000001'
    expect(parseAdminRoleArgs(['grant', '--user-id', uid, '--reason', 'bootstrap admin'])).toEqual({
      command: 'grant',
      selector: { userId: uid },
      reason: 'bootstrap admin',
    })
    expect(
      parseAdminRoleArgs([
        'grant',
        '--issuer',
        'https://auth.example.test',
        '--subject',
        'sub-123',
        '--reason',
        '  promote operator  ',
      ])
    ).toEqual({
      command: 'grant',
      selector: { issuer: 'https://auth.example.test', subject: 'sub-123' },
      reason: 'promote operator',
    })

    expect(
      parseAdminRoleArgs([
        'revoke',
        '--user-id',
        uid,
        '--reason',
        'offboarding',
        '--allow-last-admin',
        '--revoke-sessions',
      ])
    ).toEqual({
      command: 'revoke',
      selector: { userId: uid },
      reason: 'offboarding',
      allowLastAdmin: true,
      revokeSessions: true,
    })
  })

  test('refuses --email and explains email is display-only', () => {
    expect(() =>
      parseAdminRoleArgs(['grant', '--email', 'owner@example.test', '--reason', 'test'])
    ).toThrow('email is display-only')
    expect(() => parseAdminRoleArgs(['list', '--email'])).toThrow('email is display-only')
  })

  test('fails closed on missing/unknown commands and extra positionals', () => {
    expect(() => parseAdminRoleArgs([])).toThrow('missing command')
    expect(() => parseAdminRoleArgs(['promote'])).toThrow("unknown command 'promote'")
    expect(() => parseAdminRoleArgs(['list', 'extra'])).toThrow('unexpected positional')
    expect(() => parseAdminRoleArgs(['list', '--bogus'])).toThrow(InvalidRoleOperationError)
  })

  test('fails closed on invalid UUID, conflicting selector, or partial issuer/subject', () => {
    expect(() =>
      parseAdminRoleArgs(['grant', '--user-id', 'not-a-uuid', '--reason', 'test'])
    ).toThrow('expected a UUID')
    expect(() =>
      parseAdminRoleArgs([
        'grant',
        '--user-id',
        '01930000-0000-7000-8000-000000000001',
        '--issuer',
        'https://auth.example.test',
        '--subject',
        'sub-1',
        '--reason',
        'test',
      ])
    ).toThrow('conflicting selector')
    expect(() =>
      parseAdminRoleArgs(['grant', '--issuer', 'https://auth.example.test', '--reason', 'test'])
    ).toThrow('incomplete identity selector')
    expect(() => parseAdminRoleArgs(['grant', '--subject', 'sub-1', '--reason', 'test'])).toThrow(
      'incomplete identity selector'
    )
    expect(() => parseAdminRoleArgs(['grant', '--reason', 'test'])).toThrow(
      'missing target selector'
    )
  })

  test('fails closed on missing or whitespace-only --reason and cross-command flags', () => {
    const uid = '01930000-0000-7000-8000-000000000001'
    expect(() => parseAdminRoleArgs(['grant', '--user-id', uid])).toThrow('--reason is required')
    expect(() => parseAdminRoleArgs(['grant', '--user-id', uid, '--reason', '   '])).toThrow(
      '--reason is required'
    )
    expect(() =>
      parseAdminRoleArgs(['grant', '--user-id', uid, '--reason', 'test', '--allow-last-admin'])
    ).toThrow('only valid with revoke')
    expect(() => parseAdminRoleArgs(['list', '--role', 'member'])).toThrow(
      "only 'admin' is supported"
    )
    expect(() => parseAdminRoleArgs(['list', '--user-id', uid])).toThrow(
      'list accepts only --issuer and --role'
    )
  })

  test('strict env rejects RUMAQ_DATABASE_URL and unknown RUMAQ_* keys', async () => {
    await expect(
      start(
        {
          RUMAQ_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/postgres',
          RUMAQ_MIGRATOR_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/postgres',
        },
        ['list']
      )
    ).rejects.toThrow('RUMAQ_DATABASE_URL')

    await expect(
      start(
        {
          RUMAQ_MIGRATOR_DATABASE_URL: 'postgres://u:p@127.0.0.1:1/postgres',
          RUMAQ_EXTRA_KEY: '1',
        },
        ['list']
      )
    ).rejects.toThrow('RUMAQ_EXTRA_KEY')

    await expect(start({}, ['list'])).rejects.toThrow('RUMAQ_MIGRATOR_DATABASE_URL')
  })

  test('sanitizeErrorText redacts database connection strings and credentials', () => {
    expect(
      sanitizeErrorText('connect failed for postgres://rumaq_migrator:s3cr3t@10.0.0.5:5432/rumaq')
    ).toBe('connect failed for [REDACTED_DATABASE_URL]')
    expect(sanitizeErrorText('postgresql://admin:pass@localhost/db failed')).toBe(
      '[REDACTED_DATABASE_URL] failed'
    )
    expect(sanitizeErrorText('https://user:token@example.com/path')).toBe(
      'https://[REDACTED]@example.com/path'
    )
  })
})

describePg('admin-role CLI against real PostgreSQL', () => {
  const db = () => pgDb()

  const STAGING_ISSUER = 'https://staging-auth.example.test'
  const PROD_ISSUER = 'https://prod-auth.example.test'

  test('list across multiple issuers, roles, and sessions; grant by user-id and issuer+subject with idempotency and audit', async () => {
    const d = db()
    const s1 = await createSessionForIdentity(
      d.app,
      { issuer: STAGING_ISSUER, subject: 'sub-staging-1', email: 'owner@example.test' },
      { createdIp: '127.0.0.1', userAgent: 'cli-test' }
    )
    const s2 = await createSessionForIdentity(
      d.app,
      { issuer: PROD_ISSUER, subject: 'sub-prod-1', email: 'owner@example.test' },
      { createdIp: '127.0.0.1', userAgent: 'cli-test' }
    )
    const s3 = await createSessionForIdentity(
      d.app,
      { issuer: PROD_ISSUER, subject: 'sub-prod-2', email: 'member@example.test' },
      { createdIp: '127.0.0.1', userAgent: 'cli-test' }
    )
    await createSessionForIdentity(
      d.app,
      { issuer: PROD_ISSUER, subject: 'sub-prod-2', email: 'member@example.test' },
      { createdIp: '127.0.0.1', userAgent: 'cli-test-2' }
    )

    const env = { RUMAQ_MIGRATOR_DATABASE_URL: d.urls.migrator }

    // Initial list returns all 3 distinct users with accurate session counts and empty roles.
    const allList = await start(env, ['list'])
    expect(allList.command).toBe('list')
    if (allList.command !== 'list') throw new Error('unexpected result')
    expect(allList.accounts.length).toBe(3)
    const prod2Row = allList.accounts.find((a) => a.userId === s3.userId)
    expect(prod2Row?.activeSessionCount).toBe(2)
    expect(prod2Row?.roles).toEqual([])

    // Filter by issuer.
    const stagingList = await start(env, ['list', '--issuer', STAGING_ISSUER])
    if (stagingList.command !== 'list') throw new Error('unexpected result')
    expect(stagingList.accounts.map((a) => a.userId)).toEqual([s1.userId])

    // Grant by --user-id.
    const grant1 = await start(env, [
      'grant',
      '--user-id',
      s1.userId,
      '--reason',
      'initial staging admin',
    ])
    expect(grant1).toEqual({
      command: 'grant',
      userId: s1.userId,
      email: 'owner@example.test',
      role: 'admin',
      changed: true,
      roles: ['admin'],
    })

    // Immediate resolveSession pickup.
    const resolved1 = await resolveSession(d.app, s1.token)
    expect(resolved1).toEqual({ userId: s1.userId, roles: ['admin'] })

    // Grant by --issuer + --subject.
    const grant2 = await start(env, [
      'grant',
      '--issuer',
      PROD_ISSUER,
      '--subject',
      'sub-prod-1',
      '--reason',
      'prod issuer migration',
    ])
    expect(grant2).toEqual({
      command: 'grant',
      userId: s2.userId,
      email: 'owner@example.test',
      role: 'admin',
      changed: true,
      roles: ['admin'],
    })
    expect(await resolveSession(d.app, s2.token)).toEqual({
      userId: s2.userId,
      roles: ['admin'],
    })

    // Filter list by --role admin.
    const adminsOnly = await start(env, ['list', '--role', 'admin'])
    if (adminsOnly.command !== 'list') throw new Error('unexpected result')
    expect(adminsOnly.accounts.map((a) => a.userId).sort()).toEqual([s1.userId, s2.userId].sort())

    // Idempotent repeat grant returns changed: false and writes zero duplicate audit rows.
    const repeat = await start(env, [
      'grant',
      '--user-id',
      s1.userId,
      '--reason',
      'repeat grant should be no-op',
    ])
    expect(repeat).toEqual({
      command: 'grant',
      userId: s1.userId,
      email: 'owner@example.test',
      role: 'admin',
      changed: false,
      roles: ['admin'],
    })

    const auditRows = await d.migrator`
      select actor_kind, actor_user_id, actor_role, action, subject_type, subject_id, before, after
      from private.audit_events
      where action = 'platform_role.granted'
      order by recorded_at asc, id asc`
    expect(auditRows.length).toBe(2)
    expect(String(auditRows[0].actor_kind)).toBe('system')
    expect(String(auditRows[0].actor_user_id)).toBe(OPERATOR_SYSTEM_ACTOR_ID)
    expect(String(auditRows[0].actor_role)).toBe('operator_cli')
    expect(String(auditRows[0].subject_type)).toBe('user')
    expect(String(auditRows[0].subject_id)).toBe(s1.userId)
    expect(auditRows[0].before).toEqual({ roles: [] })
    expect(auditRows[0].after).toEqual({
      roles: ['admin'],
      identities: [{ issuer: STAGING_ISSUER, subject: 'sub-staging-1' }],
      reason: 'initial staging admin',
    })
  })

  test('unknown user fails closed with UserNotFoundError and 0 audit rows', async () => {
    const d = db()
    const env = { RUMAQ_MIGRATOR_DATABASE_URL: d.urls.migrator }
    const beforeCountRows = await d.migrator`select count(*)::int as n from private.audit_events`
    const beforeCount = Number(beforeCountRows[0].n)

    await expect(
      start(env, [
        'grant',
        '--user-id',
        '01930000-0000-7000-8000-999999999999',
        '--reason',
        'missing user',
      ])
    ).rejects.toThrow(UserNotFoundError)

    await expect(
      start(env, [
        'revoke',
        '--issuer',
        PROD_ISSUER,
        '--subject',
        'nonexistent',
        '--reason',
        'missing user',
      ])
    ).rejects.toThrow(UserNotFoundError)

    const afterCountRows = await d.migrator`select count(*)::int as n from private.audit_events`
    expect(Number(afterCountRows[0].n)).toBe(beforeCount)
  })

  test('revoke drops admin role, enforces last-admin guard, revokes sessions when requested, and audits', async () => {
    const d = db()
    const env = { RUMAQ_MIGRATOR_DATABASE_URL: d.urls.migrator }

    // Current admins from test 1: s1 (staging) and s2 (prod).
    const accountsRes = await start(env, ['list', '--role', 'admin'])
    if (accountsRes.command !== 'list') throw new Error('unexpected')
    expect(accountsRes.accounts.length).toBe(2)
    const stagingAdmin = accountsRes.accounts.find((a) =>
      a.identities.some((i) => i.issuer === STAGING_ISSUER)
    )!
    const prodAdmin = accountsRes.accounts.find((a) =>
      a.identities.some((i) => i.issuer === PROD_ISSUER)
    )!

    // Create an extra session for prodAdmin so we can verify role drop without session revocation first.
    const prodSession = await createSessionForIdentity(
      d.app,
      { issuer: PROD_ISSUER, subject: 'sub-prod-1', email: 'owner@example.test' },
      { createdIp: '127.0.0.1', userAgent: 'revoke-check' }
    )
    expect((await resolveSession(d.app, prodSession.token))?.roles).toEqual(['admin'])

    // Multi-admin revoke WITH --revoke-sessions on stagingAdmin removes role + deletes all its sessions.
    const revokeStaging = await start(env, [
      'revoke',
      '--user-id',
      stagingAdmin.userId,
      '--reason',
      'retire staging admin identity',
      '--revoke-sessions',
    ])
    expect(revokeStaging).toEqual({
      command: 'revoke',
      userId: stagingAdmin.userId,
      email: 'owner@example.test',
      role: 'admin',
      changed: true,
      roles: [],
      sessionsRevoked: stagingAdmin.activeSessionCount,
    })
    expect(stagingAdmin.activeSessionCount).toBeGreaterThanOrEqual(1)

    // Staging admin now has 0 active sessions and 0 roles.
    const postStagingList = await start(env, ['list', '--issuer', STAGING_ISSUER])
    if (postStagingList.command !== 'list') throw new Error('unexpected')
    expect(postStagingList.accounts[0]?.roles).toEqual([])
    expect(postStagingList.accounts[0]?.activeSessionCount).toBe(0)

    // Last-admin revoke without --allow-last-admin fails closed.
    await expect(
      start(env, ['revoke', '--user-id', prodAdmin.userId, '--reason', 'accidental self-lockout'])
    ).rejects.toThrow(LastAdminRevocationError)

    // Session of prodAdmin still has admin role after refused revoke.
    expect(await resolveSession(d.app, prodSession.token)).toEqual({
      userId: prodAdmin.userId,
      roles: ['admin'],
    })

    // Last-admin revoke WITH --allow-last-admin (and without --revoke-sessions) succeeds
    // and drops admin role from resolveSession immediately.
    const revokeLast = await start(env, [
      'revoke',
      '--user-id',
      prodAdmin.userId,
      '--reason',
      'intentional zero-admin drill',
      '--allow-last-admin',
    ])
    expect(revokeLast).toEqual({
      command: 'revoke',
      userId: prodAdmin.userId,
      email: 'owner@example.test',
      role: 'admin',
      changed: true,
      roles: [],
      sessionsRevoked: 0,
    })
    expect(await resolveSession(d.app, prodSession.token)).toEqual({
      userId: prodAdmin.userId,
      roles: [],
    })

    const revokeAudits = await d.migrator`
      select actor_kind, actor_user_id, actor_role, subject_id, before, after
      from private.audit_events
      where action = 'platform_role.revoked'
      order by recorded_at asc, id asc`
    expect(revokeAudits.length).toBe(2)
    expect(revokeAudits[0].after).toEqual({
      roles: [],
      allowLastAdmin: false,
      sessionsRevoked: stagingAdmin.activeSessionCount,
      reason: 'retire staging admin identity',
    })
    expect(revokeAudits[1].after).toEqual({
      roles: [],
      allowLastAdmin: true,
      sessionsRevoked: 0,
      reason: 'intentional zero-admin drill',
    })
  })

  test('privilege invariant: calling grantAdminRole/revokeAdminRole with rumaq_app fails with SQLSTATE 42501', async () => {
    const d = db()
    const created = await createSessionForIdentity(
      d.app,
      { issuer: PROD_ISSUER, subject: 'priv-probe-sub', email: 'priv@example.test' },
      { createdIp: '127.0.0.1', userAgent: 'priv-probe' }
    )

    const grantErr = await grantAdminRole(d.app, {
      selector: { userId: created.userId },
      reason: 'app role must fail closed',
    }).catch((e) => e)
    expect((grantErr as { code?: string }).code).toBe('42501')

    const revokeErr = await revokeAdminRole(d.app, {
      selector: { userId: created.userId },
      reason: 'app role must fail closed',
      allowLastAdmin: true,
    }).catch((e) => e)
    expect((revokeErr as { code?: string }).code).toBe('42501')
  })

  test('concurrent revokes serialize on admin role locks so the last admin cannot be raced away', async () => {
    const d = db()
    const env = { RUMAQ_MIGRATOR_DATABASE_URL: d.urls.migrator }
    const a1 = await createSessionForIdentity(
      d.app,
      { issuer: PROD_ISSUER, subject: 'race-admin-1', email: 'race1@example.test' },
      { createdIp: '127.0.0.1', userAgent: 'race' }
    )
    const a2 = await createSessionForIdentity(
      d.app,
      { issuer: PROD_ISSUER, subject: 'race-admin-2', email: 'race2@example.test' },
      { createdIp: '127.0.0.1', userAgent: 'race' }
    )

    await start(env, ['grant', '--user-id', a1.userId, '--reason', 'race setup 1'])
    await start(env, ['grant', '--user-id', a2.userId, '--reason', 'race setup 2'])

    const [r1, r2] = await Promise.allSettled([
      revokeAdminRole(d.migrator, {
        selector: { userId: a1.userId },
        reason: 'concurrent revoke 1',
      }),
      revokeAdminRole(d.migrator, {
        selector: { userId: a2.userId },
        reason: 'concurrent revoke 2',
      }),
    ])

    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled')
    const rejected = [r1, r2].filter((r) => r.status === 'rejected')
    expect(fulfilled.length).toBe(1)
    expect(rejected.length).toBe(1)
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(LastAdminRevocationError)

    const remainingAdmins = await start(env, ['list', '--role', 'admin'])
    if (remainingAdmins.command !== 'list') throw new Error('unexpected')
    expect(remainingAdmins.accounts.length).toBe(1)
  })
})
