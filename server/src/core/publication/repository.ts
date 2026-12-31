import postgres, { type Sql, type TransactionSql } from 'postgres'
import { resolvePwpMinSpendIdr } from '../../domain'
import { canonicalJson, sha256Hex } from '../../platform/crypto'
import {
  readProductBenchmarkVersionTx,
  resolveProductMarketBenchmarksTx,
  type JabodetabekAreaCode,
} from '../market-benchmarks'
import { extractNonPromoManifestFields } from '../non-promo-flags'
import {
  buildEvidenceUrl,
  computePublicationEtag,
  decodeCampaignCursor,
  decodeOfferCursor,
  encodeCursor,
  escapeLikePattern,
  mapCampaignSummary,
  mapHydratedOffer,
  mapProductImage,
  tokenizeSearch,
} from './public-helpers'
import {
  expandSearchTokens,
  fallbackCategoryForQuery,
  lexiconSearchTerms,
  normalizeSearchTerm,
  searchTermLabel,
  type ExpandedSearchToken,
} from './search-lexicon'
import type {
  CampaignPageEvidence,
  CampaignStatusFilter,
  DecodedCursor,
  HydratedOfferStatus,
  HydratedProductStatus,
  KeywordMatchSummary,
  OfferSort,
  PublicCampaignDetailResponse,
  PublicCampaignPageOffersResponse,
  PublicHomeResponse,
  PublicMetaResponse,
  PublicOffer,
  PublicOfferCategoryCount,
  PublicOfferSuggestion,
  PublicOffersFallback,
  PublicOffersResponse,
  PublicProductDetailResponse,
  PublicProductImageKind,
  PublicProductStatus,
  PublicProductSummary,
  PublicReadEnvelope,
  PublicCampaignsResponse,
  QueryPublicOffersInput,
  RawCampaignRow,
  RawHydratedOfferRow,
  ResolvedPublicOfferState,
  ResolvedPublicProductState,
  VersionClock,
} from './public-types'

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
      ${sql.json(manifest as postgres.JSONValue)}::jsonb,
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

export interface PublicationBatchSummary {
  batchId: string
  state: string
  manifest: unknown
  manifestHashHex: string
  approvedBy: string | null
  approvedAt: Date | null
  publishedAt: Date | null
  createdAt: Date
  version: number
}

