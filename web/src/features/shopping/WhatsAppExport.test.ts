import { describe, expect, it } from 'vite-plus/test'
import type { AppLocale } from '../../i18n'
import { computeShoppingSummary, type ShoppingSummaryInput } from '../../lib/truth-formatters'
import {
  formatShoppingListForWhatsApp,
  type WhatsAppShoppingItem,
  type WhatsAppStoreGroup,
} from './WhatsAppExport'

function bundleItem(overrides: Partial<ShoppingSummaryInput> = {}): ShoppingSummaryInput {
  return {
    id: 'bundle-1',
    name: '365 Facial Tissue',
    kind: 'offer',
    quantity: 3,
    unitLabel: 'pcs',
    status: 'current',
    shelfAmount: '36990',
    memberAmount: null,
    memberRequired: false,
    multiBuyQuantity: 2,
    multiBuyTotal: true,
    quantityLimit: null,
    ...overrides,
  }
}

function toExportItem(input: ShoppingSummaryInput): WhatsAppShoppingItem {
  return {
    id: input.id,
    name: input.name,
    kind: input.kind,
    quantity: input.quantity,
    unitLabel: input.unitLabel ?? null,
    checked: false,
    status: input.status,
    memberRequired: input.memberRequired,
    multiBuyQuantity: input.multiBuyQuantity,
    quantityLimit: input.quantityLimit,
    pwpMinSpendIdr: input.pwpMinSpendIdr ?? null,
    note: null,
  }
}

function formatItems(items: ShoppingSummaryInput[], locale: AppLocale, isMember = true): string {
  const groups: WhatsAppStoreGroup[] = [
    { storeLabel: 'Superindo', items: items.map((item) => toExportItem(item)) },
  ]
  return formatShoppingListForWhatsApp({
    listTitle: 'Daftar Belanja',
    groups,
    summary: computeShoppingSummary(items, { isMember }),
    locale,
  })
}

