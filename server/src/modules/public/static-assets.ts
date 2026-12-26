import { existsSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import type { Context } from 'hono'

// Vite emits only content-hashed bundle assets (JS/CSS, fonts, images) into
// dist/client/assets. Serving an explicit allowlist keeps unknown files there
// off the public web — notably source maps (.map), whose sourcesContent would
// expose the full client source and cache immutably (#1147).
const PUBLIC_ASSET_EXTENSIONS = new Set([
  '.js',
  '.css',
  '.woff2',
  '.woff',
  '.ttf',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.avif',
  '.gif',
  '.ico',
])

export function hasPublicAssetExtension(filePath: string): boolean {
  return PUBLIC_ASSET_EXTENSIONS.has(extname(filePath).toLowerCase())
}

export function resolveSafeSubpath(baseDir: string, rawRelativePath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(rawRelativePath)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.includes('\\')) {
    return null
  }
  const stripped = decoded.replace(/^\/+/, '')
  if (stripped === '' || stripped.split('/').some((seg) => seg === '..' || seg === '.')) {
    return null
  }
  const baseResolved = resolve(baseDir)
  const target = resolve(baseResolved, stripped)
  if (!target.startsWith(baseResolved + sep)) {
    return null
  }
  return target
}

// Resolves a requested /assets/* path to a servable on-disk file. Only
// allowlisted extensions inside assetsDir are eligible; traversal, missing
// files, directories, source maps and unknown extensions return null.
export function resolvePublicAsset(assetsDir: string, rawRelativePath: string): string | null {
  const resolved = resolveSafeSubpath(assetsDir, rawRelativePath)
  if (!resolved || !hasPublicAssetExtension(resolved)) {
    return null
  }
  if (!existsSync(resolved) || !statSync(resolved).isFile()) {
    return null
  }
  return resolved
}

export function serveStaticFile(
  c: Context,
  filePath: string,
  headers: Record<string, string>
): Response {
  const file = Bun.file(filePath)
  const responseHeaders = new Headers(headers)
  if (!responseHeaders.has('content-type') && file.type) {
    responseHeaders.set('content-type', file.type)
  }
  return new Response(file, { status: 200, headers: responseHeaders })
}
