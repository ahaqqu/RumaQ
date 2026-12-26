import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hasPublicAssetExtension, resolvePublicAsset, resolveSafeSubpath } from './static-assets'

const tempDirs: string[] = []

function makeAssetsTree(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rumaq-static-assets-'))
  tempDirs.push(dir)
  mkdirSync(join(dir, 'nested'), { recursive: true })
  writeFileSync(join(dir, 'app-abc123.js'), 'console.log("rumaq")')
  writeFileSync(join(dir, 'app-abc123.css'), 'body{margin:0}')
  writeFileSync(join(dir, 'app-abc123.js.map'), '{"sourcesContent":["leak"]}')
  writeFileSync(join(dir, 'app-abc123.css.map'), '{"sourcesContent":["leak"]}')
  writeFileSync(join(dir, 'nested', 'chunk-abc123.js'), 'console.log("nested")')
  writeFileSync(join(dir, 'nested', 'chunk-abc123.js.map'), '{"sourcesContent":["nested leak"]}')
  writeFileSync(join(dir, 'notes-abc123.txt'), 'not a public asset')
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir !== undefined) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('public static asset policy (#1147)', () => {
  test('allowlists content-hashed asset extensions case-insensitively', () => {
    for (const allowed of [
      'app-abc123.js',
      'app-abc123.css',
      'font-abc123.woff2',
      'logo-abc123.PNG',
      'image.webp',
      'icon.avif',
    ]) {
      expect(hasPublicAssetExtension(allowed), allowed).toBe(true)
    }
    for (const rejected of [
      'app-abc123.js.map',
      'app-abc123.css.map',
      'app-abc123.js.MAP',
      'notes-abc123.txt',
      'index.html',
      'manifest.json',
      'no-extension',
      '.map',
    ]) {
      expect(hasPublicAssetExtension(rejected), rejected).toBe(false)
    }
  })

  test('resolveSafeSubpath rejects traversal and keeps valid relative paths', () => {
    const assetsRoot = makeAssetsTree()
    expect(resolveSafeSubpath(assetsRoot, 'app-abc123.js')).toBe(join(assetsRoot, 'app-abc123.js'))
    expect(resolveSafeSubpath(assetsRoot, '../index.html')).toBeNull()
    expect(resolveSafeSubpath(assetsRoot, '%2e%2e/index.html')).toBeNull()
    expect(resolveSafeSubpath(assetsRoot, 'app%00.js')).toBeNull()
    expect(resolveSafeSubpath(assetsRoot, '')).toBeNull()
  })

  test('resolvePublicAsset serves only existing allowlisted files', () => {
    const assetsRoot = makeAssetsTree()
    expect(resolvePublicAsset(assetsRoot, 'app-abc123.js')).toBe(join(assetsRoot, 'app-abc123.js'))
    expect(resolvePublicAsset(assetsRoot, 'nested/chunk-abc123.js')).toBe(
      join(assetsRoot, 'nested', 'chunk-abc123.js')
    )
    expect(resolvePublicAsset(assetsRoot, 'app-abc123.js.map')).toBeNull()
    expect(resolvePublicAsset(assetsRoot, 'app-abc123.css.map')).toBeNull()
    expect(resolvePublicAsset(assetsRoot, 'nested/chunk-abc123.js.map')).toBeNull()
    expect(resolvePublicAsset(assetsRoot, 'notes-abc123.txt')).toBeNull()
    expect(resolvePublicAsset(assetsRoot, '../index.html')).toBeNull()
    expect(resolvePublicAsset(assetsRoot, 'missing.js')).toBeNull()
  })
})
