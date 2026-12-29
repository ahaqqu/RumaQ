import { FIXTURE_KEYS, type FixtureErrorSubMode, type FixtureKey } from '../fixtures/types'

export function isFixturesEnabled(): boolean {
  return Boolean(import.meta.env.DEV || import.meta.env.VITE_ENABLE_FIXTURES === 'true')
}

export function parseFixtureKey(raw: string | null | undefined): FixtureKey | null {
  if (!raw || !isFixturesEnabled()) {
    return null
  }
  const normalized = raw.trim()
  return (FIXTURE_KEYS as readonly string[]).includes(normalized)
    ? (normalized as FixtureKey)
    : null
}

export function parseFixtureFromSearch(search: string): FixtureKey | null {
  if (!search || !isFixturesEnabled()) {
    return null
  }
  const params = new URLSearchParams(search)
  const raw = params.get('fixture')
  if (raw === 'error-429' || raw === 'error-500') {
    return 'error'
  }
  return parseFixtureKey(raw)
}

export function readFixtureFromLocation(): FixtureKey | null {
  if (typeof window === 'undefined' || !isFixturesEnabled()) {
    return null
  }
  return parseFixtureFromSearch(window.location.search)
}

export function parseFixtureErrorSubMode(search: string): FixtureErrorSubMode {
  if (!search || !isFixturesEnabled()) {
    return '500'
  }
  const params = new URLSearchParams(search)
  const rawFixture = params.get('fixture')
  const rawSub = params.get('fixtureError') ?? params.get('errorMode')
  if (rawFixture === 'error-429' || rawSub === '429') {
    return '429'
  }
  return '500'
}

export function readFixtureErrorSubMode(): FixtureErrorSubMode {
  if (typeof window === 'undefined' || !isFixturesEnabled()) {
    return '500'
  }
  return parseFixtureErrorSubMode(window.location.search)
}
