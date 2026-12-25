import { CheckCircle2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { PersonalStoragePort } from '../../lib/guest-contract'
import { ImportPreviewDialog } from './ImportPreviewDialog'
import { useImportPreviewController } from './useImportPreviewController'

export interface ImportPreviewHostProps {
  storagePort?: PersonalStoragePort
}

/**
 * Root-mountable client host that automatically triggers the explicit guest import preview
 * after AutQ sign-in (and responds to explicit reopen events from /profile) while rendering
 * an accessible status toast upon completion.
 */
export function ImportPreviewHost({ storagePort }: ImportPreviewHostProps) {
  const { t } = useTranslation()
  const controller = useImportPreviewController({ storagePort })

  return (
    <>
      <ImportPreviewDialog
        open={controller.isOpen}
        preview={controller.preview}
        isPreviewLoading={controller.isPreviewLoading}
        previewError={controller.previewError}
        isSubmitting={controller.isSubmitting}
        commitError={controller.commitError}
        onRetryPreview={controller.retryPreview}
        onDefer={controller.deferImport}
        onSubmit={controller.submitImport}
      />

      {controller.receipt ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(80px+env(safe-area-inset-bottom))] right-4 z-50 flex max-w-sm items-center gap-3 rounded-2xl border border-emerald/30 bg-emerald-soft px-4 py-3 text-sm font-semibold text-emerald-ink shadow-lg"
        >
          <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{t('import.successToast')}</span>
          <button
            type="button"
            onClick={controller.dismissReceipt}
            aria-label={t('common.close')}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl hover:bg-surface/60"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </>
  )
}
