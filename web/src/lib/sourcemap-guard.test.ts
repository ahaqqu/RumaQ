// @vitest-environment node
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { assertNoSourceMaps, findSourceMaps } from './sourcemap-guard'

const roots: string[] = []

function makeTree(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'rumaq-sourcemap-guard-'))
  roots.push(root)
  for (const file of files) {
    const fullPath = join(root, file)
    mkdirSync(dirname(fullPath), { recursive: true })
    writeFileSync(fullPath, 'map-bytes')
  }
  return root
}

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop()
    if (root !== undefined) {
      rmSync(root, { recursive: true, force: true })
    }
  }
})

describe('source map build guard (#1147)', () => {
  it('finds flat, nested, uppercase .MAP, and .css.map files case-insensitively', () => {
    const root = makeTree([
      'assets/index-abc123.js',
      'assets/index-abc123.js.map',
      'assets/app-abc123.css.map',
      'assets/nested/chunk-abc123.js.map',
      'assets/nested/UPPER.MAP',
      'assets/not-a-map.txt',
      'assets/MAP.txt',
      'ssr/entry-server.js',
    ])

    const expected = [
      join(root, 'assets/app-abc123.css.map'),
      join(root, 'assets/index-abc123.js.map'),
      join(root, 'assets/nested/UPPER.MAP'),
      join(root, 'assets/nested/chunk-abc123.js.map'),
    ].sort()
    expect(findSourceMaps(root).sort()).toEqual(expected)
    expect(() => assertNoSourceMaps(root)).toThrow(
      /Source maps must not be emitted into web\/dist \(#1147\):/
    )
  })

  it('passes when no source maps exist and treats a missing directory as empty', () => {
    const root = makeTree([
      'assets/index-abc123.js',
      'assets/app-abc123.css',
      'assets/font-abc123.woff2',
      'notes.map.txt',
    ])

    expect(findSourceMaps(root)).toEqual([])
    expect(() => assertNoSourceMaps(root)).not.toThrow()

    const missing = join(root, 'missing')
    expect(findSourceMaps(missing)).toEqual([])
    expect(() => assertNoSourceMaps(missing)).not.toThrow()
  })
})
