import { newId } from '../../domain'
import { sha256Hex } from '../../platform/crypto'
import { withTenant } from '../../platform/db'
import { insertAuditEvent } from '../audit'
import { offerExists, offerVersionBelongsToOffer } from '../offers'
import {
  findOfferIssueReportById,
  insertOfferIssueReport,
  listOfferIssueReports,
  lockOfferIssueReporter,
  recentDuplicateOpenReport,
  recentReportsByIp,
  updateOfferIssueReportStatusTx,
  type AdminOfferIssueReportRow,
  type OfferIssueReason,
  type OfferIssueReportRow,
  type OfferIssueStatus,
  type ReportsSql,
} from './repository'

const IP_RATE_LIMIT_WINDOW_MINUTES = 10
const IP_RATE_LIMIT_MAX_REPORTS = 10
const DUPLICATE_REPORT_WINDOW_MINUTES = 60

export class OfferNotFoundForReportError extends Error {
  readonly name = 'OfferNotFoundForReportError'

  constructor(offerId: string) {
    super(`offer ${offerId} was not found`)
  }
}

export class OfferVersionInvalidForReportError extends Error {
  readonly name = 'OfferVersionInvalidForReportError'

  constructor(offerId: string, offerVersionId: string) {
    super(`offer version ${offerVersionId} does not belong to offer ${offerId}`)
  }
}

export type OfferIssueReportRateLimitReason = 'duplicate' | 'ip_rate'

export class OfferIssueReportRateLimitedError extends Error {
  readonly name = 'OfferIssueReportRateLimitedError'
  readonly reason: OfferIssueReportRateLimitReason
  readonly retryAfterSeconds: number

  constructor(reason: OfferIssueReportRateLimitReason, message: string, retryAfterSeconds: number) {
    super(message)
    this.reason = reason
    this.retryAfterSeconds = Number.isFinite(retryAfterSeconds)
      ? Math.max(1, Math.ceil(retryAfterSeconds))
      : 1
  }
}

export class OfferIssueReportNotFoundError extends Error {
  readonly name = 'OfferIssueReportNotFoundError'

  constructor(reportId: string) {
    super(`offer issue report ${reportId} was not found`)
  }
}

export class OfferIssueReportAlreadyResolvedError extends Error {
  readonly name = 'OfferIssueReportAlreadyResolvedError'

  constructor(reportId: string, status: string) {
    super(`offer issue report ${reportId} is already ${status}`)
  }
}

export async function createPublicOfferIssueReport(
  sql: ReportsSql,
  input: {
    offerId: string
    offerVersionId?: string | null
    reason: OfferIssueReason
    notes?: string | null
    reporterUserId?: string | null
    clientKey: string
  }
): Promise<OfferIssueReportRow> {
  const clientKey = input.clientKey.trim()
  if (clientKey === '') {
    throw new TypeError('createPublicOfferIssueReport requires a non-empty clientKey')
  }
  const exists = await offerExists(sql, input.offerId)
  if (!exists) {
    throw new OfferNotFoundForReportError(input.offerId)
  }
  const offerVersionId = input.offerVersionId ?? null
  if (offerVersionId !== null) {
    const validVersion = await offerVersionBelongsToOffer(sql, {
      offerId: input.offerId,
      offerVersionId,
    })
    if (!validVersion) {
      throw new OfferVersionInvalidForReportError(input.offerId, offerVersionId)
    }
  }
  const reporterIpHash = sha256Hex(clientKey)
  const cleanNotes = input.notes?.trim() || null
  return sql.begin(async (tx) => {
    await lockOfferIssueReporter(tx, reporterIpHash)
    const duplicate = await recentDuplicateOpenReport(tx, {
      offerId: input.offerId,
      reason: input.reason,
      reporterIpHash,
      windowMinutes: DUPLICATE_REPORT_WINDOW_MINUTES,
    })
    if (duplicate !== null) {
      throw new OfferIssueReportRateLimitedError(
        'duplicate',
        'duplicate open report for this offer and reason was already submitted recently',
        duplicate.retryAfterSeconds
      )
    }
    const recent = await recentReportsByIp(tx, {
      reporterIpHash,
      windowMinutes: IP_RATE_LIMIT_WINDOW_MINUTES,
    })
    if (recent.count >= IP_RATE_LIMIT_MAX_REPORTS) {
      throw new OfferIssueReportRateLimitedError(
        'ip_rate',
        'too many issue reports submitted recently; please try again later',
        recent.retryAfterSeconds ?? 1
      )
    }
    return insertOfferIssueReport(tx, {
      id: newId(),
      offerId: input.offerId,
      offerVersionId,
      reason: input.reason,
      notes: cleanNotes,
      reporterUserId: input.reporterUserId ?? null,
      reporterIpHash,
    })
  })
}

export async function listAdminOfferIssueReports(
  sql: ReportsSql,
  input: {
    status?: OfferIssueStatus | 'all'
    offerId?: string
    page?: number
    limit?: number
  }
): Promise<{ items: AdminOfferIssueReportRow[]; total: number; page: number; limit: number }> {
  return listOfferIssueReports(sql, input)
}

export async function resolveAdminOfferIssueReport(
  sql: ReportsSql,
  input: {
    reportId: string
    status: 'resolved' | 'dismissed'
    actor: { userId: string; role?: string; requestId?: string }
  }
): Promise<OfferIssueReportRow> {
  let updated!: OfferIssueReportRow
  await sql.begin((tx) =>
    withTenant(tx, input.actor, async (tx2) => {
      const existing = await findOfferIssueReportById(tx2, input.reportId)
      if (existing === null) {
        throw new OfferIssueReportNotFoundError(input.reportId)
      }
      if (existing.status !== 'open') {
        throw new OfferIssueReportAlreadyResolvedError(input.reportId, existing.status)
      }
      const next = await updateOfferIssueReportStatusTx(tx2, {
        reportId: input.reportId,
        status: input.status,
        resolvedBy: input.actor.userId,
      })
      if (next === null) {
        throw new OfferIssueReportAlreadyResolvedError(input.reportId, 'resolved')
      }
      updated = next
      await insertAuditEvent(tx2, {
        action: 'offer_issue_report.resolved',
        subjectType: 'offer_issue_report',
        subjectId: input.reportId,
        requestId: input.actor.requestId,
        before: { status: existing.status },
        after: { status: input.status, offerId: existing.offerId },
      })
    })
  )
  return updated
}
