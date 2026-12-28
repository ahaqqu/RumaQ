import type { PublicOfferDto } from '../fixtures/catalog-fixtures'
import { getDemoProductImage } from './demo-product-images'

export type CardImageKind = 'packshot' | 'evidence-tile' | 'illustrative' | 'demo' | 'placeholder'

export interface CardImage {
  kind: CardImageKind
  url: string | null
}

function nonEmptyUrl(url: string | null | undefined): string | null {
  return typeof url === 'string' && url.length > 0 ? url : null
}

/**
 * Ordered card-image candidates: exact packshot → evidence tile → illustrative
 * image → fixture-only demo pack photo → placeholder. The evidence tile comes
 * from `evidence[].tileUrl` only — never from `evidence[].url`, which is the
 * full brochure page.
 */
export function resolveCardImageCandidates(
  offer: Pick<PublicOfferDto, 'product' | 'evidence'>
): CardImage[] {
  const candidates: CardImage[] = []
  const seenUrls = new Set<string>()
  const add = (kind: CardImageKind, url: string | null) => {
    if (!url || seenUrls.has(url)) return
    seenUrls.add(url)
    candidates.push({ kind, url })
  }

  const productImage = offer.product.image ?? null
  if (productImage?.kind === 'exact_packshot') {
    add('packshot', nonEmptyUrl(productImage.url))
  }

  const tile = offer.evidence.find((entry) => nonEmptyUrl(entry.tileUrl) !== null)
  add('evidence-tile', tile ? nonEmptyUrl(tile.tileUrl) : null)

  if (productImage?.kind === 'illustrative_placeholder') {
    add('illustrative', nonEmptyUrl(productImage.url))
  }

  add('demo', getDemoProductImage(offer.product.id))
  candidates.push({ kind: 'placeholder', url: null })
  return candidates
}

/** Returns the first candidate whose URL has not failed, ending at the placeholder. */
export function resolveCardImage(
  offer: Pick<PublicOfferDto, 'product' | 'evidence'>,
  failedUrls: ReadonlySet<string> = new Set()
): CardImage {
  const candidates = resolveCardImageCandidates(offer)
  return (
    candidates.find((candidate) => candidate.url === null || !failedUrls.has(candidate.url)) ??
    candidates[candidates.length - 1]!
  )
}

/**
 * Product-page hero image: the same order as the card, across every current
 * offer (first = the selected one). Packshots, illustrative images and demo
 * photos belong to the product; only the evidence tile differs per offer, so
 * the first offer holding a packshot or tile wins and the rest keep the product
 * fallback. Without offers (archived product) the product resolves on its own.
 */
export function resolveProductHeroImage(
  product: PublicOfferDto['product'],
  offers: readonly Pick<PublicOfferDto, 'product' | 'evidence'>[],
  failedUrls: ReadonlySet<string> = new Set()
): CardImage {
  if (offers.length === 0) {
    return resolveCardImage({ product, evidence: [] }, failedUrls)
  }
  let fallback: CardImage = { kind: 'placeholder', url: null }
  for (const offer of offers) {
    const candidate = resolveCardImage(offer, failedUrls)
    if (candidate.kind === 'packshot' || candidate.kind === 'evidence-tile') {
      return candidate
    }
    fallback = candidate
  }
  return fallback
}
