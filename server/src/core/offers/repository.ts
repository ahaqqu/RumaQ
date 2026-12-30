import postgres, { type Sql, type TransactionSql } from 'postgres'
import {
  HARD_SAFETY_BLOCKER_CODES,
  MAX_EXTRACTED_IDR,
  MIN_EXTRACTED_IDR,
  resolvePwpMinSpendIdr,
} from '../../domain'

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
    pwpMinSpendIdr?: number | null
  }
): Promise<void> {
  const range =
    row.validDuring === undefined || row.validDuring === null
      ? null
      : sql`daterange(${row.validDuring.lower}::date, ${row.validDuring.upper}::date, '[)')`
  const pwpMinSpendIdr = resolvePwpMinSpendIdr({
    pwpMinSpendIdr: row.pwpMinSpendIdr,
    promoLabels: row.promoLabels,
    paymentOrChannelCondition: row.paymentOrChannelCondition,
  })
  await sql`
    insert into app.offer_versions
      (id, offer_id, offer_seq, campaign_revision_id, product_id, state, valid_during, member_required,
       multi_buy_quantity, multi_buy_total, quantity_limit, reference_basis, reference_amount,
       promo_labels, multi_buy, payment_or_channel_condition, regional_note, quantity_limit_detail,
       pwp_min_spend_idr)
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
      ${row.multiBuy === undefined || row.multiBuy === null ? null : sql.json(row.multiBuy as postgres.JSONValue)}::jsonb,
      ${row.paymentOrChannelCondition ?? null},
      ${row.regionalNote ?? null},
      ${row.quantityLimitDetail === undefined || row.quantityLimitDetail === null ? null : sql.json(row.quantityLimitDetail as postgres.JSONValue)}::jsonb,
      ${pwpMinSpendIdr}::bigint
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

export interface OfferVersionDetail {
  id: string
  offerId: string
  sourceTileId: string
  sourceLine: number
  offerSeq: number
  campaignRevisionId: string
  productId: string | null
  state: OfferVersionState
  validFrom: string | null
  validUntilInclusive: string | null
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  referenceBasis: ReferenceBasis | null
  referenceAmount: number | null
  promoLabels: string[]
  multiBuy: unknown
  paymentOrChannelCondition: string | null
  regionalNote: string | null
  quantityLimitDetail: unknown
  pwpMinSpendIdr: number | null
  version: number
  prices: Array<{ basis: PriceBasis; amount: number; perUnitBasis: string | null }>
  regionIds: string[]
  evidenceSha256s: string[]
}

export async function findOfferVersionDetail(
  sql: OffersSqlOrTx,
  offerVersionId: string
): Promise<OfferVersionDetail | null> {
  const rows = await sql`
    select
      ov.id,
      ov.offer_id,
      o.source_tile_id,
      o.source_line,
      ov.offer_seq,
      ov.campaign_revision_id,
      ov.product_id,
      ov.state::text as state,
      case when ov.valid_during is not null and not isempty(ov.valid_during)
           then lower(ov.valid_during)::text else null end as valid_from,
      case when ov.valid_during is not null and not isempty(ov.valid_during) and not upper_inf(ov.valid_during)
           then (upper(ov.valid_during) - 1)::text else null end as valid_until_inclusive,
      ov.member_required,
      ov.multi_buy_quantity,
      ov.multi_buy_total,
      ov.quantity_limit,
      ov.reference_basis::text as reference_basis,
      ov.reference_amount,
      ov.promo_labels,
      ov.multi_buy,
      ov.payment_or_channel_condition,
      ov.regional_note,
      ov.quantity_limit_detail,
      ov.pwp_min_spend_idr,
      ov.version
    from app.offer_versions ov
    join app.offers o on o.id = ov.offer_id
    where ov.id = ${offerVersionId}::uuid`
  const r = rows[0] as
    | {
        id: string
        offer_id: string
        source_tile_id: string
        source_line: number
        offer_seq: number
        campaign_revision_id: string
        product_id: string | null
        state: OfferVersionState
        valid_from: string | null
        valid_until_inclusive: string | null
        member_required: boolean
        multi_buy_quantity: number | null
        multi_buy_total: boolean | null
        quantity_limit: number | null
        reference_basis: ReferenceBasis | null
        reference_amount: string | number | null
        promo_labels: string[]
        multi_buy: unknown
        payment_or_channel_condition: string | null
        regional_note: string | null
        quantity_limit_detail: unknown
        pwp_min_spend_idr: string | number | null
        version: number
      }
    | undefined
  if (!r) return null

  const [priceRows, regionRows, evidenceRows] = await Promise.all([
    sql`select basis::text as basis, amount, per_unit_basis
        from app.offer_version_prices
        where offer_version_id = ${offerVersionId}::uuid
        order by basis asc`,
    sql`select retailer_region_id
        from app.offer_version_regions
        where offer_version_id = ${offerVersionId}::uuid
        order by retailer_region_id asc`,
    sql`select encode(sha256, 'hex') as sha256_hex
        from app.offer_version_evidence
        where offer_version_id = ${offerVersionId}::uuid`,
  ])

  return {
    id: r.id,
    offerId: r.offer_id,
    sourceTileId: r.source_tile_id,
    sourceLine: Number(r.source_line),
    offerSeq: Number(r.offer_seq),
    campaignRevisionId: r.campaign_revision_id,
    productId: r.product_id,
    state: r.state,
    validFrom: r.valid_from,
    validUntilInclusive: r.valid_until_inclusive,
    memberRequired: Boolean(r.member_required),
    multiBuyQuantity: r.multi_buy_quantity === null ? null : Number(r.multi_buy_quantity),
    multiBuyTotal: r.multi_buy_total,
    quantityLimit: r.quantity_limit === null ? null : Number(r.quantity_limit),
    referenceBasis: r.reference_basis,
    referenceAmount: r.reference_amount === null ? null : Number(r.reference_amount),
    promoLabels: r.promo_labels ?? [],
    multiBuy: r.multi_buy,
    paymentOrChannelCondition: r.payment_or_channel_condition,
    regionalNote: r.regional_note,
    quantityLimitDetail: r.quantity_limit_detail,
    pwpMinSpendIdr: resolvePwpMinSpendIdr({
      pwpMinSpendIdr: r.pwp_min_spend_idr === null ? null : Number(r.pwp_min_spend_idr),
      promoLabels: r.promo_labels,
      paymentOrChannelCondition: r.payment_or_channel_condition,
    }),
    version: Number(r.version),
    prices: priceRows.map((pr) => {
      const p = pr as { basis: PriceBasis; amount: string | number; per_unit_basis: string | null }
      return { basis: p.basis, amount: Number(p.amount), perUnitBasis: p.per_unit_basis }
    }),
    regionIds: regionRows.map((rr) =>
      String((rr as { retailer_region_id: string }).retailer_region_id)
    ),
    evidenceSha256s: evidenceRows.map((er) => String((er as { sha256_hex: string }).sha256_hex)),
  }
}

export async function findLatestPendingOfferVersionForTile(
  sql: OffersSqlOrTx,
  sourceTileId: string
): Promise<OfferVersionDetail | null> {
  const rows = await sql`
    select ov.id
    from app.offers o
    join app.offer_versions ov on ov.offer_id = o.id
    where o.source_tile_id = ${sourceTileId}::uuid
      and ov.state = 'pending_review'
    order by o.source_line asc, ov.offer_seq desc
    limit 1`
  const r = rows[0] as { id: string } | undefined
  if (!r) return null
  return findOfferVersionDetail(sql, r.id)
}

export async function findLatestOfferVersionForTile(
  sql: OffersSqlOrTx,
  sourceTileId: string
): Promise<OfferVersionDetail | null> {
  const rows = await sql`
    select ov.id
    from app.offers o
    join app.offer_versions ov on ov.offer_id = o.id
    where o.source_tile_id = ${sourceTileId}::uuid
    order by o.source_line asc, ov.offer_seq desc
    limit 1`
  const r = rows[0] as { id: string } | undefined
  if (!r) return null
  return findOfferVersionDetail(sql, r.id)
}

export async function listPendingOfferVersionIdsForTile(
  tx: OffersTx,
  sourceTileId: string
): Promise<string[]> {
  const rows = await tx`
    select ov.id
    from app.offers o
    join app.offer_versions ov on ov.offer_id = o.id
    where o.source_tile_id = ${sourceTileId}::uuid
      and ov.state = 'pending_review'
    order by o.source_line asc, ov.offer_seq asc
    for update of ov`
  return rows.map((r) => String((r as { id: string }).id))
}

export async function countNonRejectedOffersForTile(
  sql: OffersSqlOrTx,
  sourceTileId: string
): Promise<number> {
  const rows = await sql`
    select count(*)::int as cnt
    from app.offers o
    join app.offer_versions ov on ov.offer_id = o.id
    where o.source_tile_id = ${sourceTileId}::uuid
      and ov.state <> 'rejected'`
  return Number((rows[0] as { cnt: number }).cnt)
}

export async function nextOfferSeq(tx: OffersTx, offerId: string): Promise<number> {
  const rows = await tx`
    select coalesce(max(offer_seq), 0)::int + 1 as next_seq
    from app.offer_versions
    where offer_id = ${offerId}::uuid`
  return Number((rows[0] as { next_seq: number }).next_seq)
}

export async function nextSourceLine(tx: OffersTx, sourceTileId: string): Promise<number> {
  const rows = await tx`
    select coalesce(max(source_line), 0)::int + 1 as next_line
    from app.offers
    where source_tile_id = ${sourceTileId}::uuid`
  return Number((rows[0] as { next_line: number }).next_line)
}

export async function findOfferByTileAndLine(
  sql: OffersSqlOrTx,
  { sourceTileId, sourceLine }: { sourceTileId: string; sourceLine: number }
): Promise<{ id: string } | null> {
  const rows = await sql`
    select id
    from app.offers
    where source_tile_id = ${sourceTileId}::uuid
      and source_line = ${sourceLine}::int`
  const row = rows[0] as { id: string } | undefined
  return row ? { id: row.id } : null
}

/**
 * Serializes concurrent rescue-publish / rescue-split-publish transactions on
 * the same tile without mutating or locking `app.source_tiles` (preserves W5 freeze).
 */
export async function lockTileForRescue(tx: OffersTx, sourceTileId: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext('rescue_tile'), hashtext(${sourceTileId}))`
}

