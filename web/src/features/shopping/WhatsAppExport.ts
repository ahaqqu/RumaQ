import type { AppLocale } from '../../i18n'
import {
  formatIdr,
  type ShoppingItemStatus,
  type ShoppingSummaryResult,
} from '../../lib/truth-formatters'

export interface WhatsAppShoppingItem {
  id: string
  name: string
  kind: 'offer' | 'product' | 'custom'
  quantity: number
  unitLabel: string | null
  checked: boolean
  status: ShoppingItemStatus
  memberRequired: boolean
  multiBuyQuantity: number | null
  quantityLimit: number | null
  note: string | null
}

export interface WhatsAppStoreGroup {
  storeLabel: string
  items: WhatsAppShoppingItem[]
}

/**
 * Formats a condition-aware plain-text shopping checklist for WhatsApp sharing.
 * Explicitly labels unpriced, custom, or non-current items as price unavailable (never Rp0).
 */
export function formatShoppingListForWhatsApp(input: {
  listTitle: string
  groups: WhatsAppStoreGroup[]
  summary: ShoppingSummaryResult
  locale: AppLocale
}): string {
  const { listTitle, groups, summary, locale } = input
  const lineById = new Map(summary.lines.map((line) => [line.itemId, line]))
  const unpricedLabel = locale === 'en' ? 'price unavailable' : 'harga belum tersedia'
  const lines: string[] = [`*${listTitle}*`]

  for (const group of groups) {
    if (group.items.length === 0) {
      continue
    }
    lines.push('')
    lines.push(`*${group.storeLabel}*`)

    for (const item of group.items) {
      const box = item.checked ? '[x]' : '[ ]'
      const qtyText = item.unitLabel ? `${item.quantity} ${item.unitLabel}` : `${item.quantity}`
      const summaryLine = lineById.get(item.id)

      let pricePart = `(${unpricedLabel})`
      if (item.kind !== 'custom' && item.status === 'current' && summaryLine?.lineSubtotalIdr) {
        const formatted = formatIdr(summaryLine.lineSubtotalIdr, locale)
        const parts: string[] = [`Rp ${formatted}`]
        if (summaryLine.usedMemberPrice) {
          parts.push(locale === 'en' ? 'Member price' : 'Harga member')
        }
        if (summaryLine.unpricedQuantity > 0) {
          parts.push(
            locale === 'en'
              ? `+ ${summaryLine.unpricedQuantity} ${item.unitLabel ?? 'pcs'} non-promo (${unpricedLabel})`
              : `+ ${summaryLine.unpricedQuantity} ${item.unitLabel ?? 'pcs'} di luar promo (${unpricedLabel})`
          )
        }
        pricePart = parts.join(' · ')
      } else if (item.status === 'expired') {
        pricePart =
          locale === 'en'
            ? `(${unpricedLabel} — promo ended)`
            : `(${unpricedLabel} — promo berakhir)`
      } else if (item.status === 'withdrawn') {
        pricePart =
          locale === 'en'
            ? `(${unpricedLabel} — offer withdrawn)`
            : `(${unpricedLabel} — penawaran ditarik)`
      } else if (item.status === 'stale') {
        pricePart =
          locale === 'en'
            ? `(${unpricedLabel} — needs recheck)`
            : `(${unpricedLabel} — perlu dicek ulang)`
      }

      const noteSuffix = item.note ? ` — ${item.note}` : ''
      lines.push(`- ${box} ${item.name} (${qtyText}) — ${pricePart}${noteSuffix}`)
    }
  }

  lines.push('')
  if (summary.verifiedSubtotalIdr !== null) {
    const subtotalFmt = formatIdr(summary.verifiedSubtotalIdr, locale)
    lines.push(
      locale === 'en'
        ? `Verified estimated subtotal: Rp ${subtotalFmt}`
        : `Perkiraan total terverifikasi: Rp ${subtotalFmt}`
    )
  } else {
    lines.push(
      locale === 'en'
        ? 'Verified estimated subtotal: Price unavailable'
        : 'Perkiraan total terverifikasi: Harga belum tersedia'
    )
  }

  if (summary.unpricedCount > 0) {
    lines.push(
      locale === 'en'
        ? `+ ${summary.unpricedCount} items without verified price (not included)`
        : `+ ${summary.unpricedCount} barang tanpa harga terverifikasi (belum termasuk)`
    )
  }

  if (summary.memberItemCount > 0) {
    lines.push(
      locale === 'en'
        ? `Includes ${summary.memberItemCount} member-only priced items`
        : `Termasuk ${summary.memberItemCount} item harga khusus member`
    )
  }

  return lines.join('\n')
}
