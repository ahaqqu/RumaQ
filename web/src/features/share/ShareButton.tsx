import { Share2 } from 'lucide-react'
import { cn } from '../../lib/cn'
import { ShareSheet } from './ShareSheet'
import type { SharePayload } from './share-payload'
import { useShare } from './use-share'

export type SharePayloadSource = SharePayload | (() => SharePayload)

export interface ShareButtonProps {
  /** Payload for native share, or a lazy builder resolved at click time. */
  payload: SharePayloadSource
  /** Accessible button name (localised, e.g. `Bagikan produk` / `Share product`). */
  label: string
  className?: string
  testId?: string
}

export function resolveSharePayload(source: SharePayloadSource): SharePayload {
  return typeof source === 'function' ? source() : source
}

/**
 * 44px icon-only share trigger (#1139). Calls the Web Share API inline on click
 * (preserving user activation) and opens the fallback sheet when native sharing
 * is unavailable or fails for a reason other than AbortError.
 */
export function ShareButton({ payload, label, className, testId }: ShareButtonProps) {
  const { share, sheetOpen, sheetPayload, closeSheet } = useShare()

  return (
    <>
      <button
        type="button"
        data-testid={testId}
        aria-label={label}
        title={label}
        onClick={() => share(resolveSharePayload(payload))}
        className={cn(
          'a1-secondary-cta inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl',
          className
        )}
      >
        <Share2 className="h-5 w-5 shrink-0" aria-hidden="true" />
      </button>
      <ShareSheet open={sheetOpen} payload={sheetPayload} onClose={closeSheet} />
    </>
  )
}
