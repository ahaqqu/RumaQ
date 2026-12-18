// The admin feature's only importable surface (architecture rule R11):
// review queues, rich workbench task hydration, extraction/identity/category
// review decisions, campaign quality/cost/operations reports, and publication
// batch orchestration.
export {
  AliasConflictError,
  BatchVersionConflictError,
  InvalidAdminInputError,
  InvalidTaskSubjectError,
  ProductNotFoundError,
  ProductNotResolvedError,
  RevisionAlreadyCompleteError,
  approvePublicationBatchAdmin,
  buildPublicationPreview,
  bulkAcceptRevisionAdmin,
  commitPublicationBatchAdmin,
  completeCampaignRevisionAdmin,
  decideCategoryTask,
  decideExtractionTask,
  decideIdentityTask,
  draftPublicationBatchAdmin,
  getAdminReviewTaskDetail,
  getCampaignRevisionReport,
  listAdminReviewQueues,
  logAdminReviewTime,
  reopenExtractionTask,
} from './service'
export type {
  AcceptTileEdits,
  BulkAcceptRevisionResult,
  BulkAcceptSkippedTask,
  CategoryDecisionInput,
  ExtractionDecisionInput,
  IdentityDecisionInput,
  IdentityInlineCategoryDecision,
  PriceEditInput,
  PublicationPreviewResult,
  SplitLineInput,
} from './service'
export type {
  AdminReviewRevisionSummary,
  AdminSql,
  AdminSqlOrTx,
  AdminTx,
  QueueTaskSummaryRow,
} from './repository'
