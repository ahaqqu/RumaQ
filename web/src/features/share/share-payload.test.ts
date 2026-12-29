import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  buildCampaignSharePayload,
  buildProductSharePayload,
  buildShareUrl,
  buildWhatsAppShareUrl,
  currentShareUrl,
} from './share-payload'

describe('share URL rule (#1139)', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('uses origin + pathname without a lang param for Indonesian', () => {
    expect(
      buildShareUrl({ origin: 'https://rumaq.id', pathname: '/products/p1', locale: 'id' })
    ).toBe('https://rumaq.id/products/p1')
  })

  it('adds ?lang=en only for English', () => {
    expect(
      buildShareUrl({ origin: 'https://rumaq.id', pathname: '/products/p1', locale: 'en' })
    ).toBe('https://rumaq.id/products/p1?lang=en')
    expect(
      buildShareUrl({
        origin: 'https://rumaq.id',
        pathname: '/campaigns/c1',
        locale: 'en',
      })
    ).toBe('https://rumaq.id/campaigns/c1?lang=en')
  })

  it('drops fixture and view query params from the shared link', () => {
    window.history.replaceState(null, '', '/campaigns/c1?fixture=one&view=brochure&page=2')
    expect(currentShareUrl('id')).toBe(`${window.location.origin}/campaigns/c1`)
    expect(currentShareUrl('en')).toBe(`${window.location.origin}/campaigns/c1?lang=en`)
  })
})

describe('product share payload (#1139)', () => {
  it('builds an Indonesian brand-first payload with price, store and date', () => {
    const payload = buildProductSharePayload({
      product: { brand: 'Sania', name: 'Minyak Goreng Pouch' },
      priceAmount: '34900',
      priceBasis: 'shelf',
      storeName: 'Superindo',
      validUntilInclusive: '2026-12-04',
      locale: 'id',
      url: 'https://rumaq.id/products/p1',
    })
    expect(payload.title).toBe('Sania Minyak Goreng Pouch')
    expect(payload.text).toBe(
      'Sania Minyak Goreng Pouch\nRp 34.900 · Superindo\nBerlaku hingga Jumat, 4 Des 2026'
    )
    expect(payload.url).toBe('https://rumaq.id/products/p1')
  })

  it('builds an English brand-first payload with localized price and date', () => {
    const payload = buildProductSharePayload({
      product: { brand: 'Sania', name: 'Minyak Goreng Pouch' },
      priceAmount: 34900,
      priceBasis: 'shelf',
      storeName: 'Superindo',
      validUntilInclusive: '2026-12-04',
      locale: 'en',
      url: 'https://rumaq.id/products/p1?lang=en',
    })
    expect(payload.title).toBe('Sania Minyak Goreng Pouch')
    expect(payload.text).toBe(
      'Sania Minyak Goreng Pouch\nRp 34,900 · Superindo\nValid until Friday, 4 Dec 2026'
    )
    expect(payload.url).toBe('https://rumaq.id/products/p1?lang=en')
  })

  it('never repeats a leading brand in the title', () => {
    const payload = buildProductSharePayload({
      product: { brand: 'Sania', name: 'Sania Minyak Goreng Pouch' },
      priceAmount: '34900',
      priceBasis: 'shelf',
      storeName: 'Superindo',
      validUntilInclusive: '2026-12-04',
      locale: 'id',
      url: 'https://rumaq.id/products/p1',
    })
    expect(payload.title).toBe('Sania Minyak Goreng Pouch')
    expect(payload.text.split('\n')[0]).toBe('Sania Minyak Goreng Pouch')
  })

  it('qualifies a member-basis price as Harga member in Indonesian', () => {
    const payload = buildProductSharePayload({
      product: { brand: 'Kraft', name: 'Keju Cheddar Olahan' },
      priceAmount: '29900',
      priceBasis: 'member',
      storeName: 'Superindo',
      validUntilInclusive: '2026-12-04',
      locale: 'id',
      url: 'https://rumaq.id/products/p5',
    })
    expect(payload.title).toBe('Kraft Keju Cheddar Olahan')
    expect(payload.text).toBe(
      'Kraft Keju Cheddar Olahan\nRp 29.900 · Harga member · Superindo\nBerlaku hingga Jumat, 4 Des 2026'
    )
  })

  it('qualifies a member-basis price as Member price in English', () => {
    const payload = buildProductSharePayload({
      product: { brand: 'Kraft', name: 'Keju Cheddar Olahan' },
      priceAmount: 29900,
      priceBasis: 'member',
      storeName: 'Superindo',
      validUntilInclusive: '2026-12-04',
      locale: 'en',
      url: 'https://rumaq.id/products/p5?lang=en',
    })
    expect(payload.text).toBe(
      'Kraft Keju Cheddar Olahan\nRp 29,900 · Member price · Superindo\nValid until Friday, 4 Dec 2026'
    )
  })

  it('never presents an amount as a regular price when the basis is unknown', () => {
    const payload = buildProductSharePayload({
      product: { brand: 'Kraft', name: 'Keju Cheddar Olahan' },
      priceAmount: '29900',
      priceBasis: null,
      locale: 'id',
      url: 'https://rumaq.id/products/p5',
    })
    expect(payload.text).toBe('Kraft Keju Cheddar Olahan\nHarga belum tersedia')
    expect(payload.text).not.toContain('Rp 29.900')
  })

  it('stays honest when price, store or date is missing', () => {
    const idPayload = buildProductSharePayload({
      product: { brand: null, name: 'ikan shisamo' },
      priceAmount: null,
      priceBasis: null,
      storeName: null,
      validUntilInclusive: null,
      locale: 'id',
      url: 'https://rumaq.id/products/p1',
    })
    expect(idPayload.text).toBe('Ikan Shisamo\nHarga belum tersedia')

    const enPayload = buildProductSharePayload({
      product: { brand: 'Sania', name: 'Minyak Goreng Pouch' },
      priceAmount: null,
      priceBasis: null,
      storeName: 'Superindo',
      validUntilInclusive: null,
      locale: 'en',
      url: 'https://rumaq.id/products/p1?lang=en',
    })
    expect(enPayload.text).toBe('Sania Minyak Goreng Pouch\nPrice unavailable · Superindo')
  })
})

