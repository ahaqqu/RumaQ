import { newId } from '../../domain'
import { sha256Hex } from '../../platform/crypto'
import { withTenant } from '../../platform/db'
import { insertAuditEvent } from '../audit'
import { offerExists } from '../offers'
import {
  findOfferIssueReportById,
  insertOfferIssueReport,
  listOfferIssueReports,
  updateOfferIssueReportStatusTx,
  type AdminOfferIssueReportRow,
  type OfferIssueReason,
  type OfferIssueReportRow,
  type OfferIssueStatus,
  type ReportsSql,
} from './repository'

export class OfferNotFoundForReportError extends Error {
  readonly name = 'OfferNotFoundForReportError'

  constructor(offerId: string) {
    super(`offer ${offerId} was not found`)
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
    clientIp: string
  }
): Promise<OfferIssueReportRow> {
  const exists = await offerExists(sql, input.offerId)
  if (!exists) {
    throw new OfferNotFoundForReportError(input.offerId)
  }
  const cleanNotes = input.notes?.trim() || null
  const reporterIpHash = sha256Hex(input.clientIp || 'unknown')
  return insertOfferIssueReport(sql, {
    id: newId(),
    offerId: input.offerId,
    offerVersionId: input.offerVersionId ?? null,
    reason: input.reason,
    notes: cleanNotes,
    reporterUserId: input.reporterUserId ?? null,
    reporterIpHash,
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
