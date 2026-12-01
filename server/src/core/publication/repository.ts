import type { JSONValue, Sql, TransactionSql } from 'postgres'
import * as v from 'valibot'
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

// ---------------------------------------------------------------------------
// Phase 3 Public Read Queries & Option B Hydration Helpers (P3-3, #826)
// Every query touching published_current lives strictly in this repository
// (architecture rule R15) and runs inside one read-only transaction so now(),
// as_of, nextTransitionAt, and ETag version stamps are mutually consistent.
// ---------------------------------------------------------------------------

export type OfferSort = 'ending_soon' | 'newest' | 'price_asc' | 'price_desc'
export type CampaignStatusFilter = 'current' | 'upcoming' | 'ended' | 'all'
export type PublicCampaignStatus = 'current' | 'upcoming' | 'ended' | 'withdrawn'
export type PublicProductStatus = 'current' | 'expired' | 'withdrawn'
export type HydratedOfferStatus = 'current' | 'expired' | 'withdrawn' | 'hidden'
export type HydratedProductStatus = 'current' | 'expired' | 'withdrawn' | 'unknown'

export interface PublicProductSummary {
  id: string
  name: string
  brand: string | null
  sizeLabel: string | null
  packLabel: string | null
  variant: string | null
  categorySlug: string | null
}

export interface PublicPrice {
  basis: 'shelf' | 'member'
  amount: string
}

export interface PublicEvidenceRef {
  sha256Hex: string
  url: string | null
  mimeType: string
  sourceUrl: string | null
  attribution: string | null
}

export interface PublicOffer {
  offerId: string
  offerVersionId: string
  publishedByBatchId: string
  campaignId: string
  campaignRevisionId: string
  campaignTitle: string
  storeSourceId: string
  storeName: string
  retailerId: string
  retailerSlug: string
  retailerName: string
  product: PublicProductSummary
  validFrom: string
  validUntil: string
  validUntilInclusive: string
  memberRequired: boolean
  multiBuyQuantity: number | null
  multiBuyTotal: boolean | null
  quantityLimit: number | null
  referenceBasis: 'printed_original' | 'dated_prior_approved' | null
  referenceAmount: string | null
  prices: PublicPrice[]
  regionIds: string[]
  evidence: PublicEvidenceRef[]
  decidedAt: string | null
}

export interface PublicCampaignSummary {
  campaignId: string
  campaignRevisionId: string
  storeSourceId: string
  storeName: string
  retailerId: string
  retailerSlug: string
  retailerName: string
  sourceCampaignRef: string
  title: string
  validFrom: string | null
  validUntil: string | null
  validUntilInclusive: string | null
  status: PublicCampaignStatus
  pageCount: number
  verifiedOfferCount: number
  coverEvidence: PublicEvidenceRef | null
  createdAt: string
}

export interface CampaignPageEvidence {
  pageId: string
  pageNo: number
  sha256Hex: string
  url: string | null
  mimeType: string
  sourceUrl: string | null
  attribution: string | null
}

export interface PageInfo {
  hasMore: boolean
  nextCursor: string | null
  limit: number
}

export interface PublicMetaResponse {
  asOf: string
  nextTransitionAt: string
  enabledPublicStoreCount: number
  retailers: Array<{
    id: string
    slug: string
    name: string
    regions: Array<{ id: string; code: string; name: string }>
    storeSources: Array<{
      id: string
      regionId: string | null
      storeCode: string
      name: string
      lastCheckedAt: string | null
    }>
  }>
}

export interface PublicHomeResponse {
  scope: {
    regionId: string | null
    regionName: string | null
    enabledPublicStoreCount: number
    asOf: string
    nextTransitionAt: string
    lastCheckedAt: string | null
    verifiedOfferCount: number
  }
  endingSoon: PublicOffer[]
  newlyApproved: PublicOffer[]
  campaigns: PublicCampaignSummary[]
}

export interface PublicOffersResponse {
  items: PublicOffer[]
  pageInfo: PageInfo
  meta: {
    asOf: string
    nextTransitionAt: string
    totalVerifiedInScope: number
    lastCheckedAt: string | null
    enabledPublicStoreCount: number
  }
}

