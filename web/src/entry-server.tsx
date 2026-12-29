import { QueryClientProvider, hydrate } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { renderToReadableStream } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { AppShellProvider } from './components/AppShellContext'
import { createI18nInstance, type AppLocale } from './i18n'
import { createWebQueryClient } from './lib/public-queries'
import { asOptionalUuid } from './lib/search-params'
import {
  SSR_STATE_ELEMENT_ID,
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

/**
 * Adds `lang=en` to a canonical URL while preserving existing query params
 * and any fragment, and normalising a trailing `?`. Current callers pass plain
 * paths, but canonical hrefs are also built from `publicOrigin`; keeping the
 * helper URL-safe avoids malformed alternates if that ever carries a query
 * or fragment.
 */
export function withEnglishLangParam(href: string): string {
  const hashIndex = href.indexOf('#')
  const beforeHash = hashIndex === -1 ? href : href.slice(0, hashIndex)
  const fragment = hashIndex === -1 ? '' : href.slice(hashIndex)
  const queryIndex = beforeHash.indexOf('?')
  const path = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex)
  const params = new URLSearchParams(queryIndex === -1 ? '' : beforeHash.slice(queryIndex + 1))
  params.set('lang', 'en')
  return `${path}?${params.toString()}${fragment}`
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
    const initialRegionId = asOptionalUuid(parsedUrl.searchParams.get('regionId')) ?? null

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

    const entry = resolveClientEntry(input.manifest)
    const safeState = serializeSsrState(input.dehydratedState ?? null)
    // An unmatched path can still fuzzy-match a route prefix; TanStack keeps
    // those matches at status 'success' and flags the chosen not-found
    // boundary with `_notFound`, so both signals are needed (#1122).
    const isNotFoundMatch =
      router.state.matches.every((match) => match.routeId === '__root__') ||
      router.state.matches.some((match) => match.status === 'notFound' || match._notFound)
    const status = input.status ?? (isNotFoundMatch ? 404 : 200)
    const normalizedOrigin = input.publicOrigin ? normalizeOrigin(input.publicOrigin) : ''
    const canonicalPath = input.head.canonicalPath.startsWith('/')
      ? input.head.canonicalPath
      : `/${input.head.canonicalPath}`
    const defaultHref = normalizedOrigin
      ? `${normalizedOrigin}${canonicalPath}`
      : input.head.canonicalPath
    const englishHref = withEnglishLangParam(defaultHref)
    const canonicalHref = locale === 'en' ? englishHref : defaultHref

    // React must own the whole document (<html>, <head> and <body>): React 19
    // only hoists resource hints — such as the image preload emitted for an
    // eager <img> in AppShell — into <head> when the root element is <html>.
    // Rendering the app subtree into a hand-written <div id="root"> leaves
    // those links inside #root, where the client tree has no matching node and
    // hydration fails (#1034). Head text and attributes are escaped by React.
    // React Fizz stamps this nonce on every inline script it emits (the shell
    // time marker, $RV helper runtime and $RC reveal calls for suspended
    // content); the server echoes the same value in the CSP header (#1116).
    //
    // React Fizz outlines a completed, outline-eligible Suspense boundary into
    // a hidden segment once the bytes already flushed plus the boundary's bytes
    // exceed `progressiveChunkSize` (default 12,800): that boundary moves
    // behind `<template id="B:0">` / `<div hidden id="S:0">` and is restored by
    // an inline `$RC(...)` script, leaving `<main>` empty without JS until the
    // reveal runs. The response is buffered (`await stream.allReady`) before it
    // is returned, so flushing early buys no network streaming here. Raising
    // the threshold keeps normal pages inline in the shell for SSR content at
    // DOMContentLoaded; pages larger than it still outline their boundary and
    // emit the nonce-stamped inline Fizz scripts.
    const PROGRESSIVE_CHUNK_SIZE = 1_000_000
    const streamOptions = {
      nonce: input.cspNonce,
      progressiveChunkSize: PROGRESSIVE_CHUNK_SIZE,
    }
    const stream = await renderToReadableStream(
      <html lang={locale}>
        <head>
          <meta charSet="UTF-8" />
          <meta
            name="viewport"
            content="width=device-width, initial-scale=1.0, viewport-fit=cover"
          />
          <meta name="theme-color" content="#1A1513" />
          <meta name="description" content={input.head.description} />
          <link rel="canonical" href={canonicalHref} />
          <link rel="alternate" hrefLang="id" href={defaultHref} />
          <link rel="alternate" hrefLang="en" href={englishHref} />
          <link rel="alternate" hrefLang="x-default" href={defaultHref} />
          <meta property="og:type" content="website" />
          <meta property="og:site_name" content="RumaQ" />
          <meta property="og:title" content={input.head.title} />
          <meta property="og:description" content={input.head.description} />
          <meta property="og:url" content={canonicalHref} />
          <link rel="icon" type="image/svg+xml" href="/logo-rumaq-v3.svg" />
          <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
          <link rel="manifest" href="/manifest.webmanifest" />
          <title>{input.head.title}</title>
          {(entry?.css ?? []).map((cssFile) => (
            <link key={cssFile} rel="stylesheet" href={normalizeAssetHref(cssFile)} />
          ))}
          <script id="vite-plugin-pwa:register-sw" src="/registerSW.js" defer />
        </head>
        <body>
          <div id="root">
            <QueryClientProvider client={queryClient}>
              <I18nextProvider i18n={i18n}>
                <AppShellProvider
                  initialLocale={locale}
                  initialRegionId={initialRegionId}
                  router={router}
                >
                  <RouterProvider router={router} />
                </AppShellProvider>
              </I18nextProvider>
            </QueryClientProvider>
          </div>
          <script
            id={SSR_STATE_ELEMENT_ID}
            type="application/json"
            dangerouslySetInnerHTML={{ __html: safeState }}
          />
          {entry ? <script type="module" src={normalizeAssetHref(entry.file)} /> : null}
        </body>
      </html>,
      streamOptions
    )
    await stream.allReady
    const html = await new Response(stream).text()

    return { html, status }
  } finally {
    queryClient.clear()
  }
}
