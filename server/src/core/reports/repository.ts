import type { Sql, TransactionSql } from 'postgres'

// The offer_issue_reports table's only SQL home (architecture rule R3).
export type ReportsSql = Sql
export type ReportsTx = TransactionSql
export type ReportsSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export type OfferIssueReason =
  | 'wrong_price'
  | 'wrong_name'
  | 'wrong_image'
  | 'wrong_category'
  | 'expired_or_unavailable'
  | 'wrong_condition'
  | 'other'

export type OfferIssueStatus = 'open' | 'resolved' | 'dismissed'

export interface OfferIssueReportRow {
  id: string
  offerId: string
  offerVersionId: string | null
  reason: OfferIssueReason
  notes: string | null
  reporterUserId: string | null
  reporterIpHash: string
  status: OfferIssueStatus
  resolvedBy: string | null
  resolvedAt: Date | null
  createdAt: Date
}

export interface AdminOfferIssueReportRow extends OfferIssueReportRow {
  productName: string | null
  productBrand: string | null
  storeName: string | null
  campaignTitle: string | null
}

function mapReportRow(raw: unknown): OfferIssueReportRow {
  const r = raw as {
    id: string
    offer_id: string
    offer_version_id: string | null
    reason: OfferIssueReason
    notes: string | null
    reporter_user_id: string | null
    reporter_ip_hash: string
    status: OfferIssueStatus
    resolved_by: string | null
    resolved_at: Date | null
    created_at: Date
  }
  return {
    id: r.id,
    offerId: r.offer_id,
    offerVersionId: r.offer_version_id,
    reason: r.reason,
    notes: r.notes,
    reporterUserId: r.reporter_user_id,
    reporterIpHash: r.reporter_ip_hash,
    status: r.status,
    resolvedBy: r.resolved_by,
    resolvedAt: r.resolved_at ? new Date(r.resolved_at) : null,
    createdAt: new Date(r.created_at),
  }
}

export async function insertOfferIssueReport(
  sql: ReportsSqlOrTx,
  row: {
    id: string
    offerId: string
    offerVersionId: string | null
    reason: OfferIssueReason
    notes: string | null
    reporterUserId: string | null
    reporterIpHash: string
  }
): Promise<OfferIssueReportRow> {
  const rows = await sql`
    insert into app.offer_issue_reports
      (id, offer_id, offer_version_id, reason, notes, reporter_user_id, reporter_ip_hash, status)
    values (
      ${row.id}::uuid,
      ${row.offerId}::uuid,
      ${row.offerVersionId}::uuid,
      ${row.reason},
      ${row.notes},
      ${row.reporterUserId}::uuid,
      ${row.reporterIpHash},
      'open'
    )
    returning id, offer_id, offer_version_id, reason, notes,
              reporter_user_id, reporter_ip_hash, status,
              resolved_by, resolved_at, created_at`
  return mapReportRow(rows[0])
}

export async function findOfferIssueReportById(
  sql: ReportsSqlOrTx,
  reportId: string
): Promise<OfferIssueReportRow | null> {
  const rows = await sql`
    select id, offer_id, offer_version_id, reason, notes,
           reporter_user_id, reporter_ip_hash, status,
           resolved_by, resolved_at, created_at
    from app.offer_issue_reports
    where id = ${reportId}::uuid`
  return rows[0] ? mapReportRow(rows[0]) : null
}

export async function listOfferIssueReports(
  sql: ReportsSqlOrTx,
  input: {
    status?: OfferIssueStatus | 'all'
    offerId?: string
    page?: number
    limit?: number
  }
): Promise<{ items: AdminOfferIssueReportRow[]; total: number; page: number; limit: number }> {
  const statusFilter = input.status ?? 'open'
  const limit = Math.max(1, Math.min(100, input.limit ?? 50))
  const page = Math.max(1, input.page ?? 1)
  const offset = (page - 1) * limit

  const [countRows, rows] = await Promise.all([
    sql`
      select count(*)::int as total
      from app.offer_issue_reports r
      where (${statusFilter}::text = 'all' or r.status = ${statusFilter})
        and (${input.offerId ?? null}::uuid is null or r.offer_id = ${input.offerId ?? null}::uuid)`,
    sql`
      select
        r.id,
        r.offer_id,
        r.offer_version_id,
        r.reason,
        r.notes,
        r.reporter_user_id,
        r.reporter_ip_hash,
        r.status,
        r.resolved_by,
        r.resolved_at,
        r.created_at,
        p.name as product_name,
        p.brand as product_brand,
        ss.name as store_name,
        coalesce(cr.title, c.source_campaign_ref) as campaign_title
      from app.offer_issue_reports r
      left join lateral (
        select ov.product_id, ov.campaign_revision_id
        from app.offer_versions ov
        where ov.id = r.offer_version_id
           or (r.offer_version_id is null and ov.offer_id = r.offer_id)
        order by (ov.id = r.offer_version_id) desc nulls last,
                 (ov.state = 'accepted') desc,
                 ov.offer_seq desc
        limit 1
      ) ov on true
      left join app.products p on p.id = ov.product_id
      left join app.campaign_revisions cr on cr.id = ov.campaign_revision_id
      left join app.campaigns c on c.id = cr.campaign_id
      left join app.store_sources ss on ss.id = c.store_source_id
      where (${statusFilter}::text = 'all' or r.status = ${statusFilter})
        and (${input.offerId ?? null}::uuid is null or r.offer_id = ${input.offerId ?? null}::uuid)
      order by r.created_at desc, r.id desc
      limit ${limit}::int
      offset ${offset}::int`,
  ])

  const total = Number((countRows[0] as { total: number }).total)
  const items: AdminOfferIssueReportRow[] = rows.map((raw) => {
    const base = mapReportRow(raw)
    const extra = raw as {
      product_name: string | null
      product_brand: string | null
      store_name: string | null
      campaign_title: string | null
    }
    return {
      ...base,
      productName: extra.product_name,
      productBrand: extra.product_brand,
      storeName: extra.store_name,
      campaignTitle: extra.campaign_title,
    }
  })
  return { items, total, page, limit }
}

