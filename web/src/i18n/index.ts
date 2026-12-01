import i18next, { type i18n as I18nInstance } from 'i18next'
import { initReactI18next } from 'react-i18next'
import enLocale from './locales/en.json'
import idLocale from './locales/id.json'

export const SUPPORTED_LOCALES = ['id', 'en'] as const
export type AppLocale = (typeof SUPPORTED_LOCALES)[number]

export const resources = {
  id: { translation: idLocale },
  en: { translation: enLocale },
} as const

/**
 * Creates an isolated i18next instance initialized synchronously with bundled translations.
 * Per-request SSR instances prevent concurrent renders from mutating shared locale state.
 */
export function createI18nInstance(locale: AppLocale = 'id'): I18nInstance {
  const instance = i18next.createInstance()
  void instance.use(initReactI18next).init({
    resources,
    lng: locale,
    fallbackLng: 'id',
    supportedLngs: [...SUPPORTED_LOCALES],
    interpolation: {
      escapeValue: false,
    },
  })
  return instance
}

export const defaultI18n: I18nInstance = createI18nInstance('id')
