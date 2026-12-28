import postgres, { type Sql, type TransactionSql } from 'postgres'

// The non_promo_ocr_flags table's only SQL home (architecture rule R3).
// Extracted as its own core feature so both core/runs (internal event ingest)
// and core/admin (admin API + reject_tile) share one SQL home with no import
// cycle (R12).
export type NonPromoFlagsSql = Sql
export type NonPromoFlagsTx = TransactionSql
export type NonPromoFlagsSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export type NonPromoDetectionSource = 'auto_zero_tiles' | 'admin_flag'
export type NonPromoFlagStatus = 'open' | 'acknowledged' | 'filter_updated'

export interface NonPromoOcrFlagRow {
  id: string
  storeSourceId: string
  campaignRevisionId: string
  pageId: string | null
  sourceTileId: string | null
  sourceCampaignRef: string
  shortCode: string | null
  permalink: string | null
  caption: string | null
  matchedSignals: string[]
  detectionSource: NonPromoDetectionSource
  spendUsd: number | null
  notes: string | null
  status: NonPromoFlagStatus
  flaggedBy: string | null
  resolvedBy: string | null
  resolvedAt: Date | null
  createdAt: Date
}

export interface AdminNonPromoOcrFlagRow extends NonPromoOcrFlagRow {
  storeCode: string
  storeName: string
  campaignTitle: string
}

export interface RevisionMetaForNonPromoFlag {
  campaignRevisionId: string
  storeSourceId: string
  storeCode: string
  storeName: string
  sourceCampaignRef: string
  title: string | null
  manifest: Record<string, unknown>
}

export interface SourceTileMetaForNonPromoFlag {
  id: string
  campaignRevisionId: string
  pageId: string
}

export interface ExtractedManifestMeta {
  shortCode: string | null
  permalink: string | null
  caption: string | null
  matchedSignals: string[]
}

const MAX_SHORT_CODE_LEN = 200
const MAX_PERMALINK_LEN = 1000
const MAX_CAPTION_LEN = 4000
const MAX_SIGNAL_COUNT = 50
const MAX_SIGNAL_LEN = 120
const MAX_NOTES_LEN = 500

export function sanitizeHttpsPermalink(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_PERMALINK_LEN) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' ? parsed.toString() : null
  } catch {
    return null
  }
}

export function sanitizeMatchedSignals(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim().slice(0, MAX_SIGNAL_LEN)
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
    if (out.length >= MAX_SIGNAL_COUNT) break
  }
  return out
}

export function sanitizeNullableText(raw: unknown, maxLen: number): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  return trimmed.slice(0, maxLen)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function extractShortCodeFromHubSlug(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const match = /^ig-(.+)$/i.exec(trimmed)
  return match?.[1] ? sanitizeNullableText(match[1], MAX_SHORT_CODE_LEN) : null
}

function extractShortCodeFromCampaignRef(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  const idx = trimmed.toLowerCase().indexOf(':ig:')
  if (idx === -1) return null
  const tail = trimmed.slice(idx + 4).split(':')[0]
  return sanitizeNullableText(tail, MAX_SHORT_CODE_LEN)
}

/**
 * Gracefully extracts optional Instagram/post metadata and promo filter signals
 * from `app.campaign_revisions.manifest` (and optional `sourceCampaignRef`),
 * supporting both current `manifest.promoFilter.matchedSignals`, P9-4
 * `HubManifest` keys (`instagramPost`, `hubUrl`, `hubSlug`, `pages[0]`), and
 * legacy manifests without them.
 */
