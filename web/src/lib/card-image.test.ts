import { describe, expect, it } from 'vite-plus/test'
import {
  OFFER_EXACT_PACKSHOT_WITH_BBOX,
  OFFER_ILLUSTRATIVE_WITH_BBOX,
  OFFER_MISSING_IMAGE,
  OFFER_NULL_CATEGORY,
  OFFER_TILE_ONLY,
  OFFER_TILE_WITH_ILLUSTRATIVE,
} from '../fixtures/catalog-fixtures'
import { resolveCardImage, resolveCardImageCandidates } from './card-image'

describe('card image resolver', () => {
  it('orders exact packshot, evidence tile, illustrative image, then placeholder', () => {
    expect(
      resolveCardImageCandidates(OFFER_EXACT_PACKSHOT_WITH_BBOX).map((candidate) => candidate.kind)
    ).toEqual(['packshot', 'evidence-tile', 'placeholder'])
    expect(
      resolveCardImageCandidates(OFFER_TILE_WITH_ILLUSTRATIVE).map((candidate) => candidate.kind)
    ).toEqual(['evidence-tile', 'illustrative', 'placeholder'])
    expect(
      resolveCardImageCandidates(OFFER_ILLUSTRATIVE_WITH_BBOX).map((candidate) => candidate.kind)
    ).toEqual(['illustrative', 'placeholder'])
    expect(
      resolveCardImageCandidates(OFFER_MISSING_IMAGE).map((candidate) => candidate.kind)
    ).toEqual(['placeholder'])
  })

  it('uses the first evidence entry with tileUrl and never evidence.url', () => {
    const candidates = resolveCardImageCandidates(OFFER_TILE_ONLY)
    const tile = OFFER_TILE_ONLY.evidence.find((entry) => entry.tileUrl !== null)
    expect(candidates[0]).toEqual({ kind: 'evidence-tile', url: tile?.tileUrl })
    expect(candidates.some((candidate) => candidate.url === OFFER_TILE_ONLY.evidence[0]?.url)).toBe(
      false
    )

    // Page-only evidence yields no image candidate at all.
    const pageOnly = resolveCardImageCandidates(OFFER_NULL_CATEGORY)
    expect(pageOnly).toEqual([{ kind: 'placeholder', url: null }])
    expect(
      pageOnly.some((candidate) => candidate.url === OFFER_NULL_CATEGORY.evidence[0]?.url)
    ).toBe(false)
  })

  it('skips failed URLs to the next kind and ultimately returns the placeholder', () => {
    const tileUrl = OFFER_TILE_WITH_ILLUSTRATIVE.evidence[0]?.tileUrl
    const illustrativeUrl = OFFER_TILE_WITH_ILLUSTRATIVE.product.image?.url
    expect(tileUrl).toBeTruthy()
    expect(illustrativeUrl).toBeTruthy()

    expect(resolveCardImage(OFFER_TILE_WITH_ILLUSTRATIVE, new Set([tileUrl ?? '']))).toEqual({
      kind: 'illustrative',
      url: illustrativeUrl,
    })
    expect(
      resolveCardImage(
        OFFER_TILE_WITH_ILLUSTRATIVE,
        new Set([tileUrl ?? '', illustrativeUrl ?? ''])
      )
    ).toEqual({ kind: 'placeholder', url: null })
  })
})
