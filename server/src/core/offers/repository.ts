import type { JSONValue, Sql, TransactionSql } from 'postgres'

// The offers' only SQL home (architecture rule R3). `OffersSql` is a
// re-exported `Sql` type so the service needs no `postgres` import (only
// SQL homes may name it).
export type OffersSql = Sql
export type OffersTx = TransactionSql
export type OffersSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export type OfferVersionState = 'draft' | 'pending_review' | 'accepted' | 'superseded' | 'rejected'
export type PriceBasis = 'member' | 'shelf'
export type ReferenceBasis = 'printed_original' | 'dated_prior_approved'

// valid_during is a daterange of retailer-local dates with [) bounds; the
// bounds arrive as local date strings and the repository writes the range.
// A null upper is the open-ended draft the acceptance-refusal tests need —
// an accepted version can never store it (the CHECK and the trigger both
// refuse).
export interface ValidDuring {
  lower: string
  upper: string | null
}

export async function insertOffer(
  sql: OffersSqlOrTx,
  { id, sourceTileId, sourceLine }: { id: string; sourceTileId: string; sourceLine?: number }
): Promise<void> {
  await sql`
    insert into app.offers (id, source_tile_id, source_line)
    values (${id}::uuid, ${sourceTileId}::uuid, ${sourceLine ?? 1}::int)`
}

export async function insertOfferVersion(
  sql: OffersSqlOrTx,
  row: {
    id: string
    offerId: string
    offerSeq: number
    campaignRevisionId: string
    productId?: string | null
    validDuring?: ValidDuring | null
    memberRequired?: boolean
    multiBuyQuantity?: number | null
    multiBuyTotal?: boolean | null
    quantityLimit?: number | null
    referenceBasis?: ReferenceBasis | null
    referenceAmount?: number | null
    promoLabels?: string[]
    multiBuy?: unknown
    paymentOrChannelCondition?: string | null
    regionalNote?: string | null
    quantityLimitDetail?: unknown
  }
): Promise<void> {
  const range =
    row.validDuring === undefined || row.validDuring === null
      ? null
      : sql`daterange(${row.validDuring.lower}::date, ${row.validDuring.upper}::date, '[)')`
  await sql`
    insert into app.offer_versions
      (id, offer_id, offer_seq, campaign_revision_id, product_id, state, valid_during, member_required,
       multi_buy_quantity, multi_buy_total, quantity_limit, reference_basis, reference_amount,
       promo_labels, multi_buy, payment_or_channel_condition, regional_note, quantity_limit_detail)
    values (
      ${row.id}::uuid,
      ${row.offerId}::uuid,
      ${row.offerSeq}::int,
      ${row.campaignRevisionId}::uuid,
      ${row.productId ?? null}::uuid,
      'draft'::app.offer_version_state,
      ${range},
      ${row.memberRequired ?? false},
      ${row.multiBuyQuantity ?? null}::int,
      ${row.multiBuyTotal ?? null},
      ${row.quantityLimit ?? null}::int,
      ${row.referenceBasis ?? null}::app.reference_basis,
      ${row.referenceAmount ?? null}::bigint,
      ${row.promoLabels ?? []}::text[],
      ${row.multiBuy === undefined || row.multiBuy === null ? null : sql.json(row.multiBuy as JSONValue)}::jsonb,
      ${row.paymentOrChannelCondition ?? null},
      ${row.regionalNote ?? null},
      ${row.quantityLimitDetail === undefined || row.quantityLimitDetail === null ? null : sql.json(row.quantityLimitDetail as JSONValue)}::jsonb
    )`
}

export async function insertOfferVersionPrice(
  sql: OffersSqlOrTx,
  {
    offerVersionId,
    basis,
    amount,
    perUnitBasis,
  }: { offerVersionId: string; basis: PriceBasis; amount: number; perUnitBasis?: string | null }
): Promise<void> {
  await sql`
    insert into app.offer_version_prices (offer_version_id, basis, amount, per_unit_basis)
    values (${offerVersionId}::uuid, ${basis}::app.price_basis, ${amount}::bigint, ${perUnitBasis ?? null})`
}

export async function insertOfferVersionRegion(
  sql: OffersSqlOrTx,
  { offerVersionId, retailerRegionId }: { offerVersionId: string; retailerRegionId: string }
): Promise<void> {
  await sql`
    insert into app.offer_version_regions (offer_version_id, retailer_region_id)
    values (${offerVersionId}::uuid, ${retailerRegionId}::uuid)`
}

// Evidence accepts the verified asset's hex; the pin trigger rides the
// insert (the campaign_pages pattern).
export async function insertOfferVersionEvidence(
  sql: OffersSqlOrTx,
  { offerVersionId, sha256 }: { offerVersionId: string; sha256: string }
): Promise<void> {
  await sql`
    insert into app.offer_version_evidence (offer_version_id, sha256)
    values (${offerVersionId}::uuid, ${Buffer.from(sha256, 'hex')}::bytea)`
}

export interface LockedOfferVersion {
  id: string
  offerId: string
  state: OfferVersionState
  version: number
}

export async function lockOfferVersion(
  tx: OffersTx,
  offerVersionId: string
): Promise<LockedOfferVersion | null> {
  const rows = await tx`
    select id, offer_id, state, version
    from app.offer_versions
    where id = ${offerVersionId}::uuid
    for update`
  const row = rows[0] as
    | { id: string; offer_id: string; state: OfferVersionState; version: number }
    | undefined
  if (row === undefined) {
    return null
  }
  return { id: row.id, offerId: row.offer_id, state: row.state, version: Number(row.version) }
}

// The state, guard and acceptance triggers validate. False on zero rows
// when expectedVersion is supplied (a stale version); without one, zero
// rows means the version does not exist.
export async function updateOfferVersionState(
  tx: OffersSqlOrTx,
  input: {
    offerVersionId: string
    to: OfferVersionState
    decidedBy?: string
    decidedAt?: Date
    expectedVersion?: number
  }
): Promise<boolean> {
  const rows =
    input.expectedVersion === undefined
      ? await tx`
        update app.offer_versions
        set state = ${input.to}::app.offer_version_state,
            decided_by = ${input.decidedBy ?? null}::uuid,
            decided_at = ${input.decidedAt ?? null}
        where id = ${input.offerVersionId}::uuid
        returning id`
      : await tx`
        update app.offer_versions
        set state = ${input.to}::app.offer_version_state,
            decided_by = ${input.decidedBy ?? null}::uuid,
            decided_at = ${input.decidedAt ?? null}
        where id = ${input.offerVersionId}::uuid and version = ${input.expectedVersion}::int
        returning id`
  return rows.length === 1
}

// The partial index offer_versions_one_accepted serves it.
export async function findAcceptedVersion(
  sql: OffersSqlOrTx,
  offerId: string
): Promise<{ id: string; version: number } | null> {
  const rows = await sql`
    select id, version
    from app.offer_versions
    where offer_id = ${offerId}::uuid and state = 'accepted'`
  const row = rows[0] as { id: string; version: number } | undefined
  if (row === undefined) {
    return null
  }
  return { id: row.id, version: Number(row.version) }
}