export interface PublicCampaignsResponse {
  items: PublicCampaignSummary[]
  pageInfo: PageInfo
  meta: {
    asOf: string
    nextTransitionAt: string
  }
}

export interface PublicCampaignDetailResponse {
  status: PublicCampaignStatus
  campaign: PublicCampaignSummary
  pages: CampaignPageEvidence[]
  offers: PublicOffer[]
  pageInfo: PageInfo
  meta: {
    asOf: string
    nextTransitionAt: string
  }
}

export interface PublicProductDetailResponse {
  status: PublicProductStatus
  product: PublicProductSummary
  currentOffers: PublicOffer[]
  lastKnownValidUntilInclusive: string | null
  meta: {
    asOf: string
    nextTransitionAt: string
    enabledPublicStoreCount: number
  }
}

export interface PublicReadEnvelope<T> {
  data: T
  etag: string
  nextTransitionAt: string
}

export interface ResolvedPublicOfferState {
  offerId: string
  offerStatus: HydratedOfferStatus
  offer: PublicOffer | null
  currentPrices: PublicPrice[]
}

export interface ResolvedPublicProductState {
  productId: string
  exists: boolean
  status: HydratedProductStatus
  product: PublicProductSummary | null
  currentOfferCount: number
  currentOffers: PublicOffer[]
}

export interface KeywordMatchSummary {
  keyword: string
  matchCount: number
  examples: PublicOffer[]
}

export class InvalidCursorError extends Error {
  readonly name = 'InvalidCursorError'

  constructor(message = 'invalid cursor') {
    super(message)
  }
}

export function isStrictIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [yStr, mStr, dStr] = value.split('-')
  const y = Number(yStr)
  const m = Number(mStr)
  const d = Number(dStr)
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/
const BIGINT_STR_RE = /^\d{1,20}$/

const offerCursorPayloadSchema = v.strictObject({
  s: v.picklist(['ending_soon', 'newest', 'price_asc', 'price_desc']),
  k: v.string(),
  id: v.pipe(v.string(), v.uuid()),
})

const campaignCursorPayloadSchema = v.strictObject({
  s: v.picklist(['current', 'upcoming', 'ended', 'all']),
  k: v.string(),
  id: v.pipe(v.string(), v.uuid()),
})

interface DecodedCursor<S extends string> {
  s: S
  k: string
  id: string
}

function decodeBase64UrlJson(raw: string): unknown {
  if (!BASE64URL_RE.test(raw)) {
    throw new InvalidCursorError()
  }
  try {
    const text = Buffer.from(raw, 'base64url').toString('utf8')
    return JSON.parse(text) as unknown
  } catch {
    throw new InvalidCursorError()
  }
}

function encodeCursor(payload: { s: string; k: string; id: string }): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

export function decodeOfferCursor(
  cursor: string | undefined,
  expectedSort: OfferSort
): DecodedCursor<OfferSort> | null {
  if (cursor === undefined) return null
  const parsed = v.safeParse(offerCursorPayloadSchema, decodeBase64UrlJson(cursor))
  if (!parsed.success || parsed.output.s !== expectedSort) {
    throw new InvalidCursorError()
  }
  const { k } = parsed.output
  if (expectedSort === 'ending_soon') {
    if (!isStrictIsoDate(k)) throw new InvalidCursorError()
  } else if (expectedSort === 'newest') {
    if (!ISO_TS_RE.test(k) || Number.isNaN(Date.parse(k))) throw new InvalidCursorError()
  } else if (!BIGINT_STR_RE.test(k)) {
    throw new InvalidCursorError()
  }
  return parsed.output
}

export function decodeCampaignCursor(
  cursor: string | undefined,
  expectedStatus: CampaignStatusFilter
): DecodedCursor<CampaignStatusFilter> | null {
  if (cursor === undefined) return null
  const parsed = v.safeParse(campaignCursorPayloadSchema, decodeBase64UrlJson(cursor))
  if (!parsed.success || parsed.output.s !== expectedStatus) {
    throw new InvalidCursorError()
  }
  if (!ISO_TS_RE.test(parsed.output.k) || Number.isNaN(Date.parse(parsed.output.k))) {
    throw new InvalidCursorError()
  }
  return parsed.output
}