describe('campaign share payload (#1139)', () => {
  it('builds an Indonesian payload with title, store, date range and offer count', () => {
    const payload = buildCampaignSharePayload({
      title: 'Katalog Mingguan Superindo',
      storeName: 'Superindo',
      validFrom: '2026-11-28',
      validUntilInclusive: '2026-12-04',
      offerCount: 4,
      locale: 'id',
      url: 'https://rumaq.id/campaigns/c1',
    })
    expect(payload.title).toBe('Katalog Mingguan Superindo')
    expect(payload.text).toBe(
      'Katalog Mingguan Superindo\nSuperindo · 28 Nov – 4 Des 2026\n4 promo terverifikasi'
    )
    expect(payload.url).toBe('https://rumaq.id/campaigns/c1')
  })

  it('builds an English payload with pluralized offer count', () => {
    const plural = buildCampaignSharePayload({
      title: 'Katalog Mingguan Superindo',
      storeName: 'Superindo',
      validFrom: '2026-11-28',
      validUntilInclusive: '2026-12-04',
      offerCount: 4,
      locale: 'en',
      url: 'https://rumaq.id/campaigns/c1?lang=en',
    })
    expect(plural.text).toBe(
      'Katalog Mingguan Superindo\nSuperindo · 28 Nov – 4 Dec 2026\n4 verified promos'
    )

    const singular = buildCampaignSharePayload({
      title: 'Katalog Mingguan Superindo',
      storeName: 'Superindo',
      validFrom: '2026-11-28',
      validUntilInclusive: '2026-12-04',
      offerCount: 1,
      locale: 'en',
      url: 'https://rumaq.id/campaigns/c1?lang=en',
    })
    expect(singular.text.split('\n')[2]).toBe('1 verified promo')
  })

  it('omits missing store or date range fields cleanly', () => {
    const payload = buildCampaignSharePayload({
      title: 'Katalog Mingguan Superindo',
      storeName: null,
      validFrom: null,
      validUntilInclusive: '2026-12-04',
      offerCount: 0,
      locale: 'id',
      url: 'https://rumaq.id/campaigns/c1',
    })
    expect(payload.text).toBe(
      'Katalog Mingguan Superindo\nJumat, 4 Des 2026\n0 promo terverifikasi'
    )
  })
})

describe('WhatsApp share URL (#1139)', () => {
  it('encodes the share text and canonical URL into a wa.me link', () => {
    const payload = {
      title: 'Sania Minyak Goreng Pouch',
      text: 'Sania Minyak Goreng Pouch\nRp 34.900 · Superindo',
      url: 'https://rumaq.id/products/p1?lang=en',
    }
    const waUrl = buildWhatsAppShareUrl(payload)
    expect(waUrl.startsWith('https://wa.me/?text=')).toBe(true)
    const encoded = waUrl.slice('https://wa.me/?text='.length)
    expect(encoded).not.toContain(' ')
    expect(decodeURIComponent(encoded)).toBe(`${payload.text}\n${payload.url}`)
  })
})
