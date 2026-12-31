import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { writeGuestStore } from '../../lib/guest-store'
import { jsonResponse, renderShopping } from './shopping-test-helpers'

describe('ShoppingPage guest device line (#997, #1161)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    window.localStorage.clear()
    window.history.replaceState(null, '', '/')
  })

  it('shows the guest device line only once the guest has saved something (#997)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      throw new Error(`Unexpected fetch: ${url}`)
    })

    // With nothing saved: no device line (the empty state teaches storage).
    await renderShopping('/shopping')
    expect(screen.queryByText(/Tersimpan di perangkat ini/)).not.toBeInTheDocument()
    cleanup()
    window.localStorage.clear()

    // One saved shopping item: the device line composes the three strings.
    writeGuestStore({
      schemaVersion: 1,
      locale: 'id',
      retailerRegionId: null,
      watchlistItems: [],
      shoppingList: {
        updatedAt: new Date().toISOString(),
        items: [
          {
            localId: 'custom-test-gula',
            kind: 'custom',
            customLabel: 'Gula Pasir',
            quantity: 1,
            unitLabel: null,
            checked: false,
            note: null,
            addedAt: new Date().toISOString(),
          },
        ],
      },
    })

    await renderShopping('/shopping')
    expect(screen.getByText('Tersimpan di perangkat ini.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Data favoritmu dan daftar belanjamu hanya tersimpan di perangkat ini. Login untuk sinkronisasi.'
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Tersimpan di perangkat ini/ })
    ).not.toBeInTheDocument()

    // The device line sits below the list and the copy/clear actions (#1161),
    // with the 24px top rhythm explicitly applied over the display:contents
    // non-empty wrapper (owner refinement 2026-12-27).
    const deviceLine = screen.getByText('Tersimpan di perangkat ini.').closest('p') as HTMLElement
    expect(deviceLine).toHaveClass('mt-6')
    const list = screen.getByRole('list')
    const copyButton = screen.getByRole('button', { name: 'Salin untuk WhatsApp' })
    const clearButton = screen.getByRole('button', { name: 'Hapus semua' })
    expect(copyButton).toHaveClass(
      'a1-gold-cta',
      'min-h-[44px]',
      'min-w-0',
      'rounded-xl',
      'px-3.5',
      'text-sm',
      'font-bold',
      'text-a1-espresso'
    )
    expect(copyButton).not.toHaveClass('a1-secondary-cta')
    expect(copyButton.querySelector('svg')).toBeInTheDocument()
    expect(copyButton.querySelector('span')).not.toHaveClass('whitespace-nowrap')
    expect(clearButton).toHaveClass(
      'min-h-[44px]',
      'rounded-xl',
      'border-berry/20',
      'bg-berry-soft',
      'px-3.5',
      'text-sm',
      'font-bold',
      'text-berry-deep'
    )
    expect(clearButton.querySelector('span')).toHaveClass('whitespace-nowrap')
    expect(copyButton.parentElement).toHaveClass('gap-2', 'min-[390px]:flex-nowrap')
    expect(list.compareDocumentPosition(deviceLine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      copyButton.compareDocumentPosition(deviceLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      clearButton.compareDocumentPosition(deviceLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it('shows the guest device line for a guest with only a watch, and in English (C4)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/api/v1/offers')) {
        return jsonResponse({
          items: [],
          pageInfo: { hasMore: false, nextCursor: null, limit: 3 },
          meta: {
            asOf: '2026-12-01',
            nextTransitionAt: '2026-12-01T17:00:00.000Z',
            totalVerifiedInScope: 0,
            lastCheckedAt: '2026-12-01T02:15:00.000Z',
            enabledPublicStoreCount: 1,
          },
        })
      }
      throw new Error(`Unexpected fetch: ${url}`)
    })

    const watchOnly = {
      schemaVersion: 1 as const,
      locale: 'id' as const,
      retailerRegionId: null,
      watchlistItems: [
        {
          localId: 'watch-only-1',
          kind: 'keyword' as const,
          keyword: 'minyak goreng',
          keywordNormalized: 'minyak goreng',
          addedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
    }

    // Only a watch is saved, no list items: /shopping still shows the line,
    // and the empty-state CTA comes first (#1161).
    writeGuestStore(watchOnly)
    await renderShopping('/shopping')
    expect(screen.getByText('Tersimpan di perangkat ini.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Data favoritmu dan daftar belanjamu hanya tersimpan di perangkat ini. Login untuk sinkronisasi.'
      )
    ).toBeInTheDocument()
    const emptyDeviceLine = screen
      .getByText('Tersimpan di perangkat ini.')
      .closest('p') as HTMLElement
    expect(emptyDeviceLine).toHaveClass('mt-6')
    const promosCta = screen.getByRole('link', { name: 'Lihat semua promo' })
    expect(
      promosCta.compareDocumentPosition(emptyDeviceLine) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    cleanup()
    window.localStorage.clear()

    // The English sentence renders too.
    writeGuestStore({ ...watchOnly, locale: 'en' })
    await renderShopping('/shopping', 'en')
    expect(screen.getByText('Saved on this device.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Your watchlist and shopping list are saved on this device only. Log in to sync.'
      )
    ).toBeInTheDocument()
  })
})