export function extractNonPromoManifestFields(
  manifest: unknown,
  sourceCampaignRef?: string | null
): ExtractedManifestMeta {
  const m = asRecord(manifest)
  if (m === null) {
    return {
      shortCode: extractShortCodeFromCampaignRef(sourceCampaignRef),
      permalink: null,
      caption: null,
      matchedSignals: [],
    }
  }
  const promoFilter = asRecord(m.promoFilter) ?? asRecord(m.promo_filter)
  const instagramPost = asRecord(m.instagramPost) ?? asRecord(m.instagram_post)
  const pages = Array.isArray(m.pages) ? m.pages : []
  const firstPage = asRecord(pages[0])

  const shortCode =
    sanitizeNullableText(
      instagramPost?.shortCode ??
        instagramPost?.short_code ??
        m.shortCode ??
        m.short_code ??
        m.shortcode,
      MAX_SHORT_CODE_LEN
    ) ??
    extractShortCodeFromHubSlug(m.hubSlug ?? m.hub_slug) ??
    extractShortCodeFromCampaignRef(sourceCampaignRef)

  const permalink = sanitizeHttpsPermalink(
    instagramPost?.permalink ??
      m.permalink ??
      m.postUrl ??
      m.post_url ??
      m.sourceUrl ??
      m.source_url ??
      m.hubUrl ??
      m.hub_url ??
      firstPage?.sourceUrl ??
      firstPage?.source_url
  )

  const caption = sanitizeNullableText(
    instagramPost?.caption ?? m.caption ?? m.postCaption ?? m.post_caption ?? firstPage?.caption,
    MAX_CAPTION_LEN
  )

  const matchedSignals = sanitizeMatchedSignals(
    promoFilter?.matchedSignals ??
      promoFilter?.matched_signals ??
      m.matchedSignals ??
      m.matched_signals
  )
  return { shortCode, permalink, caption, matchedSignals }
}

function mapFlagRow(raw: unknown): NonPromoOcrFlagRow {
  const r = raw as {
    id: string
    store_source_id: string
    campaign_revision_id: string
    page_id: string | null
    source_tile_id: string | null
    source_campaign_ref: string
    short_code: string | null
    permalink: string | null
    caption: string | null
    matched_signals: unknown
    detection_source: NonPromoDetectionSource
    spend_usd: string | number | null
    notes: string | null
    status: NonPromoFlagStatus
    flagged_by: string | null
    resolved_by: string | null
    resolved_at: Date | null
    created_at: Date
  }
  return {
    id: r.id,
    storeSourceId: r.store_source_id,
    campaignRevisionId: r.campaign_revision_id,
    pageId: r.page_id,
    sourceTileId: r.source_tile_id,
    sourceCampaignRef: r.source_campaign_ref,
    shortCode: r.short_code,
    permalink: r.permalink,
    caption: r.caption,
    matchedSignals: sanitizeMatchedSignals(r.matched_signals),
    detectionSource: r.detection_source,
    spendUsd: r.spend_usd === null ? null : Number(r.spend_usd),
    notes: r.notes,
    status: r.status,
    flaggedBy: r.flagged_by,
    resolvedBy: r.resolved_by,
    resolvedAt: r.resolved_at ? new Date(r.resolved_at) : null,
    createdAt: new Date(r.created_at),
  }
}

export async function findRevisionMetaForNonPromoFlag(
  sql: NonPromoFlagsSqlOrTx,
  campaignRevisionId: string
): Promise<RevisionMetaForNonPromoFlag | null> {
  const rows = await sql`
    select
      cr.id as campaign_revision_id,
      c.store_source_id,
      ss.store_code,
      ss.name as store_name,
      c.source_campaign_ref,
      cr.title,
      cr.manifest
    from app.campaign_revisions cr
    join app.campaigns c on c.id = cr.campaign_id
    join app.store_sources ss on ss.id = c.store_source_id
    where cr.id = ${campaignRevisionId}::uuid
    limit 1`
  const r = rows[0] as
    | {
        campaign_revision_id: string
        store_source_id: string
        store_code: string
        store_name: string
        source_campaign_ref: string
        title: string | null
        manifest: unknown
      }
    | undefined
  if (!r) return null
  return {
    campaignRevisionId: r.campaign_revision_id,
    storeSourceId: r.store_source_id,
    storeCode: r.store_code,
    storeName: r.store_name,
    sourceCampaignRef: r.source_campaign_ref,
    title: r.title,
    manifest: asRecord(r.manifest) ?? {},
  }
}