export async function attachProductToOfferVersion(
  tx: OffersTx,
  { offerVersionId, productId }: { offerVersionId: string; productId: string }
): Promise<boolean> {
  const rows = await tx`
    update app.offer_versions
    set product_id = ${productId}::uuid
    where id = ${offerVersionId}::uuid
      and state in ('draft', 'pending_review')
    returning id`
  return rows.length === 1
}

export async function updatePendingOfferVersionFields(
  tx: OffersTx,
  input: {
    offerVersionId: string
    validDuring?: ValidDuring | null
    memberRequired?: boolean
    multiBuyQuantity?: number | null
    multiBuyTotal?: boolean | null
    quantityLimit?: number | null
    referenceBasis?: ReferenceBasis | null
    referenceAmount?: number | null
    promoLabels?: string[]
    paymentOrChannelCondition?: string | null
    regionalNote?: string | null
    pwpMinSpendIdr?: number | null
  }
): Promise<boolean> {
  const updateValid = input.validDuring !== undefined
  const range =
    input.validDuring === undefined || input.validDuring === null
      ? null
      : tx`daterange(${input.validDuring.lower}::date, ${input.validDuring.upper}::date, '[)')`

  const rows = await tx`
    update app.offer_versions
    set
      valid_during = case when ${updateValid} then ${range} else valid_during end,
      member_required = coalesce(${input.memberRequired ?? null}::boolean, member_required),
      multi_buy_quantity = case when ${input.multiBuyQuantity !== undefined} then ${input.multiBuyQuantity ?? null}::int else multi_buy_quantity end,
      multi_buy_total = case when ${input.multiBuyTotal !== undefined} then ${input.multiBuyTotal ?? null}::boolean else multi_buy_total end,
      quantity_limit = case when ${input.quantityLimit !== undefined} then ${input.quantityLimit ?? null}::int else quantity_limit end,
      reference_basis = case when ${input.referenceBasis !== undefined} then ${input.referenceBasis ?? null}::app.reference_basis else reference_basis end,
      reference_amount = case when ${input.referenceAmount !== undefined} then ${input.referenceAmount ?? null}::bigint else reference_amount end,
      promo_labels = case when ${input.promoLabels !== undefined} then ${input.promoLabels ?? []}::text[] else promo_labels end,
      payment_or_channel_condition = case when ${input.paymentOrChannelCondition !== undefined} then ${input.paymentOrChannelCondition ?? null}::text else payment_or_channel_condition end,
      regional_note = case when ${input.regionalNote !== undefined} then ${input.regionalNote ?? null}::text else regional_note end,
      pwp_min_spend_idr = case when ${input.pwpMinSpendIdr !== undefined} then ${input.pwpMinSpendIdr ?? null}::bigint else pwp_min_spend_idr end
    where id = ${input.offerVersionId}::uuid
      and state = 'pending_review'
    returning id`
  return rows.length === 1
}

