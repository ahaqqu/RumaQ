import { describe, expect, it } from 'vite-plus/test'
import enLocale from './locales/en.json'
import idLocale from './locales/id.json'

const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const
type PluralCategory = (typeof PLURAL_CATEGORIES)[number]

function collectLeaves(
  obj: Record<string, unknown>,
  prefix = ''
): Array<{ key: string; value: string }> {
  const out: Array<{ key: string; value: string }> = []
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      out.push(...collectLeaves(v as Record<string, unknown>, path))
    } else {
      out.push({ key: path, value: String(v ?? '') })
    }
  }
  return out
}

/** Splits an i18next plural key (`base_one`, `base_other`, …) into its family and category. */
function parsePluralKey(key: string): { base: string; category: PluralCategory | null } {
  for (const category of PLURAL_CATEGORIES) {
    const suffix = `_${category}`
    if (key.endsWith(suffix)) {
      return { base: key.slice(0, -suffix.length), category }
    }
  }
  return { base: key, category: null }
}

function groupByBase(leaves: Array<{ key: string; value: string }>) {
  const families = new Map<string, Map<PluralCategory | null, string>>()
  for (const leaf of leaves) {
    const { base, category } = parsePluralKey(leaf.key)
    const entries = families.get(base) ?? new Map<PluralCategory | null, string>()
    entries.set(category, leaf.value)
    families.set(base, entries)
  }
  return families
}

function pluralCategoriesFor(locale: string): string[] {
  return [...new Intl.PluralRules(locale).resolvedOptions().pluralCategories].sort()
}

const FORBIDDEN_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'ibu', regex: /\bibu\b/i },
  { label: 'mama', regex: /\bmama\b/i },
  { label: 'Rina', regex: /\bRina\b/ },
  { label: 'Segera hadir', regex: /segera\s+hadir/i },
  { label: 'Coming soon', regex: /coming\s+soon/i },
  { label: 'Potensi hemat', regex: /potensi\s+hemat/i },
  { label: 'kebutuhan dapur', regex: /kebutuhan\s+dapur/i },
]

describe('i18n bilingual parity & truth copy audit', () => {
  it('keeps identical key families and non-empty strings across id.json and en.json', () => {
    const locales = [
      { code: 'id', leaves: collectLeaves(idLocale as Record<string, unknown>) },
      { code: 'en', leaves: collectLeaves(enLocale as Record<string, unknown>) },
    ]

    for (const { code, leaves } of locales) {
      for (const entry of leaves) {
        expect(
          entry.value.trim().length,
          `empty ${code}.json value at ${entry.key}`
        ).toBeGreaterThan(0)
      }
    }

    const idFamilies = groupByBase(locales[0].leaves)
    const enFamilies = groupByBase(locales[1].leaves)
    expect([...enFamilies.keys()].sort()).toEqual([...idFamilies.keys()].sort())

    for (const [base, idEntries] of idFamilies) {
      const enEntries = enFamilies.get(base)
      expect(enEntries, `missing en.json family for ${base}`).toBeDefined()
      if (!enEntries) continue
      const hasPlural = [...idEntries.keys(), ...enEntries.keys()].some(
        (category) => category !== null
      )
      if (!hasPlural) {
        expect(idEntries.has(null), `id.${base} base key`).toBe(true)
        expect(enEntries.has(null), `en.${base} base key`).toBe(true)
        continue
      }
      expect(idEntries.has(null), `id.${base} mixes base and plural keys`).toBe(false)
      expect(enEntries.has(null), `en.${base} mixes base and plural keys`).toBe(false)
      expect([...idEntries.keys()].sort(), `id plural categories for ${base}`).toEqual(
        pluralCategoriesFor('id')
      )
      expect([...enEntries.keys()].sort(), `en plural categories for ${base}`).toEqual(
        pluralCategoriesFor('en')
      )
    }
  })

  it('contains zero forbidden gendered or unverified marketing terms', () => {
    const allEntries = [
      ...collectLeaves(idLocale as Record<string, unknown>).map((e) => ({
        locale: 'id',
        ...e,
      })),
      ...collectLeaves(enLocale as Record<string, unknown>).map((e) => ({
        locale: 'en',
        ...e,
      })),
    ]

    for (const entry of allEntries) {
      for (const rule of FORBIDDEN_PATTERNS) {
        expect(
          rule.regex.test(entry.value),
          `forbidden term "${rule.label}" found in ${entry.locale}.${entry.key}: ${entry.value}`
        ).toBe(false)
      }
    }
  })
})