export async function getPublicationBatchSummary(
  sql: PublicationSqlOrTx,
  batchId: string
): Promise<PublicationBatchSummary | null> {
  const rows = await sql`
    select
      id,
      state::text as state,
      manifest,
      encode(manifest_hash, 'hex') as manifest_hash_hex,
      approved_by,
      approved_at,
      published_at,
      created_at,
      version
    from app.publication_batches
    where id = ${batchId}::uuid`
  const row = rows[0] as
    | {
        id: string
        state: string
        manifest: unknown
        manifest_hash_hex: string
        approved_by: string | null
        approved_at: Date | null
        published_at: Date | null
        created_at: Date
        version: number
      }
    | undefined
  if (row === undefined) {
    return null
  }
  const manifest = typeof row.manifest === 'string' ? JSON.parse(row.manifest) : row.manifest
  return {
    batchId: row.id,
    state: row.state,
    manifest,
    manifestHashHex: row.manifest_hash_hex,
    approvedBy: row.approved_by,
    approvedAt: row.approved_at ? new Date(row.approved_at) : null,
    publishedAt: row.published_at ? new Date(row.published_at) : null,
    createdAt: new Date(row.created_at),
    version: Number(row.version),
  }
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

// Acquire deterministic ascending-UUID row locks on the target offers and their
// current pointers before preconditions are read, so concurrent overlapping
// batches serialize cleanly without cross-batch deadlocks or stale pointer
// reads (R8 deferred A1).
export async function lockPublicationTargets(
  tx: PublicationTx,
  orderedOfferIds: string[]
): Promise<void> {
  if (orderedOfferIds.length === 0) return
  await tx`
    select id
    from app.offers
    where id = any(${orderedOfferIds}::uuid[])
    order by id asc
    for update`
  await tx`
    select offer_id
    from app.published_current
    where offer_id = any(${orderedOfferIds}::uuid[])
    order by offer_id asc
    for update`
}

// One transaction, two updates, the machine followed exactly: draft →
// awaiting_approval (a second expected-version row in the where), then
// awaiting_approval → approved with the approver named. The state trigger
// validates each edge, the guard bumps the version twice. False on zero
// rows (the first update matched nothing: not a draft, or a stale
// version). The approval policy is Phase 5's; this is the state write the
// tests and Phase 5 compose.
export async function approvePublicationBatchTx(
  tx: PublicationTx,
  {
    batchId,
    approvedBy,
    expectedVersion,
  }: { batchId: string; approvedBy: string; expectedVersion: number }
): Promise<boolean> {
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
}

export async function approvePublicationBatch(
  sql: PublicationSql,
  {
    batchId,
    approvedBy,
    expectedVersion,
  }: { batchId: string; approvedBy: string; expectedVersion: number }
): Promise<boolean> {
  return sql.begin((tx) => approvePublicationBatchTx(tx, { batchId, approvedBy, expectedVersion }))
}

export interface PublicationBatchRecord {
  id: string
  state: string
  manifest: unknown
  manifestHashHex: string
  approvedBy: string | null
  approvedAt: Date | null
  version: number
  createdAt: Date
  publishedAt: Date | null
}

export async function getPublicationBatchById(
  sql: PublicationSqlOrTx,
  batchId: string
): Promise<PublicationBatchRecord | null> {
  const rows = await sql`
    select id, state::text as state, manifest, encode(manifest_hash, 'hex') as manifest_hash_hex,
           approved_by, approved_at, version, created_at, published_at
    from app.publication_batches
    where id = ${batchId}::uuid`
  const r = rows[0] as
    | {
        id: string
        state: string
        manifest: unknown
        manifest_hash_hex: string
        approved_by: string | null
        approved_at: Date | null
        version: number
        created_at: Date
        published_at: Date | null
      }
    | undefined
  if (!r) return null
  return {
    id: r.id,
    state: r.state,
    manifest: r.manifest,
    manifestHashHex: r.manifest_hash_hex,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at ? new Date(r.approved_at) : null,
    version: Number(r.version),
    createdAt: new Date(r.created_at),
    publishedAt: r.published_at ? new Date(r.published_at) : null,
  }
}

export async function findAcceptedOfferItemsForRevision(
  sql: PublicationSqlOrTx,
  revisionId: string
): Promise<Array<{ offerId: string; offerVersionId: string; action: 'publish' }>> {
  const rows = await sql`
    select ov.offer_id, ov.id as offer_version_id
    from app.offer_versions ov
    where ov.campaign_revision_id = ${revisionId}::uuid
      and ov.state = 'accepted'
    order by ov.offer_id asc`
  return rows.map((raw) => {
    const r = raw as { offer_id: string; offer_version_id: string }
    return { offerId: r.offer_id, offerVersionId: r.offer_version_id, action: 'publish' as const }
  })
}

export interface PublicationDiffEntry {
  offerId: string
  offerVersionId: string | null
  previousOfferVersionId: string | null
  productId: string | null
  productName: string | null
}

export interface PublicationManifestDiff {
  additions: PublicationDiffEntry[]
  removals: PublicationDiffEntry[]
  corrections: PublicationDiffEntry[]
  acceptedOfferCount: number
  validityWindow: { validFrom: string | null; validUntilInclusive: string | null }
  revisionIds: string[]
  blockers: string[]
}

export async function computePublicationManifestDiff(
  sql: PublicationSqlOrTx,
  input: {
    revisionId?: string
    items: Array<{ offerId: string; offerVersionId: string | null; action: PublicationAction }>
  }
): Promise<PublicationManifestDiff> {
  const publishItems = input.items.filter(
    (i): i is { offerId: string; offerVersionId: string; action: 'publish' } =>
      i.action === 'publish' && i.offerVersionId !== null
  )
  const withdrawItems = input.items.filter((i) => i.action === 'withdraw')
  const allOfferIds = [...new Set(input.items.map((i) => i.offerId))]
  const publishVersionIds = [...new Set(publishItems.map((i) => i.offerVersionId))]

  const [pointerRows, versionRows] = await Promise.all([
    allOfferIds.length > 0
      ? sql`
          select
            pc.offer_id,
            pc.offer_version_id as current_offer_version_id,
            pc.withdrawn_at,
            ov.product_id,
            ov.campaign_revision_id,
            p.name as product_name
          from app.published_current pc
          join app.offer_versions ov on ov.id = pc.offer_version_id
          left join app.products p on p.id = ov.product_id
          where pc.offer_id = any(${allOfferIds}::uuid[])`
      : Promise.resolve([]),
    publishVersionIds.length > 0
      ? sql`
          select
            ov.id as offer_version_id,
            ov.offer_id,
            ov.campaign_revision_id,
            ov.state::text as state,
            ov.product_id,
            p.name as product_name,
            case when ov.valid_during is not null and not isempty(ov.valid_during)
                 then lower(ov.valid_during)::text else null end as valid_from,
            case when ov.valid_during is not null and not isempty(ov.valid_during) and not upper_inf(ov.valid_during)
                 then (upper(ov.valid_during) - 1)::text else null end as valid_until_inclusive,
            cr.coverage_state::text as coverage_state,
            ss.public_visibility,
            ss.run_mode::text as run_mode
          from app.offer_versions ov
          join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
          join app.campaigns c on c.id = cr.campaign_id
          join app.store_sources ss on ss.id = c.store_source_id
          left join app.products p on p.id = ov.product_id
          where ov.id = any(${publishVersionIds}::uuid[])`
      : Promise.resolve([]),
  ])

  const pointerByOfferId = new Map<
    string,
    {
      currentOfferVersionId: string
      withdrawnAt: Date | null
      productId: string | null
      campaignRevisionId: string
      productName: string | null
    }
  >()
  for (const raw of pointerRows) {
    const r = raw as {
      offer_id: string
      current_offer_version_id: string
      withdrawn_at: Date | null
      product_id: string | null
      campaign_revision_id: string
      product_name: string | null
    }
    pointerByOfferId.set(r.offer_id, {
      currentOfferVersionId: r.current_offer_version_id,
      withdrawnAt: r.withdrawn_at ? new Date(r.withdrawn_at) : null,
      productId: r.product_id,
      campaignRevisionId: r.campaign_revision_id,
      productName: r.product_name,
    })
  }

  const versionById = new Map<
    string,
    {
      offerVersionId: string
      offerId: string
      campaignRevisionId: string
      state: string
      productId: string | null
      productName: string | null
      validFrom: string | null
      validUntilInclusive: string | null
      coverageState: string
      publicVisibility: string
      runMode: string
    }
  >()
  for (const raw of versionRows) {
    const r = raw as {
      offer_version_id: string
      offer_id: string
      campaign_revision_id: string
      state: string
      product_id: string | null
      product_name: string | null
      valid_from: string | null
      valid_until_inclusive: string | null
      coverage_state: string
      public_visibility: string
      run_mode: string
    }
    versionById.set(r.offer_version_id, {
      offerVersionId: r.offer_version_id,
      offerId: r.offer_id,
      campaignRevisionId: r.campaign_revision_id,
      state: r.state,
      productId: r.product_id,
      productName: r.product_name,
      validFrom: r.valid_from,
      validUntilInclusive: r.valid_until_inclusive,
      coverageState: r.coverage_state,
      publicVisibility: r.public_visibility,
      runMode: r.run_mode,
    })
  }

  const additions: PublicationDiffEntry[] = []
  const corrections: PublicationDiffEntry[] = []
  const removals: PublicationDiffEntry[] = []
  const blockers: string[] = []
  const revisionIdSet = new Set<string>()
  if (input.revisionId) revisionIdSet.add(input.revisionId)

  let acceptedOfferCount = 0
  let minValidFrom: string | null = null
  let maxValidUntil: string | null = null

  for (const item of publishItems) {
    const ver = versionById.get(item.offerVersionId)
    if (!ver || ver.offerId !== item.offerId) {
      blockers.push(
        `offer_version ${item.offerVersionId} missing or mismatched for offer ${item.offerId}`
      )
      continue
    }
    revisionIdSet.add(ver.campaignRevisionId)
    if (ver.state === 'accepted') {
      acceptedOfferCount += 1
    } else {
      blockers.push(
        `offer ${item.offerId} version ${item.offerVersionId} is ${ver.state}, not accepted`
      )
    }
    if (ver.coverageState !== 'complete') {
      blockers.push(
        `campaign revision ${ver.campaignRevisionId} is ${ver.coverageState}, not complete`
      )
    }
    if (ver.runMode === 'disabled' || ver.runMode === 'suspended') {
      blockers.push(`store source is ${ver.runMode} and cannot publish`)
    }
    if (ver.publicVisibility !== 'public') {
      blockers.push(`store source is hidden and cannot publish`)
    }
    if (ver.validFrom !== null && (minValidFrom === null || ver.validFrom < minValidFrom)) {
      minValidFrom = ver.validFrom
    }
    if (
      ver.validUntilInclusive !== null &&
      (maxValidUntil === null || ver.validUntilInclusive > maxValidUntil)
    ) {
      maxValidUntil = ver.validUntilInclusive
    }

    const ptr = pointerByOfferId.get(item.offerId)
    if (ptr && ptr.withdrawnAt === null) {
      corrections.push({
        offerId: item.offerId,
        offerVersionId: item.offerVersionId,
        previousOfferVersionId: ptr.currentOfferVersionId,
        productId: ver.productId,
        productName: ver.productName,
      })
    } else {
      additions.push({
        offerId: item.offerId,
        offerVersionId: item.offerVersionId,
        previousOfferVersionId: null,
        productId: ver.productId,
        productName: ver.productName,
      })
    }
  }

  for (const item of withdrawItems) {
    const ptr = pointerByOfferId.get(item.offerId)
    if (!ptr || ptr.withdrawnAt !== null) {
      blockers.push(`offer ${item.offerId} has no live pointer to withdraw`)
      continue
    }
    revisionIdSet.add(ptr.campaignRevisionId)
    removals.push({
      offerId: item.offerId,
      offerVersionId: null,
      previousOfferVersionId: ptr.currentOfferVersionId,
      productId: ptr.productId,
      productName: ptr.productName,
    })
  }

  // Fallback validity window from campaign_revision when publishItems had none
  if (minValidFrom === null && maxValidUntil === null && input.revisionId) {
    const revRows = await sql`
      select
        case when valid_during is not null and not isempty(valid_during)
             then lower(valid_during)::text else null end as valid_from,
        case when valid_during is not null and not isempty(valid_during) and not upper_inf(valid_during)
             then (upper(valid_during) - 1)::text else null end as valid_until_inclusive
      from app.campaign_revisions
      where id = ${input.revisionId}::uuid`
    const rr = revRows[0] as
      | { valid_from: string | null; valid_until_inclusive: string | null }
      | undefined
    if (rr) {
      minValidFrom = rr.valid_from
      maxValidUntil = rr.valid_until_inclusive
    }
  }

  return {
    additions,
    removals,
    corrections,
    acceptedOfferCount,
    validityWindow: { validFrom: minValidFrom, validUntilInclusive: maxValidUntil },
    revisionIds: [...revisionIdSet],
    blockers: [...new Set(blockers)],
  }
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

/**
 * Swap `published_current.offer_version_id` in place during product merge
 * without clearing `withdrawn_at` / `withdrawn_by_batch_id` / `published_by_batch_id`.
 * Keeps withdrawn and non-public/disabled-store offers hidden while ensuring
 * no pointer references a merged product (ahaqqu/RumaQ#1194, D4=A, R15).
 */
export async function updatePublishedPointerPreservingWithdrawalTx(
  tx: PublicationTx,
  { offerId, offerVersionId }: { offerId: string; offerVersionId: string }
): Promise<boolean> {
  const rows = await tx`
    update app.published_current
    set offer_version_id = ${offerVersionId}::uuid
    where offer_id = ${offerId}::uuid
    returning offer_id`
  return rows.length === 1
}

export interface ProductOfferPointerCounts {
  liveOfferCount: number
  hiddenOfferCount: number
}

/** Count live (non-withdrawn) and hidden (withdrawn) current pointers per product (R15). */
export async function countOfferPointersByProductIds(
  sql: PublicationSqlOrTx,
  productIds: string[]
): Promise<Map<string, ProductOfferPointerCounts>> {
  const result = new Map<string, ProductOfferPointerCounts>()
  if (productIds.length === 0) return result
  const rows = await sql`
    select
      ov.product_id,
      count(distinct pc.offer_id) filter (where pc.withdrawn_at is null)::int as live_count,
      count(distinct pc.offer_id) filter (where pc.withdrawn_at is not null)::int as hidden_count
    from app.published_current pc
    join app.offer_versions ov on ov.id = pc.offer_version_id
    where ov.product_id = any(${productIds}::uuid[])
      and ov.state = 'accepted'
    group by ov.product_id`
  for (const raw of rows) {
    const r = raw as { product_id: string; live_count: number; hidden_count: number }
    result.set(r.product_id, {
      liveOfferCount: Number(r.live_count),
      hiddenOfferCount: Number(r.hidden_count),
    })
  }
  return result
}

export interface OfferPointerStateRow {
  offerId: string
  offerVersionId: string
  withdrawnAt: Date | null
  coverageState: string
  publicVisibility: string
  runMode: string
}

/** Read current pointer and store publishability states for offers (R15). */
export async function listOfferPointerStates(
  sql: PublicationSqlOrTx,
  offerIds: string[]
): Promise<Map<string, OfferPointerStateRow>> {
  const result = new Map<string, OfferPointerStateRow>()
  if (offerIds.length === 0) return result
  const rows = await sql`
    select
      pc.offer_id,
      pc.offer_version_id,
      pc.withdrawn_at,
      cr.coverage_state::text as coverage_state,
      ss.public_visibility,
      ss.run_mode::text as run_mode
    from app.published_current pc
    join app.offer_versions ov on ov.id = pc.offer_version_id
    join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    where pc.offer_id = any(${offerIds}::uuid[])`
  for (const raw of rows) {
    const r = raw as {
      offer_id: string
      offer_version_id: string
      withdrawn_at: Date | null
      coverage_state: string
      public_visibility: string
      run_mode: string
    }
    result.set(r.offer_id, {
      offerId: r.offer_id,
      offerVersionId: r.offer_version_id,
      withdrawnAt: r.withdrawn_at ? new Date(r.withdrawn_at) : null,
      coverageState: r.coverage_state,
      publicVisibility: r.public_visibility,
      runMode: r.run_mode,
    })
  }
  return result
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
  multiBuyQuantity: number | null
  quantityLimit: number | null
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
    select ov.state, cr.coverage_state, ss.public_visibility, ss.run_mode,
           ov.multi_buy_quantity, ov.quantity_limit
    from app.offer_versions ov
    join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    where ov.id = ${offerVersionId}::uuid`
  const row = rows[0] as
    | {
        state: string
        coverage_state: string
        public_visibility: string
        run_mode: string
        multi_buy_quantity: number | null
        quantity_limit: number | null
      }
    | undefined
  if (row === undefined) {
    return null
  }
  return {
    state: row.state,
    coverageState: row.coverage_state,
    publicVisibility: row.public_visibility,
    runMode: row.run_mode,
    multiBuyQuantity: row.multi_buy_quantity === null ? null : Number(row.multi_buy_quantity),
    quantityLimit: row.quantity_limit === null ? null : Number(row.quantity_limit),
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
    values (${row.id}::uuid, ${row.batchId}::uuid, ${row.eventType}, ${tx.json(row.payload as postgres.JSONValue)}::jsonb)`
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
  pwpMinSpendIdr: number | null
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
        ov.pwp_min_spend_idr            as pwp_min_spend_idr,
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
               ov.pwp_min_spend_idr,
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
          pwp_min_spend_idr: string | number | null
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
          pwpMinSpendIdr: row.pwp_min_spend_idr === null ? null : Number(row.pwp_min_spend_idr),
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

// ---------------------------------------------------------------------------
// Phase 3 Public Read Queries & Option B Hydration Helpers (P3-3, #826)
// Every query touching published_current lives strictly in this repository
// (architecture rule R15) and runs inside one read-only transaction so now(),
// as_of, nextTransitionAt, and ETag version stamps are mutually consistent.
// ---------------------------------------------------------------------------

async function readVersionClock(
  tx: PublicationTx,
  asOf?: string,
  now?: Date
): Promise<VersionClock> {
  const asOfDate = asOf ?? null
  const nowInstant = now ? now.toISOString() : null
  const [row] = await tx`
    select
      coalesce((select max(published_at)::text || ':' || count(*)::text
                from app.publication_batches where state = 'published'), '0') as pub_ver,
      coalesce((select max(recorded_at)::text || ':' || count(*)::text
                from app.source_state_events where changed_column = 'public_visibility'), '0') as vis_ver,
      coalesce((select md5(string_agg(encode(st.tile_sha256, 'hex'), ',' order by st.id))
                from app.source_tiles st where st.tile_sha256 is not null), '0') as tile_ver,
      coalesce((select max(updated_at)::text || ':' || sum(version)::text
                from app.products), '0') as prod_ver,
      (coalesce(${nowInstant}::timestamptz, now()) at time zone 'Asia/Jakarta')::date::text as jakarta_date,
      coalesce(
        ${asOfDate}::date,
        (coalesce(${nowInstant}::timestamptz, now()) at time zone 'Asia/Jakarta')::date
      )::text as effective_as_of,
      ((date_trunc('day', coalesce(${nowInstant}::timestamptz, now())
                          at time zone 'Asia/Jakarta') + interval '1 day')
        at time zone 'Asia/Jakarta') as next_transition`
  const r = row as {
    pub_ver: string
    vis_ver: string
    tile_ver: string
    prod_ver: string
    jakarta_date: string
    effective_as_of: string
    next_transition: Date
  }
  return {
    pubVer: r.pub_ver,
    visVer: r.vis_ver,
    tileVer: r.tile_ver,
    prodVer: r.prod_ver,
    jakartaDate: r.jakarta_date,
    effectiveAsOf: r.effective_as_of,
    nextTransitionAt: new Date(r.next_transition).toISOString(),
  }
}

function lastCheckedAtSql(tx: PublicationTx) {
  return tx`greatest(
    (select max(pb.published_at)
     from app.publication_batches pb
     join app.publication_items pi on pi.batch_id = pb.id
     join app.offer_versions ov on ov.id = pi.offer_version_id
     join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
     join app.campaigns c on c.id = cr.campaign_id
     where c.store_source_id = ss.id and pb.state = 'published'),
    (select max(cr.created_at)
     from app.campaign_revisions cr
     join app.campaigns c on c.id = cr.campaign_id
     where c.store_source_id = ss.id and cr.coverage_state = 'complete')
  )`
}

function currentOfferFromSql(tx: PublicationTx, includeProducts: boolean) {
  return includeProducts
    ? tx`
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.products prod on prod.id = ov.product_id and prod.merged_into_product_id is null
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id`
    : tx`
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id`
}

function escapeRegexPattern(token: string): string {
  return token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Normalise the `category` query parameter (`snack,roti-bakery-cake`) into
 * the filter slug list: split on commas, drop empties, dedupe, and sort so
 * equivalent queries share one ETag.
 */
function normalizeCategorySlugs(category: string | undefined): string[] {
  if (category === undefined) return []
  return [...new Set(category.split(',').filter((slug) => slug.length > 0))].sort()
}

/**
 * One expanded query token: its text patterns OR-ed inside the token, plus a
 * direct category match when the token names a category (`camilan` → `snack`).
 */
function expandedSearchTokenWhereSql(tx: PublicationTx, token: ExpandedSearchToken) {
  const haystack = tx`(coalesce(prod.brand, '') || ' ' || prod.name || ' ' || coalesce(prod.variant, '') || ' ' || coalesce(prod.size_label, ''))`
  const textCondition = token.patterns
    .map((pattern) => tx`${haystack} ilike ${`%${escapeLikePattern(pattern)}%`} escape '\\'`)
    .reduce((acc, part) => tx`${acc} or ${part}`)
  return token.directCategorySlug === null
    ? tx`(${textCondition})`
    : tx`((${textCondition}) or prod.category_slug = ${token.directCategorySlug})`
}

/**
 * Rank of a row for a query (#999): 0 when the whole query equals the product
 * name (case-insensitive), 1 when every token matches at the start of a word
 * in `brand || ' ' || name` (word synonyms included) or the row's category is
 * a direct category term, and 2 for every other (substring) match.
 */
function offerRelevanceRankSql(
  tx: PublicationTx,
  opts: {
    trimmedQuery: string
    tokens: ExpandedSearchToken[]
    directCategorySlugs: string[]
  }
) {
  if (opts.tokens.length === 0) {
    return tx`2`
  }
  const wordHaystack = tx`(coalesce(prod.brand, '') || ' ' || prod.name)`
  const tokenWordStartClauses = opts.tokens.map((token) => {
    const alternatives = token.patterns
      .map((pattern) => tx`${wordHaystack} ~* ${`\\m${escapeRegexPattern(pattern)}`}`)
      .reduce((acc, part) => tx`${acc} or ${part}`)
    return tx`(${alternatives})`
  })
  const everyTokenWordStart = tokenWordStartClauses.reduce(
    (acc, clause) => tx`${acc} and ${clause}`
  )
  const categoryClause =
    opts.directCategorySlugs.length > 0
      ? tx`or prod.category_slug = any(${opts.directCategorySlugs}::text[])`
      : tx``
  return tx`case
    when lower(btrim(prod.name)) = lower(${opts.trimmedQuery}) then 0
    when (${everyTokenWordStart}) ${categoryClause} then 1
    else 2
  end`
}

function currentOfferWhereSql(
  tx: PublicationTx,
  opts: {
    effectiveAsOf: string
    /**
     * Inclusive range end (#1140). When set, the predicate is the §5.4 overlap
     * `promoFrom <= rangeEnd && promoTo >= rangeStart` over inclusive calendar
     * days; otherwise the single-date containment `@>` applies.
     */
    effectiveAsOfTo?: string
    /**
     * Archived/upcoming campaign detail shows the brochure's published
     * products even though their validity window is not current. The offer
     * still has to be the live published version (not withdrawn) for the
     * campaign revision; only the as-of validity predicate is skipped.
     */
    ignoreValidity?: boolean
    regionId: string | null
    storeSourceId?: string | null
    /** Multi-store filter: offers from any listed store source. */
    storeIds?: readonly string[]
    campaignId?: string | null
    campaignRevisionId?: string | null
    productId?: string | null
    memberOnly?: boolean
    searchTokens?: string[]
    searchLexiconTokens?: ExpandedSearchToken[]
    categorySlug?: string | null
    categorySlugs?: string[] | null
  }
) {
  const tokens = opts.searchTokens ?? []
  const lexiconTokens = opts.searchLexiconTokens ?? []
  // Include the leading `and` in the fragment so skipping validity leaves a
  // syntactically valid predicate instead of a dangling `and and`.
  const validityClause = opts.ignoreValidity
    ? tx``
    : opts.effectiveAsOfTo
      ? tx`and ov.valid_during && daterange(${opts.effectiveAsOf}::date, ${opts.effectiveAsOfTo}::date, '[]')`
      : tx`and ov.valid_during @> ${opts.effectiveAsOf}::date`
  return tx`
    pc.withdrawn_at is null
    and ov.state = 'accepted'
    ${validityClause}
    and cr.coverage_state = 'complete'
    and ss.public_visibility = 'public'
    and (${opts.regionId}::uuid is null or exists (
      select 1 from app.offer_version_regions r2
      where r2.offer_version_id = ov.id
        and r2.retailer_region_id = ${opts.regionId}::uuid
    ))
    ${opts.storeSourceId ? tx`and c.store_source_id = ${opts.storeSourceId}::uuid` : tx``}
    ${
      opts.storeIds && opts.storeIds.length > 0
        ? tx`and c.store_source_id = any(${opts.storeIds}::uuid[])`
        : tx``
    }
    ${opts.campaignId ? tx`and c.id = ${opts.campaignId}::uuid` : tx``}
    ${opts.campaignRevisionId ? tx`and ov.campaign_revision_id = ${opts.campaignRevisionId}::uuid` : tx``}
    ${opts.productId ? tx`and ov.product_id = ${opts.productId}::uuid` : tx``}
    ${opts.memberOnly ? tx`and ov.member_required = true` : tx``}
    ${opts.categorySlug ? tx`and prod.category_slug = ${opts.categorySlug}` : tx``}
    ${
      opts.categorySlugs && opts.categorySlugs.length > 0
        ? tx`and prod.category_slug = any(${opts.categorySlugs}::text[])`
        : tx``
    }
    ${tokens.reduce(
      (acc, pat) =>
        tx`${acc} and (coalesce(prod.brand, '') || ' ' || prod.name || ' ' || coalesce(prod.variant, '') || ' ' || coalesce(prod.size_label, '')) ilike ${pat} escape '\\'`,
      tx``
    )}
    ${lexiconTokens.reduce(
      (acc, token) => tx`${acc} and ${expandedSearchTokenWhereSql(tx, token)}`,
      tx``
    )}`
}

async function hydrateOffersByIds(
  tx: PublicationTx,
  orderedOfferIds: string[],
  publicEvidenceBaseUrl?: string | null
): Promise<PublicOffer[]> {
  if (orderedOfferIds.length === 0) return []
  const rows = await tx`
    select
      pc.offer_id                              as offer_id,
      pc.offer_version_id                      as offer_version_id,
      pc.published_by_batch_id                 as published_by_batch_id,
      c.id                                     as campaign_id,
      ov.campaign_revision_id                  as campaign_revision_id,
      coalesce(cr.title, c.source_campaign_ref) as campaign_title,
      ss.id                                    as store_source_id,
      ss.name                                  as store_name,
      ret.id                                   as retailer_id,
      ret.slug                                 as retailer_slug,
      ret.name                                 as retailer_name,
      prod.id                                  as product_id,
      prod.name                                as product_name,
      prod.brand                               as product_brand,
      prod.size_label                          as product_size_label,
      prod.pack_label                          as product_pack_label,
      prod.variant                             as product_variant,
      prod.category_slug                       as product_category_slug,
      encode(prod_img.sha256, 'hex')           as product_image_sha256_hex,
      prod_img.mime_type                       as product_image_mime_type,
      prod_img.attribution                     as product_image_attribution,
      prod.image_kind::text                    as product_image_kind,
      lower(ov.valid_during)::text             as valid_from,
      upper(ov.valid_during)::text             as valid_until,
      (upper(ov.valid_during) - 1)::text       as valid_until_inclusive,
      ov.member_required                       as member_required,
      ov.multi_buy_quantity                    as multi_buy_quantity,
      ov.multi_buy_total                       as multi_buy_total,
      ov.quantity_limit                        as quantity_limit,
      ov.reference_basis::text                 as reference_basis,
      ov.reference_amount                      as reference_amount,
      ov.pwp_min_spend_idr                     as pwp_min_spend_idr,
      ov.promo_labels                          as promo_labels,
      ov.payment_or_channel_condition          as payment_or_channel_condition,
      coalesce((
        select jsonb_agg(
          jsonb_build_object('basis', p.basis::text, 'amount', p.amount::text)
          order by p.basis asc
        )
        from app.offer_version_prices p
        where p.offer_version_id = ov.id
      ), '[]'::jsonb) as prices,
      coalesce((
        select array_agg(r.retailer_region_id order by r.retailer_region_id)
        from app.offer_version_regions r
        where r.offer_version_id = ov.id
      ), '{}') as region_ids,
      coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'sha256Hex', encode(ea.sha256, 'hex'),
            'mimeType', ea.mime_type,
            'sourceUrl', ea.source_url,
            'attribution', ea.attribution,
            'bbox', case when cp.evidence_sha256 = ea.sha256 then to_jsonb(st.evidence_bbox) else null end,
            'tileSha256Hex', case when cp.evidence_sha256 = ea.sha256 then encode(st.tile_sha256, 'hex') else null end,
            'pageNo', case when cp.evidence_sha256 = ea.sha256 then cp.page_no else null end
          )
          order by encode(ea.sha256, 'hex') asc
        )
        from app.offer_version_evidence e
        join app.evidence_assets ea on ea.sha256 = e.sha256 and ea.visibility = 'public'
        where e.offer_version_id = ov.id
      ), '[]'::jsonb) as evidence,
      ov.decided_at                            as decided_at
    from app.published_current pc
    join app.offer_versions ov on ov.id = pc.offer_version_id
    join app.offers off on off.id = ov.offer_id
    left join app.source_tiles st on st.id = off.source_tile_id
    left join app.campaign_pages cp on cp.campaign_revision_id = st.campaign_revision_id and cp.id = st.page_id
    join app.products prod on prod.id = ov.product_id
    left join app.evidence_assets prod_img on prod_img.sha256 = prod.image_sha256 and prod_img.visibility = 'public'
    join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    join app.retailers ret on ret.id = ss.retailer_id
    where pc.offer_id = any(${orderedOfferIds}::uuid[])`

  const byId = new Map<string, PublicOffer>()
  for (const raw of rows) {
    const mapped = mapHydratedOffer(raw as RawHydratedOfferRow, publicEvidenceBaseUrl)
    byId.set(mapped.offerId, mapped)
  }
  const ordered: PublicOffer[] = []
  for (const id of orderedOfferIds) {
    const offer = byId.get(id)
    if (offer !== undefined) ordered.push(offer)
  }
  return ordered
}

async function readScopeStats(
  tx: PublicationTx,
  regionId: string | null
): Promise<{
  enabledPublicStoreCount: number
  lastCheckedAt: string | null
  regionName: string | null
}> {
  const [storeStats] = await tx`
    select
      count(*)::int as enabled_count,
      max(${lastCheckedAtSql(tx)}) as last_checked_at
    from app.store_sources ss
    where ss.public_visibility = 'public'
      and ss.run_mode <> 'disabled'
      and (
        ${regionId}::uuid is null
        or ss.region_id = ${regionId}::uuid
        or (
          ss.region_id is null
          and exists (
            select 1 from app.retailer_regions rr
            where rr.id = ${regionId}::uuid and rr.retailer_id = ss.retailer_id
          )
        )
      )`
  let regionName: string | null = null
  if (regionId !== null) {
    const regionRows = await tx`
      select rr.name
      from app.retailer_regions rr
      where rr.id = ${regionId}::uuid
        and exists (
          select 1 from app.store_sources ss
          where ss.retailer_id = rr.retailer_id
            and ss.public_visibility = 'public'
            and ss.run_mode <> 'disabled'
        )`
    regionName = (regionRows[0] as { name: string } | undefined)?.name ?? null
  }
  const s = storeStats as { enabled_count: number; last_checked_at: Date | null }
  return {
    enabledPublicStoreCount: Number(s.enabled_count),
    lastCheckedAt: s.last_checked_at ? new Date(s.last_checked_at).toISOString() : null,
    regionName,
  }
}

export async function getPublicMeta(
  sql: PublicationSql,
  input: { asOf?: string; now?: Date; publicEvidenceBaseUrl?: string | null } = {}
): Promise<PublicReadEnvelope<PublicMetaResponse>> {
  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    // The overall promo window over the Home scope predicate minus the
    // `valid_during @> asOf` line: the window is a property of the
    // publication, not of the day being viewed, so it ignores asOf entirely
    // and is not scoped by region. Bounds are inclusive dates as ::text
    // (the midnight-shift footgun noted on listCurrentOffers).
    const [rangeRow] = await tx`
      select
        min(lower(ov.valid_during))::text      as min_valid_from,
        max(upper(ov.valid_during) - 1)::text  as max_valid_until_inclusive
      ${currentOfferFromSql(tx, false)}
      where pc.withdrawn_at is null
        and ov.state = 'accepted'
        and cr.coverage_state = 'complete'
        and ss.public_visibility = 'public'`
    const range = rangeRow as {
      min_valid_from: string | null
      max_valid_until_inclusive: string | null
    }
    const promoRange: PublicMetaResponse['promoRange'] =
      range.min_valid_from !== null && range.max_valid_until_inclusive !== null
        ? { from: range.min_valid_from, to: range.max_valid_until_inclusive }
        : null
    const rows = await tx`
      select
        ret.id          as retailer_id,
        ret.slug        as retailer_slug,
        ret.name        as retailer_name,
        coalesce((
          select jsonb_agg(
            jsonb_build_object('id', rr.id, 'code', rr.code, 'name', rr.name)
            order by rr.name asc, rr.id asc
          )
          from app.retailer_regions rr
          where rr.retailer_id = ret.id
        ), '[]'::jsonb) as regions,
        coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'id', ss.id,
              'regionId', ss.region_id,
              'storeCode', ss.store_code,
              'name', ss.name,
              'lastCheckedAt', to_char(
                ${lastCheckedAtSql(tx)} at time zone 'UTC',
                'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
              )
            )
            order by ss.name asc, ss.id asc
          )
          from app.store_sources ss
          where ss.retailer_id = ret.id
            and ss.public_visibility = 'public'
            and ss.run_mode <> 'disabled'
        ), '[]'::jsonb) as store_sources
      from app.retailers ret
      where exists (
        select 1 from app.store_sources ss
        where ss.retailer_id = ret.id
          and ss.public_visibility = 'public'
          and ss.run_mode <> 'disabled'
      )
      order by ret.name asc, ret.id asc`

    const retailers = rows.map((raw) => {
      const r = raw as {
        retailer_id: string
        retailer_slug: string
        retailer_name: string
        regions: Array<{ id: string; code: string; name: string }>
        store_sources: Array<{
          id: string
          regionId: string | null
          storeCode: string
          name: string
          lastCheckedAt: string | null
        }>
      }
      return {
        id: r.retailer_id,
        slug: r.retailer_slug,
        name: r.retailer_name,
        regions: r.regions,
        storeSources: r.store_sources,
      }
    })
    const enabledPublicStoreCount = retailers.reduce((sum, ret) => sum + ret.storeSources.length, 0)
    const data: PublicMetaResponse = {
      asOf: clock.effectiveAsOf,
      nextTransitionAt: clock.nextTransitionAt,
      enabledPublicStoreCount,
      promoRange,
      retailers,
    }
    const etag = computePublicationEtag(
      clock,
      'GET:/api/v1/meta',
      { asOf: input.asOf ?? null },
      input.publicEvidenceBaseUrl
    )
    return { data, etag, nextTransitionAt: clock.nextTransitionAt }
  })
}

export async function getPublicHome(
  sql: PublicationSql,
  input: {
    regionId?: string
    asOf?: string
    /**
     * Inclusive range end paired with `asOf` (#1140): every section covers
     * offers active on at least one day of the WIB window `asOf..asOfTo`
     * (overlap). A degenerate range collapses to the single-date path.
     */
    asOfTo?: string
    now?: Date
    publicEvidenceBaseUrl?: string | null
  } = {}
): Promise<PublicReadEnvelope<PublicHomeResponse>> {
  const regionId = input.regionId ?? null
  // Same degenerate-range collapse as the offers endpoint (#1140).
  const effectiveAsOfTo =
    input.asOf !== undefined && input.asOfTo !== undefined && input.asOfTo !== input.asOf
      ? input.asOfTo
      : undefined
  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const scopeStats = await readScopeStats(tx, regionId)
    const predicate = currentOfferWhereSql(tx, {
      effectiveAsOf: clock.effectiveAsOf,
      effectiveAsOfTo,
      regionId,
    })

    const [countRow] = await tx`
      select
        count(distinct pc.offer_id)::int as total,
        count(distinct ov.product_id)::int as products
      ${currentOfferFromSql(tx, true)}
      where ${predicate}`
    const verifiedOfferCount = Number((countRow as { total: number }).total)
    const productCount = Number((countRow as { products: number }).products)

    const endingRows = await tx`
      select pc.offer_id
      ${currentOfferFromSql(tx, false)}
      where ${predicate}
      order by upper(ov.valid_during) asc, pc.offer_id asc
      limit 6`

    // The "Diskon terbesar" section: the top 6 reference-backed discounts in
    // the whole scope (same FROM and predicate as every other section), not
    // the top of the other Home sections. Eligibility and rounding mirror
    // the card's own rule (computeOfferDiscountPercent): shelf price, else
    // member; round((ref - price) / ref * 100) >= 1 with price > 0 and
    // ref > price. bigint columns cast to numeric so the division is not
    // integer division. Never padded below 6.
    const topDiscountRows = await tx`
      with candidates as (
        select
          pc.offer_id,
          ov.reference_amount as ref,
          coalesce(
            (select p1.amount from app.offer_version_prices p1 where p1.offer_version_id = ov.id and p1.basis = 'shelf'),
            (select p2.amount from app.offer_version_prices p2 where p2.offer_version_id = ov.id and p2.basis = 'member')
          ) as price
        ${currentOfferFromSql(tx, false)}
        where ${predicate}
          and ov.reference_basis is not null
          and ov.reference_amount is not null
      )
      select offer_id
      from candidates
      where price > 0 and ref > price
        and round((ref - price)::numeric / ref * 100) >= 1
      order by round((ref - price)::numeric / ref * 100) desc, (ref - price) desc, offer_id asc
      limit 6`

    const topDiscountIds = topDiscountRows.map((r) => (r as { offer_id: string }).offer_id)

    const newestRows = await tx`
      select pc.offer_id
      ${currentOfferFromSql(tx, false)}
      where ${predicate}
        and pc.offer_id <> all(${topDiscountIds}::uuid[])
      order by coalesce(ov.decided_at, ov.created_at) desc, pc.offer_id asc
      limit 6`

    const [validUntilRow] = await tx`
      select max(upper(ov.valid_during) - 1)::text as valid_until
      ${currentOfferFromSql(tx, false)}
      where ${predicate}`

    const endingIds = endingRows.map((r) => (r as { offer_id: string }).offer_id)
    const newestIds = newestRows.map((r) => (r as { offer_id: string }).offer_id)
    const validUntil = (validUntilRow as { valid_until: string | null }).valid_until
    const uniqueIds = [...new Set([...topDiscountIds, ...endingIds, ...newestIds])]
    const hydrated = await hydrateOffersByIds(tx, uniqueIds, input.publicEvidenceBaseUrl)
    const byId = new Map(hydrated.map((o) => [o.offerId, o]))
    const topDiscount = topDiscountIds.flatMap((id) => {
      const o = byId.get(id)
      return o ? [o] : []
    })
    const endingSoon = endingIds.flatMap((id) => {
      const o = byId.get(id)
      return o ? [o] : []
    })
    const newlyApproved = newestIds.flatMap((id) => {
      const o = byId.get(id)
      return o ? [o] : []
    })

    const campaignRows = await queryCampaignRows(tx, {
      effectiveAsOf: clock.effectiveAsOf,
      regionId,
      storeSourceId: null,
      status: 'current',
      cursor: null,
      limit: 6,
    })
    const campaigns = campaignRows.map((row) =>
      mapCampaignSummary(row, input.publicEvidenceBaseUrl)
    )

    const data: PublicHomeResponse = {
      scope: {
        regionId,
        regionName: scopeStats.regionName,
        enabledPublicStoreCount: scopeStats.enabledPublicStoreCount,
        asOf: clock.effectiveAsOf,
        nextTransitionAt: clock.nextTransitionAt,
        lastCheckedAt: scopeStats.lastCheckedAt,
        verifiedOfferCount,
        productCount,
        validUntil,
      },
      topDiscount,
      endingSoon,
      newlyApproved,
      campaigns,
    }
    const etag = computePublicationEtag(
      clock,
      'GET:/api/v1/home',
      { regionId, asOf: input.asOf ?? null, asOfTo: effectiveAsOfTo ?? null },
      input.publicEvidenceBaseUrl
    )
    return { data, etag, nextTransitionAt: clock.nextTransitionAt }
  })
}

