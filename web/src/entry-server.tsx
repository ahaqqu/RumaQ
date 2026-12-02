import { QueryClientProvider, hydrate } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory } from '@tanstack/react-router'
import { renderToReadableStream } from 'react-dom/server'
import { createWebQueryClient } from './lib/public-queries'
import {
  SSR_STATE_ELEMENT_ID,
  escapeHtmlText,
  isDehydratedStateRecord,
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
  PublicCampaignDetailData,
  PublicHomeData,
  PublicOfferPrice,
  PublicOfferSummary,
  PublicProductDetailData,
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
        <RouterProvider router={router} />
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
    const locale = input.locale === 'en' ? 'en' : 'id'
    const isNotFoundMatch =
      router.state.matches.every((match) => match.routeId === '__root__') ||
      router.state.matches.some((match) => match.status === 'notFound')
    const status = input.status ?? (isNotFoundMatch ? 404 : 200)

    const html = [
      '<!doctype html>',
      `<html lang="${locale}">`,
      '  <head>',
      '    <meta charset="UTF-8" />',
      '    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />',
      '    <meta name="theme-color" content="#f7f7f0" />',
      `    <meta name="description" content="${escapeHtmlText(input.head.description)}" />`,
      `    <link rel="canonical" href="${escapeHtmlText(input.head.canonicalPath)}" />`,
      `    <title>${escapeHtmlText(input.head.title)}</title>`,
      cssLinks ? `    ${cssLinks}` : '',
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