export async function supersedeOfferVersionTx(
  tx: OffersTx,
  { offerVersionId, decidedAt }: { offerVersionId: string; decidedAt: Date }
): Promise<boolean> {
  const rows = await tx`
    update app.offer_versions
    set state = 'superseded'::app.offer_version_state,
        decided_at = ${decidedAt}
    where id = ${offerVersionId}::uuid
      and state = 'accepted'
    returning id`
  return rows.length === 1
}

export async function listPendingAttachedOfferVersionsForRevision(
  sql: OffersSqlOrTx,
  revisionId: string,
  options: { limit?: number } = {}
): Promise<Array<{ offerVersionId: string; offerId: string; sourceTileId: string }>> {
  const limit = options.limit === undefined ? null : Math.max(0, Math.floor(options.limit))
  if (limit === 0) return []
  const hardBlockerCodes = [...HARD_SAFETY_BLOCKER_CODES]
  // Mirror every stable blocker checked by the auto-publish safety floor
  // (tile reason code, latest extraction-item warnings and identity
  // disposition, latest multi-size canonicalization, multi-buy quantity limit,
  // price bounds, validity, approved product, region/evidence prerequisites,
  // and one accepted version per offer) so every returned row is
  // accept-eligible and a retried auto-publish never re-examines or starves
  // behind deterministic blockers (#1205, #1316 B2/C2).
  const rows = await sql`
    select ov.id as offer_version_id, ov.offer_id, o.source_tile_id
    from app.offer_versions ov
    join app.offers o on o.id = ov.offer_id
    join app.source_tiles st on st.id = o.source_tile_id
    join app.products p on p.id = ov.product_id
    left join lateral (
      select ei.id, ei.identity_disposition, ei.validator_warnings
      from app.extraction_items ei
      join app.raw_extractions re on re.id = ei.raw_extraction_id
      where ei.campaign_page_id = st.page_id
        and ei.tile_no = st.tile_no
      order by re.created_at desc, ei.created_at desc
      limit 1
    ) latest_ei on true
    left join lateral (
      select canon.is_multi_size_bundle
      from app.extraction_item_canonicalizations canon
      where canon.extraction_item_id = latest_ei.id
      order by canon.created_at desc, canon.id desc
      limit 1
    ) latest_canon on true
    where ov.campaign_revision_id = ${revisionId}::uuid
      and ov.state = 'pending_review'
      and ov.product_id is not null
      and p.approved_at is not null
      and p.merged_into_product_id is null
      and st.disposition = 'accepted'
      and (st.reason_code is null or not (st.reason_code = any(${hardBlockerCodes}::text[])))
      and (
        latest_ei.id is null
        or (
          latest_ei.identity_disposition <> 'multi_variant_quarantine'
          and not (latest_ei.validator_warnings && ${hardBlockerCodes}::text[])
        )
      )
      and latest_canon.is_multi_size_bundle is not true
      and ov.valid_during is not null
      and not isempty(ov.valid_during)
      and not lower_inf(ov.valid_during)
      and not upper_inf(ov.valid_during)
      and (
        ov.multi_buy_quantity is null
        or ov.quantity_limit is null
        or ov.multi_buy_quantity <= ov.quantity_limit
      )
      and exists (
        select 1
        from app.offer_version_prices p2
        where p2.offer_version_id = ov.id
          and p2.amount >= ${MIN_EXTRACTED_IDR}::bigint
          and p2.amount <= ${MAX_EXTRACTED_IDR}::bigint
      )
      and not exists (
        select 1
        from app.offer_version_prices p3
        where p3.offer_version_id = ov.id
          and (
            p3.amount < ${MIN_EXTRACTED_IDR}::bigint
            or p3.amount > ${MAX_EXTRACTED_IDR}::bigint
          )
      )
      and exists (
        select 1 from app.offer_version_regions r where r.offer_version_id = ov.id
      )
      and exists (
        select 1 from app.offer_version_evidence e where e.offer_version_id = ov.id
      )
      and not exists (
        select 1
        from app.offer_versions accepted
        where accepted.offer_id = ov.offer_id
          and accepted.state = 'accepted'
      )
    order by o.source_tile_id asc, o.source_line asc, ov.offer_seq asc, ov.id asc
    ${limit === null ? sql`` : sql`limit ${limit}::int`}`
  return rows.map((raw) => {
    const r = raw as { offer_version_id: string; offer_id: string; source_tile_id: string }
    return {
      offerVersionId: r.offer_version_id,
      offerId: r.offer_id,
      sourceTileId: r.source_tile_id,
    }
  })
}