async function readOfferFallback(
  tx: PublicationTx,
  opts: {
    effectiveAsOf: string
    effectiveAsOfTo?: string
    regionId: string | null
    storeSourceId: string | null
    storeIds?: readonly string[]
    campaignId: string | null
    productId: string | null
    memberOnly: boolean
    categorySlug: string
    categorySlugs: string[]
    publicEvidenceBaseUrl?: string | null
  }
): Promise<PublicOffersFallback | null> {
  const where = currentOfferWhereSql(tx, {
    effectiveAsOf: opts.effectiveAsOf,
    effectiveAsOfTo: opts.effectiveAsOfTo,
    regionId: opts.regionId,
    storeSourceId: opts.storeSourceId,
    storeIds: opts.storeIds,
    campaignId: opts.campaignId,
    productId: opts.productId,
    memberOnly: opts.memberOnly,
    categorySlug: opts.categorySlug,
    categorySlugs: opts.categorySlugs,
  })
  const [countRow] = await tx`
    select count(distinct pc.offer_id)::int as total
    ${currentOfferFromSql(tx, true)}
    where ${where}`
  const rows = (await tx`
    select pc.offer_id
    ${currentOfferFromSql(tx, true)}
    where ${where}
    order by upper(ov.valid_during) asc, pc.offer_id asc
    limit 6`) as unknown as Array<{ offer_id: string }>
  const items = await hydrateOffersByIds(
    tx,
    rows.map((r) => r.offer_id),
    opts.publicEvidenceBaseUrl
  )
  if (items.length === 0) return null
  return {
    categorySlug: opts.categorySlug,
    totalVerifiedInScope: Number((countRow as { total: number }).total),
    items,
  }
}

async function readOfferCategoryCounts(
  tx: PublicationTx,
  opts: {
    effectiveAsOf: string
    effectiveAsOfTo?: string
    regionId: string | null
    storeSourceId: string | null
    storeIds?: readonly string[]
    campaignId: string | null
    productId: string | null
    memberOnly: boolean
    categorySlugs?: string[] | null
    searchLexiconTokens?: ExpandedSearchToken[] | null
  }
): Promise<PublicOfferCategoryCount[]> {
  const where = currentOfferWhereSql(tx, {
    effectiveAsOf: opts.effectiveAsOf,
    effectiveAsOfTo: opts.effectiveAsOfTo,
    regionId: opts.regionId,
    storeSourceId: opts.storeSourceId,
    storeIds: opts.storeIds,
    campaignId: opts.campaignId,
    productId: opts.productId,
    memberOnly: opts.memberOnly,
    categorySlugs: opts.categorySlugs ?? null,
    searchLexiconTokens: opts.searchLexiconTokens ?? undefined,
  })
  const rows = (await tx`
    select prod.category_slug as slug, count(distinct pc.offer_id)::int as offer_count
    ${currentOfferFromSql(tx, true)}
    where ${where}
      and prod.category_slug is not null
    group by prod.category_slug
    order by offer_count desc, slug asc`) as unknown as Array<{
    slug: string
    offer_count: number
  }>
  return rows.map((row) => ({
    slug: row.slug,
    count: Number(row.offer_count),
  }))
}

async function readOfferSuggestions(
  tx: PublicationTx,
  opts: {
    effectiveAsOf: string
    effectiveAsOfTo?: string
    regionId: string | null
    storeSourceId: string | null
    storeIds?: readonly string[]
    campaignId: string | null
    productId: string | null
    memberOnly: boolean
    categorySlugs: string[]
  }
): Promise<PublicOfferSuggestion[]> {
  const matches: PublicOfferSuggestion[] = []
  for (const term of lexiconSearchTerms()) {
    const where = currentOfferWhereSql(tx, {
      effectiveAsOf: opts.effectiveAsOf,
      effectiveAsOfTo: opts.effectiveAsOfTo,
      regionId: opts.regionId,
      storeSourceId: opts.storeSourceId,
      storeIds: opts.storeIds,
      campaignId: opts.campaignId,
      productId: opts.productId,
      memberOnly: opts.memberOnly,
      categorySlugs: opts.categorySlugs,
      searchLexiconTokens: expandSearchTokens(term),
    })
    const [countRow] = await tx`
      select count(distinct pc.offer_id)::int as total
      ${currentOfferFromSql(tx, true)}
      where ${where}`
    const count = Number((countRow as { total: number }).total)
    if (count > 0) matches.push({ term, label: searchTermLabel(term), count })
  }
  // Code-unit tie-break, not localeCompare: ICU collation differs across
  // runtimes and the 5-term cut must be deterministic.
  matches.sort((a, b) => b.count - a.count || (a.term < b.term ? -1 : a.term > b.term ? 1 : 0))
  return matches.slice(0, 5)
}

export async function queryPublicOffers(
  sql: PublicationSql,
  input: QueryPublicOffersInput = {}
): Promise<PublicReadEnvelope<PublicOffersResponse>> {
  const limit = Math.max(1, Math.min(50, input.limit ?? 20))
  const expandedTokens = expandSearchTokens(input.q)
  // Effective sort: relevance is the default only when the query has tokens;
  // an explicit sort always wins.
  const sort: OfferSort = input.sort ?? (expandedTokens.length > 0 ? 'relevance' : 'ending_soon')
  const decodedCursor = decodeOfferCursor(input.cursor, sort)
  const regionId = input.regionId ?? null
  // Multi-store filter: the single id and the list combine into one deduped
  // array; empty means unfiltered.
  const storeIds = [
    ...new Set(
      [input.storeSourceId, ...(input.storeSourceIds ?? [])].filter(
        (id): id is string => typeof id === 'string' && id.length > 0
      )
    ),
  ]
  const storeSourceId = storeIds.length === 1 ? storeIds[0] : null
  const campaignId = input.campaignId ?? null
  const productId = input.productId ?? null
  const memberOnly = input.memberOnly === true
  const categorySlugs = normalizeCategorySlugs(input.category)
  const activeCategorySlugs = categorySlugs.length > 0 ? categorySlugs : null
  // Same whitespace-collapsing normalization the tokens use (#1056 B2), so a
  // double-space query can still match a product name at rank 0.
  const trimmedQuery = normalizeSearchTerm(input.q ?? '')
  const directCategorySlugs = [
    ...new Set(
      expandedTokens
        .map((token) => token.directCategorySlug)
        .filter((slug): slug is string => slug !== null)
    ),
  ]

  // Range anchor (#1140): the range start wins over `asOf`, and a degenerate
  // one-day range (`from === to`) collapses to the single-date path so its
  // results, meta and ETag are byte-identical to `asOf` alone.
  const requestedAsOf = input.asOfRange?.from ?? input.asOf
  const requestedAsOfTo = input.asOfRange?.to
  const effectiveRange =
    requestedAsOf !== undefined &&
    requestedAsOfTo !== undefined &&
    requestedAsOfTo !== requestedAsOf
      ? { from: requestedAsOf, to: requestedAsOfTo }
      : undefined
  const effectiveAsOfTo = effectiveRange?.to

  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, requestedAsOf, input.now)
    const scopeStats = await readScopeStats(tx, regionId)
    const baseWhere = currentOfferWhereSql(tx, {
      effectiveAsOf: clock.effectiveAsOf,
      effectiveAsOfTo,
      regionId,
      storeSourceId,
      storeIds,
      campaignId,
      productId,
      memberOnly,
      categorySlugs: activeCategorySlugs,
      searchLexiconTokens: expandedTokens,
    })

    const [countRow] = await tx`
      select count(distinct pc.offer_id)::int as total
      ${currentOfferFromSql(tx, true)}
      where ${baseWhere}`
    const totalVerifiedInScope = Number((countRow as { total: number }).total)

    // First-page category facets: every active filter except the category
    // filter, uncategorised offers excluded. Present even when the filtered
    // first page is empty so the web can offer the other available groups.
    let categoryCounts: PublicOfferCategoryCount[] | undefined
    if (decodedCursor === null) {
      categoryCounts = await readOfferCategoryCounts(tx, {
        effectiveAsOf: clock.effectiveAsOf,
        effectiveAsOfTo,
        regionId,
        storeSourceId,
        storeIds,
        campaignId,
        productId,
        memberOnly,
        searchLexiconTokens: expandedTokens,
      })
    }

    let pageRows: Array<{ offer_id: string; sort_key: string; rank?: number }>
    if (sort === 'ending_soon') {
      const cKey = decodedCursor?.k ?? null
      const cId = decodedCursor?.id ?? null
      pageRows = (await tx`
        select pc.offer_id, upper(ov.valid_during)::text as sort_key
        ${currentOfferFromSql(tx, true)}
        where ${baseWhere}
          and (${cKey}::date is null or (upper(ov.valid_during), pc.offer_id) > (${cKey}::date, ${cId}::uuid))
        order by upper(ov.valid_during) asc, pc.offer_id asc
        limit ${limit + 1}`) as unknown as Array<{ offer_id: string; sort_key: string }>
    } else if (sort === 'relevance') {
      const cKey = decodedCursor?.k ?? null
      const cId = decodedCursor?.id ?? null
      const cRank = decodedCursor?.r ?? null
      const rankSql = offerRelevanceRankSql(tx, {
        trimmedQuery,
        tokens: expandedTokens,
        directCategorySlugs,
      })
      pageRows = (await tx`
        with candidates as (
          select
            pc.offer_id,
            upper(ov.valid_during)::text as sort_key,
            ${rankSql} as relevance_rank
          ${currentOfferFromSql(tx, true)}
          where ${baseWhere}
        )
        select offer_id, sort_key, relevance_rank as rank
        from candidates
        where ${cRank}::int is null
          or (relevance_rank, sort_key::date, offer_id) > (${cRank}::int, ${cKey}::date, ${cId}::uuid)
        order by relevance_rank asc, sort_key::date asc, offer_id asc
        limit ${limit + 1}`) as unknown as Array<{
        offer_id: string
        sort_key: string
        rank: number
      }>
    } else if (sort === 'newest') {
      const cKey = decodedCursor?.k ?? null
      const cId = decodedCursor?.id ?? null
      pageRows = (await tx`
        select
          pc.offer_id,
          to_char(coalesce(ov.decided_at, ov.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as sort_key
        ${currentOfferFromSql(tx, true)}
        where ${baseWhere}
          and (
            ${cKey}::timestamptz is null
            or coalesce(ov.decided_at, ov.created_at) < ${cKey}::timestamptz
            or (coalesce(ov.decided_at, ov.created_at) = ${cKey}::timestamptz and pc.offer_id > ${cId}::uuid)
          )
        order by coalesce(ov.decided_at, ov.created_at) desc, pc.offer_id asc
        limit ${limit + 1}`) as unknown as Array<{ offer_id: string; sort_key: string }>
    } else {
      const cKey = decodedCursor?.k ?? null
      const cId = decodedCursor?.id ?? null
      const cmp =
        sort === 'price_asc'
          ? tx`sort_price > ${cKey}::bigint or (sort_price = ${cKey}::bigint and offer_id > ${cId}::uuid)`
          : tx`sort_price < ${cKey}::bigint or (sort_price = ${cKey}::bigint and offer_id > ${cId}::uuid)`
      const orderDir = sort === 'price_asc' ? tx`sort_price asc` : tx`sort_price desc`
      pageRows = (await tx`
        with candidates as (
          select
            pc.offer_id,
            coalesce(
              (select p1.amount from app.offer_version_prices p1 where p1.offer_version_id = ov.id and p1.basis = 'shelf'),
              (select p2.amount from app.offer_version_prices p2 where p2.offer_version_id = ov.id and p2.basis = 'member')
            ) as sort_price
          ${currentOfferFromSql(tx, true)}
          where ${baseWhere}
        )
        select offer_id, sort_price::text as sort_key
        from candidates
        where ${cKey}::bigint is null or (${cmp})
        order by ${orderDir}, offer_id asc
        limit ${limit + 1}`) as unknown as Array<{ offer_id: string; sort_key: string }>
    }

    const hasMore = pageRows.length > limit
    const slice = hasMore ? pageRows.slice(0, limit) : pageRows
    const offerIds = slice.map((r) => r.offer_id)
    const items = await hydrateOffersByIds(tx, offerIds, input.publicEvidenceBaseUrl)
    const last = slice.at(-1)
    const nextCursor =
      hasMore && last !== undefined
        ? sort === 'relevance'
          ? encodeCursor({
              s: sort,
              r: last.rank ?? 2,
              k: last.sort_key,
              id: last.offer_id,
            })
          : encodeCursor({ s: sort, k: last.sort_key, id: last.offer_id })
        : null

    let fallback: PublicOffersFallback | undefined
    let suggestions: PublicOfferSuggestion[] | undefined
    let suggestionCategories: PublicOfferCategoryCount[] | undefined
    // Fallback and suggestions are for an empty first page only (#1056 B1):
    // an empty later cursor page stays empty with no extra queries.
    if (items.length === 0 && decodedCursor === null) {
      const fallbackCategory = fallbackCategoryForQuery(input.q)
      if (fallbackCategory !== null) {
        const resolvedFallback = await readOfferFallback(tx, {
          effectiveAsOf: clock.effectiveAsOf,
          effectiveAsOfTo,
          regionId,
          storeSourceId,
          storeIds,
          campaignId,
          productId,
          memberOnly,
          categorySlug: fallbackCategory,
          categorySlugs,
          publicEvidenceBaseUrl: input.publicEvidenceBaseUrl,
        })
        if (resolvedFallback !== null) fallback = resolvedFallback
      }
      // Suggestions only answer a query miss (#1136): a filter-only empty
      // scope already has zero live lexicon terms, so skipping the ten counts
      // avoids pointless queries and keeps suggestions off query-less misses.
      if (fallback === undefined && trimmedQuery.length > 0) {
        const resolvedSuggestions = await readOfferSuggestions(tx, {
          effectiveAsOf: clock.effectiveAsOf,
          effectiveAsOfTo,
          regionId,
          storeSourceId,
          storeIds,
          campaignId,
          productId,
          memberOnly,
          categorySlugs,
        })
        if (resolvedSuggestions.length > 0) suggestions = resolvedSuggestions
        // Category recovery (#1136): relax both query and category so a query
        // miss can still point at categories that have live offers under the
        // active date/range/store/region scope.
        const resolvedCategories = await readOfferCategoryCounts(tx, {
          effectiveAsOf: clock.effectiveAsOf,
          effectiveAsOfTo,
          regionId,
          storeSourceId,
          storeIds,
          campaignId,
          productId,
          memberOnly,
        })
        if (resolvedCategories.length > 0) suggestionCategories = resolvedCategories
      }
    }

    const data: PublicOffersResponse = {
      items,
      pageInfo: { hasMore, nextCursor, limit },
      meta: {
        asOf: clock.effectiveAsOf,
        nextTransitionAt: clock.nextTransitionAt,
        totalVerifiedInScope,
        lastCheckedAt: scopeStats.lastCheckedAt,
        enabledPublicStoreCount: scopeStats.enabledPublicStoreCount,
      },
      ...(fallback !== undefined ? { fallback } : {}),
      ...(suggestions !== undefined ? { suggestions } : {}),
      ...(categoryCounts !== undefined ? { categoryCounts } : {}),
      ...(suggestionCategories !== undefined ? { suggestionCategories } : {}),
    }
    const etag = computePublicationEtag(
      clock,
      'GET:/api/v1/offers',
      {
        regionId,
        storeSourceId,
        // The merged multi-store list is the real filter identity: two calls
        // with the same set (in any order or via the single id) share a
        // validator.
        storeIds: [...storeIds].sort().join(',') || null,
        campaignId,
        productId,
        q: input.q?.trim() || null,
        category: activeCategorySlugs ? activeCategorySlugs.join(',') : null,
        memberOnly,
        sort,
        asOf: requestedAsOf ?? null,
        // Range end enters the ETag so two windows sharing a start never
        // share one validator (#1140). Degenerate ranges collapsed above leave
        // this null, matching the single-date ETag.
        asOfTo: effectiveAsOfTo ?? null,
        limit,
        cursor: input.cursor ?? null,
      },
      input.publicEvidenceBaseUrl
    )
    return { data, etag, nextTransitionAt: clock.nextTransitionAt }
  })
}

