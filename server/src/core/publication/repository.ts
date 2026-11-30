import type { JSONValue, Sql, TransactionSql } from 'postgres'
import { canonicalJson, sha256Hex } from '../../platform/crypto'

// The publication tables' only SQL home (architecture rule R3).
// `PublicationSql` is a re-exported `Sql` type so the service needs no
// `postgres` import (only SQL homes may name it).
export type PublicationSql = Sql
export type PublicationTx = TransactionSql
export type PublicationSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export type PublicationAction = 'publish' | 'withdraw'

// The manifest is the approved list: an ordered array of items. The
// manifest_hash is the approval's integrity anchor —
// sha256Hex(canonicalJson(manifest)) — computed here at insert; the commit
// re-computes and re-asserts both.
export async function insertPublicationBatch(
  sql: PublicationSqlOrTx,
  { id, manifest }: { id: string; manifest: unknown }
): Promise<{ manifestHashHex: string }> {
  const manifestHashHex = sha256Hex(canonicalJson(manifest))
  await sql`
    insert into app.publication_batches (id, state, manifest, manifest_hash)
    values (
      ${id}::uuid,
      'draft'::app.publication_state,
      ${sql.json(manifest as JSONValue)}::jsonb,
      ${Buffer.from(manifestHashHex, 'hex')}::bytea
    )`
  return { manifestHashHex }
}

export interface LockedPublicationBatch {
  id: string
  state: string
  manifest: unknown
  manifestHashHex: string
  version: number
}

export async function lockPublicationBatch(
  tx: PublicationTx,
  batchId: string
): Promise<LockedPublicationBatch | null> {
  const rows = await tx`
    select id, state, manifest, encode(manifest_hash, 'hex') as manifest_hash_hex, version
    from app.publication_batches
    where id = ${batchId}::uuid
    for update`
  const row = rows[0] as
    | {
        id: string
        state: string
        manifest: unknown
        manifest_hash_hex: string
        version: number
      }
    | undefined
  if (row === undefined) {
    return null
  }
  return {
    id: row.id,
    state: row.state,
    manifest: row.manifest,
    manifestHashHex: row.manifest_hash_hex,
    version: Number(row.version),
  }
}

// One transaction, two updates, the machine followed exactly: draft →
// awaiting_approval (a second expected-version row in the where), then
// awaiting_approval → approved with the approver named. The state trigger
// validates each edge, the guard bumps the version twice. False on zero
// rows (the first update matched nothing: not a draft, or a stale
// version). The approval policy is Phase 5's; this is the state write the
// tests and Phase 5 compose.
export async function approvePublicationBatch(
  sql: PublicationSql,
  {
    batchId,
    approvedBy,
    expectedVersion,
  }: { batchId: string; approvedBy: string; expectedVersion: number }
): Promise<boolean> {
  return sql.begin(async (tx) => {
    const first = await tx`
      update app.publication_batches
      set state = 'awaiting_approval'::app.publication_state
      where id = ${batchId}::uuid and state = 'draft'::app.publication_state
        and version = ${expectedVersion}::int
      returning id`
    if (first.length !== 1) {
      return false
    }
    const second = await tx`
      update app.publication_batches
      set state = 'approved'::app.publication_state,
          approved_by = ${approvedBy}::uuid,
          approved_at = now()
      where id = ${batchId}::uuid and state = 'awaiting_approval'::app.publication_state
      returning id`
    return second.length === 1
  })
}

export async function setPublicationBatchState(
  tx: PublicationTx,
  { batchId, to }: { batchId: string; to: string }
): Promise<void> {
  await tx`
    update app.publication_batches
    set state = ${to}::app.publication_state
    where id = ${batchId}::uuid`
}

export async function markPublicationBatchPublished(
  tx: PublicationTx,
  { batchId, publishedAt }: { batchId: string; publishedAt: Date }
): Promise<void> {
  await tx`
    update app.publication_batches
    set state = 'published'::app.publication_state, published_at = ${publishedAt}
    where id = ${batchId}::uuid`
}

