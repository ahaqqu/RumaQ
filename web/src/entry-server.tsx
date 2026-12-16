import { QueryClientProvider, hydrate } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { renderToReadableStream } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { AppShellProvider } from './components/AppShellContext'
import { createI18nInstance, type AppLocale } from './i18n'
import { createWebQueryClient } from './lib/public-queries'
import {
  SSR_STATE_ELEMENT_ID,
  escapeHtmlText,
  isDehydratedStateRecord,
  normalizeOrigin,
  serializeSsrState,
  type ManifestEntry,
  type SsrRenderInput,
  type SsrRenderOutput,
  type ViteManifest,
} from './lib/ssr-state'
import { createAppRouter } from './router'

export type {
  PublicLocale,
  SsrHead,
  SsrRenderInput,
  SsrRenderOutput,
  ViteManifest,
} from './lib/ssr-state'
export type {
  PublicCampaignDetailDto,
  PublicCampaignSummaryDto,
  PublicCampaignsDto,
  PublicHomeDto,
  PublicMetaDto,
  PublicOfferDto,
  PublicOffersDto,
  PublicProductDetailDto,
} from './lib/public-queries'

function resolveClientEntry(manifest: ViteManifest): ManifestEntry | null {
  const byIndex = manifest['index.html'] ?? manifest['src/entry-client.tsx']
  if (byIndex) {
    return byIndex
  }
  for (const entry of Object.values(manifest)) {
    if (entry.isEntry) {
      return entry
    }
  }
  return null
}

function normalizeAssetHref(file: string): string {
  const trimmed = file.replace(/^\/+/, '')
  return `/${trimmed}`
}

export async function renderPublicPage(input: SsrRenderInput): Promise<SsrRenderOutput> {
  const queryClient = createWebQueryClient()
  try {
    if (isDehydratedStateRecord(input.dehydratedState)) {
      hydrate(queryClient, input.dehydratedState)
    }

    const locale: AppLocale = input.locale === 'en' ? 'en' : 'id'
    const i18n = createI18nInstance(locale)
    const parsedUrl = new URL(input.url, 'http://localhost')
    const initialRegionId = parsedUrl.searchParams.get('regionId')

    const history = createMemoryHistory({
      initialEntries: [input.url],
    })
    const router = createAppRouter({
      queryClient,
      history,
      isServer: true,
      origin: 'http://localhost',
    })
    await router.load()

    const stream = await renderToReadableStream(
      <QueryClientProvider client={queryClient}>
        <I18nextProvider i18n={i18n}>
          <AppShellProvider initialLocale={locale} initialRegionId={initialRegionId}>
            <RouterProvider router={router} />
          </AppShellProvider>
        </I18nextProvider>
      </QueryClientProvider>
    )
    await stream.allReady
    const appHtml = await new Response(stream).text()

    const entry = resolveClientEntry(input.manifest)
    const cssLinks = (entry?.css ?? [])
      .map(
        (cssFile) =>
          `<link rel="stylesheet" href="${escapeHtmlText(normalizeAssetHref(cssFile))}" />`
      )
      .join('\n    ')
    const scriptTag = entry
      ? `<script type="module" src="${escapeHtmlText(normalizeAssetHref(entry.file))}"></script>`
      : ''

    const safeState = serializeSsrState(input.dehydratedState ?? null)
    const isNotFoundMatch =
      router.state.matches.every((match) => match.routeId === '__root__') ||
      router.state.matches.some((match) => match.status === 'notFound')
    const status = input.status ?? (isNotFoundMatch ? 404 : 200)
    const normalizedOrigin = input.publicOrigin ? normalizeOrigin(input.publicOrigin) : ''
    const canonicalPath = input.head.canonicalPath.startsWith('/')
      ? input.head.canonicalPath
      : `/${input.head.canonicalPath}`
    const canonicalHref = normalizedOrigin
      ? `${normalizedOrigin}${canonicalPath}`
      : input.head.canonicalPath

    const html = [
      '<!doctype html>',
      `<html lang="${locale}">`,
      '  <head>',
      '    <meta charset="UTF-8" />',
      '    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />',
      '    <meta name="theme-color" content="#FAF6F0" />',
      `    <meta name="description" content="${escapeHtmlText(input.head.description)}" />`,
      `    <link rel="canonical" href="${escapeHtmlText(canonicalHref)}" />`,
      '    <meta property="og:type" content="website" />',
      '    <meta property="og:site_name" content="RumaQ" />',
      `    <meta property="og:title" content="${escapeHtmlText(input.head.title)}" />`,
      `    <meta property="og:description" content="${escapeHtmlText(input.head.description)}" />`,
      `    <meta property="og:url" content="${escapeHtmlText(canonicalHref)}" />`,
      '    <link rel="icon" type="image/svg+xml" href="/logo-rumaq-v3.svg" />',
      '    <link rel="manifest" href="/manifest.webmanifest" />',
      `    <title>${escapeHtmlText(input.head.title)}</title>`,
      cssLinks ? `    ${cssLinks}` : '',
      '    <script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer></script>',
      '  </head>',
      '  <body>',
      `    <div id="root">${appHtml}</div>`,
      `    <script id="${SSR_STATE_ELEMENT_ID}" type="application/json">${safeState}</script>`,
      scriptTag ? `    ${scriptTag}` : '',
      '  </body>',
      '</html>',
    ]
      .filter((line) => line !== '')
      .join('\n')

    return { html, status }
  } finally {
    queryClient.clear()
  }
}