async function queryCampaignRows(
  tx: PublicationTx,
  opts: {
    effectiveAsOf: string
    regionId: string | null
    storeSourceId: string | null
    status: CampaignStatusFilter
    cursor: DecodedCursor<CampaignStatusFilter> | null
    limit: number
    campaignId?: string
  }
): Promise<RawCampaignRow[]> {
  const cKey = opts.cursor?.k ?? null
  const cId = opts.cursor?.id ?? null
  const rows = await tx`
    with latest_complete as (
      select distinct on (c.id)
        c.id                   as campaign_id,
        cr.id                  as campaign_revision_id,
        ss.id                  as store_source_id,
        ss.name                as store_name,
        ss.region_id           as store_region_id,
        ret.id                 as retailer_id,
        ret.slug               as retailer_slug,
        ret.name               as retailer_name,
        c.source_campaign_ref  as source_campaign_ref,
        coalesce(cr.title, c.source_campaign_ref) as title,
        cr.valid_during        as rev_valid_during,
        cr.discovered_pages    as page_count,
        cr.created_at          as created_at
      from app.campaigns c
      join app.campaign_revisions cr on cr.campaign_id = c.id
      join app.store_sources ss on ss.id = c.store_source_id
      join app.retailers ret on ret.id = ss.retailer_id
      where cr.coverage_state = 'complete'
        and ss.public_visibility = 'public'
        and (${opts.campaignId ?? null}::uuid is null or c.id = ${opts.campaignId ?? null}::uuid)
        and (${opts.storeSourceId}::uuid is null or c.store_source_id = ${opts.storeSourceId}::uuid)
      order by c.id, cr.revision_no desc
    ),
    enriched as (
      select
        lc.*,
        stats.total_pointers,
        stats.withdrawn_pointers,
        stats.active_non_withdrawn_pointers,
        stats.active_current_pointers,
        stats.verified_offer_count,
        stats.nonwithdrawn_offer_count,
        stats.has_region_offer,
        coalesce(lower(lc.rev_valid_during), stats.offer_min_lower) as eff_lower,
        coalesce(upper(lc.rev_valid_during), stats.offer_max_upper) as eff_upper,
        cover.sha256_hex as cover_sha256_hex,
        cover.mime_type  as cover_mime_type,
        cover.source_url as cover_source_url,
        cover.attribution as cover_attribution
      from latest_complete lc
      cross join lateral (
        select
          count(*)::int as total_pointers,
          count(*) filter (where pc.withdrawn_at is not null)::int as withdrawn_pointers,
          count(*) filter (where pc.withdrawn_at is null)::int as active_non_withdrawn_pointers,
          count(*) filter (
            where pc.withdrawn_at is null
              and ov.valid_during @> ${opts.effectiveAsOf}::date
          )::int as active_current_pointers,
          count(*) filter (
            where pc.withdrawn_at is null
              and ov.valid_during @> ${opts.effectiveAsOf}::date
              and (${opts.regionId}::uuid is null or exists (
                select 1 from app.offer_version_regions r2
                where r2.offer_version_id = ov.id
                  and r2.retailer_region_id = ${opts.regionId}::uuid
              ))
          )::int as verified_offer_count,
          -- Archived/upcoming campaign pages still show the brochure's
          -- products, so their card count includes every live (non-withdrawn)
          -- published pointer for the revision within the selected region.
          count(*) filter (
            where pc.withdrawn_at is null
              and (${opts.regionId}::uuid is null or exists (
                select 1 from app.offer_version_regions r4
                where r4.offer_version_id = ov.id
                  and r4.retailer_region_id = ${opts.regionId}::uuid
              ))
          )::int as nonwithdrawn_offer_count,
          count(*) filter (
            where ${opts.regionId}::uuid is not null and exists (
              select 1 from app.offer_version_regions r3
              where r3.offer_version_id = ov.id
                and r3.retailer_region_id = ${opts.regionId}::uuid
            )
          ) > 0 as has_region_offer,
          min(lower(ov.valid_during)) filter (where pc.withdrawn_at is null) as offer_min_lower,
          max(upper(ov.valid_during)) filter (where pc.withdrawn_at is null) as offer_max_upper
        from app.published_current pc
        join app.offer_versions ov on ov.id = pc.offer_version_id
        where ov.campaign_revision_id = lc.campaign_revision_id
          and ov.state = 'accepted'
      ) stats
      left join lateral (
        select
          encode(ea.sha256, 'hex') as sha256_hex,
          ea.mime_type as mime_type,
          ea.source_url as source_url,
          ea.attribution as attribution
        from app.campaign_pages cp
        join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256 and ea.visibility = 'public'
        where cp.campaign_revision_id = lc.campaign_revision_id
        order by cp.page_no asc
        limit 1
      ) cover on true
    ),
    classified as (
      select
        e.*,
        case
          when e.total_pointers > 0 and e.withdrawn_pointers = e.total_pointers then 'withdrawn'
          when e.active_current_pointers > 0 then 'current'
          when e.rev_valid_during is not null
               and e.rev_valid_during @> ${opts.effectiveAsOf}::date
               and e.active_non_withdrawn_pointers = 0 then 'current'
          when e.eff_lower is not null and e.eff_lower > ${opts.effectiveAsOf}::date then 'upcoming'
          else 'ended'
        end as status
      from enriched e
      where (
        ${opts.regionId}::uuid is null
        or (e.total_pointers > 0 and e.has_region_offer)
      )
        -- A brochure whose product list is permanently empty is never listed
        -- or readable (owner 2027-01-01): a revision with zero non-withdrawn
        -- accepted pointers (never published, or every pointer withdrawn)
        -- would render an empty products tab that expiry cannot explain.
        -- Expired brochures keep those pointers, so they stay listed and
        -- readable in the archive.
        and e.nonwithdrawn_offer_count > 0
    )
    select
      campaign_id,
      campaign_revision_id,
      store_source_id,
      store_name,
      retailer_id,
      retailer_slug,
      retailer_name,
      source_campaign_ref,
      title,
      eff_lower::text as valid_from,
      eff_upper::text as valid_until,
      case when eff_upper is not null then (eff_upper - 1)::text else null end as valid_until_inclusive,
      status,
      page_count,
      case
        when status = 'current' then verified_offer_count
        else nonwithdrawn_offer_count
      end as verified_offer_count,
      cover_sha256_hex,
      cover_mime_type,
      cover_source_url,
      cover_attribution,
      created_at,
      to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at_key
    from classified
    where (${opts.status === 'all'} or status = ${opts.status})
      and (
        ${cKey}::timestamptz is null
        or created_at < ${cKey}::timestamptz
        or (created_at = ${cKey}::timestamptz and campaign_id > ${cId}::uuid)
      )
    order by created_at desc, campaign_id asc
    limit ${opts.limit}`
  return rows as unknown as RawCampaignRow[]
}

export async function queryPublicCampaigns(
  sql: PublicationSql,
  input: {
    regionId?: string
    storeSourceId?: string
    status?: CampaignStatusFilter
    asOf?: string
    limit?: number
    cursor?: string
    now?: Date
    publicEvidenceBaseUrl?: string | null
  } = {}
): Promise<PublicReadEnvelope<PublicCampaignsResponse>> {
  const status: CampaignStatusFilter = input.status ?? 'current'
  const limit = Math.max(1, Math.min(50, input.limit ?? 20))
  const decodedCursor = decodeCampaignCursor(input.cursor, status)
  const regionId = input.regionId ?? null
  const storeSourceId = input.storeSourceId ?? null

  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const rows = await queryCampaignRows(tx, {
      effectiveAsOf: clock.effectiveAsOf,
      regionId,
      storeSourceId,
      status,
      cursor: decodedCursor,
      limit: limit + 1,
    })
    const hasMore = rows.length > limit
    const slice = hasMore ? rows.slice(0, limit) : rows
    const items = slice.map((r) => mapCampaignSummary(r, input.publicEvidenceBaseUrl))
    const last = slice.at(-1)
    const nextCursor =
      hasMore && last !== undefined
        ? encodeCursor({ s: status, k: last.created_at_key, id: last.campaign_id })
        : null

    const data: PublicCampaignsResponse = {
      items,
      pageInfo: { hasMore, nextCursor, limit },
      meta: {
        asOf: clock.effectiveAsOf,
        nextTransitionAt: clock.nextTransitionAt,
      },
    }
    const etag = computePublicationEtag(
      clock,
      'GET:/api/v1/campaigns',
      {
        regionId,
        storeSourceId,
        status,
        asOf: input.asOf ?? null,
        limit,
        cursor: input.cursor ?? null,
      },
      input.publicEvidenceBaseUrl
    )
    return { data, etag, nextTransitionAt: clock.nextTransitionAt }
  })
}

export async function getPublicCampaignById(
  sql: PublicationSql,
  input: {
    campaignId: string
    regionId?: string
    asOf?: string
    limit?: number
    cursor?: string
    now?: Date
    publicEvidenceBaseUrl?: string | null
  }
): Promise<PublicReadEnvelope<PublicCampaignDetailResponse> | null> {
  const limit = Math.max(1, Math.min(50, input.limit ?? 20))
  const decodedCursor = decodeOfferCursor(input.cursor, 'ending_soon')
  const regionId = input.regionId ?? null

  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const campaignRows = await queryCampaignRows(tx, {
      effectiveAsOf: clock.effectiveAsOf,
      regionId: null,
      storeSourceId: null,
      status: 'all',
      cursor: null,
      limit: 1,
      campaignId: input.campaignId,
    })
    const rawCampaign = campaignRows[0]
    if (rawCampaign === undefined) {
      return null
    }
    const campaign = mapCampaignSummary(rawCampaign, input.publicEvidenceBaseUrl)
    const pageRows = await tx`
      select
        cp.id as page_id,
        cp.page_no as page_no,
        encode(ea.sha256, 'hex') as sha256_hex,
        ea.mime_type as mime_type,
        ea.source_url as source_url,
        ea.attribution as attribution
      from app.campaign_pages cp
      join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256 and ea.visibility = 'public'
      where cp.campaign_revision_id = ${campaign.campaignRevisionId}::uuid
      order by cp.page_no asc`

    const pages: CampaignPageEvidence[] = pageRows.map((raw) => {
      const r = raw as {
        page_id: string
        page_no: number
        sha256_hex: string
        mime_type: string
        source_url: string | null
        attribution: string | null
      }
      return {
        pageId: r.page_id,
        pageNo: Number(r.page_no),
        sha256Hex: r.sha256_hex,
        url: buildEvidenceUrl(input.publicEvidenceBaseUrl, r.sha256_hex),
        mimeType: r.mime_type,
        sourceUrl: r.source_url,
        attribution: r.attribution,
      }
    })

    let offers: PublicOffer[] = []
    let hasMore = false
    let nextCursor: string | null = null
    // A published brochure remains readable when it is not currently running:
    // its product list is part of the brochure evidence. Keep withdrawn and
    // superseded versions hidden, but skip the as-of validity window.
    const includePublishedBrochureOffers = campaign.status !== 'current'
    const predicate = currentOfferWhereSql(tx, {
      effectiveAsOf: clock.effectiveAsOf,
      regionId,
      campaignRevisionId: campaign.campaignRevisionId,
      ignoreValidity: includePublishedBrochureOffers,
    })

    const cKey = decodedCursor?.k ?? null
    const cId = decodedCursor?.id ?? null
    const offerPageRows = (await tx`
      select pc.offer_id, upper(ov.valid_during)::text as sort_key
      ${currentOfferFromSql(tx, false)}
      where ${predicate}
        and (${cKey}::date is null or (upper(ov.valid_during), pc.offer_id) > (${cKey}::date, ${cId}::uuid))
      order by upper(ov.valid_during) asc, pc.offer_id asc
      limit ${limit + 1}`) as unknown as Array<{ offer_id: string; sort_key: string }>

    hasMore = offerPageRows.length > limit
    const slice = hasMore ? offerPageRows.slice(0, limit) : offerPageRows
    offers = await hydrateOffersByIds(
      tx,
      slice.map((r) => r.offer_id),
      input.publicEvidenceBaseUrl
    )
    const last = slice.at(-1)
    nextCursor =
      hasMore && last !== undefined
        ? encodeCursor({ s: 'ending_soon', k: last.sort_key, id: last.offer_id })
        : null

    // Exact size of the union the per-page offer endpoints expose. The
    // campaign summary count is not page-restricted (offers whose source tile
    // does not map to a public page still count there), so Products shows this
    // page-scoped total instead of fanning out page offer requests (B1).
    const [pageOfferCountRow] = (await tx`
      select count(distinct pc.offer_id)::int as cnt
      ${currentOfferFromSql(tx, false)}
      join app.offers off on off.id = ov.offer_id
      join app.source_tiles st on st.id = off.source_tile_id
      join app.campaign_pages cp on cp.id = st.page_id
      join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256 and ea.visibility = 'public'
      where ${predicate}
        and cp.campaign_revision_id = ${campaign.campaignRevisionId}::uuid`) as unknown as Array<{
      cnt: number
    }>
    const pageOfferCount = Number(pageOfferCountRow?.cnt ?? 0)

    if (regionId !== null) {
      const [regCount] = await tx`
        select count(distinct pc.offer_id)::int as cnt
        ${currentOfferFromSql(tx, false)}
        where ${predicate}`
      campaign.verifiedOfferCount = Number((regCount as { cnt: number }).cnt)
    }

    const data: PublicCampaignDetailResponse = {
      status: campaign.status,
      campaign,
      pages,
      offers,
      pageOfferCount,
      pageInfo: { hasMore, nextCursor, limit },
      meta: {
        asOf: clock.effectiveAsOf,
        nextTransitionAt: clock.nextTransitionAt,
      },
    }
    const etag = computePublicationEtag(
      clock,
      `GET:/api/v1/campaigns/${input.campaignId}`,
      {
        regionId,
        asOf: input.asOf ?? null,
        limit,
        cursor: input.cursor ?? null,
      },
      input.publicEvidenceBaseUrl
    )
    return { data, etag, nextTransitionAt: clock.nextTransitionAt }
  })
}

export async function getPublicCampaignPageOffers(
  sql: PublicationSql,
  input: {
    campaignId: string
    pageNo: number
    regionId?: string
    asOf?: string
    now?: Date
    publicEvidenceBaseUrl?: string | null
  }
): Promise<PublicReadEnvelope<PublicCampaignPageOffersResponse> | null> {
  const regionId = input.regionId ?? null

  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const campaignRows = await queryCampaignRows(tx, {
      effectiveAsOf: clock.effectiveAsOf,
      regionId: null,
      storeSourceId: null,
      status: 'all',
      cursor: null,
      limit: 1,
      campaignId: input.campaignId,
    })
    const rawCampaign = campaignRows[0]
    if (rawCampaign === undefined) {
      return null
    }
    const campaign = mapCampaignSummary(rawCampaign, input.publicEvidenceBaseUrl)
    const pageRows = await tx`
      select cp.id as page_id, cp.page_no as page_no
      from app.campaign_pages cp
      join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256 and ea.visibility = 'public'
      where cp.campaign_revision_id = ${campaign.campaignRevisionId}::uuid
        and cp.page_no = ${input.pageNo}::int`
    const pageRow = pageRows[0] as { page_id: string; page_no: number } | undefined
    if (pageRow === undefined) {
      return null
    }

    // Inactive campaigns still expose the products printed on their brochure
    // pages; only the validity window is skipped, never the publication state
    // (withdrawn versions and unpublished revisions remain hidden).
    const predicate = currentOfferWhereSql(tx, {
      effectiveAsOf: clock.effectiveAsOf,
      regionId,
      campaignRevisionId: campaign.campaignRevisionId,
      ignoreValidity: campaign.status !== 'current',
    })
    const offerRows = (await tx`
      select pc.offer_id
      ${currentOfferFromSql(tx, false)}
      join app.offers off on off.id = ov.offer_id
      join app.source_tiles st on st.id = off.source_tile_id
      where ${predicate}
        and st.page_id = ${pageRow.page_id}::uuid
      order by st.tile_no asc, off.source_line asc, pc.offer_id asc`) as unknown as Array<{
      offer_id: string
    }>
    const offers = await hydrateOffersByIds(
      tx,
      offerRows.map((r) => r.offer_id),
      input.publicEvidenceBaseUrl
    )

    const data: PublicCampaignPageOffersResponse = {
      campaignId: campaign.campaignId,
      campaignRevisionId: campaign.campaignRevisionId,
      pageId: pageRow.page_id,
      pageNo: Number(pageRow.page_no),
      offers,
      meta: {
        asOf: clock.effectiveAsOf,
        nextTransitionAt: clock.nextTransitionAt,
      },
    }
    const etag = computePublicationEtag(
      clock,
      `GET:/api/v1/campaigns/${input.campaignId}/pages/${input.pageNo}/offers`,
      {
        regionId,
        asOf: input.asOf ?? null,
      },
      input.publicEvidenceBaseUrl
    )
    return { data, etag, nextTransitionAt: clock.nextTransitionAt }
  })
}

