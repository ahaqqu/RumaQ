import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, Copy, MessageCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'
import { buildWhatsAppShareUrl, type SharePayload } from './share-payload'

export interface ShareSheetProps {
  open: boolean
  payload: SharePayload | null
  onClose: () => void
}

/**
 * Fallback share sheet (#1139) for browsers without a usable Web Share API or
 * after a non-abort native share failure: WhatsApp click-to-chat, copy link and
 * a read-only canonical URL on the A1 porcelain dialog.
 */
export function ShareSheet({ open, payload, onClose }: ShareSheetProps) {
  const { t } = useTranslation()

  // Portal to <body> so an ancestor stacking context (e.g. the campaign
  // `.a1-hero` with `isolation: isolate`) cannot trap the fixed dialog beneath
  // later page controls such as the brochure pager.
  if (!open || payload === null || typeof document === 'undefined') {
    return null
  }

  return createPortal(
    <ModalDialog
      open
      onClose={onClose}
      title={t('share.sheetTitle')}
      description={t('share.sheetDescription')}
      tone="a1"
      className="max-w-md"
    >
      <ShareSheetBody key={payload.url} payload={payload} />
    </ModalDialog>,
    document.body
  )
}

function ShareSheetBody({ payload }: { payload: SharePayload }) {
  const { t } = useTranslation()
  const urlInputId = useId()
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)

  const handleCopyLink = async () => {
    setCopyFailed(false)
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
        throw new Error('Clipboard unavailable')
      }
      await navigator.clipboard.writeText(payload.url)
      setCopied(true)
    } catch {
      setCopied(false)
      setCopyFailed(true)
    }
  }

  return (
    <div data-testid="share-sheet" className="space-y-4">
      <a
        href={buildWhatsAppShareUrl(payload)}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="share-whatsapp-link"
        className="a1-gold-cta inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold text-a1-espresso"
      >
        <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('share.whatsapp')}</span>
      </a>

      <div className="space-y-1.5">
        <label htmlFor={urlInputId} className="block text-xs font-bold text-ink">
          {t('share.urlLabel')}
        </label>
        <input
          id={urlInputId}
          data-testid="share-url"
          type="text"
          readOnly
          value={payload.url}
          onFocus={(event) => event.currentTarget.select()}
          onClick={(event) => event.currentTarget.select()}
          className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface-2 px-3 text-base font-semibold text-ink"
        />
      </div>

      <div className="space-y-2">
        <button
          type="button"
          data-testid="share-copy-link"
          onClick={() => {
            void handleCopyLink()
          }}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2"
        >
          {copied ? (
            <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
          ) : (
            <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
          )}
          <span>{t('share.copyLink')}</span>
        </button>
        <p
          role="status"
          aria-live="polite"
          data-testid="share-copy-status"
          className="min-h-[1rem] text-xs font-bold text-emerald-ink"
        >
          {copied ? t('share.copied') : ''}
        </p>
        {copyFailed ? (
          <p role="alert" data-testid="share-copy-error" className="text-xs font-bold text-danger">
            {t('common.clipboardFailed')}
          </p>
        ) : null}
      </div>
    </div>
  )
}
