import { describe, expect, test } from 'bun:test'
import { buildEvidenceTileUrl } from './public-helpers'

const EVIDENCE_URL = `https://evidence.example.test/public/${'a'.repeat(64)}`
const TILE_PREFIX = 'https://evidence.example.test/cdn-cgi/image/'

describe('buildEvidenceTileUrl', () => {
  test('builds one deterministic Cloudflare transformation URL from the evidence URL and bbox', () => {
    const bbox = [0.125, 0.25, 0.625, 0.75] as const
    const first = buildEvidenceTileUrl(EVIDENCE_URL, bbox)
    expect(first).toBe(
      `${TILE_PREFIX}trim=(mode=area,left=6.5p,top=19p,width=62p,height=62p),` +
        `fit=scale-down,width=400,format=webp/public/${'a'.repeat(64)}`
    )
    expect(buildEvidenceTileUrl(EVIDENCE_URL, bbox)).toBe(first)
  })

  test('uses the evidence origin, pathname only, and keeps a single option set', () => {
    const url = buildEvidenceTileUrl(
      `https://media.rumaq.ahaqqu.com/public/${'b'.repeat(64)}?token=ignored#frag`,
      [0.13, 0.17, 0.43, 0.57]
    )
    expect(url).toBe(
      `https://media.rumaq.ahaqqu.com/cdn-cgi/image/` +
        `trim=(mode=area,left=9.4p,top=12.2p,width=37.2p,height=49.6p),` +
        `fit=scale-down,width=400,format=webp/public/${'b'.repeat(64)}`
    )
    expect(url).not.toContain('token=')
    expect(url).not.toContain('#frag')
    expect(url).not.toContain('dpr=')
  })

  test('clamps the padded box at all four edges to 0p and 100p', () => {
    const full = buildEvidenceTileUrl(EVIDENCE_URL, [0, 0, 1, 1])
    expect(full).toContain('left=0p,top=0p,width=100p,height=100p')

    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0, 0.2, 0.2, 0.5])).toContain(
      'left=0p,top=16.4p,width=22.4p,height=37.2p'
    )
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.2, 0, 0.5, 0.2])).toContain(
      'left=16.4p,top=0p,width=37.2p,height=22.4p'
    )
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.8, 0.5, 1, 0.8])).toContain(
      'left=77.6p,top=46.4p,width=22.4p,height=37.2p'
    )
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.2, 0.8, 0.5, 1])).toContain(
      'left=16.4p,top=77.6p,width=37.2p,height=22.4p'
    )
  })

  test('never formats a positive width or height as 0p', () => {
    const tiny = buildEvidenceTileUrl(EVIDENCE_URL, [0.5, 0.5, 0.50001, 0.50001])
    expect(tiny).not.toBeNull()
    expect(tiny).toContain('width=0.1p,height=0.1p')
    expect(tiny).not.toContain('width=0p')
    expect(tiny).not.toContain('height=0p')
  })

  test('returns null when the URL is missing or invalid', () => {
    expect(buildEvidenceTileUrl(null, [0.1, 0.1, 0.5, 0.5])).toBeNull()
    expect(buildEvidenceTileUrl(undefined, [0.1, 0.1, 0.5, 0.5])).toBeNull()
    expect(buildEvidenceTileUrl('', [0.1, 0.1, 0.5, 0.5])).toBeNull()
    expect(buildEvidenceTileUrl('not a url', [0.1, 0.1, 0.5, 0.5])).toBeNull()
    expect(buildEvidenceTileUrl('/public/relative', [0.1, 0.1, 0.5, 0.5])).toBeNull()
    expect(
      buildEvidenceTileUrl('ftp://media.rumaq.ahaqqu.com/public/x', [0.1, 0.1, 0.5, 0.5])
    ).toBeNull()
  })

  test('returns null when the bbox is missing or invalid', () => {
    expect(buildEvidenceTileUrl(EVIDENCE_URL, null)).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, undefined)).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [])).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.1, 0.1, 0.5])).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.1, 0.1, 0.5, 0.5, 0.6])).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [Number.NaN, 0.1, 0.5, 0.5])).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.1, 0.1, Number.POSITIVE_INFINITY, 0.5])).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.5, 0.1, 0.5, 0.5])).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.6, 0.1, 0.5, 0.5])).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.1, 0.5, 0.5, 0.5])).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.1, 0.6, 0.5, 0.5])).toBeNull()
  })

  test('returns null when clamping leaves zero width or height', () => {
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [1.2, 0.2, 1.5, 0.8])).toBeNull()
    expect(buildEvidenceTileUrl(EVIDENCE_URL, [0.2, 1.2, 0.5, 1.5])).toBeNull()
  })
})
