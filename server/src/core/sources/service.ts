import { newId } from '../../domain'
import { withTenant, type TenantActor } from '../../platform/db'
import { insertAuditEvent } from '../audit'
import {
  findStoreSourceByCode,
  insertStoreCertification,
  listStoreSources,
  lockStoreSource,
  updateStoreSourceCertificationState,
  updateStoreSourceRunMode,
  updateStoreSourceVisibility,
  type CertificationState,
  type SourceRunMode,
  type SourcesSql,
  type SourcesSqlOrTx,
  type SourceVisibility,
  type StoreCertificationRecord,
  type StoreSourceRecord,
  type StoreSourceWithCertificationRecord,
} from './repository'

export class SourceRegistryNotFoundError extends Error {
  readonly name = 'SourceRegistryNotFoundError'

  constructor(storeSourceId: string) {
    super(`store source ${storeSourceId} does not exist`)
  }
}

export class ConcurrentSourceChangeError extends Error {
  readonly name = 'ConcurrentSourceChangeError'

  constructor(storeSourceId: string) {
    super(`store source ${storeSourceId} changed concurrently: the expected version did not match`)
  }
}

// §5.1: scheduled collection runs "while certified" — entering scheduled is
// refused for any certification state other than certified. Switching away
// from scheduled (a kill switch) is never refused.
export class SourceNotCertifiedError extends Error {
  readonly name = 'SourceNotCertifiedError'

  constructor(storeSourceId: string, certificationState: string) {
    super(
      `store source ${storeSourceId} cannot go scheduled: certification is ${certificationState}, not certified`
    )
  }
}

export interface SourceActor extends TenantActor {}

export interface StoreSourceDetails extends StoreSourceRecord {
  runnable: boolean
}

export interface StoreSourceListItem extends StoreSourceWithCertificationRecord {
  runnable: boolean
}

export function isSourceRunnable(runMode: SourceRunMode): boolean {
  return runMode === 'manual_only' || runMode === 'scheduled'
}

export async function listSources(sql: SourcesSqlOrTx): Promise<StoreSourceListItem[]> {
  const sources = await listStoreSources(sql)
  return sources.map((source) => ({
    ...source,
    runnable: isSourceRunnable(source.runMode),
  }))
}

export async function getStoreSourceByCode(
  sql: SourcesSqlOrTx,
  storeCode: string
): Promise<StoreSourceDetails | null> {
  const source = await findStoreSourceByCode(sql, storeCode)
  if (source === null) {
    return null
  }
  return {
    ...source,
    runnable: isSourceRunnable(source.runMode),
  }
}

// Appends a signed certification record to app.store_certifications, projects
// certification_state = 'certified' on app.store_sources (optimistic lock via
// expectedVersion), and writes private.audit_events action 'source.certified'
// inside the same transaction.
export async function certifySource(
  sql: SourcesSql,
  input: {
    storeSourceId: string
    scope: string
    expectedVersion: number
    actor: SourceActor
  }
): Promise<{
  storeSourceId: string
  certificationState: CertificationState
  version: number
  certification: StoreCertificationRecord
}> {
  let nextVersion = 0
  let certification: StoreCertificationRecord | null = null
  await sql.begin(async (tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const prior = await lockStoreSource(tx2, input.storeSourceId)
      if (prior === null) {
        throw new SourceRegistryNotFoundError(input.storeSourceId)
      }
      if (prior.version !== input.expectedVersion) {
        throw new ConcurrentSourceChangeError(input.storeSourceId)
      }
      const committedVersion = await updateStoreSourceCertificationState(tx2, {
        storeSourceId: input.storeSourceId,
        to: 'certified',
        expectedVersion: input.expectedVersion,
      })
      if (committedVersion === null) {
        throw new ConcurrentSourceChangeError(input.storeSourceId)
      }
      nextVersion = committedVersion
      certification = await insertStoreCertification(tx2, {
        id: newId(),
        storeSourceId: input.storeSourceId,
        certifiedBy: input.actor.userId,
        scope: input.scope,
      })
      await insertAuditEvent(tx2, {
        action: 'source.certified',
        subjectType: 'store_source',
        subjectId: input.storeSourceId,
        before: { certificationState: prior.certificationState },
        after: {
          certificationState: 'certified',
          certificationId: certification.id,
          scope: certification.scope,
        },
        requestId: input.actor.requestId,
      })
    })
  )
  return {
    storeSourceId: input.storeSourceId,
    certificationState: 'certified',
    version: nextVersion,
    certification: certification!,
  }
}

// The audited visibility action cannot be forgotten (the state-events
// trigger writes the ledger row in this transaction) and cannot be
// unattributed (the trigger and the audit insert both raise without the
// session actor). One transaction: the state change, the ledger row and
// the audit row commit together or not at all. R8's one audit write path
// (plan Decided reading 8).
export async function setSourceVisibility(
  sql: SourcesSql,
  input: {
    storeSourceId: string
    to: SourceVisibility
    expectedVersion: number
    actor: SourceActor
  }
): Promise<{ publicVisibility: SourceVisibility; version: number }> {
  let nextVersion = 0
  await sql.begin(async (tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const prior = await lockStoreSource(tx2, input.storeSourceId)
      if (prior === null) {
        throw new SourceRegistryNotFoundError(input.storeSourceId)
      }
      if (prior.version !== input.expectedVersion) {
        throw new ConcurrentSourceChangeError(input.storeSourceId)
      }
      const committedVersion = await updateStoreSourceVisibility(tx2, input)
      if (committedVersion === null) {
        throw new ConcurrentSourceChangeError(input.storeSourceId)
      }
      nextVersion = committedVersion
      await insertAuditEvent(tx2, {
        action: 'source.visibility_changed',
        subjectType: 'store_source',
        subjectId: input.storeSourceId,
        before: { publicVisibility: prior.publicVisibility },
        after: { publicVisibility: input.to },
        requestId: input.actor.requestId,
      })
    })
  )
  return { publicVisibility: input.to, version: nextVersion }
}

// The run-mode change writes its source_state_events row (via trigger) and a
// matching private.audit_events row ('source.run_mode_changed') in the same
// transaction. The §5.1 certification gate: only a certified source may enter
// `scheduled`. Switching away from `scheduled` (a kill switch) is never gated.
export async function setRunMode(
  sql: SourcesSql,
  input: {
    storeSourceId: string
    to: SourceRunMode
    expectedVersion: number
    actor: SourceActor
  }
): Promise<{ runMode: SourceRunMode; version: number }> {
  let nextVersion = 0
  await sql.begin(async (tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const prior = await lockStoreSource(tx2, input.storeSourceId)
      if (prior === null) {
        throw new SourceRegistryNotFoundError(input.storeSourceId)
      }
      if (prior.version !== input.expectedVersion) {
        throw new ConcurrentSourceChangeError(input.storeSourceId)
      }
      if (input.to === 'scheduled' && prior.certificationState !== 'certified') {
        throw new SourceNotCertifiedError(input.storeSourceId, prior.certificationState)
      }
      const committedVersion = await updateStoreSourceRunMode(tx2, input)
      if (committedVersion === null) {
        throw new ConcurrentSourceChangeError(input.storeSourceId)
      }
      nextVersion = committedVersion
      await insertAuditEvent(tx2, {
        action: 'source.run_mode_changed',
        subjectType: 'store_source',
        subjectId: input.storeSourceId,
        before: { runMode: prior.runMode },
        after: { runMode: input.to },
        requestId: input.actor.requestId,
      })
    })
  )
  return { runMode: input.to, version: nextVersion }
}
