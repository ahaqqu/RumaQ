import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach } from 'vite-plus/test'
import { defaultI18n } from './i18n'
import { IntersectionObserverStub } from './test-intersection-observer'

if (typeof globalThis.IntersectionObserver === 'undefined') {
  globalThis.IntersectionObserver =
    IntersectionObserverStub as unknown as typeof IntersectionObserver
}

afterEach(() => {
  cleanup()
})

beforeEach(async () => {
  IntersectionObserverStub.reset()
  if (defaultI18n.language !== 'id') {
    await defaultI18n.changeLanguage('id')
  }
  if (typeof window !== 'undefined') {
    window.localStorage.clear()
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = 'id'
  }
})
