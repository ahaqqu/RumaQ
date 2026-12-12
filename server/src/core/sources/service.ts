import { withTenant, type TenantActor } from '../../platform/db'
import { insertAuditEvent } from '../audit'
import {
  findStoreSourceByCode,
  getStoreSource,
  updateStoreSourceRunMode,
  updateStoreSourceVisibility,
  type SourceRunMode,
  type SourcesSql,
  type SourcesSqlOrTx,
  type SourceVisibility,
  type StoreSourceRecord,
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

export function isSourceRunnable(runMode: SourceRunMode): boolean {
  return runMode === 'manual_only' || runMode === 'scheduled'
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
      const prior = await getStoreSource(tx2, input.storeSourceId)
      if (prior === null) {
        throw new SourceRegistryNotFoundError(input.storeSourceId)
      }
      const ok = await updateStoreSourceVisibility(tx2, input)
      if (!ok) {
        throw new ConcurrentSourceChangeError(input.storeSourceId)
      }
      nextVersion = prior.version + 1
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

// The run-mode change writes its source_state_events row (the trigger) and
// no audit row — there is no generic audit bus (plan Decided reading 8).
// The §5.1 certification gate: only a certified source may enter
// `scheduled` (the certification writer stays Phase 5 — until then no
// source can go scheduled, which is the honest default). A missing source
// skips the gate: the versioned update below fails it as a concurrent
// change, exactly as before.
export async function setRunMode(
  sql: SourcesSql,
  input: {
    storeSourceId: string
    to: SourceRunMode
    expectedVersion: number
    actor: SourceActor
  }
): Promise<void> {
  await sql.begin(async (tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      if (input.to === 'scheduled') {
        const prior = await getStoreSource(tx2, input.storeSourceId)
        if (prior !== null && prior.certificationState !== 'certified') {
          throw new SourceNotCertifiedError(input.storeSourceId, prior.certificationState)
        }
      }
      const ok = await updateStoreSourceRunMode(tx2, input)
      if (!ok) {
        throw new ConcurrentSourceChangeError(input.storeSourceId)
      }
    })
  )
}