interface VersionClock {
  pubVer: string
  visVer: string
  jakartaDate: string
  effectiveAsOf: string
  nextTransitionAt: string
}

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
    jakarta_date: string
    effective_as_of: string
    next_transition: Date
  }
  return {
    pubVer: r.pub_ver,
    visVer: r.vis_ver,
    jakartaDate: r.jakarta_date,
    effectiveAsOf: r.effective_as_of,
    nextTransitionAt: new Date(r.next_transition).toISOString(),
  }
}

function buildEvidenceUrl(baseUrl: string | null | undefined, sha256Hex: string): string | null {
  if (!baseUrl) return null
  const normalized = baseUrl.replace(/\/+$/, '')
  if (!normalized) return null
  return `${normalized}/public/${sha256Hex}`
}

function computePublicationEtag(
  clock: VersionClock,
  route: string,
  params: Record<string, string | number | boolean | null | undefined>,
  publicEvidenceBaseUrl?: string | null
): string {
  const canonicalKey = `${route}|ev=${publicEvidenceBaseUrl ?? ''}|${canonicalJson(params)}`
  const digest = sha256Hex(
    `v1|${clock.pubVer}|${clock.visVer}|${clock.jakartaDate}|${canonicalKey}`
  )
  return `W/"${digest.slice(0, 24)}"`
}

function escapeLikePattern(token: string): string {
  return token.replace(/[\\%_]/g, '\\$&')
}

function tokenizeSearch(q: string | undefined): string[] {
  if (!q) return []
  return q
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => `%${escapeLikePattern(t)}%`)
}

type RawHydratedOfferRow = {
  offer_id: string
  offer_version_id: string
  published_by_batch_id: string
  campaign_id: string
  campaign_revision_id: string
  campaign_title: string
  store_source_id: string
  store_name: string
  retailer_id: string
  retailer_slug: string
  retailer_name: string
  product_id: string
  product_name: string
  product_brand: string | null
  product_size_label: string | null
  product_pack_label: string | null
  product_variant: string | null
  product_category_slug: string | null
  valid_from: string
  valid_until: string
  valid_until_inclusive: string
  member_required: boolean
  multi_buy_quantity: number | null
  multi_buy_total: boolean | null
  quantity_limit: number | null
  reference_basis: 'printed_original' | 'dated_prior_approved' | null
  reference_amount: string | null
  prices: Array<{ basis: 'shelf' | 'member'; amount: string }>
  region_ids: string[]
  evidence: Array<{
    sha256Hex: string
    mimeType: string
    sourceUrl: string | null
    attribution: string | null
  }>
  decided_at: Date | null
}