export async function listPendingMissingValidityOffersForRevision(
  sql: OffersSqlOrTx,
  revisionId: string
): Promise<Array<{ offerVersionId: string; sourceTileId: string }>> {
  const rows = await sql`
    select ov.id as offer_version_id, o.source_tile_id
    from app.offer_versions ov
    join app.offers o on o.id = ov.offer_id
    where ov.campaign_revision_id = ${revisionId}::uuid
      and ov.state = 'pending_review'
      and (
        ov.valid_during is null
        or isempty(ov.valid_during)
        or lower_inf(ov.valid_during)
        or upper_inf(ov.valid_during)
      )
    order by ov.created_at asc, ov.id asc`
  return rows.map((raw) => {
    const r = raw as { offer_version_id: string; source_tile_id: string }
    return { offerVersionId: r.offer_version_id, sourceTileId: r.source_tile_id }
  })
}

export async function offerExists(sql: OffersSqlOrTx, offerId: string): Promise<boolean> {
  const rows = await sql`select 1 from app.offers where id = ${offerId}::uuid`
  return rows.length > 0
}

export async function offerVersionBelongsToOffer(
  sql: OffersSqlOrTx,
  { offerId, offerVersionId }: { offerId: string; offerVersionId: string }
): Promise<boolean> {
  const rows = await sql`
    select 1
    from app.offer_versions
    where id = ${offerVersionId}::uuid
      and offer_id = ${offerId}::uuid`
  return rows.length > 0
}

