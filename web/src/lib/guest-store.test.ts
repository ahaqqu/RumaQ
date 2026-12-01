import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  GUEST_STORE_KEY,
  MAX_GUEST_SHOPPING_ITEMS,
  MAX_GUEST_WATCH_ITEMS,
  addGuestCustomShoppingItem,
  addGuestKeywordWatch,
  addGuestProductWatch,
  clearGuestShoppingList,
  clearGuestStore,
  hasGuestData,
  normalizeWatchKeyword,
  readGuestStore,
  removeGuestShoppingItem,
  removeGuestWatchItem,
  restoreGuestWatchItem,
  toGuestSnapshotPayload,
  updateGuestShoppingItem,
  useGuestStore,
  writeGuestStore,
} from './guest-store'

describe('guest-store', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    window.localStorage.clear()
  })

  it('normalizes watch keywords identically to server rules (NFKC, trim, id-ID lower, single space)', () => {
    expect(normalizeWatchKeyword('  Minyak   Goreng  ')).toBe('minyak goreng')
    expect(normalizeWatchKeyword('ＳＡＮＩＡ\t\n2L')).toBe('sania 2l')
    expect(normalizeWatchKeyword('   ')).toBe('')
  })

  it('handles corrupt JSON and wrong schemaVersion safely without throwing', () => {
    window.localStorage.setItem(GUEST_STORE_KEY, '{not-json')
    expect(readGuestStore().watchlistItems).toEqual([])

    window.localStorage.setItem(
      GUEST_STORE_KEY,
      JSON.stringify({ schemaVersion: 99, locale: 'en' })
    )
    const fallback = readGuestStore('id')
    expect(fallback.schemaVersion).toBe(1)
    expect(fallback.locale).toBe('id')
    expect(fallback.shoppingList.items).toEqual([])
  })

  it('deduplicates keywords/products, supports undo restore, and converts to GuestSnapshotDto', () => {
    const k1 = addGuestKeywordWatch('  Minyak   Goreng ')
    expect(k1.status).toBe('added')

    const kDup = addGuestKeywordWatch('minyak goreng')
    expect(kDup.status).toBe('duplicate')

    const p1 = addGuestProductWatch({
      productId: '01930000-0000-7000-8000-000000002001',
      displaySnapshot: { brand: 'Sania', name: 'Minyak Goreng Pouch', sizeLabel: '2 L' },
    })
    expect(p1.status).toBe('added')
    expect(addGuestProductWatch({ productId: '01930000-0000-7000-8000-000000002001' }).status).toBe(
      'duplicate'
    )

    const c1 = addGuestCustomShoppingItem({ customLabel: 'Garam Dapur', quantity: 2 })
    expect(c1.status).toBe('added')

    const snapshot = toGuestSnapshotPayload()
    expect(snapshot).toEqual({
      schemaVersion: 1,
      settings: { locale: 'id', retailerRegionId: null },
      watchlist: [
        { kind: 'product', productId: '01930000-0000-7000-8000-000000002001' },
        { kind: 'keyword', keyword: 'Minyak Goreng' },
      ],
      shoppingList: [
        {
          kind: 'custom',
          customLabel: 'Garam Dapur',
          quantity: 2,
          unitLabel: null,
          checked: false,
          note: null,
        },
      ],
    })

    if (!k1.addedItem) throw new Error('expected addedItem')
    const removed = removeGuestWatchItem(k1.addedItem.localId)
    expect(removed.removed?.keyword).toBe('Minyak Goreng')
    expect(readGuestStore().watchlistItems).toHaveLength(1)

    const restored = restoreGuestWatchItem(k1.addedItem)
    expect(restored.ok).toBe(true)
    expect(readGuestStore().watchlistItems).toHaveLength(2)
  })

  it('enforces 200-item client bounds for both watchlist and shopping list', () => {
    for (let i = 0; i < MAX_GUEST_WATCH_ITEMS; i += 1) {
      expect(addGuestKeywordWatch(`item-${i}`).status).toBe('added')
    }
    expect(addGuestKeywordWatch('item-overflow').status).toBe('limit')
    expect(readGuestStore().watchlistItems).toHaveLength(MAX_GUEST_WATCH_ITEMS)

    for (let i = 0; i < MAX_GUEST_SHOPPING_ITEMS; i += 1) {
      expect(addGuestCustomShoppingItem({ customLabel: `barang-${i}` }).status).toBe('added')
    }
    expect(addGuestCustomShoppingItem({ customLabel: 'overflow' }).status).toBe('limit')
    expect(readGuestStore().shoppingList.items).toHaveLength(MAX_GUEST_SHOPPING_ITEMS)
  })

  it('handles QuotaExceededError gracefully with inline storageError state and never throws', () => {
    const { result } = renderHook(() => useGuestStore())
    expect(result.current.storageError).toBeNull()
    expect(result.current.hasData).toBe(false)

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError')
    })

    act(() => {
      const res = addGuestKeywordWatch('beras')
      expect(res.status).toBe('storage_error')
    })

    expect(result.current.storageError).toBe('quota')
    expect(hasGuestData()).toBe(false)

    vi.restoreAllMocks()
    act(() => {
      const writeOk = writeGuestStore({
        schemaVersion: 1,
        locale: 'en',
        retailerRegionId: 'r-1',
        watchlistItems: [],
        shoppingList: { updatedAt: '2026-12-01T00:00:00.000Z', items: [] },
      })
      expect(writeOk.ok).toBe(true)
    })
    expect(result.current.storageError).toBeNull()
    expect(result.current.store.locale).toBe('en')
  })

  it('updates, removes, and clears shopping items cleanly', () => {
    const { result } = renderHook(() => useGuestStore())
    let addedId = ''

    act(() => {
      const added = addGuestCustomShoppingItem({ customLabel: 'Telur Ayam', quantity: 1 })
      addedId = added.addedItem?.localId ?? ''
    })
    expect(result.current.store.shoppingList.items).toHaveLength(1)

    act(() => {
      updateGuestShoppingItem(addedId, { quantity: 3, checked: true, customLabel: 'Telur Kampung' })
    })
    expect(result.current.store.shoppingList.items[0]?.quantity).toBe(3)
    expect(result.current.store.shoppingList.items[0]?.checked).toBe(true)
    expect(result.current.store.shoppingList.items[0]?.customLabel).toBe('Telur Kampung')

    act(() => {
      removeGuestShoppingItem(addedId)
    })
    expect(result.current.store.shoppingList.items).toHaveLength(0)

    act(() => {
      addGuestCustomShoppingItem({ customLabel: 'Gula Pasir' })
    })
    expect(result.current.hasData).toBe(true)

    act(() => {
      clearGuestShoppingList()
    })
    expect(result.current.store.shoppingList.items).toHaveLength(0)

    act(() => {
      addGuestKeywordWatch('sania')
      clearGuestStore()
    })
    expect(result.current.hasData).toBe(false)
    expect(window.localStorage.getItem(GUEST_STORE_KEY)).toBeNull()
  })
})
