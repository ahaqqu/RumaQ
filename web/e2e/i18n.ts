import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { E2ELocale } from './helpers'

// Read the app's locale catalogs as plain JSON at test runtime (Playwright's
// loader rejects bare .json imports without an import attribute).
function loadLocale(locale: E2ELocale): unknown {
  return JSON.parse(
    readFileSync(resolve(import.meta.dirname, `../src/i18n/locales/${locale}.json`), 'utf8')
  )
}

const CATALOGS: Record<E2ELocale, unknown> = { id: loadLocale('id'), en: loadLocale('en') }

function resolveKey(catalog: unknown, key: string): unknown {
  let node: unknown = catalog
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) {
      return undefined
    }
    node = (node as Record<string, unknown>)[part]
  }
  return node
}

/**
 * Resolves a UI copy string from the app's own locale catalogs at test
 * runtime (owner decision 2026-12-30: e2e pins behavior, units pin copy).
 *
 * Specs assert the i18n KEY a surface renders instead of a hardcoded literal,
 * so wording edits in `src/i18n/locales/*.json` move the DOM and the
 * expectation together and cannot break the suite. A missing key or var
 * throws here — loud, never a false pass. Key parity between locales stays
 * unit-tested (`src/i18n/parity.test.ts`).
 */
export function copy(
  locale: E2ELocale,
  key: string,
  vars?: Record<string, string | number>
): string {
  const value = resolveKey(CATALOGS[locale], key)
  if (typeof value !== 'string') {
    throw new Error(`e2e copy(): key "${key}" is not a string in ${locale}.json`)
  }
  if (!vars) {
    return value
  }
  return value.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
    if (!(name in vars)) {
      throw new Error(`e2e copy(): key "${key}" needs var "${name}"`)
    }
    return String(vars[name])
  })
}
