import type { AppLocale } from '../../i18n'
import type { ShoppingItemStatus, ShoppingSummaryResult } from '../../lib/shopping-summary'
import { formatIdr, formatUnitLabel, formatUnitLabelOrFallback } from '../../lib/truth-formatters'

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

/** English counted-noun helper so every hard-coded export footer agrees on item/items. */
function englishItemNoun(count: number): string {
  return count === 1 ? 'item' : 'items'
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
  const pwpMinSpendById = new Map(
    summary.pwpMinSpendWarnings.map((warning) => [warning.itemId, warning.pwpMinSpendIdr])
  )
  const unpricedLabel = locale === 'en' ? 'price unavailable' : 'Harga tidak tersedia'
  const lines: string[] = [`*${listTitle}*`]

  for (const group of groups) {
    if (group.items.length === 0) {
      continue
    }
    lines.push('')
    lines.push(`*${group.storeLabel}*`)

    for (const item of group.items) {
      const box = item.checked ? '[x]' : '[ ]'
      const displayUnit = formatUnitLabel(item.unitLabel, locale)
      const qtyText = displayUnit ? `${item.quantity} ${displayUnit}` : `${item.quantity}`
      const summaryLine = lineById.get(item.id)

      // Reason-aware unpriced quantities (#1167, #1126): quantity-limit
      // overflow, multi-buy shortfall/remainder, and unreachable bundles use
      // distinct, honest copy, never a price.
      const unit = formatUnitLabelOrFallback(item.unitLabel, locale)
      const ruleReasons: string[] = []
      if (item.kind !== 'custom' && item.status === 'current' && summaryLine) {
        if (summaryLine.unreachableBundle && item.multiBuyQuantity && item.quantityLimit) {
          ruleReasons.push(
            locale === 'en'
              ? `${item.quantity} ${unit} — Buy ${item.multiBuyQuantity} bundle exceeds max ${item.quantityLimit}, price unavailable`
              : `${item.quantity} ${unit} — paket Beli ${item.multiBuyQuantity} melebihi Maks ${item.quantityLimit}, harga tidak tersedia`
          )
        } else {
          if (summaryLine.limitOverflowQuantity > 0) {
            ruleReasons.push(
              locale === 'en'
                ? `${summaryLine.limitOverflowQuantity} ${unit} over promo limit — non-promo price unknown`
                : `${summaryLine.limitOverflowQuantity} ${unit} melebihi batas promo — harga di luar promo tidak diketahui`
            )
          }
          if (summaryLine.multiBuyUnpricedQuantity > 0 && item.multiBuyQuantity) {
            ruleReasons.push(
              locale === 'en'
                ? `${summaryLine.multiBuyUnpricedQuantity} ${unit} outside the Buy ${item.multiBuyQuantity} bundle — single-unit price unknown`
                : `${summaryLine.multiBuyUnpricedQuantity} ${unit} di luar paket Beli ${item.multiBuyQuantity} — harga satuan tidak diketahui`
            )
          }
        }
      }

      let pricePart = `(${unpricedLabel})`
      if (item.kind !== 'custom' && item.status === 'current' && summaryLine?.lineSubtotalIdr) {
        const formatted = formatIdr(summaryLine.lineSubtotalIdr, locale)
        const parts: string[] = [`Rp ${formatted}`]
        if (summaryLine.pricedStatus === 'excluded-pwp') {
          const pwpMinSpendIdr = pwpMinSpendById.get(item.id)
          const min =
            pwpMinSpendIdr !== undefined ? formatIdr(String(pwpMinSpendIdr), locale) : null
          parts.push(
            locale === 'en'
              ? `PWP min spend${min ? ` Rp ${min}` : ''} not reached (not included)`
              : `Min belanja PWP${min ? ` Rp ${min}` : ''} belum tercapai (belum termasuk)`
          )
        } else if (summaryLine.pricedStatus === 'excluded-member-only') {
          parts.push(
            locale === 'en' ? 'Member only (not included)' : 'Khusus member (belum termasuk)'
          )
        } else if (summaryLine.usedMemberPrice) {
          parts.push(locale === 'en' ? 'Member price' : 'Harga member')
        }
        for (const reason of ruleReasons) {
          parts.push(`+ ${reason}`)
        }
        pricePart = parts.join(' · ')
      } else if (item.kind !== 'custom' && item.status === 'current' && ruleReasons.length > 0) {
        pricePart = `(${ruleReasons.join('; ')})`
      } else if (item.status === 'expired') {
        pricePart =
          locale === 'en'
            ? `(${unpricedLabel} — promo ended)`
            : `(${unpricedLabel} — promo berakhir)`
      } else if (item.status === 'withdrawn') {
        pricePart =
          locale === 'en'
            ? `(${unpricedLabel} — promo withdrawn)`
            : `(${unpricedLabel} — promo ditarik)`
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
        : 'Perkiraan total terverifikasi: Harga tidak tersedia'
    )
  }

  if (summary.memberOnlyExcludedCount > 0 && summary.memberOnlyExcludedTotalIdr !== null) {
    const excludedFmt = formatIdr(summary.memberOnlyExcludedTotalIdr, locale)
    if (locale === 'en') {
      lines.push(
        `Member only: Rp ${excludedFmt} (${summary.memberOnlyExcludedCount} ${englishItemNoun(summary.memberOnlyExcludedCount)}) — not included`
      )
    } else {
      lines.push(
        `Khusus member: Rp ${excludedFmt} (${summary.memberOnlyExcludedCount} barang) — belum termasuk`
      )
    }
  }

  if (summary.pwpMinSpendWarnings.length > 0) {
    const count = summary.pwpMinSpendWarnings.length
    lines.push(
      locale === 'en'
        ? `PWP: ${count} ${englishItemNoun(count)} not included — minimum spend not reached`
        : `PWP: ${count} barang belum termasuk — minimal belanja belum tercapai`
    )
  }

  if (summary.unpricedCount > 0) {
    lines.push(
      locale === 'en'
        ? `+ ${summary.unpricedCount} ${englishItemNoun(summary.unpricedCount)} without verified price (not included)`
        : `+ ${summary.unpricedCount} barang tanpa harga terverifikasi (belum termasuk)`
    )
  }

  if (summary.partiallyPricedCount > 0) {
    lines.push(
      locale === 'en'
        ? `+ ${summary.partiallyPricedCount} ${englishItemNoun(summary.partiallyPricedCount)} partially priced (the rest is not included yet)`
        : `+ ${summary.partiallyPricedCount} barang dihitung sebagian (harga sisanya belum termasuk)`
    )
  }

  if (summary.memberItemCount > 0) {
    lines.push(
      locale === 'en'
        ? `Includes ${summary.memberItemCount} ${englishItemNoun(summary.memberItemCount)} at member price`
        : `Termasuk ${summary.memberItemCount} barang harga member`
    )
  }

  return lines.join('\n')
}