export interface ProductOfferVersionRef {
  id: string
  offerId: string
  offerSeq: number
  state: OfferVersionState
  version: number
}

/**
 * List distinct offer IDs currently referenced by any `offer_versions` row
 * for `productId` (excluding terminal superseded/rejected rows), in ascending order.
 */
export async function listActiveOfferIdsForProduct(
  sql: OffersSqlOrTx,
  productId: string
): Promise<string[]> {
  const rows = await sql`
    select distinct offer_id
    from app.offer_versions
    where product_id = ${productId}::uuid
      and state in ('draft', 'pending_review', 'accepted')
    order by offer_id asc`
  return rows.map((r) => String((r as { offer_id: string }).offer_id))
}

/**
 * Lock non-terminal `offer_versions` rows referencing `productId` in deterministic
 * ascending `(offer_id, id)` order. Used by product merge after locking offers and pointers.
 */
export async function lockNonTerminalOfferVersionsForProduct(
  tx: OffersTx,
  productId: string
): Promise<ProductOfferVersionRef[]> {
  const rows = await tx`
    select id, offer_id, offer_seq, state::text as state, version
    from app.offer_versions
    where product_id = ${productId}::uuid
      and state in ('draft', 'pending_review', 'accepted')
    order by offer_id asc, id asc
    for update`
  return rows.map((raw) => {
    const r = raw as {
      id: string
      offer_id: string
      offer_seq: number
      state: OfferVersionState
      version: number
    }
    return {
      id: r.id,
      offerId: r.offer_id,
      offerSeq: Number(r.offer_seq),
      state: r.state,
      version: Number(r.version),
    }
  })
}

