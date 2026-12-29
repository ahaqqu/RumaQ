import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import type { SharePayload } from './share-payload'
import { isAbortError, useShare } from './use-share'

const PAYLOAD: SharePayload = {
  title: 'Sania Minyak Goreng Pouch',
  text: 'Sania Minyak Goreng Pouch\nRp 34.900 · Superindo',
  url: 'https://rumaq.id/products/p1',
}

type ShareFn = (data: SharePayload) => Promise<void> | void
type CanShareFn = (data?: SharePayload) => boolean

function stubNavigatorShare(share?: ShareFn, canShare?: CanShareFn) {
  const target = navigator as unknown as Record<string, unknown>
  Object.defineProperty(target, 'share', { configurable: true, writable: true, value: share })
  Object.defineProperty(target, 'canShare', { configurable: true, writable: true, value: canShare })
}

function clearNavigatorShare() {
  const target = navigator as unknown as Record<string, unknown>
  delete target.share
  delete target.canShare
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function Harness() {
  const { share, sheetOpen, sheetPayload, closeSheet } = useShare()
  return (
    <div>
      <button type="button" onClick={() => share(PAYLOAD)}>
        Share
      </button>
      <button type="button" onClick={closeSheet}>
        Close sheet
      </button>
      {sheetOpen ? <p data-testid="fallback-sheet">{sheetPayload?.url}</p> : null}
    </div>
  )
}

describe('useShare (#1139)', () => {
  afterEach(() => {
    cleanup()
    clearNavigatorShare()
    vi.restoreAllMocks()
  })

  it('opens the fallback sheet when navigator.share is unavailable', () => {
    clearNavigatorShare()
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    expect(screen.getByTestId('fallback-sheet')).toHaveTextContent(PAYLOAD.url)
    fireEvent.click(screen.getByRole('button', { name: 'Close sheet' }))
    expect(screen.queryByTestId('fallback-sheet')).not.toBeInTheDocument()
  })

  it('calls navigator.share synchronously inside the click handler', () => {
    const share = vi.fn<ShareFn>().mockResolvedValue(undefined)
    stubNavigatorShare(share)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    // The call must happen before any await so the browser user activation stays valid.
    expect(share).toHaveBeenCalledTimes(1)
    expect(share).toHaveBeenCalledWith(PAYLOAD)
    expect(screen.queryByTestId('fallback-sheet')).not.toBeInTheDocument()
  })

  it('ignores a rapid second tap while the native share sheet is pending', async () => {
    const pending = deferred<void>()
    const share = vi.fn<ShareFn>().mockReturnValue(pending.promise)
    stubNavigatorShare(share)
    render(<Harness />)
    const button = screen.getByRole('button', { name: 'Share' })
    fireEvent.click(button)
    fireEvent.click(button)
    expect(share).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('fallback-sheet')).not.toBeInTheDocument()
    await act(async () => {
      pending.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByTestId('fallback-sheet')).not.toBeInTheDocument()
    fireEvent.click(button)
    expect(share).toHaveBeenCalledTimes(2)
  })

  it('treats InvalidStateError as a no-op when a share is already active', async () => {
    const share = vi
      .fn<ShareFn>()
      .mockRejectedValue(new DOMException('Share already in progress', 'InvalidStateError'))
    stubNavigatorShare(share)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    expect(share).toHaveBeenCalledTimes(1)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.queryByTestId('fallback-sheet')).not.toBeInTheDocument()
  })

  it('works when navigator.canShare is absent', () => {
    const share = vi.fn<ShareFn>().mockResolvedValue(undefined)
    stubNavigatorShare(share, undefined)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    expect(share).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('fallback-sheet')).not.toBeInTheDocument()
  })

  it('opens the fallback sheet when canShare rejects the payload', () => {
    const share = vi.fn<ShareFn>().mockResolvedValue(undefined)
    const canShare = vi.fn<CanShareFn>().mockReturnValue(false)
    stubNavigatorShare(share, canShare)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    expect(canShare).toHaveBeenCalledWith(PAYLOAD)
    expect(share).not.toHaveBeenCalled()
    expect(screen.getByTestId('fallback-sheet')).toHaveTextContent(PAYLOAD.url)
  })

  it('treats an AbortError rejection as a no-op', async () => {
    const abort = new DOMException('Share canceled', 'AbortError')
    const share = vi.fn<ShareFn>().mockRejectedValue(abort)
    stubNavigatorShare(share)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    expect(share).toHaveBeenCalledTimes(1)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.queryByTestId('fallback-sheet')).not.toBeInTheDocument()
  })

  it('opens the fallback sheet on a non-abort rejection', async () => {
    const share = vi.fn<ShareFn>().mockRejectedValue(new Error('NotAllowedError'))
    stubNavigatorShare(share)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    expect(share).toHaveBeenCalledTimes(1)
    expect(await screen.findByTestId('fallback-sheet')).toHaveTextContent(PAYLOAD.url)
  })

  it('treats a synchronous AbortError as a no-op and other throws as fallback', () => {
    const abortShare = vi.fn<ShareFn>(() => {
      throw new DOMException('Share canceled', 'AbortError')
    })
    stubNavigatorShare(abortShare)
    const { unmount } = render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    expect(screen.queryByTestId('fallback-sheet')).not.toBeInTheDocument()
    unmount()

    const throwingShare = vi.fn<ShareFn>(() => {
      throw new Error('Boom')
    })
    stubNavigatorShare(throwingShare)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Share' }))
    expect(screen.getByTestId('fallback-sheet')).toHaveTextContent(PAYLOAD.url)
  })

  it('detects AbortError names only', () => {
    expect(isAbortError(new DOMException('Share canceled', 'AbortError'))).toBe(true)
    expect(isAbortError({ name: 'AbortError' })).toBe(true)
    expect(isAbortError(new Error('NotAllowedError'))).toBe(false)
    expect(isAbortError(null)).toBe(false)
    expect(isAbortError('AbortError')).toBe(false)
  })
})
