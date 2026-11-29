import {
  lockOfferVersion,
  findAcceptedVersion,
  updateOfferVersionState,
  type OffersSqlOrTx,
  type OffersTx,
} from './repository'

export class IllegalOfferTransitionError extends Error {
  readonly name = 'IllegalOfferTransitionError'
  readonly sqlstate = '23514'

  constructor(message: string) {
    super(message)
  }
}

export class AcceptanceIncompleteError extends Error {
  readonly name = 'AcceptanceIncompleteError'
  readonly sqlstate = '23514'

  constructor(message: string) {
    super(message)
  }
}

export class OfferVersionConflictError extends Error {
  readonly name = 'OfferVersionConflictError'

  constructor(offerVersionId: string, expectedVersion: number) {
    super(
      `offer version ${offerVersionId} moved concurrently: the expected version ${expectedVersion} did not match`
    )
  }
}

// draft → pending_review via the expected-version update; zero rows → a
// stale version, refused.
export async function submitOfferVersionForReview(
  sql: OffersSqlOrTx,
  input: { offerVersionId: string; expectedVersion: number }
): Promise<void> {
  const ok = await updateOfferVersionState(sql, {
    offerVersionId: input.offerVersionId,
    to: 'pending_review',
    expectedVersion: input.expectedVersion,
  })
  if (!ok) {
    throw new OfferVersionConflictError(input.offerVersionId, input.expectedVersion)
  }
}

// The §5.4-item-1 supersede transaction, exact order: lock the target (it
// must be pending_review), supersede the offer's previous accepted version
// if one exists and differs, then accept — the acceptance trigger
// validates the four prerequisites and the partial unique index makes a
// race with a concurrent accept a 23505. The caller's transaction (a
// review decision's effect, or a test) wraps both updates.
export async function acceptOfferVersion(
  tx: OffersTx,
  input: { offerVersionId: string; decidedBy: string }
): Promise<void> {
  const target = await lockOfferVersion(tx, input.offerVersionId)
  if (target === null) {
    throw new Error(`offer version ${input.offerVersionId} does not exist`)
  }
  if (target.state !== 'pending_review') {
    throw new IllegalOfferTransitionError(
      `offer version ${input.offerVersionId} is ${target.state}: only a pending_review version is accepted`
    )
  }
  const now = new Date()
  const previous = await findAcceptedVersion(tx, target.offerId)
  if (previous !== null && previous.id !== input.offerVersionId) {
    // The only exit of accepted; the update rides the row lock the accept
    // holds.
    await updateOfferVersionState(tx, {
      offerVersionId: previous.id,
      to: 'superseded',
      decidedAt: now,
    })
  }
  try {
    const ok = await updateOfferVersionState(tx, {
      offerVersionId: input.offerVersionId,
      to: 'accepted',
      decidedBy: input.decidedBy,
      decidedAt: now,
    })
    if (!ok) {
      throw new OfferVersionConflictError(input.offerVersionId, target.version)
    }
  } catch (error) {
    if (
      (error as { code?: string }).code === '23514' &&
      !(error instanceof IllegalOfferTransitionError)
    ) {
      throw new AcceptanceIncompleteError(
        error instanceof Error
          ? error.message
          : `offer version ${input.offerVersionId} is incomplete`
      )
    }
    throw error
  }
}

// pending_review → rejected with the named decider.
export async function rejectOfferVersion(
  sql: OffersSqlOrTx,
  input: { offerVersionId: string; decidedBy: string; decisionId?: string }
): Promise<void> {
  try {
    const ok = await updateOfferVersionState(sql, {
      offerVersionId: input.offerVersionId,
      to: 'rejected',
      decidedBy: input.decidedBy,
      decidedAt: new Date(),
    })
    if (!ok) {
      throw new Error(`offer version ${input.offerVersionId} does not exist`)
    }
  } catch (error) {
    if ((error as { code?: string }).code === '23514') {
      throw new IllegalOfferTransitionError(
        error instanceof Error
          ? error.message
          : `offer version ${input.offerVersionId} is not pending review`
      )
    }
    throw error
  }
}