function mapHydratedOffer(
  raw: RawHydratedOfferRow,
  publicEvidenceBaseUrl?: string | null
): PublicOffer {
  return {
    offerId: raw.offer_id,
    offerVersionId: raw.offer_version_id,
    publishedByBatchId: raw.published_by_batch_id,
    campaignId: raw.campaign_id,
    campaignRevisionId: raw.campaign_revision_id,
    campaignTitle: raw.campaign_title,
    storeSourceId: raw.store_source_id,
    storeName: raw.store_name,
    retailerId: raw.retailer_id,
    retailerSlug: raw.retailer_slug,
    retailerName: raw.retailer_name,
    product: {
      id: raw.product_id,
      name: raw.product_name,
      brand: raw.product_brand,
      sizeLabel: raw.product_size_label,
      packLabel: raw.product_pack_label,
      variant: raw.product_variant,
      categorySlug: raw.product_category_slug,
    },
    validFrom: raw.valid_from,
    validUntil: raw.valid_until,
    validUntilInclusive: raw.valid_until_inclusive,
    memberRequired: raw.member_required,
    multiBuyQuantity: raw.multi_buy_quantity,
    multiBuyTotal: raw.multi_buy_total,
    quantityLimit: raw.quantity_limit,
    referenceBasis: raw.reference_basis,
    referenceAmount: raw.reference_amount,
    prices: raw.prices,
    regionIds: raw.region_ids,
    evidence: raw.evidence.map((ev) => ({
      sha256Hex: ev.sha256Hex,
      url: buildEvidenceUrl(publicEvidenceBaseUrl, ev.sha256Hex),
      mimeType: ev.mimeType,
      sourceUrl: ev.sourceUrl,
      attribution: ev.attribution,
    })),
    decidedAt: raw.decided_at ? new Date(raw.decided_at).toISOString() : null,
  }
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
      lower(ov.valid_during)::text             as valid_from,
      upper(ov.valid_during)::text             as valid_until,
      (upper(ov.valid_during) - 1)::text       as valid_until_inclusive,
      ov.member_required                       as member_required,
      ov.multi_buy_quantity                    as multi_buy_quantity,
      ov.multi_buy_total                       as multi_buy_total,
      ov.quantity_limit                        as quantity_limit,
      ov.reference_basis::text                 as reference_basis,
      ov.reference_amount                      as reference_amount,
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
            'attribution', ea.attribution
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
    join app.products prod on prod.id = ov.product_id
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
      max(greatest(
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
      )) as last_checked_at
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

type RawCampaignRow = {
  campaign_id: string
  campaign_revision_id: string
  store_source_id: string
  store_name: string
  retailer_id: string
  retailer_slug: string
  retailer_name: string
  source_campaign_ref: string
  title: string
  valid_from: string | null
  valid_until: string | null
  valid_until_inclusive: string | null
  status: PublicCampaignStatus
  page_count: number
  verified_offer_count: number
  cover_sha256_hex: string | null
  cover_mime_type: string | null
  cover_source_url: string | null
  cover_attribution: string | null
  created_at: Date
  created_at_key: string
}

function mapCampaignSummary(
  row: RawCampaignRow,
  publicEvidenceBaseUrl?: string | null
): PublicCampaignSummary {
  return {
    campaignId: row.campaign_id,
    campaignRevisionId: row.campaign_revision_id,
    storeSourceId: row.store_source_id,
    storeName: row.store_name,
    retailerId: row.retailer_id,
    retailerSlug: row.retailer_slug,
    retailerName: row.retailer_name,
    sourceCampaignRef: row.source_campaign_ref,
    title: row.title,
    validFrom: row.valid_from,
    validUntil: row.valid_until,
    validUntilInclusive: row.valid_until_inclusive,
    status: row.status,
    pageCount: Number(row.page_count),
    verifiedOfferCount: Number(row.verified_offer_count),
    coverEvidence:
      row.cover_sha256_hex !== null && row.cover_mime_type !== null
        ? {
            sha256Hex: row.cover_sha256_hex,
            url: buildEvidenceUrl(publicEvidenceBaseUrl, row.cover_sha256_hex),
            mimeType: row.cover_mime_type,
            sourceUrl: row.cover_source_url,
            attribution: row.cover_attribution,
          }
        : null,
    createdAt: new Date(row.created_at).toISOString(),
  }
}

export async function getPublicMeta(
  sql: PublicationSql,
  input: { asOf?: string; now?: Date; publicEvidenceBaseUrl?: string | null } = {}
): Promise<PublicReadEnvelope<PublicMetaResponse>> {
  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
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
                greatest(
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
                ) at time zone 'UTC',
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
    now?: Date
    publicEvidenceBaseUrl?: string | null
  } = {}
): Promise<PublicReadEnvelope<PublicHomeResponse>> {
  const regionId = input.regionId ?? null
  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const scopeStats = await readScopeStats(tx, regionId)

    const [countRow] = await tx`
      select count(distinct pc.offer_id)::int as total
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id
      where pc.withdrawn_at is null
        and ov.state = 'accepted'
        and ov.valid_during @> ${clock.effectiveAsOf}::date
        and cr.coverage_state = 'complete'
        and ss.public_visibility = 'public'
        and (${regionId}::uuid is null or exists (
          select 1 from app.offer_version_regions r2
          where r2.offer_version_id = ov.id
            and r2.retailer_region_id = ${regionId}::uuid
        ))`
    const verifiedOfferCount = Number((countRow as { total: number }).total)

    const endingRows = await tx`
      select pc.offer_id
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id
      where pc.withdrawn_at is null
        and ov.state = 'accepted'
        and ov.valid_during @> ${clock.effectiveAsOf}::date
        and cr.coverage_state = 'complete'
        and ss.public_visibility = 'public'
        and (${regionId}::uuid is null or exists (
          select 1 from app.offer_version_regions r2
          where r2.offer_version_id = ov.id
            and r2.retailer_region_id = ${regionId}::uuid
        ))
      order by upper(ov.valid_during) asc, pc.offer_id asc
      limit 6`

    const newestRows = await tx`
      select pc.offer_id
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id
      where pc.withdrawn_at is null
        and ov.state = 'accepted'
        and ov.valid_during @> ${clock.effectiveAsOf}::date
        and cr.coverage_state = 'complete'
        and ss.public_visibility = 'public'
        and (${regionId}::uuid is null or exists (
          select 1 from app.offer_version_regions r2
          where r2.offer_version_id = ov.id
            and r2.retailer_region_id = ${regionId}::uuid
        ))
      order by coalesce(ov.decided_at, ov.created_at) desc, pc.offer_id asc
      limit 6`

    const endingIds = endingRows.map((r) => (r as { offer_id: string }).offer_id)
    const newestIds = newestRows.map((r) => (r as { offer_id: string }).offer_id)
    const uniqueIds = [...new Set([...endingIds, ...newestIds])]
    const hydrated = await hydrateOffersByIds(tx, uniqueIds, input.publicEvidenceBaseUrl)
    const byId = new Map(hydrated.map((o) => [o.offerId, o]))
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
      },
      endingSoon,
      newlyApproved,
      campaigns,
    }
    const etag = computePublicationEtag(
      clock,
      'GET:/api/v1/home',
      { regionId, asOf: input.asOf ?? null },
      input.publicEvidenceBaseUrl
    )
    return { data, etag, nextTransitionAt: clock.nextTransitionAt }
  })
}

