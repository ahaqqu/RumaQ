import { describe, expect, it } from 'vite-plus/test'
import { OFFER_SANIA, type PublicOfferDto } from '../../fixtures/catalog-fixtures'
import {
  normalizeEvidencePageNo,
  resolveEvidencePageNos,
  selectBrochureEvidence,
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
})
