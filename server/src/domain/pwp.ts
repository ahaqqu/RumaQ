const PWP_CUE_RE = /\b(pwp|tebus\s+murah|purchase\s+with\s+purchase)\b/i

export interface PwpConditionSource {
  pwpMinSpendIdr?: number | null
  promoLabels?: readonly string[] | null
  paymentOrChannelCondition?: string | null
}

export function hasPwpCue(text: string): boolean {
  return PWP_CUE_RE.test(text)
}

export function isPwpCondition(source: PwpConditionSource): boolean {
  if (source.pwpMinSpendIdr !== undefined && source.pwpMinSpendIdr !== null) {
    return true
  }
  if (source.promoLabels?.some((label) => hasPwpCue(label))) return true
  return (
    source.paymentOrChannelCondition !== undefined &&
    source.paymentOrChannelCondition !== null &&
    hasPwpCue(source.paymentOrChannelCondition)
  )
}

/**
 * Canonical PWP contract for persisted versions and public offers: null means
 * the offer is not PWP, 0 means PWP without a parsed minimum spend, and a
 * positive integer is the minimum spend in IDR.
 */
export function resolvePwpMinSpendIdr(source: PwpConditionSource): number | null {
  if (source.pwpMinSpendIdr !== undefined && source.pwpMinSpendIdr !== null) {
    return source.pwpMinSpendIdr
  }
  return isPwpCondition(source) ? 0 : null
}
