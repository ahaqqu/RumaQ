import { describe, expect, it } from 'vite-plus/test'
import { createI18nInstance } from './index'

describe('counted copy plurals', () => {
  it('uses English singular and plural forms for 0, 1, and 2', () => {
    const i18n = createI18nInstance('en')

    expect(i18n.t('watchlist.productsCount', { count: 0 })).toBe('0 products')
    expect(i18n.t('watchlist.productsCount', { count: 1 })).toBe('1 product')
    expect(i18n.t('watchlist.productsCount', { count: 2 })).toBe('2 products')

    expect(i18n.t('watchlist.keywordsCount', { count: 0 })).toBe('0 keywords')
    expect(i18n.t('watchlist.keywordsCount', { count: 1 })).toBe('1 keyword')
    expect(i18n.t('watchlist.keywordsCount', { count: 2 })).toBe('2 keywords')

    expect(i18n.t('watchlist.matchesCount', { count: 0 })).toBe('0 promos')
    expect(i18n.t('watchlist.matchesCount', { count: 1 })).toBe('1 promo')
    expect(i18n.t('watchlist.matchesCount', { count: 2 })).toBe('2 promos')
    expect(i18n.t('watchlist.zeroKeywordMatches')).toBe('0 promos')

    expect(i18n.t('watchlist.cheapestFromStores', { count: 1 })).toBe('Lowest of 1 store')
    expect(i18n.t('watchlist.cheapestFromStores', { count: 2 })).toBe('Lowest of 2 stores')

    expect(i18n.t('shopping.partialTotalNote', { count: 0 })).toBe(
      '+ 0 items without a verified price (not included yet)'
    )
    expect(i18n.t('shopping.partialTotalNote', { count: 1 })).toBe(
      '+ 1 item without a verified price (not included yet)'
    )
    expect(i18n.t('shopping.partialTotalNote', { count: 2 })).toBe(
      '+ 2 items without a verified price (not included yet)'
    )

    expect(i18n.t('shopping.memberNotice', { count: 0 })).toBe('Includes 0 items at member price')
    expect(i18n.t('shopping.memberNotice', { count: 1 })).toBe('Includes 1 item at member price')
    expect(i18n.t('shopping.memberNotice', { count: 2 })).toBe('Includes 2 items at member price')

    expect(i18n.t('shopping.memberOnlyExcluded', { count: 0, amount: '29.800' })).toBe(
      'Member only: Rp 29.800 (0 items) — not included'
    )
    expect(i18n.t('shopping.memberOnlyExcluded', { count: 1, amount: '29.800' })).toBe(
      'Member only: Rp 29.800 (1 item) — not included'
    )
    expect(i18n.t('shopping.memberOnlyExcluded', { count: 2, amount: '29.800' })).toBe(
      'Member only: Rp 29.800 (2 items) — not included'
    )

    expect(i18n.t('promos.suggestions.count', { count: 1 })).toBe('1 promo')
    expect(i18n.t('promos.suggestions.count', { count: 2 })).toBe('2 promos')
    expect(i18n.t('promos.resultCount.base', { count: 1, shown: 1, total: 1 })).toBe(
      'Showing 1 of 1 promo'
    )
    expect(i18n.t('promos.resultCount.base', { count: 5, shown: 2, total: 5 })).toBe(
      'Showing 2 of 5 promos'
    )

    expect(i18n.t('profile.clearLocalWatches', { count: 0 })).toBe('0 watched items')
    expect(i18n.t('profile.clearLocalWatches', { count: 1 })).toBe('1 watched item')
    expect(i18n.t('profile.clearLocalWatches', { count: 2 })).toBe('2 watched items')
    expect(i18n.t('profile.clearLocalItems', { count: 0 })).toBe('0 shopping items')
    expect(i18n.t('profile.clearLocalItems', { count: 1 })).toBe('1 shopping item')
    expect(i18n.t('profile.clearLocalItems', { count: 2 })).toBe('2 shopping items')
    expect(
      i18n.t('profile.clearLocalBody', { watches: '1 watched item', items: '1 shopping item' })
    ).toBe("This will delete 1 watched item, 1 shopping item, and this device's saved preferences.")
  })

  it('keeps Indonesian counted copy unchanged for 0, 1, and 2', () => {
    const i18n = createI18nInstance('id')

    for (const count of [0, 1, 2]) {
      expect(i18n.t('watchlist.productsCount', { count })).toBe(`${count} produk`)
      expect(i18n.t('watchlist.keywordsCount', { count })).toBe(`${count} kata kunci`)
      expect(i18n.t('watchlist.matchesCount', { count })).toBe(`${count} promo`)
      expect(i18n.t('watchlist.cheapestFromStores', { count })).toBe(`Termurah dari ${count} toko`)
      expect(i18n.t('shopping.partialTotalNote', { count })).toBe(
        `+ ${count} barang tanpa harga terverifikasi (belum termasuk)`
      )
      expect(i18n.t('shopping.memberNotice', { count })).toBe(
        `Termasuk ${count} barang harga member`
      )
      expect(i18n.t('shopping.memberOnlyExcluded', { count, amount: '29.800' })).toBe(
        `Khusus member: Rp 29.800 (${count} barang) — belum termasuk`
      )
      expect(i18n.t('promos.suggestions.count', { count })).toBe(`${count} promo`)
      expect(i18n.t('promos.resultCount.base', { count, shown: 1, total: count })).toBe(
        `Menampilkan 1 dari ${count} promo`
      )
      expect(i18n.t('profile.clearLocalWatches', { count })).toBe(`${count} pantauan`)
      expect(i18n.t('profile.clearLocalItems', { count })).toBe(`${count} barang daftar belanja`)
      expect(
        i18n.t('profile.clearLocalBody', {
          watches: `${count} pantauan`,
          items: `${count} barang daftar belanja`,
        })
      ).toBe(
        `Tindakan ini akan menghapus ${count} pantauan, ${count} barang daftar belanja, serta preferensi tersimpan di perangkat ini.`
      )
    }
    expect(i18n.t('watchlist.zeroKeywordMatches')).toBe('0 promo')
  })
})