export async function getPublicProductById(
  sql: PublicationSql,
  input: {
    productId: string
    regionId?: string
    area?: JabodetabekAreaCode
    asOf?: string
    now?: Date
    publicEvidenceBaseUrl?: string | null
  }
): Promise<PublicReadEnvelope<PublicProductDetailResponse> | null> {
  const regionId = input.regionId ?? null
  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const prodRows = await tx`
      select
        p.id,
        p.name,
        p.brand,
        p.size_label,
        p.pack_label,
        p.variant,
        p.category_slug,
        encode(prod_img.sha256, 'hex') as image_sha256_hex,
        prod_img.mime_type as image_mime_type,
        prod_img.attribution as image_attribution,
        p.image_kind::text as image_kind
      from app.products p
      left join app.evidence_assets prod_img on prod_img.sha256 = p.image_sha256 and prod_img.visibility = 'public'
      where p.id = ${input.productId}::uuid
        and p.merged_into_product_id is null`
    const prodRow = prodRows[0] as
      | {
          id: string
          name: string
          brand: string | null
          size_label: string | null
          pack_label: string | null
          variant: string | null
          category_slug: string | null
          image_sha256_hex: string | null
          image_mime_type: string | null
          image_attribution: string | null
          image_kind: PublicProductImageKind | null
        }
      | undefined
    if (prodRow === undefined) {
      return null
    }

    const pointerRows = await tx`
      select
        pc.offer_id,
        pc.withdrawn_at,
        ov.valid_during @> ${clock.effectiveAsOf}::date as in_window,
        upper(ov.valid_during) <= ${clock.effectiveAsOf}::date as is_expired,
        (upper(ov.valid_during) - 1)::text as valid_until_inclusive,
        case when ${regionId}::uuid is null then true else exists (
          select 1 from app.offer_version_regions r2
          where r2.offer_version_id = ov.id
            and r2.retailer_region_id = ${regionId}::uuid
        ) end as matches_region
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id
      where ov.product_id = ${input.productId}::uuid
        and ov.state = 'accepted'
        and cr.coverage_state = 'complete'
        and ss.public_visibility = 'public'
      order by upper(ov.valid_during) asc, pc.offer_id asc`

    const pointers = pointerRows as unknown as Array<{
      offer_id: string
      withdrawn_at: Date | null
      in_window: boolean
      is_expired: boolean
      valid_until_inclusive: string
      matches_region: boolean
    }>
    const scoped = regionId !== null ? pointers.filter((p) => p.matches_region) : pointers
    if (scoped.length === 0) {
      return null
    }

    const currentOfferIds = scoped
      .filter((p) => p.withdrawn_at === null && p.in_window)
      .map((p) => p.offer_id)

    const currentOffers = await hydrateOffersByIds(tx, currentOfferIds, input.publicEvidenceBaseUrl)

    let status: PublicProductStatus
    let lastKnownValidUntilInclusive: string | null = null

    if (currentOffers.length > 0) {
      status = 'current'
      lastKnownValidUntilInclusive =
        currentOffers
          .map((o) => o.validUntilInclusive)
          .sort()
          .at(-1) ?? null
    } else {
      const expiredPointers = scoped.filter((p) => p.withdrawn_at === null && p.is_expired)
      const withdrawnPointers = scoped.filter((p) => p.withdrawn_at !== null)
      if (expiredPointers.length > 0) {
        status = 'expired'
        lastKnownValidUntilInclusive =
          expiredPointers
            .map((p) => p.valid_until_inclusive)
            .sort()
            .at(-1) ?? null
      } else if (withdrawnPointers.length === scoped.length) {
        status = 'withdrawn'
        lastKnownValidUntilInclusive = null
      } else {
        // Only upcoming (not-yet-started) pointers exist at effectiveAsOf: fail closed as 404.
        return null
      }
    }

    const areaCode: JabodetabekAreaCode = input.area ?? 'dki-jakarta'
    const [scopeStats, benchmarkMap, benchVer] = await Promise.all([
      readScopeStats(tx, regionId),
      resolveProductMarketBenchmarksTx(tx, {
        productIds: [input.productId],
        areaCode,
        effectiveAsOf: clock.effectiveAsOf,
      }),
      readProductBenchmarkVersionTx(tx, input.productId),
    ])
    const product: PublicProductSummary = {
      id: prodRow.id,
      name: prodRow.name,
      brand: prodRow.brand,
      sizeLabel: prodRow.size_label,
      packLabel: prodRow.pack_label,
      variant: prodRow.variant,
      categorySlug: prodRow.category_slug,
      image: mapProductImage(
        {
          sha256Hex: prodRow.image_sha256_hex,
          mimeType: prodRow.image_mime_type,
          attribution: prodRow.image_attribution,
          kind: prodRow.image_kind,
        },
        input.publicEvidenceBaseUrl
      ),
    }
    const data: PublicProductDetailResponse = {
      status,
      product,
      currentOffers,
      lastKnownValidUntilInclusive,
      marketBenchmark: benchmarkMap.get(input.productId) ?? null,
      meta: {
        asOf: clock.effectiveAsOf,
        nextTransitionAt: clock.nextTransitionAt,
        enabledPublicStoreCount: scopeStats.enabledPublicStoreCount,
      },
    }
    const etag = computePublicationEtag(
      clock,
      `GET:/api/v1/products/${input.productId}`,
      {
        regionId,
        asOf: input.asOf ?? null,
        area: areaCode,
        benchVer,
      },
      input.publicEvidenceBaseUrl
    )
    return { data, etag, nextTransitionAt: clock.nextTransitionAt }
  })
}

export async function resolvePublicOffersByIds(
  sql: PublicationSql,
  input: {
    offerIds: string[]
    retailerRegionId?: string
    asOf?: string
    now?: Date
    publicEvidenceBaseUrl?: string | null
  }
): Promise<Map<string, ResolvedPublicOfferState>> {
  const uniqueIds = [...new Set(input.offerIds)]
  const result = new Map<string, ResolvedPublicOfferState>()
  if (uniqueIds.length === 0) return result

  const regionId = input.retailerRegionId ?? null
  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const rows = await tx`
      select
        pc.offer_id,
        pc.withdrawn_at,
        ov.state::text as ov_state,
        cr.coverage_state::text as coverage_state,
        ss.public_visibility as public_visibility,
        ov.valid_during @> ${clock.effectiveAsOf}::date as in_window,
        upper(ov.valid_during) <= ${clock.effectiveAsOf}::date as is_expired,
        case when ${regionId}::uuid is null then true else exists (
          select 1 from app.offer_version_regions r2
          where r2.offer_version_id = ov.id
            and r2.retailer_region_id = ${regionId}::uuid
        ) end as matches_region
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id
      where pc.offer_id = any(${uniqueIds}::uuid[])`

    const pointerMap = new Map<
      string,
      {
        withdrawnAt: Date | null
        ovState: string
        coverageState: string
        publicVisibility: string
        inWindow: boolean
        isExpired: boolean
        matchesRegion: boolean
      }
    >()
    for (const raw of rows) {
      const r = raw as {
        offer_id: string
        withdrawn_at: Date | null
        ov_state: string
        coverage_state: string
        public_visibility: string
        in_window: boolean
        is_expired: boolean
        matches_region: boolean
      }
      pointerMap.set(r.offer_id, {
        withdrawnAt: r.withdrawn_at,
        ovState: r.ov_state,
        coverageState: r.coverage_state,
        publicVisibility: r.public_visibility,
        inWindow: r.in_window,
        isExpired: r.is_expired,
        matchesRegion: r.matches_region,
      })
    }

    const currentIds: string[] = []
    const snapshotIds: string[] = []
    const statusById = new Map<string, HydratedOfferStatus>()
    for (const id of uniqueIds) {
      const p = pointerMap.get(id)
      if (!p) {
        statusById.set(id, 'hidden')
        continue
      }
      if (
        p.withdrawnAt === null &&
        p.ovState === 'accepted' &&
        p.coverageState === 'complete' &&
        p.publicVisibility === 'public' &&
        p.inWindow &&
        p.matchesRegion
      ) {
        currentIds.push(id)
        statusById.set(id, 'current')
        continue
      }
      if (
        p.publicVisibility === 'public' &&
        p.coverageState === 'complete' &&
        p.ovState === 'accepted' &&
        p.matchesRegion
      ) {
        if (p.withdrawnAt !== null) {
          statusById.set(id, 'withdrawn')
          snapshotIds.push(id)
          continue
        }
        if (p.isExpired) {
          statusById.set(id, 'expired')
          snapshotIds.push(id)
          continue
        }
      }
      statusById.set(id, 'hidden')
    }

    // Expired and withdrawn offers still hydrate their last accepted version
    // as a display snapshot: saved shopping rows must keep showing the product
    // name, size and store after a promo ends or is withdrawn. Hidden rows (and
    // current rows whose offer could not hydrate) expose no offer object, and
    // currentPrices stays empty unless the offer is current.
    const hydrated = await hydrateOffersByIds(
      tx,
      [...currentIds, ...snapshotIds],
      input.publicEvidenceBaseUrl
    )
    const offerById = new Map(hydrated.map((o) => [o.offerId, o]))
    const currentSet = new Set(currentIds)

    for (const id of uniqueIds) {
      const offer = offerById.get(id)
      if (offer && currentSet.has(id)) {
        result.set(id, {
          offerId: id,
          offerStatus: 'current',
          offer,
          currentPrices: offer.prices,
        })
        continue
      }
      const offerStatus = statusById.get(id) ?? 'hidden'
      result.set(id, {
        offerId: id,
        offerStatus,
        offer: offerStatus === 'withdrawn' || offerStatus === 'expired' ? (offer ?? null) : null,
        currentPrices: [],
      })
    }
    return result
  })
}

export async function findApprovedProductSummariesByIds(
  sql: PublicationSqlOrTx,
  input: {
    productIds: string[]
    publicEvidenceBaseUrl?: string | null
  }
): Promise<Map<string, PublicProductSummary>> {
  const uniqueIds = [...new Set(input.productIds)]
  const result = new Map<string, PublicProductSummary>()
  if (uniqueIds.length === 0) return result

  const prodRows = await sql`
    select
      p.id,
      p.name,
      p.brand,
      p.size_label,
      p.pack_label,
      p.variant,
      p.category_slug,
      encode(prod_img.sha256, 'hex') as image_sha256_hex,
      prod_img.mime_type as image_mime_type,
      prod_img.attribution as image_attribution,
      p.image_kind::text as image_kind
    from app.products p
    left join app.evidence_assets prod_img on prod_img.sha256 = p.image_sha256 and prod_img.visibility = 'public'
    where p.id = any(${uniqueIds}::uuid[])
      and p.approved_at is not null
      and p.merged_into_product_id is null`

  for (const raw of prodRows) {
    const r = raw as {
      id: string
      name: string
      brand: string | null
      size_label: string | null
      pack_label: string | null
      variant: string | null
      category_slug: string | null
      image_sha256_hex: string | null
      image_mime_type: string | null
      image_attribution: string | null
      image_kind: PublicProductImageKind | null
    }
    result.set(r.id, {
      id: r.id,
      name: r.name,
      brand: r.brand,
      sizeLabel: r.size_label,
      packLabel: r.pack_label,
      variant: r.variant,
      categorySlug: r.category_slug,
      image: mapProductImage(
        {
          sha256Hex: r.image_sha256_hex,
          mimeType: r.image_mime_type,
          attribution: r.image_attribution,
          kind: r.image_kind,
        },
        input.publicEvidenceBaseUrl
      ),
    })
  }
  return result
}

export async function searchApprovedProducts(
  sql: PublicationSqlOrTx,
  input: {
    q: string
    limit: number
    publicEvidenceBaseUrl?: string | null
  }
): Promise<PublicProductSummary[]> {
  const tokens = tokenizeSearch(input.q)
  if (tokens.length === 0) return []
  const clampedLimit = Math.max(1, Math.min(15, Math.floor(input.limit)))

  const patternClause = tokens.reduce(
    (acc, pat) =>
      sql`${acc} and (coalesce(p.brand, '') || ' ' || p.name || ' ' || coalesce(p.variant, '') || ' ' || coalesce(p.size_label, '')) ilike ${pat} escape '\\'`,
    sql`true`
  )

  const rows = await sql`
    select
      p.id,
      p.name,
      p.brand,
      p.size_label,
      p.pack_label,
      p.variant,
      p.category_slug,
      encode(prod_img.sha256, 'hex') as image_sha256_hex,
      prod_img.mime_type as image_mime_type,
      prod_img.attribution as image_attribution,
      p.image_kind::text as image_kind
    from app.products p
    left join app.evidence_assets prod_img on prod_img.sha256 = p.image_sha256 and prod_img.visibility = 'public'
    where p.approved_at is not null
      and p.merged_into_product_id is null
      and ${patternClause}
    order by p.name asc, p.id asc
    limit ${clampedLimit}`

  return rows.map((raw) => {
    const r = raw as {
      id: string
      name: string
      brand: string | null
      size_label: string | null
      pack_label: string | null
      variant: string | null
      category_slug: string | null
      image_sha256_hex: string | null
      image_mime_type: string | null
      image_attribution: string | null
      image_kind: PublicProductImageKind | null
    }
    return {
      id: r.id,
      name: r.name,
      brand: r.brand,
      sizeLabel: r.size_label,
      packLabel: r.pack_label,
      variant: r.variant,
      categorySlug: r.category_slug,
      image: mapProductImage(
        {
          sha256Hex: r.image_sha256_hex,
          mimeType: r.image_mime_type,
          attribution: r.image_attribution,
          kind: r.image_kind,
        },
        input.publicEvidenceBaseUrl
      ),
    }
  })
}

export async function resolvePublicProductsByIds(
  sql: PublicationSql,
  input: {
    productIds: string[]
    retailerRegionId?: string
    asOf?: string
    now?: Date
    publicEvidenceBaseUrl?: string | null
  }
): Promise<Map<string, ResolvedPublicProductState>> {
  const uniqueIds = [...new Set(input.productIds)]
  const result = new Map<string, ResolvedPublicProductState>()
  if (uniqueIds.length === 0) return result

  const regionId = input.retailerRegionId ?? null
  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const prodRows = await tx`
      select
        p.id,
        p.name,
        p.brand,
        p.size_label,
        p.pack_label,
        p.variant,
        p.category_slug,
        encode(prod_img.sha256, 'hex') as image_sha256_hex,
        prod_img.mime_type as image_mime_type,
        prod_img.attribution as image_attribution,
        p.image_kind::text as image_kind
      from app.products p
      left join app.evidence_assets prod_img on prod_img.sha256 = p.image_sha256 and prod_img.visibility = 'public'
      where p.id = any(${uniqueIds}::uuid[])
        and p.merged_into_product_id is null`

    const prodMap = new Map<string, PublicProductSummary>()
    for (const raw of prodRows) {
      const r = raw as {
        id: string
        name: string
        brand: string | null
        size_label: string | null
        pack_label: string | null
        variant: string | null
        category_slug: string | null
        image_sha256_hex: string | null
        image_mime_type: string | null
        image_attribution: string | null
        image_kind: PublicProductImageKind | null
      }
      prodMap.set(r.id, {
        id: r.id,
        name: r.name,
        brand: r.brand,
        sizeLabel: r.size_label,
        packLabel: r.pack_label,
        variant: r.variant,
        categorySlug: r.category_slug,
        image: mapProductImage(
          {
            sha256Hex: r.image_sha256_hex,
            mimeType: r.image_mime_type,
            attribution: r.image_attribution,
            kind: r.image_kind,
          },
          input.publicEvidenceBaseUrl
        ),
      })
    }

    const pointerRows = await tx`
      select
        ov.product_id,
        pc.offer_id,
        pc.withdrawn_at,
        ov.valid_during @> ${clock.effectiveAsOf}::date as in_window,
        upper(ov.valid_during) <= ${clock.effectiveAsOf}::date as is_expired,
        case when ${regionId}::uuid is null then true else exists (
          select 1 from app.offer_version_regions r2
          where r2.offer_version_id = ov.id
            and r2.retailer_region_id = ${regionId}::uuid
        ) end as matches_region
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id
      where ov.product_id = any(${uniqueIds}::uuid[])
        and ov.state = 'accepted'
        and cr.coverage_state = 'complete'
        and ss.public_visibility = 'public'
      order by upper(ov.valid_during) asc, pc.offer_id asc`

    const pointersByProduct = new Map<
      string,
      Array<{
        offerId: string
        withdrawnAt: Date | null
        inWindow: boolean
        isExpired: boolean
        matchesRegion: boolean
      }>
    >()
    const currentOfferIds: string[] = []
    for (const raw of pointerRows) {
      const r = raw as {
        product_id: string
        offer_id: string
        withdrawn_at: Date | null
        in_window: boolean
        is_expired: boolean
        matches_region: boolean
      }
      const list = pointersByProduct.get(r.product_id) ?? []
      list.push({
        offerId: r.offer_id,
        withdrawnAt: r.withdrawn_at,
        inWindow: r.in_window,
        isExpired: r.is_expired,
        matchesRegion: r.matches_region,
      })
      pointersByProduct.set(r.product_id, list)
      if (r.withdrawn_at === null && r.in_window && r.matches_region) {
        currentOfferIds.push(r.offer_id)
      }
    }

    const hydrated = await hydrateOffersByIds(tx, currentOfferIds, input.publicEvidenceBaseUrl)
    const offerById = new Map(hydrated.map((o) => [o.offerId, o]))

    for (const id of uniqueIds) {
      const product = prodMap.get(id) ?? null
      if (!product) {
        result.set(id, {
          productId: id,
          exists: false,
          status: 'unknown',
          product: null,
          currentOfferCount: 0,
          currentOffers: [],
        })
        continue
      }
      const pointers = pointersByProduct.get(id) ?? []
      const scoped = regionId !== null ? pointers.filter((p) => p.matchesRegion) : pointers
      const currentOffers = scoped
        .filter((p) => p.withdrawnAt === null && p.inWindow)
        .flatMap((p) => {
          const o = offerById.get(p.offerId)
          return o ? [o] : []
        })

      let status: HydratedProductStatus = 'unknown'
      if (currentOffers.length > 0) {
        status = 'current'
      } else if (scoped.some((p) => p.withdrawnAt === null && p.isExpired)) {
        status = 'expired'
      } else if (scoped.length > 0 && scoped.every((p) => p.withdrawnAt !== null)) {
        status = 'withdrawn'
      }
      result.set(id, {
        productId: id,
        exists: true,
        status,
        product,
        currentOfferCount: currentOffers.length,
        currentOffers,
      })
    }
    return result
  })
}

