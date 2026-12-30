import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { E2ELocale } from './helpers'
import type enCatalog from '../src/i18n/locales/en.json'
import type idCatalog from '../src/i18n/locales/id.json'

type Leaves<T> = {
  [K in keyof T & string]: T[K] extends string ? K : `${K}.${Leaves<T[K]>}`
}[keyof T & string]

/**
 * Every leaf key of either catalog. `copy()` only accepts these, so a
 * misspelled or non-existent key fails `tsc` instead of surfacing as a
 * thrown error in a worker. (A key that exists only in the other locale
 * still compiles and then throws at runtime — parity is unit-tested.)
 */
export type CopyKey = Leaves<typeof idCatalog> | Leaves<typeof enCatalog>

// Read the app's locale catalogs as plain JSON at test runtime (Playwright's
// loader rejects bare .json imports without an import attribute; the typed
// imports above are erased, so they never reach the loader).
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
 * Specs using `copy()` assert the i18n KEY a surface renders instead of a
 * hardcoded literal, so wording edits in `src/i18n/locales/*.json` move the
 * DOM and the expectation together for those assertions. Residual literal
 * copy pins elsewhere (nightly-only specs, removed-wording guards, formatted
 * dates, `catalog-copy.ts` values, export payloads) can still break on
 * wording edits; fixture/data strings stay literal by design. A missing key
 * or var throws here — loud, never a false pass. Key parity between locales
 * stays unit-tested (`src/i18n/parity.test.ts`).
 *
 * Plural keys are not resolved: pass the exact `key_one` / `key_other` leaf
 * the locale renders (`id` has only `_other`).
 */
export function copy(
  locale: E2ELocale,
  key: CopyKey,
  vars: Record<string, string | number> = {}
): string {
  const value = resolveKey(CATALOGS[locale], key)
  if (typeof value !== 'string') {
    throw new Error(`e2e copy(): key "${key}" is not a string in ${locale}.json`)
  }
  // Mirrors the app's i18next setup: default `{{var}}` interpolation, no
  // escaping (`escapeValue: false`), no formatters.
  return value.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => {
    if (!(name in vars)) {
      throw new Error(`e2e copy(): key "${key}" needs var "${name}"`)
    }
    return String(vars[name])
  })
}