export async function campaignPageBelongsToRevision(
  sql: NonPromoFlagsSqlOrTx,
  { campaignRevisionId, pageId }: { campaignRevisionId: string; pageId: string }
): Promise<boolean> {
  const rows = await sql`
    select 1
    from app.campaign_pages
    where campaign_revision_id = ${campaignRevisionId}::uuid
      and id = ${pageId}::uuid
    limit 1`
  return rows.length > 0
}

export async function findSourceTileMetaForNonPromoFlag(
  sql: NonPromoFlagsSqlOrTx,
  sourceTileId: string
): Promise<SourceTileMetaForNonPromoFlag | null> {
  const rows = await sql`
    select id, campaign_revision_id, page_id
    from app.source_tiles
    where id = ${sourceTileId}::uuid
    limit 1`
  const r = rows[0] as { id: string; campaign_revision_id: string; page_id: string } | undefined
  if (!r) return null
  return {
    id: r.id,
    campaignRevisionId: r.campaign_revision_id,
    pageId: r.page_id,
  }
}

export async function insertNonPromoOcrFlag(
  sql: NonPromoFlagsSqlOrTx,
  row: {
    id: string
    storeSourceId: string
    campaignRevisionId: string
    pageId: string | null
    sourceTileId: string | null
    sourceCampaignRef: string
    shortCode: string | null
    permalink: string | null
    caption: string | null
    matchedSignals: string[]
    detectionSource: NonPromoDetectionSource
    spendUsd: number | null
    notes: string | null
    flaggedBy: string | null
  },
  options: { onConflictDoNothing?: boolean } = {}
): Promise<NonPromoOcrFlagRow | null> {
  const cleanShortCode = sanitizeNullableText(row.shortCode, MAX_SHORT_CODE_LEN)
  const cleanPermalink = sanitizeHttpsPermalink(row.permalink)
  const cleanCaption = sanitizeNullableText(row.caption, MAX_CAPTION_LEN)
  const cleanSignals = sanitizeMatchedSignals(row.matchedSignals)
  const cleanNotes = sanitizeNullableText(row.notes, MAX_NOTES_LEN)
  const spendParam = row.spendUsd === null ? null : row.spendUsd.toFixed(6)

  const rows = options.onConflictDoNothing
    ? await sql`
        insert into app.non_promo_ocr_flags (
          id, store_source_id, campaign_revision_id, page_id, source_tile_id,
          source_campaign_ref, short_code, permalink, caption, matched_signals,
          detection_source, spend_usd, notes, status, flagged_by
        ) values (
          ${row.id}::uuid,
          ${row.storeSourceId}::uuid,
          ${row.campaignRevisionId}::uuid,
          ${row.pageId}::uuid,
          ${row.sourceTileId}::uuid,
          ${row.sourceCampaignRef},
          ${cleanShortCode},
          ${cleanPermalink},
          ${cleanCaption},
          ${sql.json(cleanSignals as unknown as postgres.JSONValue)}::jsonb,
          ${row.detectionSource},
          ${spendParam}::numeric,
          ${cleanNotes},
          'open',
          ${row.flaggedBy}::uuid
        )
        on conflict do nothing
        returning id, store_source_id, campaign_revision_id, page_id, source_tile_id,
                  source_campaign_ref, short_code, permalink, caption, matched_signals,
                  detection_source, spend_usd, notes, status, flagged_by,
                  resolved_by, resolved_at, created_at`
    : await sql`
        insert into app.non_promo_ocr_flags (
          id, store_source_id, campaign_revision_id, page_id, source_tile_id,
          source_campaign_ref, short_code, permalink, caption, matched_signals,
          detection_source, spend_usd, notes, status, flagged_by
        ) values (
          ${row.id}::uuid,
          ${row.storeSourceId}::uuid,
          ${row.campaignRevisionId}::uuid,
          ${row.pageId}::uuid,
          ${row.sourceTileId}::uuid,
          ${row.sourceCampaignRef},
          ${cleanShortCode},
          ${cleanPermalink},
          ${cleanCaption},
          ${sql.json(cleanSignals as unknown as postgres.JSONValue)}::jsonb,
          ${row.detectionSource},
          ${spendParam}::numeric,
          ${cleanNotes},
          'open',
          ${row.flaggedBy}::uuid
        )
        returning id, store_source_id, campaign_revision_id, page_id, source_tile_id,
                  source_campaign_ref, short_code, permalink, caption, matched_signals,
                  detection_source, spend_usd, notes, status, flagged_by,
                  resolved_by, resolved_at, created_at`

  return rows[0] ? mapFlagRow(rows[0]) : null
}