describe('formatShoppingListForWhatsApp (#1126)', () => {
  it('separates partially priced from fully unpriced footer notes in id and en', () => {
    const partialId = formatItems([bundleItem({ quantity: 3 })], 'id')
    expect(partialId).toContain(
      '- [ ] 365 Facial Tissue (3 pcs) — Rp 36.990 · + 1 pcs di luar paket Beli 2 — harga satuan tidak diketahui'
    )
    expect(partialId).toContain('+ 1 barang dihitung sebagian (harga sisanya belum termasuk)')
    expect(partialId).not.toContain('barang tanpa harga terverifikasi')

    const partialEn = formatItems([bundleItem({ quantity: 3 })], 'en')
    expect(partialEn).toContain(
      '- [ ] 365 Facial Tissue (3 pcs) — Rp 36,990 · + 1 pcs outside the Buy 2 bundle — single-unit price unknown'
    )
    expect(partialEn).toContain('+ 1 item partially priced (the rest is not included yet)')
    expect(partialEn).not.toContain('items without verified price')

    const fullyUnpricedId = formatItems([bundleItem({ quantity: 1 })], 'id')
    expect(fullyUnpricedId).toContain(
      '- [ ] 365 Facial Tissue (1 pcs) — (1 pcs di luar paket Beli 2 — harga satuan tidak diketahui)'
    )
    expect(fullyUnpricedId).toContain('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    expect(fullyUnpricedId).not.toContain('dihitung sebagian')

    const fullyUnpricedEn = formatItems([bundleItem({ quantity: 1 })], 'en')
    expect(fullyUnpricedEn).toContain(
      '- [ ] 365 Facial Tissue (1 pcs) — (1 pcs outside the Buy 2 bundle — single-unit price unknown)'
    )
    expect(fullyUnpricedEn).toContain('+ 1 item without verified price (not included)')
    expect(fullyUnpricedEn).not.toContain('partially priced')

    const mixed = formatItems(
      [
        bundleItem({ id: 'partial', quantity: 3 }),
        bundleItem({ id: 'full', name: 'Indomie Mi Instan Goreng Special 5×85 g', quantity: 1 }),
        bundleItem({
          id: 'priced',
          name: 'Sania Minyak Goreng Pouch 2 L',
          quantity: 1,
          shelfAmount: '34900',
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
      ],
      'id'
    )
    expect(mixed).toContain('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    expect(mixed).toContain('+ 1 barang dihitung sebagian (harga sisanya belum termasuk)')
    expect(mixed).not.toMatch(/Rp\s*0\b/)

    const fullyPriced = formatItems(
      [
        bundleItem({
          id: 'priced',
          quantity: 1,
          shelfAmount: '34900',
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
      ],
      'id'
    )
    expect(fullyPriced).toContain('Perkiraan total terverifikasi: Rp 34.900')
    expect(fullyPriced).not.toContain('tanpa harga terverifikasi')
    expect(fullyPriced).not.toContain('dihitung sebagian')
  })

  it('emits one unreachable-bundle reason for Beli 5 / Maks. 4 instead of overflow or shortfall', () => {
    const unreachable = bundleItem({
      id: 'unreachable',
      name: 'Indomie Mi Instan Goreng Special 5×85 g',
      quantity: 5,
      shelfAmount: '30000',
      multiBuyQuantity: 5,
      quantityLimit: 4,
    })

    const id = formatItems([unreachable], 'id')
    expect(id).toContain(
      '- [ ] Indomie Mi Instan Goreng Special 5×85 g (5 pcs) — (5 pcs — paket Beli 5 melebihi Maks. 4, harga tidak tersedia)'
    )
    expect(id).toContain('Perkiraan total terverifikasi: Harga tidak tersedia')
    expect(id).toContain('+ 1 barang tanpa harga terverifikasi (belum termasuk)')
    expect(id).not.toContain('melebihi batas promo')
    expect(id).not.toContain('di luar paket Beli 5')
    expect(id).not.toContain('Anda beli 5')
    expect(id).not.toMatch(/Rp\s*0\b/)

    const en = formatItems([unreachable], 'en')
    expect(en).toContain(
      '- [ ] Indomie Mi Instan Goreng Special 5×85 g (5 pcs) — (5 pcs — Buy 5 bundle exceeds max 4, price unavailable)'
    )
    expect(en).toContain('Verified estimated subtotal: Price unavailable')
    expect(en).toContain('+ 1 item without verified price (not included)')
    expect(en).not.toContain('over promo limit')
    expect(en).not.toContain('outside the Buy 5 bundle')
    expect(en).not.toContain("You're buying 5")
    expect(en).not.toMatch(/Rp\s*0\b/)
  })

  it('keeps reachable overflow and both-warning reasons unchanged', () => {
    const reachable = bundleItem({
      id: 'reachable',
      name: '365 Facial Tissue',
      quantity: 5,
      multiBuyQuantity: 2,
      quantityLimit: 4,
    })
    const reachableId = formatItems([reachable], 'id')
    expect(reachableId).toContain(
      '- [ ] 365 Facial Tissue (5 pcs) — Rp 73.980 · + 1 pcs melebihi batas promo — harga di luar promo tidak diketahui'
    )
    expect(reachableId).toContain('+ 1 barang dihitung sebagian (harga sisanya belum termasuk)')
    expect(reachableId).not.toContain('melebihi Maks')
    expect(reachableId).not.toContain('di luar paket Beli 2')
    expect(reachableId).not.toMatch(/Rp\s*0\b/)

    const both = bundleItem({
      id: 'both',
      name: 'Kopi Bundle',
      quantity: 5,
      shelfAmount: '30000',
      multiBuyQuantity: 3,
      quantityLimit: 4,
    })
    const bothId = formatItems([both], 'id')
    expect(bothId).toContain(
      '- [ ] Kopi Bundle (5 pcs) — Rp 30.000 · + 1 pcs melebihi batas promo — harga di luar promo tidak diketahui · + 1 pcs di luar paket Beli 3 — harga satuan tidak diketahui'
    )
    expect(bothId).not.toContain('melebihi Maks')
    expect(bothId).not.toMatch(/Rp\s*0\b/)

    const bothEn = formatItems([both], 'en')
    expect(bothEn).toContain(
      '- [ ] Kopi Bundle (5 pcs) — Rp 30,000 · + 1 pcs over promo limit — non-promo price unknown · + 1 pcs outside the Buy 3 bundle — single-unit price unknown'
    )
    expect(bothEn).not.toContain('exceeds max')
    expect(bothEn).not.toMatch(/Rp\s*0\b/)
  })
})

describe('formatShoppingListForWhatsApp PWP minimum spend', () => {
  const pwpItem = bundleItem({
    id: 'pwp-1',
    name: 'Head & Shoulders Shampoo Anti Dandruff Pump 680 ml',
    quantity: 1,
    shelfAmount: '94900',
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: 14,
    storeName: 'Superindo',
    pwpMinSpendIdr: 120000,
  })

  it('names the PWP minimum-spend exclusion in id and en when the store total is short', () => {
    const id = formatItems([pwpItem], 'id')
    expect(id).toContain(
      '- [ ] Head & Shoulders Shampoo Anti Dandruff Pump 680 ml (1 pcs) — Rp 94.900 · Min. belanja PWP Rp 120.000 belum tercapai (belum termasuk)'
    )
    expect(id).toContain('Perkiraan total terverifikasi: Harga tidak tersedia')
    expect(id).toContain('PWP: 1 barang belum termasuk — minimal belanja belum tercapai')
    expect(id).not.toContain('barang tanpa harga terverifikasi')
    expect(id).not.toMatch(/Rp\s*0\b/)

    const en = formatItems([pwpItem], 'en')
    expect(en).toContain(
      '- [ ] Head & Shoulders Shampoo Anti Dandruff Pump 680 ml (1 pcs) — Rp 94,900 · PWP min. spend Rp 120,000 not reached (not included)'
    )
    expect(en).toContain('Verified estimated subtotal: Price unavailable')
    expect(en).toContain('PWP: 1 item not included — minimum spend not reached')
    expect(en).not.toContain('items without verified price')
    expect(en).not.toMatch(/Rp\s*0\b/)
  })

  it('includes the PWP price when the quantity reaches the minimum spend', () => {
    const id = formatItems([{ ...pwpItem, quantity: 2 }], 'id')
    expect(id).toContain(
      '- [ ] Head & Shoulders Shampoo Anti Dandruff Pump 680 ml (2 pcs) — Rp 189.800'
    )
    expect(id).toContain('Perkiraan total terverifikasi: Rp 189.800')
    expect(id).not.toContain('Min. belanja PWP')
    expect(id).not.toContain('PWP: 1 barang')
  })
})

describe('formatShoppingListForWhatsApp (#1133)', () => {
  const regular = bundleItem({
    id: 'regular',
    name: 'Tisu 365',
    quantity: 2,
    unitLabel: null,
    shelfAmount: '5000',
    multiBuyQuantity: null,
    multiBuyTotal: null,
  })

  const memberOnly = bundleItem({
    id: 'member-only',
    name: 'Nata De Coco 365',
    quantity: 2,
    unitLabel: null,
    shelfAmount: null,
    memberAmount: '14900',
    memberRequired: true,
    multiBuyQuantity: null,
    multiBuyTotal: null,
  })

  it('matches the Non-member line and footer wording in Indonesian', () => {
    const text = formatItems([regular, memberOnly], 'id', false)

    expect(text).toContain('- [ ] Tisu 365 (2) — Rp 10.000')
    expect(text).toContain(
      '- [ ] Nata De Coco 365 (2) — Rp 29.800 · Khusus member (belum termasuk)'
    )
    expect(text).toContain('Perkiraan total terverifikasi: Rp 10.000')
    expect(text).toContain('Khusus member: Rp 29.800 (1 barang) — belum termasuk')
    expect(text).not.toContain('Termasuk')
    expect(text).not.toContain('Harga member')
    expect(text).not.toMatch(/Rp\s*0\b/)
  })

  it('matches the Non-member line and footer wording in English', () => {
    const text = formatItems([regular, memberOnly], 'en', false)

    expect(text).toContain('- [ ] Tisu 365 (2) — Rp 10,000')
    expect(text).toContain('- [ ] Nata De Coco 365 (2) — Rp 29,800 · Member only (not included)')
    expect(text).toContain('Verified estimated subtotal: Rp 10,000')
    expect(text).toContain('Member only: Rp 29,800 (1 item) — not included')
    expect(text).not.toContain('Includes')
    expect(text).not.toContain('Member price')
    expect(text).not.toMatch(/Rp\s*0\b/)
  })

  it('shows the excluded line with Price unavailable when only member-only items exist', () => {
    const text = formatItems([memberOnly], 'id', false)

    expect(text).toContain(
      '- [ ] Nata De Coco 365 (2) — Rp 29.800 · Khusus member (belum termasuk)'
    )
    expect(text).toContain('Perkiraan total terverifikasi: Harga tidak tersedia')
    expect(text).toContain('Khusus member: Rp 29.800 (1 barang) — belum termasuk')
    expect(text).not.toMatch(/Rp\s*0\b/)
  })

  it('keeps Member lines and footer wording, with the reworded included note', () => {
    const id = formatItems([regular, memberOnly], 'id')
    expect(id).toContain('Perkiraan total terverifikasi: Rp 39.800')
    expect(id).toContain('- [ ] Nata De Coco 365 (2) — Rp 29.800 · Harga member')
    expect(id).toContain('Termasuk 1 barang harga member')
    expect(id).not.toContain('Khusus member')

    const en = formatItems([regular, memberOnly], 'en')
    expect(en).toContain('Verified estimated subtotal: Rp 39,800')
    expect(en).toContain('- [ ] Nata De Coco 365 (2) — Rp 29,800 · Member price')
    expect(en).toContain('Includes 1 item at member price')
    expect(en).not.toContain('Member only')
  })

  it('orders footer notes as total, member-only excluded, unpriced, then included member', () => {
    const custom = bundleItem({
      id: 'custom',
      name: 'Garam Halus',
      kind: 'custom',
      quantity: 1,
      unitLabel: null,
      shelfAmount: null,
      multiBuyQuantity: null,
      multiBuyTotal: null,
    })
    const nonMember = formatItems([memberOnly, custom], 'id', false)
    expect(nonMember.indexOf('Khusus member:')).toBeLessThan(
      nonMember.indexOf('+ 1 barang tanpa harga terverifikasi')
    )

    const memberBasisOnly = bundleItem({
      id: 'member-basis-only',
      name: 'Susu Member',
      quantity: 1,
      unitLabel: null,
      shelfAmount: null,
      memberAmount: '12500',
      memberRequired: false,
      multiBuyQuantity: null,
      multiBuyTotal: null,
    })
    const mixed = formatItems([memberOnly, custom, memberBasisOnly], 'id')
    expect(mixed.indexOf('Termasuk 2 barang harga member')).toBeGreaterThan(
      mixed.indexOf('+ 1 barang tanpa harga terverifikasi')
    )
  })
})

describe('formatShoppingListForWhatsApp copy consistency (#1138)', () => {
  it('uses singular/plural counted nouns consistently in English footer notes', () => {
    const memberBasis = (id: string, name: string): ShoppingSummaryInput =>
      bundleItem({
        id,
        name,
        quantity: 1,
        unitLabel: null,
        shelfAmount: null,
        memberAmount: '12500',
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
      })

    const one = formatItems(
      [
        bundleItem({ id: 'partial', quantity: 3 }),
        bundleItem({ id: 'full', name: 'Indomie', quantity: 1 }),
        memberBasis('member', 'Susu'),
      ],
      'en'
    )
    expect(one).toContain('+ 1 item partially priced (the rest is not included yet)')
    expect(one).toContain('+ 1 item without verified price (not included)')
    expect(one).toContain('Includes 1 item at member price')
    expect(one).not.toMatch(/\b1 items\b/)

    const many = formatItems(
      [
        bundleItem({ id: 'partial-a', quantity: 3 }),
        bundleItem({ id: 'partial-b', name: 'Kopi', quantity: 3 }),
        bundleItem({ id: 'full-a', name: 'Indomie', quantity: 1 }),
        bundleItem({ id: 'full-b', name: 'Mie', quantity: 1 }),
        memberBasis('member-a', 'Susu'),
        memberBasis('member-b', 'Yogurt'),
      ],
      'en'
    )
    expect(many).toContain('+ 2 items partially priced (the rest is not included yet)')
    expect(many).toContain('+ 2 items without verified price (not included)')
    expect(many).toContain('Includes 2 items at member price')

    const excludedMany = formatItems(
      [
        bundleItem({
          id: 'member-one',
          name: 'Nata De Coco 365',
          quantity: 2,
          unitLabel: null,
          shelfAmount: null,
          memberAmount: '14900',
          memberRequired: true,
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
        bundleItem({
          id: 'member-two',
          name: 'Susu Kental Manis',
          quantity: 2,
          unitLabel: null,
          shelfAmount: null,
          memberAmount: '14900',
          memberRequired: true,
          multiBuyQuantity: null,
          multiBuyTotal: null,
        }),
      ],
      'en',
      false
    )
    expect(excludedMany).toContain('Member only: Rp 59,600 (2 items) — not included')
  })

  it('keeps Indonesian export copy free of item/penawaran/offer and uses promo when withdrawn', () => {
    const withdrawn = bundleItem({
      id: 'withdrawn',
      name: 'Nata De Coco 365',
      quantity: 2,
      unitLabel: null,
      shelfAmount: null,
      memberAmount: null,
      status: 'withdrawn',
      multiBuyQuantity: null,
      multiBuyTotal: null,
    })
    const mixed = [
      bundleItem({ id: 'partial', quantity: 3 }),
      bundleItem({
        id: 'member',
        name: 'Susu',
        quantity: 1,
        unitLabel: null,
        shelfAmount: null,
        memberAmount: '12500',
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
      }),
      withdrawn,
    ]

    const idText = formatItems(mixed, 'id')
    expect(idText).toContain('(Harga tidak tersedia — promo ditarik)')
    expect(idText).toContain('Termasuk 1 barang harga member')
    expect(idText).not.toMatch(/\bitem\b/i)
    expect(idText).not.toMatch(/penawaran/i)
    expect(idText).not.toMatch(/\boffer\b/i)

    const enText = formatItems([withdrawn], 'en')
    expect(enText).toContain('(price unavailable — promo withdrawn)')
    expect(enText).not.toMatch(/\boffer\b/i)
  })
})
