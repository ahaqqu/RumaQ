import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, normalize, resolve } from 'node:path'

const DIST_CLIENT = resolve(import.meta.dirname, '..', 'dist', 'client')
const PORT = Number(process.env.RUMAQ_PREVIEW_PORT ?? '4173')
// Production serves `/<route>?lang=en` from `dist/client/<route>/en/index.html`
// (server/src/modules/public/web.ts); mirror that so e2e hydration runs against
// the real English prerendered HTML.
const PRERENDER_ROUTES = new Set(['privacy', 'credits', 'promos'])

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

function resolveMimeType(filePath: string): string {
  const dot = filePath.lastIndexOf('.')
  if (dot === -1) {
    return 'application/octet-stream'
  }
  return MIME_TYPES[filePath.slice(dot)] ?? 'application/octet-stream'
}

function resolvePrerenderedLocaleFile(trimmed: string, lang: string | null): string | null {
  if (lang !== 'en') {
    return null
  }
  const route = trimmed.replace(/\/index\.html$/, '')
  if (!PRERENDER_ROUTES.has(route)) {
    return null
  }
  const enPath = join(DIST_CLIENT, route, 'en', 'index.html')
  return existsSync(enPath) && statSync(enPath).isFile() ? enPath : null
}

function resolveStaticFile(pathname: string, lang: string | null): string | null {
  const decoded = decodeURIComponent(pathname)
  const clean = normalize(decoded).replace(/^(\.\.[/\\])+/, '')
  const trimmed = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '')
  const localized = resolvePrerenderedLocaleFile(trimmed, lang)
  if (localized) {
    return localized
  }
  const directPath = join(DIST_CLIENT, trimmed)

  if (directPath.startsWith(DIST_CLIENT) && existsSync(directPath)) {
    const st = statSync(directPath)
    if (st.isFile()) {
      return directPath
    }
    if (st.isDirectory()) {
      const nestedIndex = join(directPath, 'index.html')
      if (existsSync(nestedIndex) && statSync(nestedIndex).isFile()) {
        return nestedIndex
      }
    }
  }

  return null
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)
  const { pathname } = url

  if (pathname === '/healthz' || pathname === '/readyz') {
    res.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify({ status: 'ok' }))
    return
  }

  if (pathname.startsWith('/account/')) {
    res.writeHead(401, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify({ error: { code: 'unauthorized', message: 'Not authenticated' } }))
    return
  }

  if (pathname.startsWith('/api/') || pathname.startsWith('/internal/')) {
    res.writeHead(404, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    res.end(JSON.stringify({ error: { code: 'not_found', message: 'Not found' } }))
    return
  }

  const staticFile = resolveStaticFile(pathname, url.searchParams.get('lang'))
  if (staticFile) {
    const headers: Record<string, string> = {
      'content-type': resolveMimeType(staticFile),
    }
    if (pathname === '/sw.js' || staticFile.endsWith('.html')) {
      headers['cache-control'] = 'no-cache, no-store, must-revalidate'
    }
    res.writeHead(200, headers)
    res.end(readFileSync(staticFile))
    return
  }

  if (pathname.startsWith('/assets/')) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
    res.end('Not found')
    return
  }

  const indexPath = join(DIST_CLIENT, 'index.html')
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-cache, no-store, must-revalidate',
  })
  res.end(readFileSync(indexPath))
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`RumaQ preview server listening at http://127.0.0.1:${PORT}`)
})