export async function insertPublicationItem(
  tx: PublicationTx,
  row: {
    batchId: string
    offerId: string
    offerVersionId: string | null
    action: PublicationAction
  }
): Promise<void> {
  await tx`
    insert into app.publication_items (batch_id, offer_id, offer_version_id, action)
    values (${row.batchId}::uuid, ${row.offerId}::uuid, ${row.offerVersionId}::uuid, ${row.action})`
}

export interface PublicationItemRow {
  offerId: string
  offerVersionId: string | null
  action: PublicationAction
}

export async function listPublicationItems(
  sql: PublicationSqlOrTx,
  batchId: string
): Promise<PublicationItemRow[]> {
  const rows = await sql`
    select offer_id, offer_version_id, action
    from app.publication_items
    where batch_id = ${batchId}::uuid`
  return rows.map((row) => {
    const r = row as {
      offer_id: string
      offer_version_id: string | null
      action: PublicationAction
    }
    return { offerId: r.offer_id, offerVersionId: r.offer_version_id, action: r.action }
  })
}

// The pointer-acceptance trigger validates both branches; the re-publish
// of an offer clears a past withdrawal.
export async function upsertPublishedPointer(
  tx: PublicationTx,
  { offerId, offerVersionId, batchId }: { offerId: string; offerVersionId: string; batchId: string }
): Promise<void> {
  await tx`
    insert into app.published_current (offer_id, offer_version_id, published_by_batch_id)
    values (${offerId}::uuid, ${offerVersionId}::uuid, ${batchId}::uuid)
    on conflict (offer_id) do update
    set offer_version_id = excluded.offer_version_id,
        published_by_batch_id = excluded.published_by_batch_id,
        withdrawn_at = null,
        withdrawn_by_batch_id = null`
}

// A withdrawal is a compensating publication, never a delete: the pointer
// row stays, the withdrawal pair is set. Zero rows → nothing to withdraw.
export async function withdrawPublishedPointer(
  tx: PublicationTx,
  { offerId, batchId }: { offerId: string; batchId: string }
): Promise<boolean> {
  const rows = await tx`
    update app.published_current
    set withdrawn_at = now(), withdrawn_by_batch_id = ${batchId}::uuid
    where offer_id = ${offerId}::uuid
    returning offer_id`
  return rows.length === 1
}

export interface PublishedPointer {
  offerVersionId: string
  withdrawnAt: Date | null
}

export async function getPublishedPointer(
  sql: PublicationSqlOrTx,
  offerId: string
): Promise<PublishedPointer | null> {
  const rows = await sql`
    select offer_version_id, withdrawn_at
    from app.published_current
    where offer_id = ${offerId}::uuid`
  const row = rows[0] as { offer_version_id: string; withdrawn_at: Date | null } | undefined
  if (row === undefined) {
    return null
  }
  return { offerVersionId: row.offer_version_id, withdrawnAt: row.withdrawn_at }
}

// The commit's pointer move supersedes the version the pointer currently
// names only when it is still accepted and differs from the batch's
// version; zero rows fine — it may already be superseded.
export async function supersedeAcceptedVersion(
  tx: PublicationTx,
  { offerVersionId, decidedAt }: { offerVersionId: string; decidedAt: Date }
): Promise<void> {
  await tx`
    update app.offer_versions
    set state = 'superseded'::app.offer_version_state, decided_at = ${decidedAt}
    where id = ${offerVersionId}::uuid and state = 'accepted'`
}

export interface PublishPrecondition {
  state: string
  coverageState: string
  publicVisibility: string
  runMode: string
}

// The commit's per-item read-only assertion (the lineage join): null when
// the version does not exist at all. run_mode rides along for the §5.1
// publish gate — disabled/suspended sources publish nothing; certification
// is deliberately not read here (it gates entering scheduled at setRunMode,
// not publication).
export async function findPublishPrecondition(
  sql: PublicationSqlOrTx,
  offerVersionId: string
): Promise<PublishPrecondition | null> {
  const rows = await sql`
    select ov.state, cr.coverage_state, ss.public_visibility, ss.run_mode
    from app.offer_versions ov
    join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    where ov.id = ${offerVersionId}::uuid`
  const row = rows[0] as
    | { state: string; coverage_state: string; public_visibility: string; run_mode: string }
    | undefined
  if (row === undefined) {
    return null
  }
  return {
    state: row.state,
    coverageState: row.coverage_state,
    publicVisibility: row.public_visibility,
    runMode: row.run_mode,
  }
}

