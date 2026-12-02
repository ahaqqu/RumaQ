import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { VitePluginPWAAPI } from 'vite-plugin-pwa'
import { resolveConfig } from 'vite-plus'
import type { SsrRenderInput, SsrRenderOutput, ViteManifest } from '../src/lib/ssr-state'

const WEB_ROOT = resolve(import.meta.dirname, '..')
const DIST_CLIENT = join(WEB_ROOT, 'dist', 'client')
const DIST_SSR = join(WEB_ROOT, 'dist', 'ssr')

const PRERENDER_ROUTES: Array<{
  route: 'privacy' | 'credits' | 'promos'
  title: string
  description: string
}> = [
  {
    route: 'privacy',
    title: 'Kebijakan Privasi — RumaQ',
    description:
      'Kebijakan privasi RumaQ: tanpa pelacak pihak ketiga, data tamu lokal di perangkat.',
  },
  {
    route: 'credits',
    title: 'Kredit & Atribusi — RumaQ',
    description: 'Atribusi sumber terbuka dan lisensi komponen yang digunakan oleh RumaQ.',
  },
  {
    route: 'promos',
    title: 'Cari & Filter Promo — RumaQ',
    description: 'Eksplorasi promo supermarket terverifikasi berdasarkan wilayah dan toko.',
  },
]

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

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ViteManifest
  const ssrMod = (await import(pathToFileURL(ssrEntryPath).href)) as {
    renderPublicPage: (input: SsrRenderInput) => Promise<SsrRenderOutput>
  }

  for (const page of PRERENDER_ROUTES) {
    const canonicalPath = `/${page.route}`
    const result = await ssrMod.renderPublicPage({
      url: canonicalPath,
      locale: 'id',
      dehydratedState: null,
      head: {
        title: page.title,
        description: page.description,
        canonicalPath,
      },
      manifest,
    })
    if (result.status !== 200) {
      throw new Error(`Prerender ${canonicalPath} returned status ${result.status}`)
    }
    const outDir = join(DIST_CLIENT, page.route)
    mkdirSync(outDir, { recursive: true })
    writeFileSync(join(outDir, 'index.html'), `${result.html}\n`, 'utf8')
  }

  // Re-generate sw.js after prerendering so privacy/index.html and credits/index.html
  // are included in the Workbox precache manifest alongside index.html and assets.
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