export async function findExistingNonPromoFlagByScope(
  sql: NonPromoFlagsSqlOrTx,
  input: {
    campaignRevisionId: string
    pageId: string | null
    sourceTileId?: string | null
    detectionSource: NonPromoDetectionSource
  }
): Promise<AdminNonPromoOcrFlagRow | null> {
  const sourceTileId = input.sourceTileId ?? null
  const rows =
    sourceTileId !== null
      ? await sql`
          select
            f.id, f.store_source_id, f.campaign_revision_id, f.page_id, f.source_tile_id,
            f.source_campaign_ref, f.short_code, f.permalink, f.caption, f.matched_signals,
            f.detection_source, f.spend_usd, f.notes, f.status, f.flagged_by,
            f.resolved_by, f.resolved_at, f.created_at,
            ss.store_code, ss.name as store_name,
            coalesce(cr.title, f.source_campaign_ref) as campaign_title
          from app.non_promo_ocr_flags f
          join app.store_sources ss on ss.id = f.store_source_id
          join app.campaign_revisions cr on cr.id = f.campaign_revision_id
          where f.campaign_revision_id = ${input.campaignRevisionId}::uuid
            and f.source_tile_id = ${sourceTileId}::uuid
            and f.detection_source = ${input.detectionSource}
          limit 1`
      : input.pageId === null
        ? await sql`
            select
              f.id, f.store_source_id, f.campaign_revision_id, f.page_id, f.source_tile_id,
              f.source_campaign_ref, f.short_code, f.permalink, f.caption, f.matched_signals,
              f.detection_source, f.spend_usd, f.notes, f.status, f.flagged_by,
              f.resolved_by, f.resolved_at, f.created_at,
              ss.store_code, ss.name as store_name,
              coalesce(cr.title, f.source_campaign_ref) as campaign_title
            from app.non_promo_ocr_flags f
            join app.store_sources ss on ss.id = f.store_source_id
            join app.campaign_revisions cr on cr.id = f.campaign_revision_id
            where f.campaign_revision_id = ${input.campaignRevisionId}::uuid
              and f.page_id is null
              and f.source_tile_id is null
              and f.detection_source = ${input.detectionSource}
            limit 1`
        : await sql`
            select
              f.id, f.store_source_id, f.campaign_revision_id, f.page_id, f.source_tile_id,
              f.source_campaign_ref, f.short_code, f.permalink, f.caption, f.matched_signals,
              f.detection_source, f.spend_usd, f.notes, f.status, f.flagged_by,
              f.resolved_by, f.resolved_at, f.created_at,
              ss.store_code, ss.name as store_name,
              coalesce(cr.title, f.source_campaign_ref) as campaign_title
            from app.non_promo_ocr_flags f
            join app.store_sources ss on ss.id = f.store_source_id
            join app.campaign_revisions cr on cr.id = f.campaign_revision_id
            where f.campaign_revision_id = ${input.campaignRevisionId}::uuid
              and f.page_id = ${input.pageId}::uuid
              and f.source_tile_id is null
              and f.detection_source = ${input.detectionSource}
            limit 1`
  if (!rows[0]) return null
  return mapAdminFlagRow(rows[0])
}

function mapAdminFlagRow(raw: unknown): AdminNonPromoOcrFlagRow {
  const base = mapFlagRow(raw)
  const extra = raw as {
    store_code: string
    store_name: string
    campaign_title: string
  }
  return {
    ...base,
    storeCode: extra.store_code,
    storeName: extra.store_name,
    campaignTitle: extra.campaign_title,
  }
}

