import { describe, expect, it } from 'vite-plus/test'
import enLocale from './locales/en.json'
import idLocale from './locales/id.json'

const PLURAL_CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'] as const
type PluralCategory = (typeof PLURAL_CATEGORIES)[number]

const LOCALE_RESOURCES = [
  { code: 'id', locale: idLocale },
  { code: 'en', locale: enLocale },
] as const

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
    const familiesByCode = new Map<string, ReturnType<typeof groupByBase>>()

    for (const { code, locale } of LOCALE_RESOURCES) {
      const leaves = collectLeaves(locale as Record<string, unknown>)
      for (const entry of leaves) {
        expect(
          entry.value.trim().length,
          `empty ${code}.json value at ${entry.key}`
        ).toBeGreaterThan(0)
      }
      familiesByCode.set(code, groupByBase(leaves))
    }

    const localeCodes = [...familiesByCode.keys()].sort()
    const allBases = [
      ...new Set(localeCodes.flatMap((code) => [...(familiesByCode.get(code)?.keys() ?? [])])),
    ].sort()

    for (const code of localeCodes) {
      expect([...(familiesByCode.get(code)?.keys() ?? [])].sort(), `${code} key families`).toEqual(
        allBases
      )
    }

    for (const base of allBases) {
      const entriesByCode = new Map(
        localeCodes.map((code) => [code, familiesByCode.get(code)?.get(base) ?? new Map()] as const)
      )
      const hasPlural = [...entriesByCode.values()].some((entries) =>
        [...entries.keys()].some((category) => category !== null)
      )
      if (!hasPlural) {
        for (const [code, entries] of entriesByCode) {
          expect(entries.has(null), `${code}.${base} base key`).toBe(true)
        }
        continue
      }
      for (const [code, entries] of entriesByCode) {
        expect(entries.has(null), `${code}.${base} mixes base and plural keys`).toBe(false)
        expect([...entries.keys()].sort(), `${code} plural categories for ${base}`).toEqual(
          pluralCategoriesFor(code)
        )
      }
    }
  })

  it('contains zero forbidden gendered or unverified marketing terms', () => {
    const allEntries = LOCALE_RESOURCES.flatMap(({ code, locale }) =>
      collectLeaves(locale as Record<string, unknown>).map((e) => ({
        locale: code,
        ...e,
      }))
    )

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
