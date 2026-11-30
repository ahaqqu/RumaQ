import { expect, test } from 'bun:test'
import postgres from 'postgres'
import { describePg, pgDb } from '../../../test-support/pg'
import { newId } from '../../domain'
import {
  appendOutboxEvent,
  claimOutboxBatch,
  completeOutboxDelivery,
  deadLetterPoisonedEvents,
  LostLeaseError,
} from './index'
import type { IngestSqlOrTx } from './index'

// One event per call, born due (available_at = now): the claim's due
// predicate picks it up on the next statement.
async function seedEvent(
  sql: IngestSqlOrTx,
  ref: string,
  availableAt = new Date()
): Promise<string> {
  const id = newId()
  await appendOutboxEvent(sql, {
    id,
    eventType: 'probe.' + ref,
    payload: { ref, order: ref },
    availableAt,
  })
  return id
}

describePg('the outbox claim, lease and fence', () => {
  test('the claim takes due rows under SKIP LOCKED: a row held by another worker is not returned, each claim bumps attempts and mints its token', async () => {
    const db = pgDb()
    const other = postgres(db.urls.app, {
      max: 2,
      connect_timeout: 5,
      idle_timeout: 5,
      onnotice() {},
    })
    const oldest = await seedEvent(db.app, 'oldest')
    const middle = await seedEvent(db.app, 'middle')
    const newest = await seedEvent(db.app, 'newest')
    let releaseOther!: () => void
    let releaseOtherNow = false
    const hold = new Promise<void>((resolve) => {
      releaseOther = () => {
        releaseOtherNow = true
        resolve()
      }
    })
    let claimedSignal!: () => void
    const claimed = new Promise<void>((resolve) => {
      claimedSignal = resolve
    })
    try {
      // The other worker claims the oldest event inside an OPEN transaction:
      // its row lock plus its live lease must both exclude it from our claim.
      const otherToken = newId()
      const otherClaim = other.begin(async (tx) => {
        const claimedRows = await claimOutboxBatch(tx, {
          leaseToken: otherToken,
          leaseSeconds: 30,
          limit: 1, // exactly the oldest event (order by available_at)
          maxAttempts: 5,
        })
        expect(claimedRows.map((event) => event.eventId)).toEqual([oldest])
        expect(claimedRows[0].attemptNo).toBe(1)
        expect(claimedRows[0].leaseToken).toBe(otherToken)
        claimedSignal()
        await hold
        return claimedRows
      })
      await claimed

      const ourToken = newId()
      const ours = await claimOutboxBatch(db.app, {
        leaseToken: ourToken,
        leaseSeconds: 30,
        limit: 2,
        maxAttempts: 5,
      })
      expect(ours.map((event) => event.eventId).sort()).toEqual([middle, newest].sort())
      for (const event of ours) {
        expect(event.attemptNo).toBe(1)
        expect(event.leaseToken).toBe(ourToken)
        const ref = event.eventId === middle ? 'middle' : 'newest'
        expect(event.eventType).toBe('probe.' + ref)
        expect(event.payload).toEqual({ ref, order: ref })
      }

      releaseOther()
      await otherClaim
    } finally {
      if (!releaseOtherNow) {
        releaseOther()
      }
      await other.end({ timeout: 5 })
    }

    // The other worker's claim committed on release: the oldest row now
    // carries its lease and bumped attempts, untouched by our claim.
    const untouched =
      await db.app`select attempts, lease_token from app.outbox_events where id = ${oldest}::uuid`
    expect(Number(untouched[0].attempts)).toBe(1)
    expect(untouched[0].lease_token).not.toBeNull()
  })

  test('the partial index outbox_events_due_idx exists with the exact fresh-row predicate', async () => {
    const db = pgDb()
    const indexes =
      await db.migrator`select indexdef from pg_indexes where schemaname = 'app' and indexname = 'outbox_events_due_idx'`
    expect(indexes.length).toBe(1)
    const def = String(indexes[0].indexdef)
    expect(def).toContain('USING btree (available_at)')
    expect(def).toContain('WHERE ((delivered_at IS NULL) AND (lease_until IS NULL))')
  })

  test('the fence: a completion under a stale lease token loses the race and rolls the delivery row back', async () => {
    const db = pgDb()
    const eventId = await seedEvent(db.app, 'fence')
    const firstToken = newId()
    await claimOutboxBatch(db.app, {
      leaseToken: firstToken,
      leaseSeconds: 30,
      limit: 10,
      maxAttempts: 5,
    })
    // Expire the first lease, then re-claim: the fence token is now stale.
    await db.migrator`
      update app.outbox_events set lease_until = now() - interval '1 second'
      where id = ${eventId}::uuid`
    const secondToken = newId()
    await claimOutboxBatch(db.app, {
      leaseToken: secondToken,
      leaseSeconds: 30,
      limit: 10,
      maxAttempts: 5,
    })

    const stale = await completeOutboxDelivery(db.app, {
      eventId,
      attemptNo: 2, // the second claim's attempt; the stale token matches zero rows
      leaseToken: firstToken,
    }).catch((e) => e)
    expect(stale).toBeInstanceOf(LostLeaseError)
    expect(
      Number(
        (
          await db.app`select count(*) as n from app.outbox_deliveries where event_id = ${eventId}::uuid`
        )[0].n
      )
    ).toBe(0)
    const row =
      await db.app`select attempts, lease_token, delivered_at from app.outbox_events where id = ${eventId}::uuid`
    expect(Number(row[0].attempts)).toBe(2)
    expect(row[0].lease_token).not.toBeNull()
    expect(row[0].delivered_at).toBeNull()
  })

  test('completion: the right token records the delivery and clears the lease; the same attempt cannot record twice', async () => {
    const db = pgDb()
    const eventId = await seedEvent(db.app, 'complete')
    const token = newId()
    await claimOutboxBatch(db.app, {
      leaseToken: token,
      leaseSeconds: 30,
      limit: 10,
      maxAttempts: 5,
    })

    await completeOutboxDelivery(db.app, { eventId, attemptNo: 1, leaseToken: token })
    const row =
      await db.app`select delivered_at, lease_token, lease_until from app.outbox_events where id = ${eventId}::uuid`
    expect(row[0].delivered_at).not.toBeNull()
    expect(row[0].lease_token).toBeNull()
    expect(row[0].lease_until).toBeNull()
    const deliveries =
      await db.app`select attempt_no from app.outbox_deliveries where event_id = ${eventId}::uuid`
    expect(deliveries.map((d) => Number(d.attempt_no))).toEqual([1])

    const duplicate = await completeOutboxDelivery(db.app, {
      eventId,
      attemptNo: 1,
      leaseToken: token,
    }).catch((e) => e)
    expect((duplicate as { code?: string }).code).toBe('23505')
    expect(
      Number(
        (
          await db.app`select count(*) as n from app.outbox_deliveries where event_id = ${eventId}::uuid`
        )[0].n
      )
    ).toBe(1)
  })

  test('a poison event stops claiming at the attempts ceiling and the good event behind it delivers (#814 W2)', async () => {
    const db = pgDb()
    const maxAttempts = 2
    const poisonId = await seedEvent(db.app, 'poison')
    const goodId = await seedEvent(db.app, 'good')
    // Round 1: both due rows are claimed; the poison's delivery "fails"
    // (never completed — the sink threw), the good one completes. The
    // failed lease is expired by hand: the lease is the retry clock.
    const first = await claimOutboxBatch(db.app, {
      leaseToken: newId(),
      leaseSeconds: 30,
      limit: 10,
      maxAttempts,
    })
    expect(first.map((event) => event.eventId).sort()).toEqual([poisonId, goodId].sort())
    const good = first.find((event) => event.eventId === goodId)
    expect(good).toBeDefined()
    await completeOutboxDelivery(db.app, {
      eventId: goodId,
      attemptNo: good!.attemptNo,
      leaseToken: good!.leaseToken,
    })
    await db.migrator`
      update app.outbox_events set lease_until = now() - interval '1 second'
      where id = ${poisonId}::uuid`
    // Round 2: the poison is claimed once more — its ceiling attempt.
    const second = await claimOutboxBatch(db.app, {
      leaseToken: newId(),
      leaseSeconds: 30,
      limit: 10,
      maxAttempts,
    })
    expect(second.map((event) => event.eventId)).toEqual([poisonId])
    expect(second[0].attemptNo).toBe(maxAttempts)
    await db.migrator`
      update app.outbox_events set lease_until = now() - interval '1 second'
      where id = ${poisonId}::uuid`
    // The sweep dead-letters it and names it for the log.
    const dead = await deadLetterPoisonedEvents(db.app, { maxAttempts })
    expect(dead.map((event) => event.eventId)).toEqual([poisonId])
    expect(dead[0].attempts).toBe(maxAttempts)
    const row =
      await db.app`select attempts, dead_lettered_at, lease_token from app.outbox_events where id = ${poisonId}::uuid`
    expect(Number(row[0].attempts)).toBe(maxAttempts)
    expect(row[0].dead_lettered_at).not.toBeNull()
    expect(row[0].lease_token).toBeNull()
    // No starvation: the poison is never claimed again and the good event
    // is delivered.
    const after = await claimOutboxBatch(db.app, {
      leaseToken: newId(),
      leaseSeconds: 30,
      limit: 10,
      maxAttempts,
    })
    expect(after).toEqual([])
    const delivered =
      await db.app`select delivered_at from app.outbox_events where id = ${goodId}::uuid`
    expect(delivered[0].delivered_at).not.toBeNull()
  })

  test('the claim refuses a row at the attempts ceiling even before the sweep marks it', async () => {
    const db = pgDb()
    const eventId = await seedEvent(db.app, 'at-cap')
    await db.migrator`update app.outbox_events set attempts = 3 where id = ${eventId}::uuid`
    const claimed = await claimOutboxBatch(db.app, {
      leaseToken: newId(),
      leaseSeconds: 30,
      limit: 10,
      maxAttempts: 3,
    })
    expect(claimed).toEqual([])
    // The sweep is the only writer of the terminal state.
    const dead = await deadLetterPoisonedEvents(db.app, { maxAttempts: 3 })
    expect(dead.map((event) => event.eventId)).toEqual([eventId])
  })

  test('a dead-lettered event is never claimed again, even below the ceiling', async () => {
    const db = pgDb()
    const eventId = await seedEvent(db.app, 'dead-below-ceiling')
    await db.migrator`update app.outbox_events set dead_lettered_at = now() where id = ${eventId}::uuid`
    const claimed = await claimOutboxBatch(db.app, {
      leaseToken: newId(),
      leaseSeconds: 30,
      limit: 10,
      maxAttempts: 5,
    })
    expect(claimed).toEqual([])
  })

  test('the sweep leaves a row out on a live lease alone; the expired lease re-enters its reach', async () => {
    const db = pgDb()
    const eventId = await seedEvent(db.app, 'leased-poison')
    const token = newId()
    const claimed = await claimOutboxBatch(db.app, {
      leaseToken: token,
      leaseSeconds: 30,
      limit: 10,
      maxAttempts: 2,
    })
    expect(claimed.map((event) => event.eventId)).toEqual([eventId])
    // The row is now at the ceiling but out on a live lease: the in-flight
    // attempt may still complete, so the sweep passes it over.
    await db.migrator`update app.outbox_events set attempts = 2 where id = ${eventId}::uuid`
    let dead = await deadLetterPoisonedEvents(db.app, { maxAttempts: 2 })
    expect(dead).toEqual([])
    const row =
      await db.app`select dead_lettered_at, lease_token from app.outbox_events where id = ${eventId}::uuid`
    expect(row[0].dead_lettered_at).toBeNull()
    expect(row[0].lease_token).not.toBeNull()
    // The lease expires: the next sweep marks it terminal and clears the
    // lease pair.
    await db.migrator`
      update app.outbox_events set lease_until = now() - interval '1 second'
      where id = ${eventId}::uuid`
    dead = await deadLetterPoisonedEvents(db.app, { maxAttempts: 2 })
    expect(dead.map((event) => event.eventId)).toEqual([eventId])
    const swept =
      await db.app`select dead_lettered_at, lease_token, lease_until from app.outbox_events where id = ${eventId}::uuid`
    expect(swept[0].dead_lettered_at).not.toBeNull()
    expect(swept[0].lease_token).toBeNull()
    expect(swept[0].lease_until).toBeNull()
  })

  test('the terminal constraint: a delivered event refuses dead_lettered_at (23514)', async () => {
    const db = pgDb()
    const eventId = await seedEvent(db.app, 'delivered-terminal')
    const token = newId()
    await claimOutboxBatch(db.app, {
      leaseToken: token,
      leaseSeconds: 30,
      limit: 10,
      maxAttempts: 5,
    })
    await completeOutboxDelivery(db.app, { eventId, attemptNo: 1, leaseToken: token })
    const error = await db.app`
      update app.outbox_events set dead_lettered_at = now() where id = ${eventId}::uuid`.catch(
      (e) => e
    )
    expect((error as { code?: string }).code).toBe('23514')
    expect((error as Error).message).toContain('outbox_events_terminal')
  })
})
