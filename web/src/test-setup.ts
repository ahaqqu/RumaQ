import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, beforeEach } from 'vite-plus/test'
import { defaultI18n } from './i18n'

afterEach(() => {
  cleanup()
})

beforeEach(async () => {
  if (defaultI18n.language !== 'id') {
    await defaultI18n.changeLanguage('id')
  }
  if (typeof window !== 'undefined') {
    window.localStorage.clear()
  }
})
