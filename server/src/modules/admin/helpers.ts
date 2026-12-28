import type { Context } from 'hono'
import { resolver } from 'hono-openapi'
import {
  AliasConflictError,
  AutoPublishPreconditionError,
  BatchVersionConflictError,
  CampaignPageNotFoundError,
  InvalidAdminInputError,
  InvalidTaskSubjectError,
  NonPromoFlagAlreadyResolvedError,
  NonPromoFlagNotFoundError,
  NothingToRestoreError,
  OfferNotFoundError,
  ProductAlreadyMergedError,
  ProductNotApprovedError,
  ProductNotFoundError,
  ProductNotResolvedError,
  RevisionAlreadyCompleteError,
  SourceTileNotFoundError,
} from '../../core/admin'
import {
  OfferIssueReportAlreadyResolvedError,
  OfferIssueReportNotFoundError,
} from '../../core/reports'
import {
  CampaignRevisionNotFoundError,
  CoverageIncompleteError,
  IllegalRevisionStateError,
  RevisionConflictError,
} from '../../core/campaigns'
import {
  InvalidCategorySlugError,
  ProductMergedForCategoryError,
  ProductNotFoundForCategoryError,
} from '../../core/categorization'
import { AliasDecisionRequiredError } from '../../core/matching'
import {
  AcceptanceIncompleteError,
  IllegalOfferTransitionError,
  OfferVersionConflictError,
} from '../../core/offers'
import {
  ImageCandidateAlreadyDecidedError,
  ImageCandidateNotFoundError,
  ProductImageCandidateMismatchError,
  ProductMergedForImageError,
  ProductNotFoundForImageError,
  ProductVersionConflictError,
} from '../../core/product-images'
import {
  BatchNotApprovedError,
  BatchNotFoundError,
  ManifestMismatchError,
  NothingToWithdrawError,
  VersionNotAcceptableError,
} from '../../core/publication'
import {
  DuplicateOpenTaskError,
  TaskNotFoundError,
  TaskVersionConflictError,
  type ReviewActor,
} from '../../core/review'
import {
  ConcurrentSourceChangeError,
  SourceNotCertifiedError,
  SourceRegistryNotFoundError,
} from '../../core/sources'
import { noStoreJson, type ServeBindings } from '../../platform/http'
import { adminErrorSchema } from './schemas'

export const ADMIN_SESSION_COOKIE = '__Host-rumaq_v2_session'
export const ADMIN_AGENT_ACTOR_ID = '00000000-0000-0000-0000-000000000002'

export type AdminSessionContext = {
  token: string
  userId: string
  roles: string[]
  authKind: 'session' | 'agent_token'
}
export type AdminEnv = { Variables: { session: AdminSessionContext }; Bindings: ServeBindings }

export function cookieValueFrom(request: Request, name: string): string | null {
  const header = request.headers.get('cookie')
  if (header === null) return null
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq === -1) continue
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return null
}

function formatIssuePath(
  path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined
): string {
  if (!path || path.length === 0) return ''
  return path
    .map((segment) =>
      typeof segment === 'object' && segment !== null && 'key' in segment
        ? String(segment.key)
        : String(segment)
    )
    .filter(Boolean)
    .join('.')
}

export function validationHook(
  result: {
    success: boolean
    error?: ReadonlyArray<{
      readonly message: string
      readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>
    }>
  },
  c: Context
): Response | undefined {
  if (result.success) return undefined
  const issues = (result.error ?? []).map((issue) => ({
    path: formatIssuePath(issue.path),
    message: issue.message,
  }))
  return noStoreJson(c, { error: 'bad_request', issues }, 400)
}

export function errorResponse(description: string) {
  return {
    description,
    content: { 'application/json': { schema: resolver(adminErrorSchema) } },
  }
}

export function actorFromAdminSession(session: AdminSessionContext): ReviewActor {
  return {
    userId: session.userId,
    role: 'admin',
    requestId: session.authKind === 'agent_token' ? 'admin-agent' : '',
  }
}

export function buildEvidenceUrl(
  baseUrl: string | null | undefined,
  sha256Hex: string
): string | null {
  if (!baseUrl) return null
  const normalized = baseUrl.replace(/\/+$/, '')
  if (!normalized) return null
  return `${normalized}/public/${sha256Hex}`
}

export function mapAdminError(c: Context, error: unknown): Response {
  if (
    error instanceof TaskNotFoundError ||
    error instanceof CampaignRevisionNotFoundError ||
    error instanceof CampaignPageNotFoundError ||
    error instanceof SourceTileNotFoundError ||
    error instanceof BatchNotFoundError ||
    error instanceof OfferNotFoundError ||
    error instanceof OfferIssueReportNotFoundError ||
    error instanceof NonPromoFlagNotFoundError ||
    error instanceof ProductNotFoundError ||
    error instanceof ProductNotFoundForCategoryError ||
    error instanceof ProductNotFoundForImageError ||
    error instanceof SourceRegistryNotFoundError
  ) {
    return noStoreJson(c, { error: 'not_found', message: error.message }, 404)
  }

  if (
    error instanceof TaskVersionConflictError ||
    error instanceof RevisionConflictError ||
    error instanceof BatchVersionConflictError ||
    error instanceof ProductVersionConflictError ||
    error instanceof ConcurrentSourceChangeError ||
    error instanceof OfferVersionConflictError
  ) {
    return noStoreJson(c, { error: 'version_conflict', message: error.message }, 409)
  }

  if (
    error instanceof DuplicateOpenTaskError ||
    error instanceof IllegalRevisionStateError ||
    error instanceof CoverageIncompleteError ||
    error instanceof RevisionAlreadyCompleteError ||
    error instanceof AutoPublishPreconditionError ||
    error instanceof OfferIssueReportAlreadyResolvedError ||
    error instanceof NonPromoFlagAlreadyResolvedError ||
    error instanceof BatchNotApprovedError ||
    error instanceof ManifestMismatchError ||
    error instanceof VersionNotAcceptableError ||
    error instanceof NothingToWithdrawError ||
    error instanceof NothingToRestoreError ||
    error instanceof ProductNotResolvedError ||
    error instanceof ProductAlreadyMergedError ||
    error instanceof ProductNotApprovedError ||
    error instanceof ProductMergedForCategoryError ||
    error instanceof ProductMergedForImageError ||
    error instanceof AliasConflictError ||
    error instanceof ImageCandidateAlreadyDecidedError ||
    error instanceof IllegalOfferTransitionError ||
    error instanceof SourceNotCertifiedError
  ) {
    return noStoreJson(c, { error: 'conflict', message: error.message }, 409)
  }

  if (
    error instanceof InvalidTaskSubjectError ||
    error instanceof InvalidAdminInputError ||
    error instanceof InvalidCategorySlugError ||
    error instanceof AcceptanceIncompleteError ||
    error instanceof ImageCandidateNotFoundError ||
    error instanceof ProductImageCandidateMismatchError ||
    error instanceof AliasDecisionRequiredError
  ) {
    return noStoreJson(c, { error: 'bad_request', message: error.message }, 400)
  }

  throw error
}
