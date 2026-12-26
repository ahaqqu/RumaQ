import type { DehydratedState } from '@tanstack/react-query'

export const SSR_STATE_ELEMENT_ID = '__RUMAQ_SSR_STATE__'

export type PublicLocale = 'id' | 'en'

export interface SsrHead {
  title: string
  description: string
  canonicalPath: string
}

export interface ManifestEntry {
  file: string
  css?: string[]
  isEntry?: boolean
}

export type ViteManifest = Record<string, ManifestEntry>

export interface SsrRenderInput {
  url: string
  locale: PublicLocale
  dehydratedState: unknown
  head: SsrHead
  manifest: ViteManifest
  status?: number
  publicOrigin?: string
  // Per-response CSP nonce from the server (#1116); omitted by the
  // deterministic build-time prerender so static HTML stays byte-stable.
  cspNonce?: string
}

export function normalizeOrigin(origin: string): string {
  const trimmed = origin.trim().replace(/\/+$/, '')
  if (trimmed === '') {
    return ''
  }
  try {
    const parsed = new URL(trimmed)
    return parsed.origin === 'null' ? '' : parsed.origin
  } catch {
    return trimmed
  }
}

export interface SsrRenderOutput {
  html: string
  status: number
}

// Strict HTML-context JSON escaping so arbitrary public text never breaks out
// of <script type="application/json"> (</script>, <!--, JS line separators).
export function serializeSsrState(state: unknown): string {
  const raw = JSON.stringify(state)
  if (raw === undefined) {
    return 'null'
  }
  return raw
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029')
}

export function isDehydratedStateRecord(value: unknown): value is Partial<DehydratedState> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readSsrStateFromDocument(doc: Document): Partial<DehydratedState> | null {
  const el = doc.getElementById(SSR_STATE_ELEMENT_ID)
  if (!el || !el.textContent) {
    return null
  }
  try {
    const parsed = JSON.parse(el.textContent) as unknown
    return isDehydratedStateRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function escapeHtmlText(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
