import { QueryClientProvider } from '@tanstack/react-query'
import { RouterContextProvider, createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createI18nInstance, type AppLocale } from '../i18n'
import { createWebQueryClient } from '../lib/public-queries'
import { createAppRouter } from '../router'
import { AppShellProvider } from './AppShellContext'
import { CatalogSegment } from './CatalogSegment'

async function renderSegmentAt(path: string, locale: AppLocale = 'id') {
  const queryClient = createWebQueryClient()
  const history = createMemoryHistory({ initialEntries: [path] })
  const router = createAppRouter({ queryClient, history })
  await router.load()
  const i18n = createI18nInstance(locale)

  return render(
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale={locale}>
          <RouterContextProvider router={router}>
            <CatalogSegment />
          </RouterContextProvider>
        </AppShellProvider>
      </I18nextProvider>
    </QueryClientProvider>
  )
}

describe('CatalogSegment (#1276)', () => {
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
  })

  it('marks Supermarket active on /campaigns and renders a 2-column 44px rail', async () => {
    await renderSegmentAt('/campaigns?fixture=one', 'id')
    const group = await screen.findByRole('group', { name: 'Bagian Katalog' })
    expect(group).toHaveClass('grid', 'grid-cols-2')

    const supermarket = within(group).getByRole('link', { name: 'Supermarket' })
    const pasar = within(group).getByRole('link', { name: 'Pasar' })

    expect(supermarket).toHaveAttribute('aria-current', 'page')
    expect(supermarket).toHaveClass('a1-berry-cta', 'min-h-[44px]')
    expect(pasar).not.toHaveAttribute('aria-current', 'page')
    expect(pasar).toHaveClass('min-h-[44px]')
  })

  it('marks Pasar active on /pasar and /pasar/info in English too', async () => {
    await renderSegmentAt('/pasar?fixture=one', 'en')
    const group = await screen.findByRole('group', { name: 'Catalog sections' })
    expect(within(group).getByRole('link', { name: 'Market' })).toHaveAttribute(
      'aria-current',
      'page'
    )
    expect(within(group).getByRole('link', { name: 'Supermarket' })).not.toHaveAttribute(
      'aria-current',
      'page'
    )
  })
})
