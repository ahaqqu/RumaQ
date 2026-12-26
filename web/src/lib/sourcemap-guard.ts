import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// Production serves dist/client/assets at /assets/*; a source map there
// exposes sourcesContent (full client source) to anyone who requests it
// (#1147), so the web build must not emit any .map anywhere under web/dist.
export function findSourceMaps(dir: string): string[] {
  if (!existsSync(dir)) {
    return []
  }
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      return findSourceMaps(fullPath)
    }
    return entry.name.toLowerCase().endsWith('.map') ? [fullPath] : []
  })
}

export function assertNoSourceMaps(distDir: string): void {
  const sourceMaps = findSourceMaps(distDir)
  if (sourceMaps.length > 0) {
    throw new Error(
      `Source maps must not be emitted into web/dist (#1147): ${sourceMaps.join(', ')}`
    )
  }
}