// The R8 pointer read (plan Decided reading 7): the pointers of a source's
// offers where the withdrawal pair is unset and the source is public,
// joined through the lineage. No store_source_id on the pointer (plan
// Decided reading 1) — the lineage runs through offer_versions.
export async function listVisiblePointersForSource(
  sql: PublicationSql,
  storeSourceId: string
): Promise<{ offerId: string; offerVersionId: string; publishedByBatchId: string }[]> {
  const rows = await sql`
    select pc.offer_id, pc.offer_version_id, pc.published_by_batch_id
    from app.published_current pc
    join app.offer_versions ov on ov.id = pc.offer_version_id
    join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    where c.store_source_id = ${storeSourceId}::uuid
      and ss.public_visibility = 'public'
      and pc.withdrawn_at is null`
  return rows.map((row) => {
    const r = row as { offer_id: string; offer_version_id: string; published_by_batch_id: string }
    return {
      offerId: r.offer_id,
      offerVersionId: r.offer_version_id,
      publishedByBatchId: r.published_by_batch_id,
    }
  })
}

export async function insertPublicationEvent(
  tx: PublicationTx,
  row: { id: string; batchId: string; eventType: string; payload: unknown }
): Promise<void> {
  await tx`
    insert into app.publication_events (id, batch_id, event_type, payload)
    values (${row.id}::uuid, ${row.batchId}::uuid, ${row.eventType}, ${tx.json(row.payload as JSONValue)}::jsonb)`
}

// R9 (design §4.3, architecture §5.4 item 4): the only current-offer rule.
// One repository primitive decides what is publicly current; every later
// consumer inherits it (the architecture test's R15 keeps this file the
// pointer table's only home, so no second query can exist). The read is
// one read-only transaction — the account read path's own form
// (modules/account/index.ts) — so now() is frozen at its start and the
// as_of default and the next transition are mutually consistent across
// the two statements. The join carries no store_source_id on the pointer
// (architecture §5.3; plan-R9 Decided reading 1): the source is reached
// through the lineage offer_versions → campaign_revisions → campaigns.
// Dates cross the wire as ::text (postgres.js parses date to a JS Date in
// the process zone — a midnight-shift footgun); amounts are bigint and
// postgres.js returns them as strings (IDR precision kept).
export interface CurrentOfferRead {
  offerId: string
  offerVersionId: string
  publishedByBatchId: string
  campaignRevisionId: string
  storeSourceId: string
  validFrom: string // retailer-local date 'YYYY-MM-DD', inclusive
  validUntil: string // retailer-local date 'YYYY-MM-DD', exclusive ([) bound)
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  referenceBasis: string | null
  referenceAmount: string | null // IDR bigint as string
  priceBasis: string // 'member' | 'shelf', one row per basis
  priceAmount: string // IDR bigint as string
  regionIds: string[] // the version's full region scope
  evidenceSha256Hex: string[] // the version's verified evidence assets
}

export interface CurrentOfferSet {
  rows: CurrentOfferRead[]
  nextTransitionAt: string // ISO instant of the next Asia/Jakarta midnight
}

export interface ListCurrentOffersInput {
  asOf?: string // retailer-local date 'YYYY-MM-DD'; absent → the Jakarta-local date of `now`
  now?: Date // injectable clock; absent → the database clock now()
  retailerRegionId?: string // restricts, never widens (design §9.2)
}