export async function findNonPromoFlagById(
  sql: NonPromoFlagsSqlOrTx,
  flagId: string
): Promise<AdminNonPromoOcrFlagRow | null> {
  const rows = await sql`
    select
      f.id, f.store_source_id, f.campaign_revision_id, f.page_id, f.source_tile_id,
      f.source_campaign_ref, f.short_code, f.permalink, f.caption, f.matched_signals,
      f.detection_source, f.spend_usd, f.notes, f.status, f.flagged_by,
      f.resolved_by, f.resolved_at, f.created_at,
      ss.store_code, ss.name as store_name,
      coalesce(cr.title, f.source_campaign_ref) as campaign_title
    from app.non_promo_ocr_flags f
    join app.store_sources ss on ss.id = f.store_source_id
    join app.campaign_revisions cr on cr.id = f.campaign_revision_id
    where f.id = ${flagId}::uuid
    limit 1`
  return rows[0] ? mapAdminFlagRow(rows[0]) : null
}

export async function listNonPromoOcrFlags(
  sql: NonPromoFlagsSqlOrTx,
  input: {
    status?: NonPromoFlagStatus | 'all'
    storeCode?: string
    limit?: number
  }
): Promise<{ items: AdminNonPromoOcrFlagRow[]; openCount: number }> {
  const statusFilter = input.status ?? 'open'
  const storeCodeFilter = input.storeCode?.trim() || null
  const limit = Math.max(1, Math.min(200, input.limit ?? 50))

  const [countRows, rows] = await Promise.all([
    sql`
      select count(*)::int as open_count
      from app.non_promo_ocr_flags
      where status = 'open'`,
    sql`
      select
        f.id, f.store_source_id, f.campaign_revision_id, f.page_id, f.source_tile_id,
        f.source_campaign_ref, f.short_code, f.permalink, f.caption, f.matched_signals,
        f.detection_source, f.spend_usd, f.notes, f.status, f.flagged_by,
        f.resolved_by, f.resolved_at, f.created_at,
        ss.store_code, ss.name as store_name,
        coalesce(cr.title, f.source_campaign_ref) as campaign_title
      from app.non_promo_ocr_flags f
      join app.store_sources ss on ss.id = f.store_source_id
      join app.campaign_revisions cr on cr.id = f.campaign_revision_id
      where (${statusFilter}::text = 'all' or f.status = ${statusFilter})
        and (${storeCodeFilter}::text is null or ss.store_code = ${storeCodeFilter})
      order by f.created_at desc, f.id desc
      limit ${limit}::int`,
  ])

  const openCount = Number((countRows[0] as { open_count: number }).open_count)
  return {
    items: rows.map(mapAdminFlagRow),
    openCount,
  }
}

export async function resolveNonPromoOcrFlagTx(
  tx: NonPromoFlagsTx,
  {
    flagId,
    status,
    notes,
    resolvedBy,
  }: {
    flagId: string
    status: 'acknowledged' | 'filter_updated'
    notes?: string | null
    resolvedBy: string
  }
): Promise<NonPromoOcrFlagRow | null> {
  const cleanNotes = sanitizeNullableText(notes, MAX_NOTES_LEN)
  const rows = await tx`
    update app.non_promo_ocr_flags
    set status = ${status},
        resolved_by = ${resolvedBy}::uuid,
        resolved_at = now(),
        notes = case when ${cleanNotes}::text is not null then ${cleanNotes} else notes end
    where id = ${flagId}::uuid
      and status = 'open'
    returning id, store_source_id, campaign_revision_id, page_id, source_tile_id,
              source_campaign_ref, short_code, permalink, caption, matched_signals,
              detection_source, spend_usd, notes, status, flagged_by,
              resolved_by, resolved_at, created_at`
  return rows[0] ? mapFlagRow(rows[0]) : null
}

export async function countOpenNonPromoFlagsByStore(
  sql: NonPromoFlagsSqlOrTx,
  storeSourceIds: string[]
): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  if (storeSourceIds.length === 0) return counts
  const rows = await sql`
    select store_source_id, count(*)::int as cnt
    from app.non_promo_ocr_flags
    where status = 'open'
      and store_source_id = any(${storeSourceIds}::uuid[])
    group by store_source_id`
  for (const raw of rows) {
    const r = raw as { store_source_id: string; cnt: number }
    counts.set(r.store_source_id, Number(r.cnt))
  }
  return counts
}