export async function countCurrentKeywordMatches(
  sql: PublicationSql,
  input: {
    keywords: string[]
    retailerRegionId?: string
    asOf?: string
    now?: Date
    exampleLimit?: number
    publicEvidenceBaseUrl?: string | null
  }
): Promise<Map<string, KeywordMatchSummary>> {
  const uniqueKeywords = [...new Set(input.keywords.map((k) => k.trim()).filter(Boolean))]
  const result = new Map<string, KeywordMatchSummary>()
  if (uniqueKeywords.length === 0) return result

  const regionId = input.retailerRegionId ?? null
  const exampleLimit = Math.max(0, Math.min(10, input.exampleLimit ?? 3))

  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const perKeywordOfferIds = new Map<string, { count: number; ids: string[] }>()
    const allExampleIds = new Set<string>()

    for (const keyword of uniqueKeywords) {
      const searchTokens = tokenizeSearch(keyword)
      if (searchTokens.length === 0) {
        perKeywordOfferIds.set(keyword, { count: 0, ids: [] })
        continue
      }
      const whereClause = currentOfferWhereSql(tx, {
        effectiveAsOf: clock.effectiveAsOf,
        regionId,
        searchTokens,
      })

      if (exampleLimit === 0) {
        const [countRow] = await tx`
          select count(distinct pc.offer_id)::int as total_count
          ${currentOfferFromSql(tx, true)}
          where ${whereClause}`
        perKeywordOfferIds.set(keyword, {
          count: Number((countRow as { total_count: number }).total_count),
          ids: [],
        })
        continue
      }

      const rows = (await tx`
        select
          pc.offer_id,
          count(*) over()::int as total_count
        ${currentOfferFromSql(tx, true)}
        where ${whereClause}
        order by upper(ov.valid_during) asc, pc.offer_id asc
        limit ${exampleLimit}`) as unknown as Array<{ offer_id: string; total_count: number }>

      const count = rows.length > 0 ? Number(rows[0].total_count) : 0
      const ids = rows.map((r) => r.offer_id)
      for (const id of ids) allExampleIds.add(id)
      perKeywordOfferIds.set(keyword, { count, ids })
    }

    const hydrated = await hydrateOffersByIds(tx, [...allExampleIds], input.publicEvidenceBaseUrl)
    const offerById = new Map(hydrated.map((o) => [o.offerId, o]))

    for (const keyword of uniqueKeywords) {
      const entry = perKeywordOfferIds.get(keyword) ?? { count: 0, ids: [] }
      result.set(keyword, {
        keyword,
        matchCount: entry.count,
        examples: entry.ids.flatMap((id) => {
          const o = offerById.get(id)
          return o ? [o] : []
        }),
      })
    }
    return result
  })
}

// ---------------------------------------------------------------------------
// Auto-Publish & Live Post-Publish Admin Queries (#961)
// All references to app.published_current remain strictly in this file (R15).
// ---------------------------------------------------------------------------

export async function findAcceptedOfferItemsNotLiveForRevision(
  sql: PublicationSqlOrTx,
  revisionId: string
): Promise<Array<{ offerId: string; offerVersionId: string; action: 'publish' }>> {
  const rows = await sql`
    select ov.offer_id, ov.id as offer_version_id
    from app.offer_versions ov
    left join app.published_current pc on pc.offer_id = ov.offer_id
    where ov.campaign_revision_id = ${revisionId}::uuid
      and ov.state = 'accepted'
      and (
        pc.offer_id is null
        or pc.offer_version_id <> ov.id
        or pc.withdrawn_at is not null
      )
    order by ov.offer_id asc`
  return rows.map((raw) => {
    const r = raw as { offer_id: string; offer_version_id: string }
    return { offerId: r.offer_id, offerVersionId: r.offer_version_id, action: 'publish' as const }
  })
}

export interface LiveOfferPointer {
  offerId: string
  offerVersionId: string
  publishedByBatchId: string
}

export async function getLiveOfferPointer(
  sql: PublicationSqlOrTx,
  offerId: string
): Promise<LiveOfferPointer | null> {
  const rows = await sql`
    select offer_id, offer_version_id, published_by_batch_id
    from app.published_current
    where offer_id = ${offerId}::uuid
      and withdrawn_at is null`
  const r = rows[0] as
    | { offer_id: string; offer_version_id: string; published_by_batch_id: string }
    | undefined
  if (!r) return null
  return {
    offerId: r.offer_id,
    offerVersionId: r.offer_version_id,
    publishedByBatchId: r.published_by_batch_id,
  }
}

export interface OfferPublicationPointer {
  offerId: string
  offerVersionId: string
  publishedByBatchId: string
  withdrawnAt: Date | null
  offerVersionState: string
}

export async function getOfferPublicationPointer(
  sql: PublicationSqlOrTx,
  offerId: string
): Promise<OfferPublicationPointer | null> {
  const rows = await sql`
    select
      pc.offer_id,
      pc.offer_version_id,
      pc.published_by_batch_id,
      pc.withdrawn_at,
      ov.state::text as offer_version_state
    from app.published_current pc
    join app.offer_versions ov on ov.id = pc.offer_version_id
    where pc.offer_id = ${offerId}::uuid`
  const r = rows[0] as
    | {
        offer_id: string
        offer_version_id: string
        published_by_batch_id: string
        withdrawn_at: Date | null
        offer_version_state: string
      }
    | undefined
  if (!r) return null
  return {
    offerId: r.offer_id,
    offerVersionId: r.offer_version_id,
    publishedByBatchId: r.published_by_batch_id,
    withdrawnAt: r.withdrawn_at ? new Date(r.withdrawn_at) : null,
    offerVersionState: r.offer_version_state,
  }
}

export async function lockOfferPublicationPointerForUpdate(
  tx: PublicationTx,
  offerId: string
): Promise<OfferPublicationPointer | null> {
  // Preserve commitPublicationBatchTx's canonical lock order (app.offers -> app.published_current)
  // so concurrent restores/edits/withdrawals serialize cleanly with zero deadlock risk.
  await lockPublicationTargets(tx, [offerId])
  return getOfferPublicationPointer(tx, offerId)
}

export interface AdminLiveOfferRow {
  offerId: string
  offerVersionId: string
  publishedByBatchId: string
  campaignId: string
  campaignRevisionId: string
  campaignTitle: string
  storeSourceId: string
  storeName: string
  retailerName: string
  productId: string | null
  productName: string | null
  productBrand: string | null
  productSizeLabel: string | null
  productCategorySlug: string | null
  validFrom: string | null
  validUntilInclusive: string | null
  memberRequired: boolean
  pwpMinSpendIdr: number | null
  promoLabels: string[]
  paymentOrChannelCondition: string | null
  regionalNote: string | null
  referenceBasis: string | null
  referenceAmount: number | null
  prices: Array<{ basis: 'shelf' | 'member'; amount: number; perUnitBasis: string | null }>
  openReportCount: number
  version: number
  decidedAt: string | null
  withdrawnAt: string | null
}

export async function listLiveOffersForAdmin(
  sql: PublicationSqlOrTx,
  input: {
    status?: 'live' | 'hidden'
    q?: string
    storeSourceId?: string
    hasOpenReports?: boolean
    page?: number
    limit?: number
  }
): Promise<{ items: AdminLiveOfferRow[]; total: number; page: number; limit: number }> {
  const status = input.status ?? 'live'
  const limit = Math.max(1, Math.min(100, input.limit ?? 50))
  const page = Math.max(1, input.page ?? 1)
  const offset = (page - 1) * limit
  const tokens = tokenizeSearch(input.q)
  const searchCond = tokens.reduce(
    (acc, pat) =>
      sql`${acc} and (coalesce(p.brand, '') || ' ' || coalesce(p.name, '') || ' ' || coalesce(p.variant, '') || ' ' || coalesce(p.size_label, '')) ilike ${pat} escape '\\'`,
    sql``
  )
  const openReportFilter =
    input.hasOpenReports === true
      ? sql`and exists (select 1 from app.offer_issue_reports r where r.offer_id = pc.offer_id and r.status = 'open')`
      : sql``
  const withdrawnFilter =
    status === 'hidden' ? sql`pc.withdrawn_at is not null` : sql`pc.withdrawn_at is null`
  const orderByClause =
    status === 'hidden'
      ? sql`pc.withdrawn_at desc, pc.offer_id asc`
      : sql`open_report_count desc, coalesce(ov.decided_at, ov.created_at) desc, pc.offer_id asc`

  const [countRows, rows] = await Promise.all([
    sql`
      select count(*)::int as total
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      left join app.products p on p.id = ov.product_id
      where ${withdrawnFilter}
        and ov.state = 'accepted'
        and (${input.storeSourceId ?? null}::uuid is null or c.store_source_id = ${input.storeSourceId ?? null}::uuid)
        ${openReportFilter}
        ${searchCond}`,
    sql`
      select
        pc.offer_id,
        pc.offer_version_id,
        pc.published_by_batch_id,
        pc.withdrawn_at,
        c.id as campaign_id,
        ov.campaign_revision_id,
        coalesce(cr.title, c.source_campaign_ref) as campaign_title,
        ss.id as store_source_id,
        ss.name as store_name,
        ret.name as retailer_name,
        ov.product_id,
        p.name as product_name,
        p.brand as product_brand,
        p.size_label as product_size_label,
        p.category_slug as product_category_slug,
        case when ov.valid_during is not null and not isempty(ov.valid_during)
             then lower(ov.valid_during)::text else null end as valid_from,
        case when ov.valid_during is not null and not isempty(ov.valid_during) and not upper_inf(ov.valid_during)
             then (upper(ov.valid_during) - 1)::text else null end as valid_until_inclusive,
        ov.member_required,
        ov.pwp_min_spend_idr,
        ov.promo_labels,
        ov.payment_or_channel_condition,
        ov.regional_note,
        ov.reference_basis::text as reference_basis,
        ov.reference_amount,
        ov.version,
        ov.decided_at,
        coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'basis', pr.basis::text,
              'amount', pr.amount::bigint,
              'perUnitBasis', pr.per_unit_basis
            )
            order by pr.basis asc
          )
          from app.offer_version_prices pr
          where pr.offer_version_id = ov.id
        ), '[]'::jsonb) as prices,
        coalesce((
          select count(*)::int
          from app.offer_issue_reports r
          where r.offer_id = pc.offer_id
            and r.status = 'open'
        ), 0) as open_report_count
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id
      join app.retailers ret on ret.id = ss.retailer_id
      left join app.products p on p.id = ov.product_id
      where ${withdrawnFilter}
        and ov.state = 'accepted'
        and (${input.storeSourceId ?? null}::uuid is null or c.store_source_id = ${input.storeSourceId ?? null}::uuid)
        ${openReportFilter}
        ${searchCond}
      order by ${orderByClause}
      limit ${limit}::int
      offset ${offset}::int`,
  ])

  const total = Number((countRows[0] as { total: number }).total)
  const items: AdminLiveOfferRow[] = rows.map((raw) => {
    const r = raw as {
      offer_id: string
      offer_version_id: string
      published_by_batch_id: string
      withdrawn_at: Date | null
      campaign_id: string
      campaign_revision_id: string
      campaign_title: string
      store_source_id: string
      store_name: string
      retailer_name: string
      product_id: string | null
      product_name: string | null
      product_brand: string | null
      product_size_label: string | null
      product_category_slug: string | null
      valid_from: string | null
      valid_until_inclusive: string | null
      member_required: boolean
      pwp_min_spend_idr: string | number | null
      promo_labels: string[] | null
      payment_or_channel_condition: string | null
      regional_note: string | null
      reference_basis: string | null
      reference_amount: string | number | null
      version: number
      decided_at: Date | null
      prices: Array<{
        basis: 'shelf' | 'member'
        amount: number | string
        perUnitBasis: string | null
      }>
      open_report_count: number
    }
    return {
      offerId: r.offer_id,
      offerVersionId: r.offer_version_id,
      publishedByBatchId: r.published_by_batch_id,
      campaignId: r.campaign_id,
      campaignRevisionId: r.campaign_revision_id,
      campaignTitle: r.campaign_title,
      storeSourceId: r.store_source_id,
      storeName: r.store_name,
      retailerName: r.retailer_name,
      productId: r.product_id,
      productName: r.product_name,
      productBrand: r.product_brand,
      productSizeLabel: r.product_size_label,
      productCategorySlug: r.product_category_slug,
      validFrom: r.valid_from,
      validUntilInclusive: r.valid_until_inclusive,
      memberRequired: Boolean(r.member_required),
      pwpMinSpendIdr: resolvePwpMinSpendIdr({
        pwpMinSpendIdr: r.pwp_min_spend_idr === null ? null : Number(r.pwp_min_spend_idr),
        promoLabels: r.promo_labels,
        paymentOrChannelCondition: r.payment_or_channel_condition,
      }),
      promoLabels: r.promo_labels ?? [],
      paymentOrChannelCondition: r.payment_or_channel_condition,
      regionalNote: r.regional_note,
      referenceBasis: r.reference_basis,
      referenceAmount: r.reference_amount === null ? null : Number(r.reference_amount),
      prices: (r.prices ?? []).map((p) => ({
        basis: p.basis,
        amount: Number(p.amount),
        perUnitBasis: p.perUnitBasis ?? null,
      })),
      openReportCount: Number(r.open_report_count),
      version: Number(r.version),
      decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
      withdrawnAt: r.withdrawn_at ? new Date(r.withdrawn_at).toISOString() : null,
    }
  })

  return { items, total, page, limit }
}

// ---------------------------------------------------------------------------
// Held Tiles Rescue List & Interactive Brochure Map Queries (#964)
// All references to app.published_current remain strictly in this file (R15).
// ---------------------------------------------------------------------------

export interface AdminHeldTileCategorySuggestion {
  suggestedSlug: string
  confidence: number
  lowConfidence: boolean
  status: string
}

export interface AdminHeldTileImageCandidate {
  id: string
  sha256Hex: string
  url: string | null
  source: string
  sourceUrl: string
  attribution: string
  brandMatchStatus: string
  imageKind: string
  status: string
}

export interface AdminHeldTileDto {
  sourceTileId: string
  campaignRevisionId: string
  pageId: string
  pageNo: number
  tileNo: number
  disposition: string
  reasonCode: string | null
  validatorWarnings: string[]
  evidenceBbox: [number, number, number, number] | null
  pagePublicUrl: string | null
  pageSourceUrl: string | null
  rawName: string | null
  canonicalName: string | null
  canonicalBrand: string | null
  canonicalSizeLabel: string | null
  canonicalPackLabel: string | null
  canonicalVariant: string | null
  sizeValue: number | null
  sizeUnit: string | null
  packCount: number | null
  form: string | null
  shelfPriceIdr: number | null
  memberPriceIdr: number | null
  originalPriceIdr: number | null
  pwpMinSpendIdr: number | null
  memberRequired: boolean
  promoLabels: string[]
  paymentOrChannelCondition: string | null
  regionalNote: string | null
  validFrom: string | null
  validUntilInclusive: string | null
  campaignValidFrom: string | null
  campaignValidUntilInclusive: string | null
  isMultiSizeBundle: boolean
  suggestedSplitSkus: unknown[]
  categorySuggestion: AdminHeldTileCategorySuggestion | null
  topImageCandidate: AdminHeldTileImageCandidate | null
  reviewTaskId: string | null
}

export interface AdminHeldTilesResult {
  total: number
  reasonCounts: Record<string, number>
  items: AdminHeldTileDto[]
}

export interface AdminRevisionPageSummaryDto {
  pageId: string
  pageNo: number
  publicUrl: string | null
  sourceUrl: string | null
  attribution: string | null
  tileCount: number
  publishedCount: number
  heldCount: number
  pendingCount: number
}

export interface AdminRevisionPagesResult {
  revisionId: string
  campaignTitle: string
  coverageState: string
  sourceCaption: string | null
  sourcePermalink: string | null
  pages: AdminRevisionPageSummaryDto[]
}

export interface AdminBrochureTileDto {
  sourceTileId: string
  tileNo: number
  evidenceBbox: [number, number, number, number] | null
  status: 'published' | 'held' | 'pending'
  reasonCode: string | null
  validatorWarnings: string[]
  rawName: string | null
  canonicalName: string | null
  liveOffers: AdminLiveOfferRow[]
  heldDetail: AdminHeldTileDto | null
}

export interface AdminRevisionPageTilesResult {
  revisionId: string
  page: {
    pageId: string
    pageNo: number
    publicUrl: string | null
    sourceUrl: string | null
    attribution: string | null
  }
  tiles: AdminBrochureTileDto[]
}

function toBboxTuple(raw: number[] | null | undefined): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null
  const coords = raw.map((n) => Number(n))
  if (coords.some((n) => !Number.isFinite(n))) return null
  return [coords[0]!, coords[1]!, coords[2]!, coords[3]!]
}

type RawHeldTileRow = {
  source_tile_id: string
  campaign_revision_id: string
  page_id: string
  page_no: number
  tile_no: number
  disposition: string
  reason_code: string | null
  validator_warnings: string[] | null
  evidence_bbox: number[] | null
  page_sha256_hex: string | null
  page_visibility: string | null
  page_source_url: string | null
  raw_name: string | null
  canonical_name: string | null
  canonical_brand: string | null
  canonical_size_label: string | null
  canonical_pack_label: string | null
  canonical_variant: string | null
  size_value: string | number | null
  size_unit: string | null
  pack_count: number | null
  form: string | null
  shelf_price_idr: string | number | null
  member_price_idr: string | number | null
  original_price_idr: string | number | null
  pwp_min_spend_idr: string | number | null
  member_required: boolean | null
  promo_labels: string[] | null
  payment_or_channel_condition: string | null
  regional_note: string | null
  valid_from: string | null
  valid_until_inclusive: string | null
  campaign_valid_from: string | null
  campaign_valid_until_inclusive: string | null
  is_multi_size_bundle: boolean | null
  suggested_split_skus: unknown[] | null
  category_suggestion: {
    suggestedSlug: string
    confidence: number | string
    lowConfidence: boolean
    status: string
  } | null
  top_image_candidate: {
    id: string
    sha256Hex: string
    source: string
    sourceUrl: string
    attribution: string
    brandMatchStatus: string
    imageKind: string
    status: string
  } | null
  review_task_id: string | null
}

