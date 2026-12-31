import { parseEvidenceBbox, type EvidenceBbox } from '../../components/BrochureCropPreview'
import type { PublicCampaignDetailDto, PublicOfferDto } from '../../fixtures/catalog-fixtures'

export type BrochurePageDto = PublicCampaignDetailDto['pages'][number]
export type OfferEvidenceDto = PublicOfferDto['evidence'][number]

/** Returns a positive integer evidence page number, or null for missing/invalid values. */
export function normalizeEvidencePageNo(pageNo: unknown): number | null {
  return typeof pageNo === 'number' && Number.isInteger(pageNo) && pageNo >= 1 ? pageNo : null
}

/**
 * True when an offer is printed on the given brochure page. The server sets
 * `pageNo` only on the evidence row whose page matches the offer's source tile
 * page, so that metadata is authoritative even when the same offer version also
 * carries public evidence rows for other pages (those have no bbox/pageNo). The
 * sha lookup is kept only for legacy payloads whose rows carry no page metadata
 * at all, so a mixed offer cannot match a page it merely links evidence to.
 */
export function offerBelongsToPage(
  offer: Pick<PublicOfferDto, 'evidence'>,
  page: Pick<BrochurePageDto, 'pageNo' | 'sha256Hex'>
): boolean {
  const explicitPageNos = offer.evidence
    .map((entry) => normalizeEvidencePageNo(entry.pageNo))
    .filter((pageNo): pageNo is number => pageNo !== null)
  if (explicitPageNos.length > 0) {
    return explicitPageNos.includes(page.pageNo)
  }
  return offer.evidence.some((entry) => entry.sha256Hex === page.sha256Hex)
}

/**
 * Selects the evidence row used for the product's brochure proof link: the
 * first row with a valid campaign page number wins, then the first row with a
 * public evidence URL, then the first row. This preserves the legacy selection
 * when an older payload (or fixture) carries no page metadata.
 */
export function selectBrochureEvidence(
  evidence: readonly OfferEvidenceDto[]
): OfferEvidenceDto | null {
  return (
    evidence.find((entry) => normalizeEvidencePageNo(entry.pageNo) !== null) ??
    evidence.find((entry) => entry.url !== null) ??
    evidence[0] ??
    null
  )
}

/**
 * Selects the one evidence row that drives the product's proof surface (crop
 * fallback and zoom dialog): the page-scoped brochure row when it carries a
 * public URL, otherwise the first row with a URL (legacy payloads), otherwise
 * the brochure selection (#1192).
 */
export function selectOfferProofEvidence(
  evidence: readonly OfferEvidenceDto[]
): OfferEvidenceDto | null {
  const brochure = selectBrochureEvidence(evidence)
  if (brochure !== null && brochure.url !== null) {
    return brochure
  }
  return evidence.find((entry) => entry.url !== null) ?? brochure
}

/**
 * Returns the proof tile URL for the same evidence row: the proof row's tile
 * wins, then the first row with a tile URL as the legacy fallback (#1192).
 */
export function selectOfferProofTileUrl(
  evidence: readonly OfferEvidenceDto[],
  proof: OfferEvidenceDto | null
): string | null {
  return proof?.tileUrl || evidence.find((entry) => entry.tileUrl)?.tileUrl || null
}

/** Normalises a bbox to the 3-decimal key used for hotspot grouping and highlight matching. */
export function normalizeBboxKey(bbox: EvidenceBbox): string {
  return bbox.map((value) => value.toFixed(3)).join(',')
}

/**
 * Returns the campaign page numbers whose evidence matches `bbox` (rounded to
 * 3 decimals) for an offer referencing that page's sha256. The viewer uses
 * this to keep a `?bbox=` highlight on the page the product tile actually came
 * from — a highlight must not be painted over a different page (#1247).
 */
export function resolveEvidencePageNos(
  pages: readonly BrochurePageDto[],
  offers: readonly PublicOfferDto[],
  bbox: readonly number[] | null | undefined
): number[] {
  const validBbox = parseEvidenceBbox(bbox)
  if (!validBbox || pages.length === 0 || offers.length === 0) {
    return []
  }
  const targetKey = normalizeBboxKey(validBbox)
  const pageNoBySha = new Map<string, number>()
  for (const page of pages) {
    if (page.sha256Hex && !pageNoBySha.has(page.sha256Hex)) {
      pageNoBySha.set(page.sha256Hex, page.pageNo)
    }
  }
  const pageNos = new Set(pages.map((page) => page.pageNo))
  const matched = new Set<number>()
  for (const offer of offers) {
    for (const evidence of offer.evidence) {
      const evidenceBbox = parseEvidenceBbox(evidence.bbox)
      if (!evidenceBbox || normalizeBboxKey(evidenceBbox) !== targetKey) {
        continue
      }
      // The server-supplied page number is authoritative; keep the sha lookup
      // as the fallback for older payloads without page metadata (#1119).
      const explicitPageNo = normalizeEvidencePageNo(evidence.pageNo)
      if (explicitPageNo !== null && pageNos.has(explicitPageNo)) {
        matched.add(explicitPageNo)
        continue
      }
      const pageNo = pageNoBySha.get(evidence.sha256Hex)
      if (pageNo !== undefined) {
        matched.add(pageNo)
      }
    }
  }
  return Array.from(matched).sort((a, b) => a - b)
}
