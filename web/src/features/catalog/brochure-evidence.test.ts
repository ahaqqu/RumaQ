import { describe, expect, it } from 'vite-plus/test'
import { OFFER_SANIA, type PublicOfferDto } from '../../fixtures/catalog-fixtures'
import {
  normalizeEvidencePageNo,
  offerBelongsToPage,
  resolveEvidencePageNos,
  selectBrochureEvidence,
  selectOfferProofEvidence,
  selectOfferProofTileUrl,
  type BrochurePageDto,
} from './brochure-evidence'

type Evidence = PublicOfferDto['evidence'][number]

function evidence(overrides: Partial<Evidence> = {}): Evidence {
  return { ...OFFER_SANIA.evidence[0], ...overrides }
}

function page(pageNo: number, sha: string): BrochurePageDto {
  return {
    pageId: `page-${pageNo}`,
    pageNo,
    sha256Hex: sha,
    url: 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    mimeType: 'image/svg+xml',
    sourceUrl: 'https://www.superindo.co.id/promosi',
    attribution: 'Superindo',
  }
}

describe('brochure evidence page helpers (#1119)', () => {
  it('normalises only positive integer page numbers', () => {
    expect(normalizeEvidencePageNo(1)).toBe(1)
    expect(normalizeEvidencePageNo(17)).toBe(17)
    for (const invalid of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '5',
      null,
      undefined,
    ]) {
      expect(normalizeEvidencePageNo(invalid)).toBeNull()
    }
  })

  it('selects the first page-scoped evidence row, preserving the legacy fallback order otherwise', () => {
    const pageScoped = evidence({ pageNo: 5, bbox: [0.008, 0.298, 0.212, 0.427] })
    const firstWithUrl = evidence({ url: 'data:image/svg+xml;utf8,<svg/>', pageNo: null })
    const firstRow = evidence({ url: null, pageNo: null })
    const secondRow = evidence({ url: null, pageNo: null })

    expect(selectBrochureEvidence([])).toBeNull()
    expect(selectBrochureEvidence([firstWithUrl, pageScoped])).toBe(pageScoped)
    expect(selectBrochureEvidence([firstWithUrl, firstRow])).toBe(firstWithUrl)
    expect(selectBrochureEvidence([firstRow, secondRow])).toBe(firstRow)
  })

  it('ignores an invalid pageNo when selecting evidence', () => {
    const invalidPage = evidence({ pageNo: 0, url: 'data:image/svg+xml;utf8,<svg/>' })
    const validPage = evidence({ pageNo: 6, url: null })
    expect(selectBrochureEvidence([invalidPage, validPage])).toBe(validPage)
    expect(selectBrochureEvidence([invalidPage])).toBe(invalidPage)
  })

  it('derives the proof evidence row and tile from the same row as the brochure link (#1192)', () => {
    const bbox: [number, number, number, number] = [0.2, 0.3, 0.4, 0.5]
    const urlOnlyFirst = evidence({
      url: 'data:image/svg+xml;utf8,<svg data-row="first"></svg>',
      bbox: null,
      tileUrl: null,
      pageNo: null,
    })
    const pageScoped = evidence({
      url: 'data:image/svg+xml;utf8,<svg data-row="page"></svg>',
      bbox,
      tileUrl: 'data:image/svg+xml;utf8,<svg data-tile="page"></svg>',
      pageNo: 6,
    })
    expect(selectOfferProofEvidence([urlOnlyFirst, pageScoped])).toBe(pageScoped)
    expect(selectOfferProofTileUrl([urlOnlyFirst, pageScoped], pageScoped)).toBe(pageScoped.tileUrl)

    // Legacy payloads without page metadata keep the first-URL row and its tile.
    expect(selectOfferProofEvidence([urlOnlyFirst])).toBe(urlOnlyFirst)
    expect(selectOfferProofTileUrl([urlOnlyFirst], urlOnlyFirst)).toBeNull()

    // A page-scoped row without a URL falls back to the first URL row for the
    // crop source, while its own tile still wins over the fallback row's lack of one.
    const tileOnlyPage = evidence({
      url: null,
      bbox,
      tileUrl: 'data:image/svg+xml;utf8,<svg data-tile="page-only"></svg>',
      pageNo: 6,
    })
    expect(selectOfferProofEvidence([urlOnlyFirst, tileOnlyPage])).toBe(urlOnlyFirst)
    expect(selectOfferProofTileUrl([urlOnlyFirst, tileOnlyPage], urlOnlyFirst)).toBe(
      tileOnlyPage.tileUrl
    )
    expect(selectOfferProofEvidence([])).toBeNull()
    expect(selectOfferProofTileUrl([], null)).toBeNull()
  })

  it('prefers the explicit evidence pageNo over the sha lookup when resolving the highlight page', () => {
    const pages = [page(1, 'a'.repeat(64)), page(5, 'b'.repeat(64))]
    const bbox: [number, number, number, number] = [0.008, 0.298, 0.212, 0.427]
    const offer = {
      ...OFFER_SANIA,
      evidence: [evidence({ sha256Hex: 'f'.repeat(64), bbox, pageNo: 5 })],
    }
    expect(resolveEvidencePageNos(pages, [offer], bbox)).toEqual([5])

    const legacyOffer = {
      ...OFFER_SANIA,
      evidence: [evidence({ sha256Hex: 'b'.repeat(64), bbox, pageNo: null })],
    }
    expect(resolveEvidencePageNos(pages, [legacyOffer], bbox)).toEqual([5])
  })

  it('scopes a mixed offer to its source page via pageNo, with sha only for legacy rows (D1)', () => {
    const pages = [page(1, 'a'.repeat(64)), page(2, 'b'.repeat(64))]
    const mixedOffer = {
      ...OFFER_SANIA,
      evidence: [
        evidence({ sha256Hex: 'b'.repeat(64), bbox: [0.2, 0.3, 0.6, 0.7], pageNo: 2 }),
        evidence({ sha256Hex: 'a'.repeat(64), bbox: null, pageNo: null }),
      ],
    }
    expect(offerBelongsToPage(mixedOffer, pages[0])).toBe(false)
    expect(offerBelongsToPage(mixedOffer, pages[1])).toBe(true)

    // Legacy payloads without any page metadata keep the sha fallback.
    const legacyOffer = {
      ...OFFER_SANIA,
      evidence: [evidence({ sha256Hex: 'a'.repeat(64), bbox: null, pageNo: null })],
    }
    expect(offerBelongsToPage(legacyOffer, pages[0])).toBe(true)
    expect(offerBelongsToPage(legacyOffer, pages[1])).toBe(false)
  })
})
