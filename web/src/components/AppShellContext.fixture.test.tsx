import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { I18nextProvider } from 'react-i18next'
import { createI18nInstance } from '../i18n'
import { accountMeQueryKey, accountMeQueryOptions } from '../lib/account-queries'
import { createWebQueryClient, publicHomeQueryOptions } from '../lib/public-queries'
import { createAppRouter } from '../router'
import { AppShellProvider, useAppShell } from './AppShellContext'

function FixtureProbe() {
  const { activeFixture } = useAppShell()
  const home = useQuery(publicHomeQueryOptions())
  return (
    <div>
      <span data-testid="fixture">{activeFixture ?? 'none'}</span>
      <span data-testid="count">{home.data?.scope.verifiedOfferCount ?? 'pending'}</span>
    </div>
  )
}

function FixtureOnly() {
  const { activeFixture } = useAppShell()
  return <span data-testid="fixture">{activeFixture ?? 'none'}</span>
}

function AccountProbe() {
  const { activeFixture } = useAppShell()
  const me = useQuery(accountMeQueryOptions())
  return (
    <div>
      <span data-testid="fixture">{activeFixture ?? 'none'}</span>
      <span data-testid="me">{me.data?.user_id ?? 'guest'}</span>
    </div>
  )
}

function ErrorStatusProbe() {
  const home = useQuery(publicHomeQueryOptions())
  const status = home.isError ? ((home.error as { status?: number }).status ?? 'error') : 'pending'
  return <span data-testid="status">{String(status)}</span>
}

describe('fixture state follows the router location (#1247)', () => {
  afterEach(() => {
    cleanup()
    window.history.replaceState(null, '', '/')
  })

  it('updates activeFixture on browser-history replace, push, back, and removal without a router provider', async () => {
    window.history.replaceState(null, '', '/promos?fixture=stale')
    const queryClient = createWebQueryClient()
    const router = createAppRouter({ queryClient })
    const i18n = createI18nInstance('id')

    const view = render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id" router={router}>
          <FixtureOnly />
        </AppShellProvider>
      </I18nextProvider>
    )

    try {
      expect(screen.getByTestId('fixture')).toHaveTextContent('stale')

      act(() => {
        router.history.replace('/promos?fixture=one')
      })
      await waitFor(() => expect(screen.getByTestId('fixture')).toHaveTextContent('one'))

      act(() => {
        router.history.push('/promos?fixture=two-region')
      })
      await waitFor(() => expect(screen.getByTestId('fixture')).toHaveTextContent('two-region'))

      act(() => {
        router.history.replace('/promos')
      })
      await waitFor(() => expect(screen.getByTestId('fixture')).toHaveTextContent('none'))

      act(() => {
        router.history.push('/promos?fixture=one')
      })
      await waitFor(() => expect(screen.getByTestId('fixture')).toHaveTextContent('one'))

      act(() => {
        router.history.back()
      })
      await waitFor(() => expect(screen.getByTestId('fixture')).toHaveTextContent('none'))
    } finally {
      view.unmount()
      router.history.destroy()
    }
  })

  it('updates activeFixture on popstate without a router', () => {
    window.history.replaceState(null, '', '/promos?fixture=one')
    const i18n = createI18nInstance('id')

    render(
      <I18nextProvider i18n={i18n}>
        <AppShellProvider initialLocale="id">
          <FixtureOnly />
        </AppShellProvider>
      </I18nextProvider>
    )

    expect(screen.getByTestId('fixture')).toHaveTextContent('one')

    act(() => {
      window.history.replaceState(null, '', '/promos?fixture=two-region')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.getByTestId('fixture')).toHaveTextContent('two-region')

    act(() => {
      window.history.replaceState(null, '', '/promos')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(screen.getByTestId('fixture')).toHaveTextContent('none')
  })

  it('refetches public fixture data on a same-route fixture switch', async () => {
    window.history.replaceState(null, '', '/?fixture=stale')
    const queryClient = createWebQueryClient()
    const router = createAppRouter({ queryClient })
    const i18n = createI18nInstance('id')

    const view = render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale="id" router={router}>
            <FixtureProbe />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )

    try {
      await waitFor(() => {
        expect(screen.getByTestId('fixture')).toHaveTextContent('stale')
        expect(screen.getByTestId('count')).toHaveTextContent('0')
      })

      act(() => {
        router.history.replace('/?fixture=partial-total')
      })
      await waitFor(() => {
        expect(screen.getByTestId('fixture')).toHaveTextContent('partial-total')
        expect(screen.getByTestId('count')).toHaveTextContent('4')
      })

      act(() => {
        router.history.push('/?fixture=one')
      })
      await waitFor(() => {
        expect(screen.getByTestId('fixture')).toHaveTextContent('one')
        expect(screen.getByTestId('count')).toHaveTextContent('1')
      })

      act(() => {
        router.history.back()
      })
      await waitFor(() => {
        expect(screen.getByTestId('fixture')).toHaveTextContent('partial-total')
        expect(screen.getByTestId('count')).toHaveTextContent('4')
      })
    } finally {
      view.unmount()
      router.history.destroy()
    }
  })

  it('uses the null server snapshot during SSR even when the URL has a fixture', () => {
    window.history.replaceState(null, '', '/?fixture=one')
    const html = renderToStaticMarkup(
      <AppShellProvider initialLocale="id">
        <FixtureOnly />
      </AppShellProvider>
    )
    expect(html).toContain('>none</span>')
  })

  it('refetches public fixture errors when the error submode changes on the same route', async () => {
    window.history.replaceState(null, '', '/?fixture=error-429')
    const queryClient = createWebQueryClient()
    const router = createAppRouter({ queryClient })
    const i18n = createI18nInstance('id')

    const view = render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale="id" router={router}>
            <ErrorStatusProbe />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )

    try {
      await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('429'))

      act(() => {
        router.history.replace('/?fixture=error-500')
      })
      await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('500'))

      act(() => {
        router.history.replace('/?fixture=error&errorMode=429')
      })
      await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('429'))
    } finally {
      view.unmount()
      router.history.destroy()
    }
  })

  it('invalidates cached account queries when fixture mode activates', async () => {
    window.history.replaceState(null, '', '/')
    const queryClient = createWebQueryClient()
    queryClient.setQueryData(accountMeQueryKey, {
      user_id: 'user-1',
      email: 'user@rumaq.test',
      roles: ['user'],
    })
    const router = createAppRouter({ queryClient })
    const i18n = createI18nInstance('id')

    const view = render(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale="id" router={router}>
            <AccountProbe />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )

    try {
      await waitFor(() => {
        expect(screen.getByTestId('fixture')).toHaveTextContent('none')
        expect(screen.getByTestId('me')).toHaveTextContent('user-1')
      })

      act(() => {
        router.history.replace('/?fixture=one')
      })
      await waitFor(() => {
        expect(screen.getByTestId('fixture')).toHaveTextContent('one')
        expect(screen.getByTestId('me')).toHaveTextContent('guest')
      })
    } finally {
      view.unmount()
      router.history.destroy()
    }
  })
})
