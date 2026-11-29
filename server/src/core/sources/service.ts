import { withTenant, type TenantActor } from '../../platform/db'
import { insertAuditEvent } from '../audit'
import {
  getStoreSource,
  updateStoreSourceRunMode,
  updateStoreSourceVisibility,
  type SourceRunMode,
  type SourcesSql,
  type SourceVisibility,
} from './repository'

export class ConcurrentSourceChangeError extends Error {
  readonly name = 'ConcurrentSourceChangeError'

  constructor(storeSourceId: string) {
    super(`store source ${storeSourceId} changed concurrently: the expected version did not match`)
  }
}

export interface SourceActor extends TenantActor {}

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
): Promise<void> {
  await sql.begin(async (tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const prior = await getStoreSource(tx2, input.storeSourceId)
      const ok = await updateStoreSourceVisibility(tx2, input)
      if (!ok) {
        throw new ConcurrentSourceChangeError(input.storeSourceId)
      }
      await insertAuditEvent(tx2, {
        action: 'source.visibility_changed',
        subjectType: 'store_source',
        subjectId: input.storeSourceId,
        before: { publicVisibility: prior?.publicVisibility ?? null },
        after: { publicVisibility: input.to },
        requestId: input.actor.requestId,
      })
    })
  )
}

// The run-mode change writes its source_state_events row (the trigger) and
// no audit row — there is no generic audit bus (plan Decided reading 8).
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
      const ok = await updateStoreSourceRunMode(tx2, input)
      if (!ok) {
        throw new ConcurrentSourceChangeError(input.storeSourceId)
      }
    })
  )
}
