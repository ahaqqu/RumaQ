import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ModalDialog } from '../../components/ModalDialog'

export interface WatchFormFeedback {
  kind: 'info' | 'error'
  message: string
}

export interface WatchlistAddModalProps {
  open: boolean
  feedback: WatchFormFeedback | null
  onClose: () => void
  onSubmit: (keyword: string) => Promise<boolean>
}

/**
 * Floating-add dialog for Favorit. Mirrors Belanja's add-item modal so the
 * list stays first on screen and the add field only appears on demand.
 */
export function WatchlistAddModal({ open, feedback, onClose, onSubmit }: WatchlistAddModalProps) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')
  const [mirroredOpen, setMirroredOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // Render-phase mirror reset when the dialog opens (zero setState-in-effect).
  if (open !== mirroredOpen) {
    setMirroredOpen(open)
    setDraft('')
    setSubmitting(false)
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleaned = draft.trim().replace(/\s+/g, ' ')
    if (!cleaned || submitting) {
      return
    }
    setSubmitting(true)
    try {
      const added = await onSubmit(cleaned)
      if (added) {
        setDraft('')
        onClose()
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ModalDialog
      tone="a1"
      open={open}
      onClose={onClose}
      title={t('watchlist.addKeyword')}
      description={t('watchlist.addModalDescription')}
      closeDisabled={submitting}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <input
          id="watchlist-keyword-modal-input"
          type="text"
          required
          maxLength={120}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          aria-label={t('watchlist.addKeyword')}
          placeholder={t('watchlist.keywordPlaceholder')}
          className="min-h-[44px] w-full rounded-xl border border-line-control bg-surface px-3 text-base font-medium text-ink"
        />
        {feedback ? (
          <p
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={
              feedback.kind === 'error'
                ? 'text-sm font-semibold text-danger'
                : 'text-sm font-semibold text-ink-2'
            }
          >
            {feedback.message}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line-control bg-surface px-4 text-sm font-bold text-ink hover:bg-surface-2 disabled:opacity-50"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="a1-gold-cta inline-flex min-h-[44px] items-center rounded-xl px-5 text-sm font-bold text-a1-espresso disabled:opacity-50"
          >
            {t('watchlist.addSubmit')}
          </button>
        </div>
      </form>
    </ModalDialog>
  )
}