export interface QueryPublicOffersInput {
  regionId?: string
  storeSourceId?: string
  campaignId?: string
  productId?: string
  q?: string
  memberOnly?: boolean
  sort?: OfferSort
  asOf?: string
  limit?: number
  cursor?: string
  now?: Date
  publicEvidenceBaseUrl?: string | null
}

export async function queryPublicOffers(
  sql: PublicationSql,
  input: QueryPublicOffersInput = {}
): Promise<PublicReadEnvelope<PublicOffersResponse>> {
  const sort: OfferSort = input.sort ?? 'ending_soon'
  const limit = Math.max(1, Math.min(50, input.limit ?? 20))
  const decodedCursor = decodeOfferCursor(input.cursor, sort)
  const regionId = input.regionId ?? null
  const storeSourceId = input.storeSourceId ?? null
  const campaignId = input.campaignId ?? null
  const productId = input.productId ?? null
  const memberOnly = input.memberOnly === true
  const searchTokens = tokenizeSearch(input.q)

  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const scopeStats = await readScopeStats(tx, regionId)

    const baseWhere = tx`
      pc.withdrawn_at is null
      and ov.state = 'accepted'
      and ov.valid_during @> ${clock.effectiveAsOf}::date
      and cr.coverage_state = 'complete'
      and ss.public_visibility = 'public'
      and (${regionId}::uuid is null or exists (
        select 1 from app.offer_version_regions r2
        where r2.offer_version_id = ov.id
          and r2.retailer_region_id = ${regionId}::uuid
      ))
      and (${storeSourceId}::uuid is null or c.store_source_id = ${storeSourceId}::uuid)
      and (${campaignId}::uuid is null or c.id = ${campaignId}::uuid)
      and (${productId}::uuid is null or ov.product_id = ${productId}::uuid)
      and (${!memberOnly} or ov.member_required = true)
      ${searchTokens.reduce(
        (acc, pat) =>
          tx`${acc} and (coalesce(prod.brand, '') || ' ' || prod.name || ' ' || coalesce(prod.variant, '') || ' ' || coalesce(prod.size_label, '')) ilike ${pat} escape '\\'`,
        tx``
      )}`

    const [countRow] = await tx`
      select count(distinct pc.offer_id)::int as total
      from app.published_current pc
      join app.offer_versions ov on ov.id = pc.offer_version_id
      join app.products prod on prod.id = ov.product_id
      join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      join app.campaigns c on c.id = cr.campaign_id
      join app.store_sources ss on ss.id = c.store_source_id
      where ${baseWhere}`
    const totalVerifiedInScope = Number((countRow as { total: number }).total)

    let pageRows: Array<{ offer_id: string; sort_key: string }>
    if (sort === 'ending_soon') {
      const cKey = decodedCursor?.k ?? null
      const cId = decodedCursor?.id ?? null
      pageRows = (await tx`
        select pc.offer_id, upper(ov.valid_during)::text as sort_key
        from app.published_current pc
        join app.offer_versions ov on ov.id = pc.offer_version_id
        join app.products prod on prod.id = ov.product_id
        join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
        join app.campaigns c on c.id = cr.campaign_id
        join app.store_sources ss on ss.id = c.store_source_id
        where ${baseWhere}
          and (${cKey}::date is null or (upper(ov.valid_during), pc.offer_id) > (${cKey}::date, ${cId}::uuid))
        order by upper(ov.valid_during) asc, pc.offer_id asc
        limit ${limit + 1}`) as unknown as Array<{ offer_id: string; sort_key: string }>
    } else if (sort === 'newest') {
      const cKey = decodedCursor?.k ?? null
      const cId = decodedCursor?.id ?? null
      pageRows = (await tx`
        select
          pc.offer_id,
          to_char(coalesce(ov.decided_at, ov.created_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as sort_key
        from app.published_current pc
        join app.offer_versions ov on ov.id = pc.offer_version_id
        join app.products prod on prod.id = ov.product_id
        join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
        join app.campaigns c on c.id = cr.campaign_id
        join app.store_sources ss on ss.id = c.store_source_id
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
          from app.published_current pc
          join app.offer_versions ov on ov.id = pc.offer_version_id
          join app.products prod on prod.id = ov.product_id
          join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
          join app.campaigns c on c.id = cr.campaign_id
          join app.store_sources ss on ss.id = c.store_source_id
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
        ? encodeCursor({ s: sort, k: last.sort_key, id: last.offer_id })
        : null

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
    }
    const etag = computePublicationEtag(
      clock,
      'GET:/api/v1/offers',
      {
        regionId,
        storeSourceId,
        campaignId,
        productId,
        q: input.q?.trim() || null,
        memberOnly,
        sort,
        asOf: input.asOf ?? null,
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
        or (e.total_pointers = 0 and e.store_region_id = ${opts.regionId}::uuid)
      )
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
      verified_offer_count,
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
    // Adjust verifiedOfferCount when regionId is requested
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

    if (campaign.status === 'current') {
      const cKey = decodedCursor?.k ?? null
      const cId = decodedCursor?.id ?? null
      const offerPageRows = (await tx`
        select pc.offer_id, upper(ov.valid_during)::text as sort_key
        from app.published_current pc
        join app.offer_versions ov on ov.id = pc.offer_version_id
        join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
        join app.campaigns c on c.id = cr.campaign_id
        join app.store_sources ss on ss.id = c.store_source_id
        where pc.withdrawn_at is null
          and ov.state = 'accepted'
          and ov.campaign_revision_id = ${campaign.campaignRevisionId}::uuid
          and ov.valid_during @> ${clock.effectiveAsOf}::date
          and cr.coverage_state = 'complete'
          and ss.public_visibility = 'public'
          and (${regionId}::uuid is null or exists (
            select 1 from app.offer_version_regions r2
            where r2.offer_version_id = ov.id
              and r2.retailer_region_id = ${regionId}::uuid
          ))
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
    }

    if (regionId !== null) {
      const [regCount] = await tx`
        select count(distinct pc.offer_id)::int as cnt
        from app.published_current pc
        join app.offer_versions ov on ov.id = pc.offer_version_id
        join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
        join app.campaigns c on c.id = cr.campaign_id
        join app.store_sources ss on ss.id = c.store_source_id
        where pc.withdrawn_at is null
          and ov.state = 'accepted'
          and ov.campaign_revision_id = ${campaign.campaignRevisionId}::uuid
          and ov.valid_during @> ${clock.effectiveAsOf}::date
          and cr.coverage_state = 'complete'
          and ss.public_visibility = 'public'
          and exists (
            select 1 from app.offer_version_regions r2
            where r2.offer_version_id = ov.id
              and r2.retailer_region_id = ${regionId}::uuid
          )`
      campaign.verifiedOfferCount = Number((regCount as { cnt: number }).cnt)
    }

    const data: PublicCampaignDetailResponse = {
      status: campaign.status,
      campaign,
      pages,
      offers,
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

export async function getPublicProductById(
  sql: PublicationSql,
  input: {
    productId: string
    regionId?: string
    asOf?: string
    now?: Date
    publicEvidenceBaseUrl?: string | null
  }
): Promise<PublicReadEnvelope<PublicProductDetailResponse> | null> {
  const regionId = input.regionId ?? null
  return sql.begin('read only', async (tx) => {
    const clock = await readVersionClock(tx, input.asOf, input.now)
    const prodRows = await tx`
      select id, name, brand, size_label, pack_label, variant, category_slug
      from app.products
      where id = ${input.productId}::uuid`
    const prodRow = prodRows[0] as
      | {
          id: string
          name: string
          brand: string | null
          size_label: string | null
          pack_label: string | null
          variant: string | null
          category_slug: string | null
        }
      | undefined
    if (prodRow === undefined) {
      return null
    }

    // Must have at least one published pointer on a public source with a complete revision
    const pointerRows = await tx`
      select
        pc.offer_id,
        pc.withdrawn_at,
        ov.valid_during @> ${clock.effectiveAsOf}::date as in_window,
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

    if (pointerRows.length === 0) {
      return null
    }

    const pointers = pointerRows as unknown as Array<{
      offer_id: string
      withdrawn_at: Date | null
      in_window: boolean
      valid_until_inclusive: string
      matches_region: boolean
    }>

    const currentOfferIds = pointers
      .filter((p) => p.withdrawn_at === null && p.in_window && p.matches_region)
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
      const scoped = pointers.some((p) => p.matches_region)
        ? pointers.filter((p) => p.matches_region)
        : pointers
      const nonWithdrawn = scoped.filter((p) => p.withdrawn_at === null)
      if (nonWithdrawn.length === 0) {
        status = 'withdrawn'
        lastKnownValidUntilInclusive = null
      } else {
        status = 'expired'
        lastKnownValidUntilInclusive =
          nonWithdrawn
            .map((p) => p.valid_until_inclusive)
            .sort()
            .at(-1) ?? null
      }
    }

    const scopeStats = await readScopeStats(tx, regionId)
    const product: PublicProductSummary = {
      id: prodRow.id,
      name: prodRow.name,
      brand: prodRow.brand,
      sizeLabel: prodRow.size_label,
      packLabel: prodRow.pack_label,
      variant: prodRow.variant,
      categorySlug: prodRow.category_slug,
    }
    const data: PublicProductDetailResponse = {
      status,
      product,
      currentOffers,
      lastKnownValidUntilInclusive,
      meta: {
        asOf: clock.effectiveAsOf,
        nextTransitionAt: clock.nextTransitionAt,
        enabledPublicStoreCount: scopeStats.enabledPublicStoreCount,
      },
    }
    const etag = computePublicationEtag(
      clock,
      `GET:/api/v1/products/${input.productId}`,
      { regionId, asOf: input.asOf ?? null },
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
        matches_region: boolean
      }
      pointerMap.set(r.offer_id, {
        withdrawnAt: r.withdrawn_at,
        ovState: r.ov_state,
        coverageState: r.coverage_state,
        publicVisibility: r.public_visibility,
        inWindow: r.in_window,
        matchesRegion: r.matches_region,
      })
    }

    const currentIds: string[] = []
    for (const id of uniqueIds) {
      const p = pointerMap.get(id)
      if (
        p &&
        p.withdrawnAt === null &&
        p.ovState === 'accepted' &&
        p.coverageState === 'complete' &&
        p.publicVisibility === 'public' &&
        p.inWindow &&
        p.matchesRegion
      ) {
        currentIds.push(id)
      }
    }

    const hydrated = await hydrateOffersByIds(tx, currentIds, input.publicEvidenceBaseUrl)
    const offerById = new Map(hydrated.map((o) => [o.offerId, o]))

    for (const id of uniqueIds) {
      const offer = offerById.get(id)
      if (offer) {
        result.set(id, {
          offerId: id,
          offerStatus: 'current',
          offer,
          currentPrices: offer.prices,
        })
        continue
      }
      const p = pointerMap.get(id)
      let offerStatus: HydratedOfferStatus = 'hidden'
      if (
        p &&
        p.publicVisibility === 'public' &&
        p.coverageState === 'complete' &&
        p.ovState === 'accepted'
      ) {
        offerStatus = p.withdrawnAt !== null ? 'withdrawn' : 'expired'
      }
      result.set(id, {
        offerId: id,
        offerStatus,
        offer: null,
        currentPrices: [],
      })
    }
    return result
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
      select id, name, brand, size_label, pack_label, variant, category_slug
      from app.products
      where id = any(${uniqueIds}::uuid[])`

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
      }
      prodMap.set(r.id, {
        id: r.id,
        name: r.name,
        brand: r.brand,
        sizeLabel: r.size_label,
        packLabel: r.pack_label,
        variant: r.variant,
        categorySlug: r.category_slug,
      })
    }

    const pointerRows = await tx`
      select
        ov.product_id,
        pc.offer_id,
        pc.withdrawn_at,
        ov.valid_during @> ${clock.effectiveAsOf}::date as in_window,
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
        matches_region: boolean
      }
      const list = pointersByProduct.get(r.product_id) ?? []
      list.push({
        offerId: r.offer_id,
        withdrawnAt: r.withdrawn_at,
        inWindow: r.in_window,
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
      const currentOffers = pointers
        .filter((p) => p.withdrawnAt === null && p.inWindow && p.matchesRegion)
        .flatMap((p) => {
          const o = offerById.get(p.offerId)
          return o ? [o] : []
        })

      let status: HydratedProductStatus = 'unknown'
      if (currentOffers.length > 0) {
        status = 'current'
      } else if (pointers.length > 0) {
        const hasNonWithdrawn = pointers.some((p) => p.withdrawnAt === null)
        status = hasNonWithdrawn ? 'expired' : 'withdrawn'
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
      const tokens = tokenizeSearch(keyword)
      if (tokens.length === 0) {
        perKeywordOfferIds.set(keyword, { count: 0, ids: [] })
        continue
      }
      const whereClause = tx`
        pc.withdrawn_at is null
        and ov.state = 'accepted'
        and ov.valid_during @> ${clock.effectiveAsOf}::date
        and cr.coverage_state = 'complete'
        and ss.public_visibility = 'public'
        and (${regionId}::uuid is null or exists (
          select 1 from app.offer_version_regions r2
          where r2.offer_version_id = ov.id
            and r2.retailer_region_id = ${regionId}::uuid
        ))
        ${tokens.reduce(
          (acc, pat) =>
            tx`${acc} and (coalesce(prod.brand, '') || ' ' || prod.name || ' ' || coalesce(prod.variant, '') || ' ' || coalesce(prod.size_label, '')) ilike ${pat} escape '\\'`,
          tx``
        )}`

      const [countRow] = await tx`
        select count(distinct pc.offer_id)::int as cnt
        from app.published_current pc
        join app.offer_versions ov on ov.id = pc.offer_version_id
        join app.products prod on prod.id = ov.product_id
        join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
        join app.campaigns c on c.id = cr.campaign_id
        join app.store_sources ss on ss.id = c.store_source_id
        where ${whereClause}`
      const count = Number((countRow as { cnt: number }).cnt)

      let ids: string[] = []
      if (count > 0 && exampleLimit > 0) {
        const exRows = await tx`
          select pc.offer_id
          from app.published_current pc
          join app.offer_versions ov on ov.id = pc.offer_version_id
          join app.products prod on prod.id = ov.product_id
          join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
          join app.campaigns c on c.id = cr.campaign_id
          join app.store_sources ss on ss.id = c.store_source_id
          where ${whereClause}
          order by upper(ov.valid_during) asc, pc.offer_id asc
          limit ${exampleLimit}`
        ids = exRows.map((r) => (r as { offer_id: string }).offer_id)
        for (const id of ids) allExampleIds.add(id)
      }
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