// postgres.js may hand back a numeric/decimal as a string; coerce before
// normalizing so a retry window is always a real number.
function normalizeRetryAfterSeconds(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null
  const seconds = Number(raw)
  if (!Number.isFinite(seconds)) return null
  return Math.max(1, Math.ceil(seconds))
}

// One transaction per report serializes on the reporter hash: every rule
// that reads reporter_ip_hash (duplicate open report, per-IP count) runs
// under this lock, so concurrent requests for one key cannot pass the
// check-then-insert race. The lock key is the same house pattern as
// core/households/repository.ts.
export async function lockOfferIssueReporter(tx: ReportsTx, reporterIpHash: string): Promise<void> {
  await tx`
    select pg_advisory_xact_lock(
      hashtextextended('offer_issue_report:' || ${reporterIpHash}, 0)
    )`
}

export async function recentReportsByIp(
  tx: ReportsTx,
  { reporterIpHash, windowMinutes }: { reporterIpHash: string; windowMinutes: number }
): Promise<{ count: number; retryAfterSeconds: number | null }> {
  const rows = await tx`
    select count(*)::int as report_count,
           ceil(
             extract(epoch from (min(created_at) + make_interval(mins => ${windowMinutes}::int) - now()))
           )::int as retry_after_seconds
    from app.offer_issue_reports
    where reporter_ip_hash = ${reporterIpHash}
      and created_at >= now() - make_interval(mins => ${windowMinutes}::int)`
  const row = rows[0] as
    | { report_count: number | string; retry_after_seconds: number | string | null }
    | undefined
  return {
    count: Number(row?.report_count ?? 0),
    retryAfterSeconds: normalizeRetryAfterSeconds(row?.retry_after_seconds),
  }
}

export async function recentDuplicateOpenReport(
  tx: ReportsTx,
  {
    offerId,
    reason,
    reporterIpHash,
    windowMinutes,
  }: { offerId: string; reason: OfferIssueReason; reporterIpHash: string; windowMinutes: number }
): Promise<{ retryAfterSeconds: number } | null> {
  const rows = await tx`
    select ceil(
             extract(epoch from (min(created_at) + make_interval(mins => ${windowMinutes}::int) - now()))
           )::int as retry_after_seconds
    from app.offer_issue_reports
    where offer_id = ${offerId}::uuid
      and reason = ${reason}
      and reporter_ip_hash = ${reporterIpHash}
      and status = 'open'
      and created_at >= now() - make_interval(mins => ${windowMinutes}::int)`
  const row = rows[0] as { retry_after_seconds: number | string | null } | undefined
  const retryAfterSeconds = normalizeRetryAfterSeconds(row?.retry_after_seconds)
  return retryAfterSeconds === null ? null : { retryAfterSeconds }
}

export async function updateOfferIssueReportStatusTx(
  tx: ReportsTx,
  {
    reportId,
    status,
    resolvedBy,
  }: { reportId: string; status: 'resolved' | 'dismissed'; resolvedBy: string }
): Promise<OfferIssueReportRow | null> {
  const rows = await tx`
    update app.offer_issue_reports
    set status = ${status},
        resolved_by = ${resolvedBy}::uuid,
        resolved_at = now()
    where id = ${reportId}::uuid
      and status = 'open'
    returning id, offer_id, offer_version_id, reason, notes,
              reporter_user_id, reporter_ip_hash, status,
              resolved_by, resolved_at, created_at`
  return rows[0] ? mapReportRow(rows[0]) : null
}
