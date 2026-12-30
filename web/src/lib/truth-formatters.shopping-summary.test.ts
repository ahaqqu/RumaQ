import { describe, expect, it } from 'vite-plus/test'
import { computeShoppingSummary } from './shopping-summary'

describe('computeShoppingSummary', () => {
  it('computes shopping summary respecting quantity limits, multi-buy, member prices, and partial totals', () => {
    const summary = computeShoppingSummary([
      {
        id: '1',
        name: 'Sania 2L',
        kind: 'offer',
        quantity: 4,
        unitLabel: 'pcs',
        status: 'current',
        shelfAmount: '34900',
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: 2,
      },
      {
        id: '2',
        name: 'Indomie Bundle',
        kind: 'offer',
        quantity: 3,
        unitLabel: 'pcs',
        status: 'current',
        shelfAmount: '30000',
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: 2,
        multiBuyTotal: true,
        quantityLimit: null,
      },
      {
        id: '3',
        name: 'Member Cheese',
        kind: 'offer',
        quantity: 1,
        unitLabel: 'pcs',
        status: 'current',
        shelfAmount: null,
        memberAmount: '29900',
        memberRequired: true,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
      {
        id: '4',
        name: 'Garam Dapur',
        kind: 'custom',
        quantity: 1,
        unitLabel: null,
        status: 'current',
        shelfAmount: null,
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
      {
        id: '5',
        name: 'Expired Milk',
        kind: 'offer',
        quantity: 1,
        unitLabel: 'pcs',
        status: 'expired',
        shelfAmount: '18000',
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
    ])

    // 2*34900 (69800) + 1*30000 (30000) + 1*29900 (29900) = 129700
    expect(summary.verifiedSubtotalIdr).toBe('129700')
    expect(summary.pricedItemCount).toBe(3)
    // Item 1 overflow (2 pcs) and Item 2 remainder (1 pc) are partially priced;
    // Item 4 custom and Item 5 expired are fully unpriced (#1126 R1).
    expect(summary.unpricedCount).toBe(2)
    expect(summary.partiallyPricedCount).toBe(2)
    expect(summary.unreachableBundleWarnings).toEqual([])
    expect(summary.memberItemCount).toBe(1)
    expect(summary.overflowWarnings).toEqual([
      {
        itemId: '1',
        name: 'Sania 2L',
        quantity: 4,
        pricedQuantity: 2,
        overflowQuantity: 2,
        quantityLimit: 2,
        unitLabel: 'pcs',
      },
    ])
    expect(summary.multiBuyWarnings).toEqual([
      {
        itemId: '2',
        name: 'Indomie Bundle',
        quantity: 3,
        pricedQuantity: 2,
        unpricedQuantity: 1,
        unitLabel: 'pcs',
        bundleQuantity: 2,
      },
    ])
    expect(summary.lines.find((line) => line.itemId === '1')).toMatchObject({
      lineSubtotalIdr: '69800',
      pricedQuantity: 2,
      unpricedQuantity: 2,
      limitOverflowQuantity: 2,
      multiBuyUnpricedQuantity: 0,
    })
    expect(summary.lines.find((line) => line.itemId === '2')).toMatchObject({
      lineSubtotalIdr: '30000',
      pricedQuantity: 2,
      unpricedQuantity: 1,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 1,
    })
    expect(summary.lines.find((line) => line.itemId === '4')).toMatchObject({
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 0,
    })
  })

  it('separates multi-buy shortfall/remainder from quantity-limit overflow (#1167)', () => {
    const bundleBase = {
      name: 'Indomie Mi Instan Goreng Special 5×85 g',
      kind: 'offer' as const,
      unitLabel: 'pcs',
      status: 'current' as const,
      shelfAmount: '30000',
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: 2,
      multiBuyTotal: true,
      quantityLimit: null,
    }

    // qty 1 of Beli 2: the whole line is outside the bundle, so nothing is priced.
    const shortfall = computeShoppingSummary([{ ...bundleBase, id: 'shortfall', quantity: 1 }])
    expect(shortfall.verifiedSubtotalIdr).toBeNull()
    expect(shortfall.pricedItemCount).toBe(0)
    expect(shortfall.unpricedCount).toBe(1)
    expect(shortfall.partiallyPricedCount).toBe(0)
    expect(shortfall.overflowWarnings).toEqual([])
    expect(shortfall.unreachableBundleWarnings).toEqual([])
    expect(shortfall.multiBuyWarnings).toEqual([
      {
        itemId: 'shortfall',
        name: bundleBase.name,
        quantity: 1,
        pricedQuantity: 0,
        unpricedQuantity: 1,
        unitLabel: 'pcs',
        bundleQuantity: 2,
      },
    ])
    expect(shortfall.lines[0]).toEqual({
      itemId: 'shortfall',
      lineSubtotalIdr: null,
      pricedQuantity: 0,
      unpricedQuantity: 1,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 1,
      unreachableBundle: false,
      pwpMinSpendUnmet: false,
      pwpStoreTotalIdr: null,
      pwpShortfallIdr: null,
      usedMemberPrice: false,
      pricedStatus: 'unpriced',
    })

    // qty 3 of Beli 2: one bundle is priced, the single remainder is unpriced.
    const remainder = computeShoppingSummary([{ ...bundleBase, id: 'remainder', quantity: 3 }])
    expect(remainder.verifiedSubtotalIdr).toBe('30000')
    expect(remainder.pricedItemCount).toBe(1)
    expect(remainder.unpricedCount).toBe(0)
    expect(remainder.partiallyPricedCount).toBe(1)
    expect(remainder.overflowWarnings).toEqual([])
    expect(remainder.unreachableBundleWarnings).toEqual([])
    expect(remainder.multiBuyWarnings).toEqual([
      {
        itemId: 'remainder',
        name: bundleBase.name,
        quantity: 3,
        pricedQuantity: 2,
        unpricedQuantity: 1,
        unitLabel: 'pcs',
        bundleQuantity: 2,
      },
    ])
    expect(remainder.lines[0]).toMatchObject({
      lineSubtotalIdr: '30000',
      pricedQuantity: 2,
      unpricedQuantity: 1,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 1,
      unreachableBundle: false,
    })

    // Quantity cap alone: only overflowWarnings carries the reason.
    const capOnly = computeShoppingSummary([
      {
        ...bundleBase,
        id: 'cap-only',
        quantity: 4,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: 2,
      },
    ])
    expect(capOnly.verifiedSubtotalIdr).toBe('60000')
    expect(capOnly.unpricedCount).toBe(0)
    expect(capOnly.partiallyPricedCount).toBe(1)
    expect(capOnly.overflowWarnings).toEqual([
      {
        itemId: 'cap-only',
        name: bundleBase.name,
        quantity: 4,
        pricedQuantity: 2,
        overflowQuantity: 2,
        quantityLimit: 2,
        unitLabel: 'pcs',
      },
    ])
    expect(capOnly.multiBuyWarnings).toEqual([])
    expect(capOnly.unreachableBundleWarnings).toEqual([])
    expect(capOnly.lines[0]).toMatchObject({
      pricedQuantity: 2,
      unpricedQuantity: 2,
      limitOverflowQuantity: 2,
      multiBuyUnpricedQuantity: 0,
    })

    // Both rules at once: cap keeps 4 eligible, Beli 3 prices 3 and leaves 1 remainder.
    const both = computeShoppingSummary([
      { ...bundleBase, id: 'both', quantity: 5, multiBuyQuantity: 3, quantityLimit: 4 },
    ])
    expect(both.verifiedSubtotalIdr).toBe('30000')
    expect(both.pricedItemCount).toBe(1)
    expect(both.unpricedCount).toBe(0)
    expect(both.partiallyPricedCount).toBe(1)
    expect(both.unreachableBundleWarnings).toEqual([])
    expect(both.overflowWarnings).toEqual([
      {
        itemId: 'both',
        name: bundleBase.name,
        quantity: 5,
        pricedQuantity: 3,
        overflowQuantity: 1,
        quantityLimit: 4,
        unitLabel: 'pcs',
      },
    ])
    expect(both.multiBuyWarnings).toEqual([
      {
        itemId: 'both',
        name: bundleBase.name,
        quantity: 5,
        pricedQuantity: 3,
        unpricedQuantity: 1,
        unitLabel: 'pcs',
        bundleQuantity: 3,
      },
    ])
    expect(both.lines[0]).toMatchObject({
      lineSubtotalIdr: '30000',
      pricedQuantity: 3,
      unpricedQuantity: 2,
      limitOverflowQuantity: 1,
      multiBuyUnpricedQuantity: 1,
      unreachableBundle: false,
    })

    // Cap below the bundle size: the bundle is unreachable, so one dedicated
    // warning replaces both overflow and shortfall (#1126 R2).
    const capShortfall = computeShoppingSummary([
      { ...bundleBase, id: 'cap-shortfall', quantity: 2, quantityLimit: 1 },
    ])
    expect(capShortfall.verifiedSubtotalIdr).toBeNull()
    expect(capShortfall.unpricedCount).toBe(1)
    expect(capShortfall.partiallyPricedCount).toBe(0)
    expect(capShortfall.overflowWarnings).toEqual([])
    expect(capShortfall.multiBuyWarnings).toEqual([])
    expect(capShortfall.unreachableBundleWarnings).toEqual([
      {
        itemId: 'cap-shortfall',
        name: bundleBase.name,
        quantity: 2,
        unitLabel: 'pcs',
        bundleQuantity: 2,
        quantityLimit: 1,
      },
    ])
    expect(capShortfall.lines[0]).toMatchObject({
      lineSubtotalIdr: null,
      pricedQuantity: 0,
      unpricedQuantity: 2,
      limitOverflowQuantity: 1,
      multiBuyUnpricedQuantity: 1,
      unreachableBundle: true,
    })

    // Per-unit bundle and unknown bundle semantics stay on the multi-buy reason.
    const perUnitShortfall = computeShoppingSummary([
      { ...bundleBase, id: 'per-unit', quantity: 1, multiBuyTotal: false },
    ])
    expect(perUnitShortfall.verifiedSubtotalIdr).toBeNull()
    expect(perUnitShortfall.unpricedCount).toBe(1)
    expect(perUnitShortfall.partiallyPricedCount).toBe(0)
    expect(perUnitShortfall.lines[0]).toMatchObject({
      pricedQuantity: 0,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 1,
      unreachableBundle: false,
    })

    const perUnitMet = computeShoppingSummary([
      { ...bundleBase, id: 'per-unit-met', quantity: 2, multiBuyTotal: false },
    ])
    expect(perUnitMet.verifiedSubtotalIdr).toBe('60000')
    expect(perUnitMet.unpricedCount).toBe(0)
    expect(perUnitMet.partiallyPricedCount).toBe(0)
    expect(perUnitMet.multiBuyWarnings).toEqual([])

    const unknownTotal = computeShoppingSummary([
      { ...bundleBase, id: 'unknown-total', quantity: 2, multiBuyTotal: null },
    ])
    expect(unknownTotal.verifiedSubtotalIdr).toBeNull()
    expect(unknownTotal.multiBuyWarnings).toEqual([
      {
        itemId: 'unknown-total',
        name: bundleBase.name,
        quantity: 2,
        pricedQuantity: 0,
        unpricedQuantity: 2,
        unitLabel: 'pcs',
        bundleQuantity: 2,
      },
    ])
    expect(unknownTotal.lines[0]).toMatchObject({
      pricedQuantity: 0,
      unpricedQuantity: 2,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 2,
    })
  })

  it('returns null subtotal when all shopping items lack verified current prices (never Rp0)', () => {
    const onlyUnpriced = computeShoppingSummary([
      {
        id: 'custom-1',
        name: 'Sabun Cuci',
        kind: 'custom',
        quantity: 1,
        status: 'current',
        shelfAmount: null,
        memberAmount: null,
        memberRequired: false,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
    ])

    expect(onlyUnpriced.verifiedSubtotalIdr).toBeNull()
    expect(onlyUnpriced.pricedItemCount).toBe(0)
    expect(onlyUnpriced.unpricedCount).toBe(1)
    expect(onlyUnpriced.partiallyPricedCount).toBe(0)
  })

  it('splits fully unpriced from partially priced counts (#1126 R1)', () => {
    const bundle = {
      id: 'bundle',
      name: '365 Facial Tissue',
      kind: 'offer' as const,
      unitLabel: 'pcs',
      status: 'current' as const,
      shelfAmount: '36990',
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: 2,
      multiBuyTotal: true,
      quantityLimit: null,
    }

    // qty 1 of Beli 2: nothing is priced, so the line is fully unpriced.
    const belowMinimum = computeShoppingSummary([{ ...bundle, quantity: 1 }])
    expect(belowMinimum.verifiedSubtotalIdr).toBeNull()
    expect(belowMinimum.unpricedCount).toBe(1)
    expect(belowMinimum.partiallyPricedCount).toBe(0)

    // qty 3 of Beli 2: one bundle is priced, so the line is partially priced.
    const remainder = computeShoppingSummary([{ ...bundle, quantity: 3 }])
    expect(remainder.verifiedSubtotalIdr).toBe('36990')
    expect(remainder.pricedItemCount).toBe(1)
    expect(remainder.unpricedCount).toBe(0)
    expect(remainder.partiallyPricedCount).toBe(1)
    expect(remainder.lines[0]).toMatchObject({
      lineSubtotalIdr: '36990',
      pricedQuantity: 2,
      unpricedQuantity: 1,
      unreachableBundle: false,
    })

    const mixed = computeShoppingSummary([
      { ...bundle, id: 'partial', quantity: 3 },
      {
        ...bundle,
        id: 'custom',
        kind: 'custom',
        quantity: 1,
        shelfAmount: null,
        multiBuyQuantity: null,
        multiBuyTotal: null,
      },
      { ...bundle, id: 'expired', status: 'expired', quantity: 1 },
    ])
    expect(mixed.verifiedSubtotalIdr).toBe('36990')
    expect(mixed.pricedItemCount).toBe(1)
    expect(mixed.unpricedCount).toBe(2)
    expect(mixed.partiallyPricedCount).toBe(1)
    expect(mixed.lines.find((line) => line.itemId === 'custom')).toMatchObject({
      lineSubtotalIdr: null,
      pricedQuantity: 0,
      unreachableBundle: false,
    })
  })

  it('replaces overflow and shortfall warnings with one unreachable-bundle warning (#1126 R2)', () => {
    const unreachableBase = {
      id: 'unreachable',
      name: 'Indomie Mi Instan Goreng Special 5×85 g',
      kind: 'offer' as const,
      unitLabel: 'pcs',
      status: 'current' as const,
      shelfAmount: '30000',
      memberAmount: null,
      memberRequired: false,
      multiBuyQuantity: 5,
      multiBuyTotal: true,
      quantityLimit: 4,
    }

    // Beli 5 / Maks. 4 at qty 5: no unit can get the promo price, so one R2
    // warning replaces both the overflow and shortfall warnings.
    const unreachable = computeShoppingSummary([{ ...unreachableBase, quantity: 5 }])
    expect(unreachable.verifiedSubtotalIdr).toBeNull()
    expect(unreachable.pricedItemCount).toBe(0)
    expect(unreachable.unpricedCount).toBe(1)
    expect(unreachable.partiallyPricedCount).toBe(0)
    expect(unreachable.overflowWarnings).toEqual([])
    expect(unreachable.multiBuyWarnings).toEqual([])
    expect(unreachable.unreachableBundleWarnings).toEqual([
      {
        itemId: 'unreachable',
        name: unreachableBase.name,
        quantity: 5,
        unitLabel: 'pcs',
        bundleQuantity: 5,
        quantityLimit: 4,
      },
    ])
    expect(unreachable.lines[0]).toEqual({
      itemId: 'unreachable',
      lineSubtotalIdr: null,
      pricedQuantity: 0,
      unpricedQuantity: 5,
      limitOverflowQuantity: 1,
      multiBuyUnpricedQuantity: 4,
      unreachableBundle: true,
      pwpMinSpendUnmet: false,
      pwpStoreTotalIdr: null,
      pwpShortfallIdr: null,
      usedMemberPrice: false,
      pricedStatus: 'unpriced',
    })

    // Even below the limit the bundle is unreachable; still one R2 warning,
    // never the generic shortfall.
    const belowLimit = computeShoppingSummary([{ ...unreachableBase, quantity: 2 }])
    expect(belowLimit.verifiedSubtotalIdr).toBeNull()
    expect(belowLimit.unpricedCount).toBe(1)
    expect(belowLimit.partiallyPricedCount).toBe(0)
    expect(belowLimit.overflowWarnings).toEqual([])
    expect(belowLimit.multiBuyWarnings).toEqual([])
    expect(belowLimit.unreachableBundleWarnings).toEqual([
      {
        itemId: 'unreachable',
        name: unreachableBase.name,
        quantity: 2,
        unitLabel: 'pcs',
        bundleQuantity: 5,
        quantityLimit: 4,
      },
    ])
    expect(belowLimit.lines[0]).toMatchObject({
      lineSubtotalIdr: null,
      pricedQuantity: 0,
      unpricedQuantity: 2,
      limitOverflowQuantity: 0,
      multiBuyUnpricedQuantity: 2,
      unreachableBundle: true,
    })

    // Reachable bundle (Beli 2 / Maks. 4) at qty 5 keeps the overflow warning
    // only, prices the 4 eligible units, and never emits R2.
    const reachable = computeShoppingSummary([
      { ...unreachableBase, id: 'reachable', multiBuyQuantity: 2, quantity: 5 },
    ])
    expect(reachable.verifiedSubtotalIdr).toBe('60000')
    expect(reachable.unpricedCount).toBe(0)
    expect(reachable.partiallyPricedCount).toBe(1)
    expect(reachable.unreachableBundleWarnings).toEqual([])
    expect(reachable.overflowWarnings).toEqual([
      {
        itemId: 'reachable',
        name: unreachableBase.name,
        quantity: 5,
        pricedQuantity: 4,
        overflowQuantity: 1,
        quantityLimit: 4,
        unitLabel: 'pcs',
      },
    ])
    expect(reachable.multiBuyWarnings).toEqual([])
    expect(reachable.lines[0]).toMatchObject({
      lineSubtotalIdr: '60000',
      pricedQuantity: 4,
      unpricedQuantity: 1,
      limitOverflowQuantity: 1,
      multiBuyUnpricedQuantity: 0,
      unreachableBundle: false,
    })

    // Reachable both-rules case (Beli 3 / Maks. 4 at qty 5) still shows both.
    const both = computeShoppingSummary([
      { ...unreachableBase, id: 'both-reachable', multiBuyQuantity: 3, quantity: 5 },
    ])
    expect(both.verifiedSubtotalIdr).toBe('30000')
    expect(both.unpricedCount).toBe(0)
    expect(both.partiallyPricedCount).toBe(1)
    expect(both.unreachableBundleWarnings).toEqual([])
    expect(both.overflowWarnings).toHaveLength(1)
    expect(both.multiBuyWarnings).toHaveLength(1)

    // Never Rp0 when every line is unreachable or unpriced.
    const onlyUnpriced = computeShoppingSummary([
      { ...unreachableBase, quantity: 5 },
      {
        ...unreachableBase,
        id: 'custom',
        kind: 'custom',
        quantity: 1,
        shelfAmount: null,
        multiBuyQuantity: null,
        multiBuyTotal: null,
        quantityLimit: null,
      },
    ])
    expect(onlyUnpriced.verifiedSubtotalIdr).toBeNull()
    expect(onlyUnpriced.pricedItemCount).toBe(0)
    expect(onlyUnpriced.unpricedCount).toBe(2)
    expect(onlyUnpriced.partiallyPricedCount).toBe(0)
  })
})

describe('computeShoppingSummary PWP minimum spend', () => {
  const pwpBase = {
    id: 'pwp-1',
    name: 'Head & Shoulders Shampoo Anti Dandruff Pump 680 ml',
    kind: 'offer' as const,
    quantity: 1,
    unitLabel: 'pcs',
    status: 'current' as const,
    shelfAmount: '94900',
    memberAmount: null,
    memberRequired: false,
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: 14,
    storeName: 'Superindo',
    pwpMinSpendIdr: 120000,
  }

  const regularBase = {
    id: 'regular-1',
    name: 'Tisu 365',
    kind: 'offer' as const,
    quantity: 1,
    unitLabel: 'pcs',
    status: 'current' as const,
    shelfAmount: '30000',
    memberAmount: null,
    memberRequired: false,
    multiBuyQuantity: null,
    multiBuyTotal: null,
    quantityLimit: null,
    storeName: 'Superindo',
    pwpMinSpendIdr: null,
  }

  it('excludes a PWP line below the store minimum and reports the shortfall', () => {
    const summary = computeShoppingSummary([pwpBase])

    expect(summary.verifiedSubtotalIdr).toBeNull()
    expect(summary.pricedItemCount).toBe(0)
    expect(summary.unpricedCount).toBe(0)
    expect(summary.partiallyPricedCount).toBe(0)
    expect(summary.pwpMinSpendWarnings).toEqual([
      {
        itemId: 'pwp-1',
        name: pwpBase.name,
        quantity: 1,
        unitLabel: 'pcs',
        pwpMinSpendIdr: 120000,
        storeTotalIdr: '94900',
        shortfallIdr: '25100',
      },
    ])
    expect(summary.lines[0]).toMatchObject({
      lineSubtotalIdr: '94900',
      pricedQuantity: 1,
      pwpMinSpendUnmet: true,
      pwpStoreTotalIdr: '94900',
      pwpShortfallIdr: '25100',
      pricedStatus: 'excluded-pwp',
    })
  })

  it('includes the PWP price once the store total reaches the minimum', () => {
    const summary = computeShoppingSummary([pwpBase, regularBase])

    expect(summary.verifiedSubtotalIdr).toBe('124900')
    expect(summary.pricedItemCount).toBe(2)
    expect(summary.unpricedCount).toBe(0)
    expect(summary.pwpMinSpendWarnings).toEqual([])
    expect(summary.lines[0]).toMatchObject({
      lineSubtotalIdr: '94900',
      pwpMinSpendUnmet: false,
      pwpStoreTotalIdr: null,
      pwpShortfallIdr: null,
      pricedStatus: 'included',
    })
  })

  it('reaches the minimum through the PWP quantity itself', () => {
    const summary = computeShoppingSummary([{ ...pwpBase, quantity: 2 }])

    expect(summary.verifiedSubtotalIdr).toBe('189800')
    expect(summary.pricedItemCount).toBe(1)
    expect(summary.pwpMinSpendWarnings).toEqual([])
    expect(summary.lines[0]).toMatchObject({
      pricedQuantity: 2,
      pwpMinSpendUnmet: false,
      pricedStatus: 'included',
    })
  })

  it('evaluates the minimum per store and does not count another store', () => {
    const summary = computeShoppingSummary([pwpBase, { ...regularBase, storeName: 'Indomaret' }])

    expect(summary.verifiedSubtotalIdr).toBe('30000')
    expect(summary.pricedItemCount).toBe(1)
    expect(summary.pwpMinSpendWarnings).toEqual([
      {
        itemId: 'pwp-1',
        name: pwpBase.name,
        quantity: 1,
        unitLabel: 'pcs',
        pwpMinSpendIdr: 120000,
        storeTotalIdr: '94900',
        shortfallIdr: '25100',
      },
    ])
    expect(summary.lines.find((line) => line.itemId === 'pwp-1')).toMatchObject({
      pricedStatus: 'excluded-pwp',
      pwpMinSpendUnmet: true,
    })
  })

  it('leaves PWP offers with an unknown minimum (0) included without a warning', () => {
    const summary = computeShoppingSummary([{ ...pwpBase, pwpMinSpendIdr: 0 }])

    expect(summary.verifiedSubtotalIdr).toBe('94900')
    expect(summary.pwpMinSpendWarnings).toEqual([])
    expect(summary.lines[0]).toMatchObject({
      pwpMinSpendUnmet: false,
      pricedStatus: 'included',
    })
  })
})