export async function listCurrentOffers(
  sql: PublicationSql,
  { asOf, now, retailerRegionId }: ListCurrentOffersInput = {}
): Promise<CurrentOfferSet> {
  const asOfDate = asOf ?? null
  const nowInstant = now ? now.toISOString() : null
  return sql.begin('read only', async (tx) => {
    const rows = await tx`
      select
        pc.offer_id                     as offer_id,
        pc.offer_version_id             as offer_version_id,
        pc.published_by_batch_id        as published_by_batch_id,
        ov.campaign_revision_id         as campaign_revision_id,
        c.store_source_id               as store_source_id,
        lower(ov.valid_during)::text    as valid_from,
        upper(ov.valid_during)::text    as valid_until,
        ov.member_required              as member_required,
        ov.multi_buy_quantity           as multi_buy_quantity,
        ov.multi_buy_total              as multi_buy_total,
        ov.quantity_limit               as quantity_limit,
        ov.reference_basis::text        as reference_basis,
        ov.reference_amount             as reference_amount,
        p.basis::text                   as price_basis,
        p.amount                        as price_amount,
        coalesce(array_agg(distinct r.retailer_region_id)
                 filter (where r.retailer_region_id is not null), '{}') as region_ids,
        coalesce(array_agg(distinct encode(e.sha256, 'hex'))
                 filter (where ea.sha256 is not null), '{}') as evidence_sha256_hex
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id
      join app.offer_version_prices p on p.offer_version_id = ov.id
      left join app.offer_version_regions r on r.offer_version_id = ov.id
      left join app.offer_version_evidence e on e.offer_version_id = ov.id
      -- The public read serves public evidence only (#814 W7): a private
      -- asset (a raw spool artifact) never appears as a published claim's
      -- evidence, whatever its rows say.
      left join app.evidence_assets ea on ea.sha256 = e.sha256 and ea.visibility = 'public'
      where pc.withdrawn_at is null
        and ov.state = 'accepted'
        and ov.valid_during @> coalesce(
              ${asOfDate}::date,
              (coalesce(${nowInstant}::timestamptz, now())
                 at time zone 'Asia/Jakarta')::date)
        and cr.coverage_state = 'complete'
        and ss.public_visibility = 'public'
        and (${retailerRegionId ?? null}::uuid is null or exists (
              select 1 from app.offer_version_regions r2
              where r2.offer_version_id = ov.id
                and r2.retailer_region_id = ${retailerRegionId ?? null}::uuid))
      group by pc.offer_id, pc.offer_version_id, pc.published_by_batch_id,
               ov.campaign_revision_id, c.store_source_id, ov.valid_during,
               ov.member_required, ov.multi_buy_quantity, ov.multi_buy_total,
               ov.quantity_limit, ov.reference_basis, ov.reference_amount,
               p.basis, p.amount
      order by pc.offer_id, p.basis`
    const [transition] = await tx`
      select ((date_trunc('day', coalesce(${nowInstant}::timestamptz, now())
                          at time zone 'Asia/Jakarta') + interval '1 day')
               at time zone 'Asia/Jakarta') as next_transition`
    const t = transition as { next_transition: Date }
    return {
      rows: rows.map((raw) => {
        const row = raw as {
          offer_id: string
          offer_version_id: string
          published_by_batch_id: string
          campaign_revision_id: string
          store_source_id: string
          valid_from: string
          valid_until: string
          member_required: boolean
          multi_buy_quantity: number | null
          multi_buy_total: boolean | null
          quantity_limit: number | null
          reference_basis: string | null
          reference_amount: string | null
          price_basis: string
          price_amount: string
          region_ids: string[]
          evidence_sha256_hex: string[]
        }
        return {
          offerId: row.offer_id,
          offerVersionId: row.offer_version_id,
          publishedByBatchId: row.published_by_batch_id,
          campaignRevisionId: row.campaign_revision_id,
          storeSourceId: row.store_source_id,
          validFrom: row.valid_from,
          validUntil: row.valid_until,
          memberRequired: row.member_required,
          multiBuyQuantity: row.multi_buy_quantity,
          multiBuyTotal: row.multi_buy_total,
          quantityLimit: row.quantity_limit,
          referenceBasis: row.reference_basis,
          referenceAmount: row.reference_amount,
          priceBasis: row.price_basis,
          priceAmount: row.price_amount,
          regionIds: row.region_ids,
          evidenceSha256Hex: row.evidence_sha256_hex,
        }
      }),
      nextTransitionAt: t.next_transition.toISOString(),
    }
  })
}
