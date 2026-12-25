import { expect, test } from 'bun:test'
import { describePg, pgDb } from '../../../test-support/pg'
import { makeSource, syntheticActor } from '../../../test-support/fixtures/registry'
import { newId } from '../../domain'
import { withTenant } from '../../platform/db'
import {
  certifySource,
  ConcurrentSourceChangeError,
  getStoreSource,
  getStoreSourceByCode,
  insertRetailer,
  insertStoreSource,
  listSources,
  listSourceStateEvents,
  setRunMode,
  setSourceVisibility,
  SourceNotCertifiedError,
  SourceRegistryNotFoundError,
} from './index'

describePg('the source registry', () => {
  test('the visibility kill switch writes source_state_events with the session actor and an audit row in one transaction', async () => {
    const db = pgDb()
    const { storeSourceId } = await makeSource(db)
    const actor = syntheticActor()
    await setSourceVisibility(db.app, {
      storeSourceId,
      to: 'hidden',
      expectedVersion: 1,
      actor,
    })
    const events = await db.app`
      select seq, changed_column, old_value, new_value, actor_user_id, actor_role
      from app.source_state_events
      where store_source_id = ${storeSourceId}::uuid`
    expect(events.length).toBe(1)
    const event = events[0] as {
      seq: number
      changed_column: string
      old_value: string
      new_value: string
      actor_user_id: string
      actor_role: string
    }
    expect(event.changed_column).toBe('public_visibility')
    expect(event.old_value).toBe('public')
    expect(event.new_value).toBe('hidden')
    expect(event.actor_user_id).toBe(actor.userId)
    expect(event.actor_role).toBe('admin')
    const audits = await db.app`
      select actor_user_id, actor_role, before, after
      from private.audit_events
      where action = 'source.visibility_changed' and subject_id = ${storeSourceId}::uuid`
    expect(audits.length).toBe(1)
    const audit = audits[0] as {
      actor_user_id: string
      actor_role: string
      before: { publicVisibility: string }
      after: { publicVisibility: string }
    }
    // The actor is filled by the trigger, never supplied by the writer.
    expect(audit.actor_user_id).toBe(actor.userId)
    expect(audit.actor_role).toBe('admin')
    expect(audit.before).toEqual({ publicVisibility: 'public' })
    expect(audit.after).toEqual({ publicVisibility: 'hidden' })
    const source = await getStoreSource(db.app, storeSourceId)
    expect(source?.version).toBe(2)
    // The committed pair — the trigger-written ledger row and the explicit
    // audit row — are the two halves of the same commit (the
    // all-or-nothing proof is publication's fault test).
    const listed = await listSourceStateEvents(db.app, storeSourceId)
    expect(listed.length).toBe(1)
  })

  test('a state change without an actor is refused (the trigger raises 42501)', async () => {
    const db = pgDb()
    const { storeSourceId } = await makeSource(db)
    const error = await db.app`
      update app.store_sources set public_visibility = 'hidden'
      where id = ${storeSourceId}::uuid`.catch((e) => e)
    expect((error as { code?: string }).code).toBe('42501')
    const events = await listSourceStateEvents(db.app, storeSourceId)
    expect(events.length).toBe(0)
  })

  test('an audit row without an actor is refused (the audit trigger raises 42501)', async () => {
    const db = pgDb()
    const error = await db.app`
      insert into private.audit_events (id, actor_kind, action, subject_type)
      values (${newId()}::uuid, 'user', 'probe.action', 'store_source')`.catch((e) => e)
    expect((error as { code?: string }).code).toBe('42501')
    // Inside a tenant session the trigger fills the actor over any
    // supplied value.
    const actor = syntheticActor('000000000002')
    const decoy = '00000000-0000-4000-8000-00000000dead'
    await db.app.begin(async (tx) =>
      withTenant(
        tx,
        actor,
        (tx2) =>
          tx2`
          insert into private.audit_events (id, actor_kind, action, subject_type, actor_user_id, actor_role)
          values (${newId()}::uuid, 'user', 'probe.action', 'store_source', ${decoy}::uuid, 'decoy')`
      )
    )
    const rows = await db.app`
      select actor_user_id, actor_role
      from private.audit_events
      where action = 'probe.action'`
    expect(rows.length).toBe(1)
    const row = rows[0] as { actor_user_id: string; actor_role: string }
    expect(row.actor_user_id).toBe(actor.userId)
    expect(row.actor_role).toBe('admin')
  })

  test('a visibility change with a stale expected version matches zero rows and is refused', async () => {
    const db = pgDb()
    const { storeSourceId } = await makeSource(db)
    const error = await setSourceVisibility(db.app, {
      storeSourceId,
      to: 'hidden',
      expectedVersion: 7,
      actor: syntheticActor(),
    }).catch((e) => e)
    expect(error).toBeInstanceOf(ConcurrentSourceChangeError)
    const events = await listSourceStateEvents(db.app, storeSourceId)
    expect(events.length).toBe(0)
    const audits = await db.app`
      select 1 from private.audit_events where subject_id = ${storeSourceId}::uuid`
    expect(audits.length).toBe(0)
  })

  test('a run_mode change returns next state/version and writes source_state_events + audit row', async () => {
    const db = pgDb()
    const actor = syntheticActor()
    // Certified: §5.1 refuses scheduled on any other certification state.
    const { storeSourceId } = await makeSource(db, { certificationState: 'certified' })
    const res = await setRunMode(db.app, {
      storeSourceId,
      to: 'scheduled',
      expectedVersion: 1,
      actor,
    })
    expect(res).toEqual({ runMode: 'scheduled', version: 2 })
    const events = await listSourceStateEvents(db.app, storeSourceId)
    expect(events.length).toBe(1)
    expect(events[0]?.changedColumn).toBe('run_mode')
    expect(events[0]?.oldValue).toBe('manual_only')
    expect(events[0]?.newValue).toBe('scheduled')
    const audits = await db.app`
      select action, actor_user_id, actor_role, before, after
      from private.audit_events
      where action = 'source.run_mode_changed' and subject_id = ${storeSourceId}::uuid`
    expect(audits.length).toBe(1)
    const audit = audits[0] as {
      action: string
      actor_user_id: string
      actor_role: string
      before: { runMode: string }
      after: { runMode: string }
    }
    expect(audit.actor_user_id).toBe(actor.userId)
    expect(audit.actor_role).toBe('admin')
    expect(audit.before).toEqual({ runMode: 'manual_only' })
    expect(audit.after).toEqual({ runMode: 'scheduled' })
  })

  test('certifySource appends store_certifications, sets certified state, audits, and unlocks scheduled', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000042')
    const storeCode = `cert-fixture-${newId()}`
    const { storeSourceId } = await makeSource(db, {
      storeCode,
      certificationState: 'uncertified',
    })

    // Missing source -> 404 domain error
    const missingErr = await certifySource(db.app, {
      storeSourceId: newId(),
      scope: 'missing-scope',
      expectedVersion: 1,
      actor,
    }).catch((e) => e)
    expect(missingErr).toBeInstanceOf(SourceRegistryNotFoundError)

    const missingRunModeErr = await setRunMode(db.app, {
      storeSourceId: newId(),
      to: 'manual_only',
      expectedVersion: 1,
      actor,
    }).catch((e) => e)
    expect(missingRunModeErr).toBeInstanceOf(SourceRegistryNotFoundError)

    // Stale version -> ConcurrentSourceChangeError, zero side effects
    const staleErr = await certifySource(db.app, {
      storeSourceId,
      scope: 'stale-scope',
      expectedVersion: 99,
      actor,
    }).catch((e) => e)
    expect(staleErr).toBeInstanceOf(ConcurrentSourceChangeError)
    const certsAfterStale = await db.app`
      select 1 from app.store_certifications where store_source_id = ${storeSourceId}::uuid`
    expect(certsAfterStale.length).toBe(0)

    // First certification
    const first = await certifySource(db.app, {
      storeSourceId,
      scope: 'gate-c4-initial',
      expectedVersion: 1,
      actor,
    })
    expect(first.certificationState).toBe('certified')
    expect(first.version).toBe(2)
    expect(first.certification.scope).toBe('gate-c4-initial')
    expect(first.certification.certifiedBy).toBe(actor.userId)

    // Second certification appends history and updates latest returned by listSources
    const second = await certifySource(db.app, {
      storeSourceId,
      scope: 'gate-c4-weekly',
      expectedVersion: 2,
      actor,
    })
    expect(second.version).toBe(3)
    const certs = await db.app`
      select scope from app.store_certifications where store_source_id = ${storeSourceId}::uuid order by created_at asc, id asc`
    expect(certs.map((r) => String((r as { scope: string }).scope))).toEqual([
      'gate-c4-initial',
      'gate-c4-weekly',
    ])

    const audits = await db.app`
      select action, actor_user_id, actor_role, before, after
      from private.audit_events
      where action = 'source.certified' and subject_id = ${storeSourceId}::uuid
      order by recorded_at asc, id asc`
    expect(audits.length).toBe(2)
    const lastAudit = audits[1] as {
      actor_user_id: string
      before: { certificationState: string }
      after: { certificationState: string; certificationId: string; scope: string }
    }
    expect(lastAudit.actor_user_id).toBe(actor.userId)
    expect(lastAudit.before).toEqual({ certificationState: 'certified' })
    expect(lastAudit.after).toEqual({
      certificationState: 'certified',
      certificationId: second.certification.id,
      scope: 'gate-c4-weekly',
    })

    const listed = await listSources(db.app)
    const entry = listed.find((s) => s.storeCode === storeCode)
    expect(entry).toBeDefined()
    expect(entry?.certificationState).toBe('certified')
    expect(entry?.version).toBe(3)
    expect(entry?.runnable).toBe(true)
    expect(entry?.latestCertification?.id).toBe(second.certification.id)
    expect(entry?.latestCertification?.scope).toBe('gate-c4-weekly')

    // Entering scheduled now succeeds, and pausing back to manual_only succeeds
    const scheduled = await setRunMode(db.app, {
      storeSourceId,
      to: 'scheduled',
      expectedVersion: 3,
      actor,
    })
    expect(scheduled).toEqual({ runMode: 'scheduled', version: 4 })
    const paused = await setRunMode(db.app, {
      storeSourceId,
      to: 'manual_only',
      expectedVersion: 4,
      actor,
    })
    expect(paused).toEqual({ runMode: 'manual_only', version: 5 })
  })

  test('setRunMode refuses scheduled unless the source is certified (§5.1, #814 W8)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000020')
    const uncertified = await makeSource(db, { certificationState: 'uncertified' })
    const error = await setRunMode(db.app, {
      storeSourceId: uncertified.storeSourceId,
      to: 'scheduled',
      expectedVersion: 1,
      actor,
    }).catch((e) => e)
    expect(error).toBeInstanceOf(SourceNotCertifiedError)
    expect((error as Error).message).toContain('uncertified')
    // The refusal is total: no state event, no mode change.
    expect(await listSourceStateEvents(db.app, uncertified.storeSourceId)).toHaveLength(0)
    expect((await getStoreSource(db.app, uncertified.storeSourceId))?.runMode).toBe('manual_only')
    // A lapsed certification is not certified either.
    const lapsed = await makeSource(db, { certificationState: 'recertification_required' })
    const lapsedError = await setRunMode(db.app, {
      storeSourceId: lapsed.storeSourceId,
      to: 'scheduled',
      expectedVersion: 1,
      actor,
    }).catch((e) => e)
    expect(lapsedError).toBeInstanceOf(SourceNotCertifiedError)
    expect((lapsedError as Error).message).toContain('recertification_required')
    // The kill switch stays open: leaving scheduled is never gated.
    const certified = await makeSource(db, { certificationState: 'certified' })
    await setRunMode(db.app, {
      storeSourceId: certified.storeSourceId,
      to: 'scheduled',
      expectedVersion: 1,
      actor,
    })
    await setRunMode(db.app, {
      storeSourceId: certified.storeSourceId,
      to: 'suspended',
      expectedVersion: 2,
      actor,
    })
    expect((await getStoreSource(db.app, certified.storeSourceId))?.runMode).toBe('suspended')
  })

  test('source_state_events and store_certifications deny mutation as rumaq_app (42501)', async () => {
    const db = pgDb()
    const { storeSourceId } = await makeSource(db)
    await db.app`
      insert into app.store_certifications (id, store_source_id, certified_by, scope)
      values (${newId()}::uuid, ${storeSourceId}::uuid, ${syntheticActor().userId}::uuid, 'fixture-scope')`
    const probes = [
      'update app.source_state_events set old_value = old_value',
      'delete from app.source_state_events',
      'update app.store_certifications set scope = scope',
      'delete from app.store_certifications',
    ] as const
    for (const probe of probes) {
      const error = await db.app.unsafe(probe).catch((e) => e)
      expect((error as { code?: string }).code).toBe('42501')
    }
  })

  test('getStoreSourceByCode resolves seeded Superindo, computes runnable, and returns null for unseeded stores', async () => {
    const db = pgDb()
    const superindo = await getStoreSourceByCode(db.app, 'superindo-jabodetabek-palembang')
    expect(superindo).not.toBeNull()
    expect(superindo?.id).toBe('01930000-0000-7000-8000-000000000201')
    expect(superindo?.retailerSlug).toBe('superindo')
    expect(superindo?.retailerName).toBe('Superindo')
    expect(superindo?.regionCode).toBe('jabodetabek-palembang')
    expect(superindo?.regionName).toBe('Jabodetabek-Palembang')
    expect(superindo?.pluginSlug).toBe('superindo')
    expect(superindo?.runMode).toBe('manual_only')
    expect(superindo?.publicVisibility).toBe('hidden')
    expect(superindo?.certificationState).toBe('uncertified')
    expect(superindo?.runnable).toBe(true)

    expect(await getStoreSourceByCode(db.app, 'hypermart-jabodetabek')).toBeNull()

    const disabledCode = `fixture-disabled-${newId()}`
    await makeSource(db, { storeCode: disabledCode, runMode: 'disabled' })
    expect((await getStoreSourceByCode(db.app, disabledCode))?.runnable).toBe(false)

    const suspendedCode = `fixture-suspended-${newId()}`
    await makeSource(db, { storeCode: suspendedCode, runMode: 'suspended' })
    expect((await getStoreSourceByCode(db.app, suspendedCode))?.runnable).toBe(false)

    const scheduledCode = `fixture-scheduled-${newId()}`
    await makeSource(db, {
      storeCode: scheduledCode,
      runMode: 'scheduled',
      certificationState: 'certified',
    })
    expect((await getStoreSourceByCode(db.app, scheduledCode))?.runnable).toBe(true)

    // National / regionless store source joins cleanly via LEFT JOIN.
    const retailerId = newId()
    const regionlessCode = `fixture-national-${newId()}`
    await insertRetailer(db.app, {
      id: retailerId,
      slug: `fixture-ret-${newId()}`,
      name: 'National Fixture',
    })
    await insertStoreSource(db.app, {
      id: newId(),
      retailerId,
      regionId: null,
      storeCode: regionlessCode,
      name: 'National Fixture Store',
      pluginSlug: 'fixture-national',
      runMode: 'manual_only',
      publicVisibility: 'hidden',
      certificationState: 'uncertified',
    })
    const regionless = await getStoreSourceByCode(db.app, regionlessCode)
    expect(regionless?.regionId).toBeNull()
    expect(regionless?.regionCode).toBeNull()
    expect(regionless?.regionName).toBeNull()
    expect(regionless?.runnable).toBe(true)
  })

  test('store_sources_store_code_uidx refuses duplicate store_code across different retailers (23505)', async () => {
    const db = pgDb()
    const duplicateError = await makeSource(db, {
      storeCode: 'superindo-jabodetabek-palembang',
    }).catch((e) => e)
    expect((duplicateError as { code?: string }).code).toBe('23505')
  })

  test('lockStoreSource serializes concurrent setRunMode calls under READ COMMITTED (no EvalPlanQual bypass or stale audit before)', async () => {
    const db = pgDb()
    const actor = syntheticActor('000000000099')

    // Case 1: Concurrent certification revocation blocks entering scheduled
    const revoking = await makeSource(db, {
      runMode: 'manual_only',
      certificationState: 'certified',
    })
    let releaseRevoke!: () => void
    const revokeHeld = new Promise<void>((resolve) => {
      releaseRevoke = resolve
    })
    let notifyRevokeLocked!: () => void
    const revokeLocked = new Promise<void>((resolve) => {
      notifyRevokeLocked = resolve
    })

    const txRevoke = db.app.begin(async (tx) => {
      await tx`
        update app.store_sources
        set certification_state = 'recertification_required'
        where id = ${revoking.storeSourceId}::uuid`
      notifyRevokeLocked()
      await revokeHeld
    })
    await revokeLocked

    let settledBeforeCommit = false
    const schedPromise = setRunMode(db.app, {
      storeSourceId: revoking.storeSourceId,
      to: 'scheduled',
      expectedVersion: 2,
      actor,
    })
      .catch((e) => e)
      .finally(() => {
        settledBeforeCommit = true
      })

    // Give Postgres time to hit the FOR UPDATE wait; it must NOT settle while txRevoke holds the row lock.
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(settledBeforeCommit).toBe(false)

    releaseRevoke()
    await txRevoke
    const schedErr = await schedPromise
    expect(schedErr).toBeInstanceOf(SourceNotCertifiedError)
    const revokingAfter = await getStoreSource(db.app, revoking.storeSourceId)
    expect(revokingAfter?.runMode).toBe('manual_only')
    expect(revokingAfter?.version).toBe(2)
    expect(await listSourceStateEvents(db.app, revoking.storeSourceId)).toHaveLength(0)

    // Case 2: Concurrent run_mode update (v1->v2 manual_only->suspended) then expectedVersion=2
    // sees the committed before-state ('suspended') and returns DB-committed version (3).
    const racing = await makeSource(db, {
      runMode: 'manual_only',
      certificationState: 'certified',
    })
    let releaseSuspend!: () => void
    const suspendHeld = new Promise<void>((resolve) => {
      releaseSuspend = resolve
    })
    let notifySuspendLocked!: () => void
    const suspendLocked = new Promise<void>((resolve) => {
      notifySuspendLocked = resolve
    })

    const txSuspend = db.app.begin(async (tx) =>
      withTenant(tx, actor, async (tx2) => {
        await tx2`
          update app.store_sources
          set run_mode = 'suspended'::app.source_mode
          where id = ${racing.storeSourceId}::uuid`
        notifySuspendLocked()
        await suspendHeld
      })
    )
    await suspendLocked

    const pausePromise = setRunMode(db.app, {
      storeSourceId: racing.storeSourceId,
      to: 'manual_only',
      expectedVersion: 2,
      actor,
    })
    await new Promise((resolve) => setTimeout(resolve, 60))
    releaseSuspend()
    await txSuspend

    const pauseResult = await pausePromise
    expect(pauseResult).toEqual({ runMode: 'manual_only', version: 3 })

    const events = await listSourceStateEvents(db.app, racing.storeSourceId)
    expect(events.map((e) => ({ seq: e.seq, oldValue: e.oldValue, newValue: e.newValue }))).toEqual(
      [
        { seq: 1, oldValue: 'manual_only', newValue: 'suspended' },
        { seq: 2, oldValue: 'suspended', newValue: 'manual_only' },
      ]
    )
    const audits = await db.app`
      select before, after
      from private.audit_events
      where action = 'source.run_mode_changed' and subject_id = ${racing.storeSourceId}::uuid`
    expect(audits.length).toBe(1)
    const audit = audits[0] as { before: { runMode: string }; after: { runMode: string } }
    expect(audit.before).toEqual({ runMode: 'suspended' })
    expect(audit.after).toEqual({ runMode: 'manual_only' })
  })
})
