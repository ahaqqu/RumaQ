import { isFixturesEnabled } from './fixture-mode'

/**
 * Demo-only real brochure pages (Superindo "Pesta Diskon Akhir Tahun").
 * The fixture catalog ships SVG placeholders; fixture builds swap in these
 * scans so brochure cards and the viewer show an actual leaflet. Production
 * builds never reference them.
 */
interface DemoBrochure {
  cover: string
  pages: readonly string[]
}

const SUPERINDO_JKT: DemoBrochure = {
  cover: '/demo/brochures/superindo-jkt-1.webp',
  pages: [
    '/demo/brochures/superindo-jkt-1.webp',
    '/demo/brochures/superindo-jkt-2.webp',
    '/demo/brochures/superindo-jkt-3.webp',
  ],
}

const SUPERINDO_SBY: DemoBrochure = {
  cover: '/demo/brochures/superindo-sby-1.webp',
  pages: [
    '/demo/brochures/superindo-sby-1.webp',
    '/demo/brochures/superindo-sby-2.webp',
    '/demo/brochures/superindo-sby-3.webp',
  ],
}

function demoBrochureFor(title: string | null | undefined): DemoBrochure | null {
  if (!isFixturesEnabled() || !title) {
    return null
  }
  if (/jawa\s*timur/i.test(title)) {
    return SUPERINDO_SBY
  }
  if (/superindo|katalog|brosur/i.test(title)) {
    return SUPERINDO_JKT
  }
  return null
}

export function demoBrochureCover(title: string | null | undefined): string | null {
  return demoBrochureFor(title)?.cover ?? null
}

/** Fixture pages to substitute 1:1 over the placeholder evidence URLs. */
export function demoBrochurePages(title: string | null | undefined): readonly string[] {
  return demoBrochureFor(title)?.pages ?? []
}