/** Repoint `draft`/`pending_review` offer versions from source product to target product. */
export async function repointPendingOfferVersionsTx(
  tx: OffersTx,
  { offerVersionIds, targetProductId }: { offerVersionIds: string[]; targetProductId: string }
): Promise<number> {
  if (offerVersionIds.length === 0) return 0
  const rows = await tx`
    update app.offer_versions
    set product_id = ${targetProductId}::uuid
    where id = any(${offerVersionIds}::uuid[])
      and state in ('draft', 'pending_review')
    returning id`
  return rows.length
}

export interface ProductOfferCountSummary {
  unpublishedAcceptedOfferCount: number
  pendingOfferCount: number
  totalOfferCount: number
}

export async function countOfferVersionsByStateForProduct(
  sql: OffersSqlOrTx,
  productId: string
): Promise<{ acceptedOfferIds: string[]; pendingOfferCount: number; totalOfferCount: number }> {
  const [acceptedRows, countsRows] = await Promise.all([
    sql`
      select distinct offer_id
      from app.offer_versions
      where product_id = ${productId}::uuid
        and state = 'accepted'`,
    sql`
      select
        count(distinct offer_id) filter (where state in ('draft', 'pending_review'))::int as pending_count,
        count(distinct offer_id)::int as total_count
      from app.offer_versions
      where product_id = ${productId}::uuid`,
  ])
  const c = countsRows[0] as { pending_count: number; total_count: number }
  return {
    acceptedOfferIds: acceptedRows.map((r) => String((r as { offer_id: string }).offer_id)),
    pendingOfferCount: Number(c.pending_count),
    totalOfferCount: Number(c.total_count),
  }
}

export interface ProductRecentOfferRow {
  offerId: string
  offerVersionId: string
  offerState: OfferVersionState
  storeSourceId: string
  storeName: string
  campaignTitle: string
  validFrom: string | null
  validUntilInclusive: string | null
  prices: Array<{ basis: PriceBasis; amount: number; perUnitBasis: string | null }>
}

/**
 * List recent distinct offers referencing `productId` (latest version per offer),
 * without touching the current-offer pointer (R15).
 */
export async function listRecentOffersForProduct(
  sql: OffersSqlOrTx,
  productId: string,
  limit = 20
): Promise<ProductRecentOfferRow[]> {
  const rows = await sql`
    select distinct on (ov.offer_id)
      ov.offer_id,
      ov.id as offer_version_id,
      ov.state::text as offer_state,
      ss.id as store_source_id,
      ss.name as store_name,
      coalesce(cr.title, c.source_campaign_ref) as campaign_title,
      case when ov.valid_during is not null and not isempty(ov.valid_during)
           then lower(ov.valid_during)::text else null end as valid_from,
      case when ov.valid_during is not null and not isempty(ov.valid_during) and not upper_inf(ov.valid_during)
           then (upper(ov.valid_during) - 1)::text else null end as valid_until_inclusive,
      coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'basis', p.basis::text,
            'amount', p.amount,
            'perUnitBasis', p.per_unit_basis
          )
          order by p.basis asc
        )
        from app.offer_version_prices p
        where p.offer_version_id = ov.id
      ), '[]'::jsonb) as prices,
      ov.created_at
    from app.offer_versions ov
    join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    where ov.product_id = ${productId}::uuid
    order by ov.offer_id, ov.offer_seq desc`
  const sorted = [...rows].sort((a, b) => {
    const at = new Date((a as { created_at: Date }).created_at).getTime()
    const bt = new Date((b as { created_at: Date }).created_at).getTime()
    return bt - at
  })
  return sorted.slice(0, limit).map((raw) => {
    const r = raw as {
      offer_id: string
      offer_version_id: string
      offer_state: OfferVersionState
      store_source_id: string
      store_name: string
      campaign_title: string
      valid_from: string | null
      valid_until_inclusive: string | null
      prices: Array<{ basis: PriceBasis; amount: string | number; perUnitBasis: string | null }>
    }
    return {
      offerId: r.offer_id,
      offerVersionId: r.offer_version_id,
      offerState: r.offer_state,
      storeSourceId: r.store_source_id,
      storeName: r.store_name,
      campaignTitle: r.campaign_title,
      validFrom: r.valid_from,
      validUntilInclusive: r.valid_until_inclusive,
      prices: (r.prices ?? []).map((p) => ({
        basis: p.basis,
        amount: Number(p.amount),
        perUnitBasis: p.perUnitBasis ?? null,
      })),
    }
  })
}
