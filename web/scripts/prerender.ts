import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { VitePluginPWAAPI } from 'vite-plugin-pwa'
import { resolveConfig } from 'vite-plus'
import {
  PRERENDER_LOCALES,
  PRERENDER_ROUTES,
  prerenderHead,
  prerenderRelativePath,
} from '../src/lib/prerender'
import type { SsrRenderInput, SsrRenderOutput, ViteManifest } from '../src/lib/ssr-state'

const WEB_ROOT = resolve(import.meta.dirname, '..')
const DIST_CLIENT = join(WEB_ROOT, 'dist', 'client')
const DIST_SSR = join(WEB_ROOT, 'dist', 'ssr')

function findSourceMaps(dir: string): string[] {
  if (!existsSync(dir)) {
    return []
  }
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      return findSourceMaps(fullPath)
    }
    return entry.name.endsWith('.map') ? [fullPath] : []
  })
}

async function main(): Promise<void> {
  const manifestPath = join(DIST_CLIENT, '.vite', 'manifest.json')
  const ssrEntryPath = join(DIST_SSR, 'entry-server.js')
  const csrShellPath = join(DIST_CLIENT, 'index.html')
  const swPath = join(DIST_CLIENT, 'sw.js')

  for (const required of [manifestPath, ssrEntryPath, csrShellPath, swPath]) {
    if (!existsSync(required)) {
      throw new Error(`Missing build artifact: ${required}`)
    }
  }

  // Production serves dist/client/assets at /assets/*; a .map there exposes
  // sourcesContent (full client source) to anyone who requests it (#1147).
  const sourceMaps = findSourceMaps(join(WEB_ROOT, 'dist'))
  if (sourceMaps.length > 0) {
    throw new Error(
      `Source maps must not be emitted into web/dist (#1147): ${sourceMaps.join(', ')}`
    )
  }

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ViteManifest
  const ssrMod = (await import(pathToFileURL(ssrEntryPath).href)) as {
    renderPublicPage: (input: SsrRenderInput) => Promise<SsrRenderOutput>
  }

  for (const page of PRERENDER_ROUTES) {
    const canonicalPath = `/${page.route}`
    for (const locale of PRERENDER_LOCALES) {
      const url = locale === 'id' ? canonicalPath : `${canonicalPath}?lang=${locale}`
      const result = await ssrMod.renderPublicPage({
        url,
        locale,
        dehydratedState: null,
        head: prerenderHead(page, locale),
        manifest,
      })
      if (result.status !== 200) {
        throw new Error(`Prerender ${url} returned status ${result.status}`)
      }
      const outPath = join(DIST_CLIENT, prerenderRelativePath(page.route, locale))
      mkdirSync(dirname(outPath), { recursive: true })
      writeFileSync(outPath, `${result.html}\n`, 'utf8')
    }
  }

  // Re-generate sw.js after prerendering so the Indonesian privacy/index.html
  // and credits/index.html are included in the Workbox precache manifest
  // alongside index.html and assets.
  const resolved = await resolveConfig(
    { root: WEB_ROOT, configFile: join(WEB_ROOT, 'vite.config.ts') },
    'build'
  )
  const pwaPlugin = resolved.plugins.find((plugin) => plugin.name === 'vite-plugin-pwa')
  const pwaApi = pwaPlugin?.api as VitePluginPWAAPI | undefined
  if (!pwaApi) {
    throw new Error('vite-plugin-pwa API not found when regenerating sw.js after prerender')
  }
  await pwaApi.generateSW()
}

await main()
