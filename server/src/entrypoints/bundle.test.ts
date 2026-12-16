import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The bundle boundary (design §3.6): the deletion-capable code exists only
// in the worker's bundle. This builds both entrypoint bundles exactly the
// way the deploy script does — the same --target=bun and the same five
// --external flags, the SDK not external so it bundles into worker.js — and
// inspects the built text. bun build resolves only local files and
// server/node_modules: no network. The retention module's failure literal
// is the marker: rewording it in retention.ts breaks this test by design.
const SERVER_ROOT = join(import.meta.dir, '..', '..')
const RETENTION_MARKER = 'object retention failed for '
const EXTERNALS = ['valibot', 'hono', 'postgres', 'hono-openapi', '@hono/standard-validator']

let tmp: string

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), 'rumaq-bundle-'))
})

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true })
})

function buildBundle(entrypoint: 'web-api' | 'worker' | 'migrate' | 'admin-role'): string {
  const outfile = join(tmp, `${entrypoint}.js`)
  const result = Bun.spawnSync(
    [
      'bun',
      'build',
      '--target=bun',
      ...EXTERNALS.flatMap((name) => ['--external', name]),
      '--outfile',
      outfile,
      `src/entrypoints/${entrypoint}/main.ts`,
    ],
    { cwd: SERVER_ROOT, stdout: 'pipe', stderr: 'pipe' }
  )
  if (result.exitCode !== 0) {
    throw new Error(`bun build ${entrypoint} failed: ${result.stderr.toString()}`)
  }
  if (!existsSync(outfile) || statSync(outfile).size === 0) {
    throw new Error(`bun build ${entrypoint} produced no output`)
  }
  return readFileSync(outfile, 'utf8')
}

describe('the bundle boundary', () => {
  test('the web-api bundle lacks the retention module and object-deletion commands', () => {
    const text = buildBundle('web-api')
    expect(text).not.toContain(RETENTION_MARKER)
    expect(text).not.toContain('DeleteObjectCommand')
    expect(text).not.toContain('DeleteObjectsCommand')
  })

  test('the worker bundle contains the retention module', () => {
    const text = buildBundle('worker')
    expect(text).toContain(RETENTION_MARKER)
    expect(text).toContain('DeleteObjectCommand')
  })

  test('the web-api bundle never mentions RUMAQ_MIGRATOR_DATABASE_URL', () => {
    const text = buildBundle('web-api')
    expect(text).not.toContain('RUMAQ_MIGRATOR_DATABASE_URL')
  })

  test('the admin-role bundle builds cleanly and isolates migrator env from app DB env', () => {
    const text = buildBundle('admin-role')
    expect(text).toContain('RUMAQ_MIGRATOR_DATABASE_URL')
    expect(text).not.toContain('RUMAQ_DATABASE_URL')
  })
})
