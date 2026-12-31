/**
 * Supermarket chip labels are a compact identity, not the full retailer name.
 * Keep them at or below this many characters so every chip stays on one line.
 */
export const RETAILER_SHORT_NAME_MAX_LENGTH = 10

/**
 * Curated short names for known retailers, keyed by `retailerSlug`. Unknown
 * retailers fall back to the first word of their name (clamped to the limit),
 * so a new store still gets a usable chip without a code change.
 *
 * The Hijrah entry deliberately uses the brand short name "Hijrahfood":
 * the retailer's official long name is "Hijrahfood Meatshop" while the
 * technical slug stays `hijrah-meatshop`.
 */
const RETAILER_SHORT_NAMES: Readonly<Record<string, string>> = {
  'hijrah-meatshop': 'Hijrahfood',
  superindo: 'Super Indo',
  alfamart: 'Alfamart',
  indomaret: 'Indomaret',
  hypermart: 'Hypermart',
  transmart: 'Transmart',
  'lotte-mart': 'Lotte',
  'meat-n-fresh': 'Meat Fresh',
  'national-grocer': 'National',
}

function clampShortName(label: string): string {
  const normalized = label.trim().replace(/\s+/g, ' ')
  if (normalized.length === 0) {
    return ''
  }
  const characters = Array.from(normalized)
  if (characters.length <= RETAILER_SHORT_NAME_MAX_LENGTH) {
    return normalized
  }
  const firstWord = normalized.split(' ')[0] ?? normalized
  const firstWordCharacters = Array.from(firstWord)
  return (
    firstWordCharacters.length <= RETAILER_SHORT_NAME_MAX_LENGTH
      ? firstWordCharacters
      : firstWordCharacters.slice(0, RETAILER_SHORT_NAME_MAX_LENGTH)
  )
    .join('')
    .trimEnd()
}

/**
 * Resolves the one-line supermarket chip label for a retailer. `label` is the
 * retailer-only source label (never a branch name); `retailerSlug` lets known
 * brands keep a hand-picked short name while new retailers still degrade to a
 * readable, at-most-10-character fallback.
 */
export function retailerShortName(input: {
  retailerSlug?: string | null
  label?: string | null
}): string {
  const slug = input.retailerSlug?.trim().toLowerCase()
  if (slug) {
    const mapped = RETAILER_SHORT_NAMES[slug]
    if (mapped) {
      return clampShortName(mapped)
    }
  }
  return clampShortName(input.label ?? '')
}