function mapAdminHeldTileRow(
  r: RawHeldTileRow,
  publicEvidenceBaseUrl?: string | null
): AdminHeldTileDto {
  const pagePublicUrl =
    r.page_sha256_hex !== null && r.page_visibility === 'public'
      ? buildEvidenceUrl(publicEvidenceBaseUrl, r.page_sha256_hex)
      : null
  return {
    sourceTileId: r.source_tile_id,
    campaignRevisionId: r.campaign_revision_id,
    pageId: r.page_id,
    pageNo: Number(r.page_no),
    tileNo: Number(r.tile_no),
    disposition: r.disposition,
    reasonCode: r.reason_code,
    validatorWarnings: r.validator_warnings ?? [],
    evidenceBbox: toBboxTuple(r.evidence_bbox),
    pagePublicUrl,
    pageSourceUrl: r.page_source_url,
    rawName: r.raw_name,
    canonicalName: r.canonical_name,
    canonicalBrand: r.canonical_brand,
    canonicalSizeLabel: r.canonical_size_label,
    canonicalPackLabel: r.canonical_pack_label,
    canonicalVariant: r.canonical_variant,
    sizeValue: r.size_value === null ? null : Number(r.size_value),
    sizeUnit: r.size_unit,
    packCount: r.pack_count === null ? null : Number(r.pack_count),
    form: r.form,
    shelfPriceIdr: r.shelf_price_idr === null ? null : Number(r.shelf_price_idr),
    memberPriceIdr: r.member_price_idr === null ? null : Number(r.member_price_idr),
    originalPriceIdr: r.original_price_idr === null ? null : Number(r.original_price_idr),
    pwpMinSpendIdr: resolvePwpMinSpendIdr({
      pwpMinSpendIdr: r.pwp_min_spend_idr === null ? null : Number(r.pwp_min_spend_idr),
      promoLabels: r.promo_labels,
      paymentOrChannelCondition: r.payment_or_channel_condition,
    }),
    memberRequired: Boolean(r.member_required),
    promoLabels: r.promo_labels ?? [],
    paymentOrChannelCondition: r.payment_or_channel_condition,
    regionalNote: r.regional_note,
    validFrom: r.valid_from,
    validUntilInclusive: r.valid_until_inclusive,
    campaignValidFrom: r.campaign_valid_from,
    campaignValidUntilInclusive: r.campaign_valid_until_inclusive,
    isMultiSizeBundle: Boolean(r.is_multi_size_bundle),
    suggestedSplitSkus: Array.isArray(r.suggested_split_skus) ? r.suggested_split_skus : [],
    categorySuggestion: r.category_suggestion
      ? {
          suggestedSlug: r.category_suggestion.suggestedSlug,
          confidence: Number(r.category_suggestion.confidence),
          lowConfidence: Boolean(r.category_suggestion.lowConfidence),
          status: r.category_suggestion.status,
        }
      : null,
    topImageCandidate: r.top_image_candidate
      ? {
          id: r.top_image_candidate.id,
          sha256Hex: r.top_image_candidate.sha256Hex,
          url: buildEvidenceUrl(publicEvidenceBaseUrl, r.top_image_candidate.sha256Hex),
          source: r.top_image_candidate.source,
          sourceUrl: r.top_image_candidate.sourceUrl,
          attribution: r.top_image_candidate.attribution,
          brandMatchStatus: r.top_image_candidate.brandMatchStatus,
          imageKind: r.top_image_candidate.imageKind,
          status: r.top_image_candidate.status,
        }
      : null,
    reviewTaskId: r.review_task_id,
  }
}

function heldTileJoinsSql(tx: PublicationSqlOrTx) {
  return tx`
    join app.campaign_revisions cr on cr.id = st.campaign_revision_id
    join app.campaign_pages cp on cp.campaign_revision_id = st.campaign_revision_id and cp.id = st.page_id
    left join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256
    left join lateral (
      select ei2.*
      from app.extraction_items ei2
      where ei2.campaign_page_id = st.page_id
        and ei2.tile_no = st.tile_no
      order by ei2.created_at desc, ei2.id desc
      limit 1
    ) ei on true
    left join lateral (
      select c2.*
      from app.extraction_item_canonicalizations c2
      where c2.extraction_item_id = ei.id
      order by c2.created_at desc, c2.id desc
      limit 1
    ) canon on true
    left join lateral (
      select cs2.suggested_slug, cs2.confidence, cs2.low_confidence, cs2.status
      from app.category_suggestions cs2
      where cs2.extraction_item_id = ei.id
      order by cs2.created_at desc, cs2.id desc
      limit 1
    ) cat on true
    left join lateral (
      select
        pic2.id,
        encode(pic2.sha256, 'hex') as sha256_hex,
        pic2.source,
        pic2.source_url,
        pic2.attribution,
        pic2.brand_match_status,
        pic2.image_kind,
        pic2.status
      from app.product_image_candidates pic2
      where pic2.extraction_item_id = ei.id
      order by
        case pic2.status when 'pending' then 0 when 'selected' then 1 else 2 end asc,
        case pic2.brand_match_status
          when 'matched' then 0
          when 'unbranded_illustrative' then 1
          when 'unverified' then 2
          else 3
        end asc,
        pic2.created_at desc,
        pic2.id desc
      limit 1
    ) img on true
    left join lateral (
      select ov2.*
      from app.offers o2
      join app.offer_versions ov2 on ov2.offer_id = o2.id
      where o2.source_tile_id = st.id
      order by o2.source_line asc, ov2.offer_seq desc
      limit 1
    ) ov on true
    left join lateral (
      select pr.amount::bigint as amount
      from app.offer_version_prices pr
      where pr.offer_version_id = ov.id and pr.basis = 'shelf'
      limit 1
    ) ov_shelf on true
    left join lateral (
      select pr.amount::bigint as amount
      from app.offer_version_prices pr
      where pr.offer_version_id = ov.id and pr.basis = 'member'
      limit 1
    ) ov_member on true
    left join lateral (
      select rt2.id
      from app.review_tasks rt2
      where (rt2.subject_type = 'extraction_item' and rt2.subject_id = ei.id)
         or (rt2.subject_type = 'source_tile' and rt2.subject_id = st.id)
         or (rt2.subject_type = 'offer_version' and rt2.subject_id = ov.id)
      order by (rt2.state = 'open') desc, rt2.created_at desc, rt2.id desc
      limit 1
    ) rt on true`
}

function heldTileSelectColsSql(tx: PublicationSqlOrTx) {
  return tx`
    st.id as source_tile_id,
    st.campaign_revision_id,
    st.page_id,
    cp.page_no,
    st.tile_no,
    st.disposition::text as disposition,
    st.reason_code,
    coalesce(ei.validator_warnings, '{}'::text[]) as validator_warnings,
    coalesce(st.evidence_bbox, ei.evidence_bbox) as evidence_bbox,
    encode(cp.evidence_sha256, 'hex') as page_sha256_hex,
    ea.visibility::text as page_visibility,
    ea.source_url as page_source_url,
    ei.raw_name,
    canon.canonical_name,
    canon.canonical_brand,
    canon.size_label as canonical_size_label,
    canon.pack_label as canonical_pack_label,
    canon.canonical_variant,
    coalesce(canon.size_value, ei.size_value) as size_value,
    coalesce(canon.size_unit, ei.size_unit) as size_unit,
    coalesce(canon.pack_count, ei.pack_count) as pack_count,
    coalesce(canon.form, ei.form) as form,
    coalesce(ov_shelf.amount, ei.shelf_price_idr) as shelf_price_idr,
    coalesce(ov_member.amount, ei.member_price_idr) as member_price_idr,
    coalesce(ov.reference_amount, ei.original_price_idr) as original_price_idr,
    ov.pwp_min_spend_idr,
    coalesce(ov.member_required, false) as member_required,
    coalesce(ov.promo_labels, '{}'::text[]) as promo_labels,
    ov.payment_or_channel_condition,
    ov.regional_note,
    coalesce(
      case when ov.valid_during is not null and not isempty(ov.valid_during)
           then lower(ov.valid_during)::text else null end,
      ei.valid_from::text
    ) as valid_from,
    coalesce(
      case when ov.valid_during is not null and not isempty(ov.valid_during) and not upper_inf(ov.valid_during)
           then (upper(ov.valid_during) - 1)::text else null end,
      ei.valid_until::text
    ) as valid_until_inclusive,
    case when cr.valid_during is not null and not isempty(cr.valid_during)
         then lower(cr.valid_during)::text else null end as campaign_valid_from,
    case when cr.valid_during is not null and not isempty(cr.valid_during) and not upper_inf(cr.valid_during)
         then (upper(cr.valid_during) - 1)::text else null end as campaign_valid_until_inclusive,
    coalesce(canon.is_multi_size_bundle, false) as is_multi_size_bundle,
    coalesce(canon.suggested_split_skus, '[]'::jsonb) as suggested_split_skus,
    case when cat.suggested_slug is not null then jsonb_build_object(
      'suggestedSlug', cat.suggested_slug,
      'confidence', cat.confidence,
      'lowConfidence', cat.low_confidence,
      'status', cat.status
    ) else null end as category_suggestion,
    case when img.id is not null then jsonb_build_object(
      'id', img.id,
      'sha256Hex', img.sha256_hex,
      'source', img.source,
      'sourceUrl', img.source_url,
      'attribution', img.attribution,
      'brandMatchStatus', img.brand_match_status,
      'imageKind', img.image_kind,
      'status', img.status
    ) else null end as top_image_candidate,
    rt.id as review_task_id`
}

export async function hasLiveOfferForTile(
  sql: PublicationSqlOrTx,
  sourceTileId: string
): Promise<boolean> {
  const rows = await sql`
    select 1
    from app.offers o
    join app.published_current pc on pc.offer_id = o.id
    where o.source_tile_id = ${sourceTileId}::uuid
      and pc.withdrawn_at is null
    limit 1`
  return rows.length > 0
}

export async function listHeldTilesForRevision(
  sql: PublicationSql,
  input: {
    revisionId: string
    reason?: string
    q?: string
    pageNo?: number
    limit?: number
    offset?: number
    publicEvidenceBaseUrl?: string | null
  }
): Promise<AdminHeldTilesResult | null> {
  const limit = Math.max(1, Math.min(200, input.limit ?? 50))
  const offset = Math.max(0, input.offset ?? 0)
  const reason = input.reason?.trim() || null
  const pageNo = input.pageNo ?? null
  const tokens = tokenizeSearch(input.q)

  return sql.begin('read only', async (tx) => {
    const revRows = await tx`
      select id from app.campaign_revisions where id = ${input.revisionId}::uuid`
    if (revRows.length === 0) return null

    const baseHeldCond = tx`
      st.campaign_revision_id = ${input.revisionId}::uuid
      and st.disposition in ('rejected', 'quarantined', 'blocker')
      and not exists (
        select 1
        from app.offers live_o
        join app.published_current live_pc on live_pc.offer_id = live_o.id
        where live_o.source_tile_id = st.id
          and live_pc.withdrawn_at is null
      )`

    const reasonRows = await tx`
      select coalesce(st.reason_code, 'unknown') as reason_key, count(*)::int as cnt
      from app.source_tiles st
      where ${baseHeldCond}
      group by coalesce(st.reason_code, 'unknown')
      order by count(*) desc, coalesce(st.reason_code, 'unknown') asc`

    const reasonCounts: Record<string, number> = {}
    for (const raw of reasonRows) {
      const r = raw as { reason_key: string; cnt: number }
      reasonCounts[r.reason_key] = Number(r.cnt)
    }

    const searchCond = tokens.reduce(
      (acc, pat) =>
        tx`${acc} and (coalesce(ei.raw_name, '') || ' ' || coalesce(canon.canonical_name, '') || ' ' || coalesce(canon.canonical_brand, '') || ' ' || coalesce(ei.raw_brand, '') || ' ' || coalesce(st.reason_code, '')) ilike ${pat} escape '\\'`,
      tx``
    )
    const filterCond = tx`
      ${baseHeldCond}
      and (${reason}::text is null or coalesce(st.reason_code, 'unknown') = ${reason}::text)
      and (${pageNo}::int is null or cp.page_no = ${pageNo}::int)
      ${searchCond}`

    const [countRows, rows] = await Promise.all([
      tx`
        select count(*)::int as total
        from app.source_tiles st
        join app.campaign_pages cp on cp.campaign_revision_id = st.campaign_revision_id and cp.id = st.page_id
        left join lateral (
          select ei2.id, ei2.raw_name, ei2.raw_brand
          from app.extraction_items ei2
          where ei2.campaign_page_id = st.page_id
            and ei2.tile_no = st.tile_no
          order by ei2.created_at desc, ei2.id desc
          limit 1
        ) ei on true
        left join lateral (
          select c2.canonical_name, c2.canonical_brand
          from app.extraction_item_canonicalizations c2
          where c2.extraction_item_id = ei.id
          order by c2.created_at desc, c2.id desc
          limit 1
        ) canon on true
        where ${filterCond}`,
      tx`
        select ${heldTileSelectColsSql(tx)}
        from app.source_tiles st
        ${heldTileJoinsSql(tx)}
        where ${filterCond}
        order by cp.page_no asc, st.tile_no asc
        limit ${limit}::int
        offset ${offset}::int`,
    ])

    const total = Number((countRows[0] as { total: number }).total)
    const items = (rows as unknown as RawHeldTileRow[]).map((r) =>
      mapAdminHeldTileRow(r, input.publicEvidenceBaseUrl)
    )
    return { total, reasonCounts, items }
  })
}

export async function listRevisionPagesWithCounts(
  sql: PublicationSql,
  input: { revisionId: string; publicEvidenceBaseUrl?: string | null }
): Promise<AdminRevisionPagesResult | null> {
  return sql.begin('read only', async (tx) => {
    const revRows = await tx`
      select
        cr.id as revision_id,
        coalesce(cr.title, c.source_campaign_ref) as campaign_title,
        cr.coverage_state::text as coverage_state,
        cr.manifest,
        c.source_campaign_ref
      from app.campaign_revisions cr
      join app.campaigns c on c.id = cr.campaign_id
      where cr.id = ${input.revisionId}::uuid`
    const rev = revRows[0] as
      | {
          revision_id: string
          campaign_title: string
          coverage_state: string
          manifest: unknown
          source_campaign_ref: string
        }
      | undefined
    if (!rev) return null
    const manifestMeta = extractNonPromoManifestFields(rev.manifest, rev.source_campaign_ref)

    const pageRows = await tx`
      with tile_status as (
        select
          st.page_id,
          case
            when exists (
              select 1
              from app.offers o
              join app.published_current pc on pc.offer_id = o.id
              where o.source_tile_id = st.id
                and pc.withdrawn_at is null
            ) then 'published'
            when st.disposition in ('rejected', 'quarantined', 'blocker') then 'held'
            else 'pending'
          end as status
        from app.source_tiles st
        where st.campaign_revision_id = ${input.revisionId}::uuid
      )
      select
        cp.id as page_id,
        cp.page_no,
        encode(cp.evidence_sha256, 'hex') as sha256_hex,
        ea.visibility::text as visibility,
        ea.source_url,
        ea.attribution,
        count(ts.page_id)::int as tile_count,
        count(*) filter (where ts.status = 'published')::int as published_count,
        count(*) filter (where ts.status = 'held')::int as held_count,
        count(*) filter (where ts.status = 'pending')::int as pending_count
      from app.campaign_pages cp
      left join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256
      left join tile_status ts on ts.page_id = cp.id
      where cp.campaign_revision_id = ${input.revisionId}::uuid
      group by cp.id, cp.page_no, cp.evidence_sha256, ea.visibility, ea.source_url, ea.attribution
      order by cp.page_no asc`

    const pages: AdminRevisionPageSummaryDto[] = pageRows.map((raw) => {
      const r = raw as {
        page_id: string
        page_no: number
        sha256_hex: string
        visibility: string | null
        source_url: string | null
        attribution: string | null
        tile_count: number
        published_count: number
        held_count: number
        pending_count: number
      }
      return {
        pageId: r.page_id,
        pageNo: Number(r.page_no),
        publicUrl:
          r.visibility === 'public'
            ? buildEvidenceUrl(input.publicEvidenceBaseUrl, r.sha256_hex)
            : null,
        sourceUrl: r.source_url,
        attribution: r.attribution,
        tileCount: Number(r.tile_count),
        publishedCount: Number(r.published_count),
        heldCount: Number(r.held_count),
        pendingCount: Number(r.pending_count),
      }
    })

    return {
      revisionId: rev.revision_id,
      campaignTitle: rev.campaign_title,
      coverageState: rev.coverage_state,
      sourceCaption: manifestMeta.caption,
      sourcePermalink: manifestMeta.permalink,
      pages,
    }
  })
}

