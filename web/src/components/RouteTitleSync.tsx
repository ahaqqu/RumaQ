import { useRouterState } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { resolveStaticPageTitleKey, useDocumentTitle } from '../lib/page-titles'

/**
 * Updates `document.title` for static routes on hydration and SPA navigation,
 * including CSR-shell routes and offline Home (#1134). Detail pages own their
 * data-driven titles via `useDocumentTitle`; they return `null` here.
 */
export function RouteTitleSync() {
  const { t } = useTranslation()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const titleKey = resolveStaticPageTitleKey(pathname)
  useDocumentTitle(titleKey === null ? null : t(titleKey))
  return null
}
