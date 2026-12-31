/**
 * Retailer accent used to tell supermarkets apart at a glance on offer cards.
 * Unknown retailers fall back to a neutral ink tone.
 */
const RETAILER_ACCENTS: Readonly<Record<string, string>> = {
  superindo: '#C8102E',
  'hijrah-meatshop': '#166534',
  hijrahfood: '#166534',
  'meat-n-fresh': '#9A3412',
  alfamart: '#0B5FA5',
  indomaret: '#C2410C',
  hypermart: '#7A1FA2',
  transmart: '#0F766E',
  'lotte-mart': '#B45309',
}

export function retailerAccent(
  retailerSlug: string | null | undefined,
  retailerName?: string | null
): string {
  const slug = (retailerSlug ?? '').toLowerCase().trim()
  if (slug && RETAILER_ACCENTS[slug]) {
    return RETAILER_ACCENTS[slug]
  }
  const normalized = (retailerName ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
  for (const [key, value] of Object.entries(RETAILER_ACCENTS)) {
    if (normalized.includes(key)) {
      return value
    }
  }
  return '#6B5F56'
}
