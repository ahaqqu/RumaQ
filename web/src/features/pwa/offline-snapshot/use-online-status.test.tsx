import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { ApiError } from '../../../lib/api-client'
import { isNavigatorOffline, isNetworkOfflineError, useOfflineStatus } from './use-online-status'

function setNavigatorOnLine(value: boolean) {
  Object.defineProperty(navigator, 'onLine', {
    configurable: true,
    value,
  })
}

function OfflineProbe({ error }: { error?: unknown }) {
  const offline = useOfflineStatus(error)
  return <span data-testid="offline">{String(offline)}</span>
}

afterEach(() => {
  cleanup()
  setNavigatorOnLine(true)
})

describe('offline detection', () => {
  it('reads navigator.onLine and recognizes ApiError.isNetworkOffline failures', () => {
    setNavigatorOnLine(false)
    expect(isNavigatorOffline()).toBe(true)
    setNavigatorOnLine(true)
    expect(isNavigatorOffline()).toBe(false)

    expect(
      isNetworkOfflineError(
        new ApiError({
          message: 'offline',
          status: 0,
          code: 'network_offline',
          isNetworkOffline: true,
        })
      )
    ).toBe(true)
    expect(
      isNetworkOfflineError(new ApiError({ message: 'boom', status: 500, code: 'internal_error' }))
    ).toBe(false)
    expect(isNetworkOfflineError({ isNetworkOffline: true })).toBe(true)
    expect(isNetworkOfflineError(null)).toBe(false)
  })

  it('combines navigator offline state with a network failure error', () => {
    const offlineError = new ApiError({
      message: 'offline',
      status: 0,
      code: 'network_offline',
      isNetworkOffline: true,
    })

    render(<OfflineProbe />)
    expect(screen.getByTestId('offline')).toHaveTextContent('false')

    cleanup()
    render(<OfflineProbe error={offlineError} />)
    expect(screen.getByTestId('offline')).toHaveTextContent('true')

    cleanup()
    render(
      <OfflineProbe
        error={new ApiError({ message: 'boom', status: 500, code: 'internal_error' })}
      />
    )
    expect(screen.getByTestId('offline')).toHaveTextContent('false')
  })

  it('reacts to browser online/offline events', () => {
    render(<OfflineProbe />)
    expect(screen.getByTestId('offline')).toHaveTextContent('false')

    act(() => {
      setNavigatorOnLine(false)
      window.dispatchEvent(new Event('offline'))
    })
    expect(screen.getByTestId('offline')).toHaveTextContent('true')

    act(() => {
      setNavigatorOnLine(true)
      window.dispatchEvent(new Event('online'))
    })
    expect(screen.getByTestId('offline')).toHaveTextContent('false')
  })

  it('uses the online SSR snapshot so server markup is deterministic', () => {
    setNavigatorOnLine(false)
    expect(renderToString(<OfflineProbe />)).toContain('false')
  })
})
