import { describe, expect, it } from 'vite-plus/test'
import enLocale from './locales/en.json'
import idLocale from './locales/id.json'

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
  it('keeps identical key sets and non-empty strings across id.json and en.json', () => {
    const idLeaves = collectLeaves(idLocale as Record<string, unknown>)
    const enLeaves = collectLeaves(enLocale as Record<string, unknown>)

    const idKeys = idLeaves.map((entry) => entry.key).sort()
    const enKeys = enLeaves.map((entry) => entry.key).sort()

    expect(enKeys).toEqual(idKeys)

    for (const entry of idLeaves) {
      expect(entry.value.trim().length, `empty id.json value at ${entry.key}`).toBeGreaterThan(0)
    }
    for (const entry of enLeaves) {
      expect(entry.value.trim().length, `empty en.json value at ${entry.key}`).toBeGreaterThan(0)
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