export async function getRevisionPageTiles(
  sql: PublicationSql,
  input: {
    revisionId: string
    pageNo: number
    publicEvidenceBaseUrl?: string | null
  }
): Promise<AdminRevisionPageTilesResult | null> {
  return sql.begin('read only', async (tx) => {
    const pageRows = await tx`
      select
        cp.id as page_id,
        cp.page_no,
        encode(cp.evidence_sha256, 'hex') as sha256_hex,
        ea.visibility::text as visibility,
        ea.source_url,
        ea.attribution
      from app.campaign_pages cp
      left join app.evidence_assets ea on ea.sha256 = cp.evidence_sha256
      where cp.campaign_revision_id = ${input.revisionId}::uuid
        and cp.page_no = ${input.pageNo}::int`
    const pageRow = pageRows[0] as
      | {
          page_id: string
          page_no: number
          sha256_hex: string
          visibility: string | null
          source_url: string | null
          attribution: string | null
        }
      | undefined
    if (!pageRow) return null

    const [tileRows, liveOfferRows] = await Promise.all([
      tx`
        select ${heldTileSelectColsSql(tx)}
        from app.source_tiles st
        ${heldTileJoinsSql(tx)}
        where st.campaign_revision_id = ${input.revisionId}::uuid
          and st.page_id = ${pageRow.page_id}::uuid
        order by st.tile_no asc`,
      tx`
        select
          off.source_tile_id,
          pc.offer_id,
          pc.offer_version_id,
          pc.published_by_batch_id,
          c.id as campaign_id,
          ov.campaign_revision_id,
          coalesce(cr.title, c.source_campaign_ref) as campaign_title,
          ss.id as store_source_id,
          ss.name as store_name,
          ret.name as retailer_name,
          ov.product_id,
          p.name as product_name,
          p.brand as product_brand,
          p.size_label as product_size_label,
          p.category_slug as product_category_slug,
          case when ov.valid_during is not null and not isempty(ov.valid_during)
               then lower(ov.valid_during)::text else null end as valid_from,
          case when ov.valid_during is not null and not isempty(ov.valid_during) and not upper_inf(ov.valid_during)
               then (upper(ov.valid_during) - 1)::text else null end as valid_until_inclusive,
          ov.member_required,
          ov.pwp_min_spend_idr,
          ov.promo_labels,
          ov.payment_or_channel_condition,
          ov.regional_note,
          ov.reference_basis::text as reference_basis,
          ov.reference_amount,
          ov.version,
          ov.decided_at,
          coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'basis', pr.basis::text,
                'amount', pr.amount::bigint,
                'perUnitBasis', pr.per_unit_basis
              )
              order by pr.basis asc
            )
            from app.offer_version_prices pr
            where pr.offer_version_id = ov.id
          ), '[]'::jsonb) as prices,
          coalesce((
            select count(*)::int
            from app.offer_issue_reports r
            where r.offer_id = pc.offer_id
              and r.status = 'open'
          ), 0) as open_report_count
        from app.source_tiles st
        join app.offers off on off.source_tile_id = st.id
        join app.published_current pc on pc.offer_id = off.id
        join app.offer_versions ov on ov.id = pc.offer_version_id
        join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
        join app.campaigns c on c.id = cr.campaign_id
        join app.store_sources ss on ss.id = c.store_source_id
        join app.retailers ret on ret.id = ss.retailer_id
        left join app.products p on p.id = ov.product_id
        where st.campaign_revision_id = ${input.revisionId}::uuid
          and st.page_id = ${pageRow.page_id}::uuid
          and pc.withdrawn_at is null
          and ov.state = 'accepted'
        order by st.tile_no asc, off.source_line asc, pc.offer_id asc`,
    ])

    const liveByTile = new Map<string, AdminLiveOfferRow[]>()
    for (const raw of liveOfferRows) {
      const r = raw as {
        source_tile_id: string
        offer_id: string
        offer_version_id: string
        published_by_batch_id: string
        campaign_id: string
        campaign_revision_id: string
        campaign_title: string
        store_source_id: string
        store_name: string
        retailer_name: string
        product_id: string | null
        product_name: string | null
        product_brand: string | null
        product_size_label: string | null
        product_category_slug: string | null
        valid_from: string | null
        valid_until_inclusive: string | null
        member_required: boolean
        pwp_min_spend_idr: string | number | null
        promo_labels: string[] | null
        payment_or_channel_condition: string | null
        regional_note: string | null
        reference_basis: string | null
        reference_amount: string | number | null
        version: number
        decided_at: Date | null
        prices: Array<{
          basis: 'shelf' | 'member'
          amount: number | string
          perUnitBasis: string | null
        }>
        open_report_count: number
      }
      const list = liveByTile.get(r.source_tile_id) ?? []
      list.push({
        offerId: r.offer_id,
        offerVersionId: r.offer_version_id,
        publishedByBatchId: r.published_by_batch_id,
        campaignId: r.campaign_id,
        campaignRevisionId: r.campaign_revision_id,
        campaignTitle: r.campaign_title,
        storeSourceId: r.store_source_id,
        storeName: r.store_name,
        retailerName: r.retailer_name,
        productId: r.product_id,
        productName: r.product_name,
        productBrand: r.product_brand,
        productSizeLabel: r.product_size_label,
        productCategorySlug: r.product_category_slug,
        validFrom: r.valid_from,
        validUntilInclusive: r.valid_until_inclusive,
        memberRequired: Boolean(r.member_required),
        pwpMinSpendIdr: resolvePwpMinSpendIdr({
          pwpMinSpendIdr: r.pwp_min_spend_idr === null ? null : Number(r.pwp_min_spend_idr),
          promoLabels: r.promo_labels,
          paymentOrChannelCondition: r.payment_or_channel_condition,
        }),
        promoLabels: r.promo_labels ?? [],
        paymentOrChannelCondition: r.payment_or_channel_condition,
        regionalNote: r.regional_note,
        referenceBasis: r.reference_basis,
        referenceAmount: r.reference_amount === null ? null : Number(r.reference_amount),
        prices: (r.prices ?? []).map((p) => ({
          basis: p.basis,
          amount: Number(p.amount),
          perUnitBasis: p.perUnitBasis ?? null,
        })),
        openReportCount: Number(r.open_report_count),
        version: Number(r.version),
        decidedAt: r.decided_at ? new Date(r.decided_at).toISOString() : null,
        withdrawnAt: null,
      })
      liveByTile.set(r.source_tile_id, list)
    }

    const tiles: AdminBrochureTileDto[] = (tileRows as unknown as RawHeldTileRow[]).map((raw) => {
      const heldCandidate = mapAdminHeldTileRow(raw, input.publicEvidenceBaseUrl)
      const liveOffers = liveByTile.get(raw.source_tile_id) ?? []
      const isHeldDisposition =
        raw.disposition === 'rejected' ||
        raw.disposition === 'quarantined' ||
        raw.disposition === 'blocker'
      const status: 'published' | 'held' | 'pending' =
        liveOffers.length > 0 ? 'published' : isHeldDisposition ? 'held' : 'pending'
      return {
        sourceTileId: heldCandidate.sourceTileId,
        tileNo: heldCandidate.tileNo,
        evidenceBbox: heldCandidate.evidenceBbox,
        status,
        reasonCode: heldCandidate.reasonCode,
        validatorWarnings: heldCandidate.validatorWarnings,
        rawName: heldCandidate.rawName,
        canonicalName: heldCandidate.canonicalName,
        liveOffers,
        heldDetail: status === 'held' ? heldCandidate : null,
      }
    })

    return {
      revisionId: input.revisionId,
      page: {
        pageId: pageRow.page_id,
        pageNo: Number(pageRow.page_no),
        publicUrl:
          pageRow.visibility === 'public'
            ? buildEvidenceUrl(input.publicEvidenceBaseUrl, pageRow.sha256_hex)
            : null,
        sourceUrl: pageRow.source_url,
        attribution: pageRow.attribution,
      },
      tiles,
    }
  })
}

// ---------------------------------------------------------------------------
// Public search-term aggregate log (#1011)
// One row per (normalised term, Asia/Jakarta day), with no identifier columns.
// Normalisation and guards live here so the route only fires the best-effort
// write. Readable by SQL only — there is no API or admin view.
// ---------------------------------------------------------------------------

export const PUBLIC_SEARCH_TERM_MAX_LENGTH = 80
export const PUBLIC_SEARCH_TERM_RETENTION_DAYS = 400

export function normalizePublicSearchTerm(raw: string): string {
  const collapsed = raw.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
  return Array.from(collapsed).slice(0, PUBLIC_SEARCH_TERM_MAX_LENGTH).join('').trimEnd()
}

// Decision 4's privacy guards: an empty term, four or more tokens, digits
// only, an @ (email-shaped), or a run of ten or more digits is never stored.
export function isRecordablePublicSearchTerm(term: string): boolean {
  if (term === '') return false
  if (term.split(' ').filter(Boolean).length >= 4) return false
  if (/^[0-9]+$/.test(term)) return false
  if (term.includes('@')) return false
  if (/[0-9]{10,}/.test(term)) return false
  return true
}

export interface PublicSearchTermBatchEntry {
  term: string
  day: string
  searches: number
  zeroResultSearches: number
  lastResultCount: number
}

// Batch upsert (W5 §3.2): one statement for every buffered term/day row.
// Terms that fail the privacy guard are dropped here too, so no caller can
// bypass `isRecordablePublicSearchTerm`. Duplicate (term, day) pairs in one
// batch are merged first: PostgreSQL's ON CONFLICT DO UPDATE cannot affect a
// row twice in the same statement. Returns the number of rows written.
export async function recordPublicSearchTerms(
  sql: PublicationSql,
  entries: ReadonlyArray<PublicSearchTermBatchEntry>
): Promise<number> {
  const merged = new Map<string, PublicSearchTermBatchEntry>()
  for (const entry of entries) {
    if (!isRecordablePublicSearchTerm(entry.term)) continue
    const key = `${entry.day}\u0000${entry.term}`
    const existing = merged.get(key)
    if (existing === undefined) {
      merged.set(key, { ...entry })
    } else {
      existing.searches += entry.searches
      existing.zeroResultSearches += entry.zeroResultSearches
      existing.lastResultCount = entry.lastResultCount
    }
  }
  const rows = Array.from(merged.values())
  if (rows.length === 0) return 0
  const result = await sql`
    insert into app.public_search_term_daily
      (term, day, searches, zero_result_searches, last_result_count)
    select
      t.term,
      t.day::date,
      t.searches,
      t.zero_result_searches,
      t.last_result_count
    from unnest(
      ${rows.map((row) => row.term)}::text[],
      ${rows.map((row) => row.day)}::date[],
      ${rows.map((row) => row.searches)}::integer[],
      ${rows.map((row) => row.zeroResultSearches)}::integer[],
      ${rows.map((row) => row.lastResultCount)}::integer[]
    ) as t(term, day, searches, zero_result_searches, last_result_count)
    on conflict (term, day) do update
    set searches = app.public_search_term_daily.searches + excluded.searches,
        zero_result_searches =
          app.public_search_term_daily.zero_result_searches + excluded.zero_result_searches,
        last_result_count = excluded.last_result_count`
  return result.count
}

// 400-day retention (plan decision 6): each process runs this at most once a
// day. Several instances each running it is harmless because the delete is
// idempotent by the day predicate.
export async function purgePublicSearchTerms(sql: PublicationSql): Promise<number> {
  const result = await sql`
    delete from app.public_search_term_daily
    where day < current_date - ${PUBLIC_SEARCH_TERM_RETENTION_DAYS}::int`
  return result.count
}

// ---------------------------------------------------------------------------
// Durable evidence tile backfill targets (#1020)
// Every source tile whose published offer card can display a stored tile,
// mirroring the public read path (hydrateOffersByIds + currentOfferWhereSql)
// except the valid_during effective-as-of date filter — expired-but-published
// offers stay in the target set. SQL lives here only (R15: published_current).
// ---------------------------------------------------------------------------

export interface EvidenceTileBackfillTarget {
  sourceTileId: string
  revisionId: string
  pageNo: number
  tileNo: number
  evidenceBbox: [number, number, number, number]
}

export interface EvidenceTileBackfillTargets {
  totalRemaining: number
  targets: EvidenceTileBackfillTarget[]
}

function evidenceTileBackfillFromSql(tx: PublicationTx) {
  return tx`
    from app.published_current pc
    join app.offer_versions ov on ov.id = pc.offer_version_id
    join app.offers off on off.id = ov.offer_id
    join app.source_tiles st on st.id = off.source_tile_id
    join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    join app.campaign_pages cp
      on cp.campaign_revision_id = st.campaign_revision_id and cp.id = st.page_id
    join app.products prod on prod.id = ov.product_id
    left join app.evidence_assets prod_img
      on prod_img.sha256 = prod.image_sha256 and prod_img.visibility = 'public'`
}

function evidenceTileBackfillEligibleWhereSql(tx: PublicationTx, revisionId: string | null) {
  return tx`
    pc.withdrawn_at is null
    and ov.state = 'accepted'
    and cr.coverage_state = 'complete'
    and ss.public_visibility = 'public'
    and exists (
      select 1
      from app.offer_version_evidence e
      join app.evidence_assets ea on ea.sha256 = e.sha256 and ea.visibility = 'public'
      where e.offer_version_id = ov.id
        and e.sha256 = cp.evidence_sha256
    )
    and st.evidence_bbox is not null
    and st.tile_sha256 is null
    and not (prod.image_kind = 'exact_packshot' and prod_img.sha256 is not null)
    ${revisionId === null ? tx`` : tx`and st.campaign_revision_id = ${revisionId}::uuid`}`
}

export async function selectEvidenceTileBackfillTargets(
  sql: PublicationSql,
  input: { revisionId: string | null; limit: number; after: string | null }
): Promise<EvidenceTileBackfillTargets> {
  return sql.begin('read only', async (tx) => {
    const [countRow] = await tx`
      select count(distinct st.id)::int as total
      ${evidenceTileBackfillFromSql(tx)}
      where ${evidenceTileBackfillEligibleWhereSql(tx, input.revisionId)}`
    const rows = await tx`
      select distinct on (st.id)
        st.id as source_tile_id,
        st.campaign_revision_id as revision_id,
        cp.page_no as page_no,
        st.tile_no as tile_no,
        st.evidence_bbox as evidence_bbox
      ${evidenceTileBackfillFromSql(tx)}
      where ${evidenceTileBackfillEligibleWhereSql(tx, input.revisionId)}
        ${input.after === null ? tx`` : tx`and st.id > ${input.after}::uuid`}
      order by st.id asc
      limit ${input.limit}::int`
    const targets: EvidenceTileBackfillTarget[] = rows.map((raw) => {
      const r = raw as {
        source_tile_id: string
        revision_id: string
        page_no: number
        tile_no: number
        evidence_bbox: Array<number | string>
      }
      const bbox = r.evidence_bbox.map(Number)
      return {
        sourceTileId: r.source_tile_id,
        revisionId: r.revision_id,
        pageNo: Number(r.page_no),
        tileNo: Number(r.tile_no),
        evidenceBbox: [bbox[0]!, bbox[1]!, bbox[2]!, bbox[3]!] as [number, number, number, number],
      }
    })
    return {
      totalRemaining: Number((countRow as { total: number } | undefined)?.total ?? 0),
      targets,
    }
  })
}

export interface StorePublicationHealthCounts {
  activeCampaignCount: number
  liveOfferCount: number
}

export interface RevisionPublicationHealthCounts {
  heldCount: number
  liveOfferCount: number
}

export interface StorePublicationHealthSummary {
  byStore: Map<string, StorePublicationHealthCounts>
  byRevision: Map<string, RevisionPublicationHealthCounts>
}

export async function summarizeStorePublicationHealth(
  sql: PublicationSql,
  input: {
    storeSourceIds: string[]
    revisionIds: string[]
    asOfWibDate: string
  }
): Promise<StorePublicationHealthSummary> {
  const byStore = new Map<string, StorePublicationHealthCounts>()
  const byRevision = new Map<string, RevisionPublicationHealthCounts>()
  if (input.storeSourceIds.length === 0 && input.revisionIds.length === 0) {
    return { byStore, byRevision }
  }

  return sql.begin('read only', async (tx) => {
    const [storeCampaignRows, storeOfferRows, revHeldRows, revOfferRows] = await Promise.all([
      input.storeSourceIds.length === 0
        ? Promise.resolve([])
        : tx`
            with latest_complete as (
              select distinct on (c.id)
                c.id as campaign_id,
                c.store_source_id,
                cr.id as campaign_revision_id,
                cr.valid_during as rev_valid_during
              from app.campaigns c
              join app.campaign_revisions cr on cr.campaign_id = c.id
              where c.store_source_id = any(${input.storeSourceIds}::uuid[])
                and cr.coverage_state = 'complete'
              order by c.id, cr.revision_no desc
            ),
            enriched as (
              select
                lc.store_source_id,
                lc.rev_valid_during,
                stats.total_pointers,
                stats.withdrawn_pointers,
                stats.active_non_withdrawn_pointers,
                stats.active_current_pointers
              from latest_complete lc
              cross join lateral (
                select
                  count(*)::int as total_pointers,
                  count(*) filter (where pc.withdrawn_at is not null)::int as withdrawn_pointers,
                  count(*) filter (where pc.withdrawn_at is null)::int as active_non_withdrawn_pointers,
                  count(*) filter (
                    where pc.withdrawn_at is null
                      and ov.valid_during @> ${input.asOfWibDate}::date
                  )::int as active_current_pointers
                from app.published_current pc
                join app.offer_versions ov on ov.id = pc.offer_version_id
                where ov.campaign_revision_id = lc.campaign_revision_id
                  and ov.state = 'accepted'
              ) stats
            )
            select
              store_source_id,
              count(*) filter (
                where not (total_pointers > 0 and withdrawn_pointers = total_pointers)
                  and (
                    active_current_pointers > 0
                    or (
                      rev_valid_during is not null
                      and rev_valid_during @> ${input.asOfWibDate}::date
                      and active_non_withdrawn_pointers = 0
                    )
                  )
              )::int as active_campaign_count
            from enriched
            group by store_source_id`,
      input.storeSourceIds.length === 0
        ? Promise.resolve([])
        : tx`
            select
              c.store_source_id,
              count(pc.offer_id)::int as live_offer_count
            from app.published_current pc
            join app.offer_versions ov on ov.id = pc.offer_version_id
            join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
            join app.campaigns c on c.id = cr.campaign_id
            where c.store_source_id = any(${input.storeSourceIds}::uuid[])
              and pc.withdrawn_at is null
              and ov.state = 'accepted'
              and ov.valid_during @> ${input.asOfWibDate}::date
            group by c.store_source_id`,
      input.revisionIds.length === 0
        ? Promise.resolve([])
        : tx`
            select
              st.campaign_revision_id as revision_id,
              count(*)::int as held_count
            from app.source_tiles st
            where st.campaign_revision_id = any(${input.revisionIds}::uuid[])
              and st.disposition in ('rejected', 'quarantined', 'blocker')
              and not exists (
                select 1
                from app.offers live_o
                join app.published_current live_pc on live_pc.offer_id = live_o.id
                where live_o.source_tile_id = st.id
                  and live_pc.withdrawn_at is null
              )
            group by st.campaign_revision_id`,
      input.revisionIds.length === 0
        ? Promise.resolve([])
        : tx`
            select
              ov.campaign_revision_id as revision_id,
              count(pc.offer_id)::int as live_offer_count
            from app.published_current pc
            join app.offer_versions ov on ov.id = pc.offer_version_id
            where ov.campaign_revision_id = any(${input.revisionIds}::uuid[])
              and pc.withdrawn_at is null
              and ov.state = 'accepted'
            group by ov.campaign_revision_id`,
    ])

    for (const storeSourceId of input.storeSourceIds) {
      byStore.set(storeSourceId, { activeCampaignCount: 0, liveOfferCount: 0 })
    }
    for (const raw of storeCampaignRows) {
      const r = raw as { store_source_id: string; active_campaign_count: number }
      const existing = byStore.get(r.store_source_id) ?? {
        activeCampaignCount: 0,
        liveOfferCount: 0,
      }
      existing.activeCampaignCount = Number(r.active_campaign_count)
      byStore.set(r.store_source_id, existing)
    }
    for (const raw of storeOfferRows) {
      const r = raw as { store_source_id: string; live_offer_count: number }
      const existing = byStore.get(r.store_source_id) ?? {
        activeCampaignCount: 0,
        liveOfferCount: 0,
      }
      existing.liveOfferCount = Number(r.live_offer_count)
      byStore.set(r.store_source_id, existing)
    }

    for (const revisionId of input.revisionIds) {
      byRevision.set(revisionId, { heldCount: 0, liveOfferCount: 0 })
    }
    for (const raw of revHeldRows) {
      const r = raw as { revision_id: string; held_count: number }
      const existing = byRevision.get(r.revision_id) ?? { heldCount: 0, liveOfferCount: 0 }
      existing.heldCount = Number(r.held_count)
      byRevision.set(r.revision_id, existing)
    }
    for (const raw of revOfferRows) {
      const r = raw as { revision_id: string; live_offer_count: number }
      const existing = byRevision.get(r.revision_id) ?? { heldCount: 0, liveOfferCount: 0 }
      existing.liveOfferCount = Number(r.live_offer_count)
      byRevision.set(r.revision_id, existing)
    }

    return { byStore, byRevision }
  })
}
