import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT_SH = join(dirname(fileURLToPath(import.meta.url)), 'admin-review.sh')
const TASK_ID = '01930000-0000-7000-8000-000000000111'
const REV_ID = '01930000-0000-7000-8000-000000000222'
const SOURCE_ID = '01930000-0000-7000-8000-000000000333'
const PRODUCT_ID = '01930000-0000-7000-8000-000000000444'

const tempDirs: string[] = []
const servers: Server[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rumaq-admin-review-test-'))
  tempDirs.push(dir)
  return dir
}

function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex')
}

async function startServer(
  handler: Parameters<typeof createServer>[1]
): Promise<{ server: Server; port: number }> {
  const server = createServer(handler)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  servers.push(server)
  return { server, port: (server.address() as AddressInfo).port }
}

async function runWrapper(
  args: string[],
  opts: { env?: Record<string, string | undefined>; stdin?: string } = {}
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return await new Promise((resolve, reject) => {
    const proc = spawn(SCRIPT_SH, args, {
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        ...opts.env,
      },
      stdio: [opts.stdin !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    proc.stdout?.setEncoding('utf8')
    proc.stderr?.setEncoding('utf8')
    proc.stdout?.on('data', (chunk: string) => {
      stdout += chunk
    })
    proc.stderr?.on('data', (chunk: string) => {
      stderr += chunk
    })
    proc.once('error', reject)
    proc.once('close', (code) => {
      resolve({ exitCode: code ?? 1, stdout, stderr })
    })
    if (opts.stdin !== undefined) {
      proc.stdin?.end(opts.stdin)
    }
  })
}

afterEach(async () => {
  while (servers.length > 0) {
    const srv = servers.pop()!
    await new Promise<void>((resolve) => srv.close(() => resolve()))
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('scripts/admin-review.sh', () => {
  test('init-token creates 0o600 file in 0o700 dir, refuses overwrite without --force, never prints raw token', async () => {
    const root = makeTempDir()
    const envDir = join(root, 'cfg', 'rumaq')
    const envFile = join(envDir, 'admin-agent.env')

    const first = await runWrapper(['init-token', '--base-url=https://rumaq.ahaqqu.com'], {
      env: { RUMAQ_ADMIN_AGENT_ENV_FILE: envFile },
    })
    assert.equal(first.exitCode, 0)
    assert.equal(statSync(envDir).mode & 0o777, 0o700)
    assert.equal(statSync(envFile).mode & 0o777, 0o600)

    const content = readFileSync(envFile, 'utf8')
    const match = content.match(/^RUMAQ_ADMIN_AGENT_TOKEN=([0-9a-f]{64})$/m)
    assert.ok(match !== null)
    const rawToken = match[1]!
    const expectedHash = sha256Hex(rawToken)

    assert.ok(first.stdout.includes(`RUMAQ_ADMIN_AGENT_TOKEN_HASH=${expectedHash}`))
    assert.ok(!first.stdout.includes(rawToken))
    assert.ok(!first.stderr.includes(rawToken))

    const second = await runWrapper(['init-token'], {
      env: { RUMAQ_ADMIN_AGENT_ENV_FILE: envFile },
    })
    assert.notEqual(second.exitCode, 0)
    assert.ok(second.stderr.includes('already exists'))

    chmodSync(envFile, 0o644)
    assert.equal(statSync(envFile).mode & 0o777, 0o644)

    const forced = await runWrapper(['init-token', '--force'], {
      env: { RUMAQ_ADMIN_AGENT_ENV_FILE: envFile },
    })
    assert.equal(forced.exitCode, 0)
    assert.equal(statSync(envFile).mode & 0o777, 0o600)
    const forcedContent = readFileSync(envFile, 'utf8')
    const forcedToken = forcedContent.match(/^RUMAQ_ADMIN_AGENT_TOKEN=([0-9a-f]{64})$/m)![1]!
    assert.notEqual(forcedToken, rawToken)
    assert.ok(forced.stdout.includes(`RUMAQ_ADMIN_AGENT_TOKEN_HASH=${sha256Hex(forcedToken)}`))
    assert.ok(!forced.stdout.includes(forcedToken))
  })

  test('missing token fails closed referencing AT1 and init-token', async () => {
    const root = makeTempDir()
    const res = await runWrapper(['sources'], {
      env: { RUMAQ_ADMIN_AGENT_ENV_FILE: join(root, 'missing.env') },
    })
    assert.notEqual(res.exitCode, 0)
    assert.ok(res.stderr.includes('AT1'))
    assert.ok(res.stderr.includes('init-token'))
  })

  test('--dry-run prints method/path/body without secrets for --json, --file, and --stdin', async () => {
    const root = makeTempDir()
    const token = randomBytes(32).toString('hex')
    const envFile = join(root, 'admin.env')
    writeFileSync(
      envFile,
      `RUMAQ_ADMIN_AGENT_TOKEN=${token}\nRUMAQ_ADMIN_BASE_URL=https://rumaq.ahaqqu.com\n`,
      { mode: 0o600 }
    )
    const payloadPath = join(root, 'payload.json')
    writeFileSync(payloadPath, JSON.stringify({ publicVisibility: 'hidden', expectedVersion: 2 }))

    const viaJson = await runWrapper(
      [
        'decide-extraction',
        TASK_ID,
        '--dry-run',
        '--json={"decision":"reject_tile","expectedVersion":1,"reasonCode":"non_promo_content"}',
      ],
      { env: { RUMAQ_ADMIN_AGENT_ENV_FILE: envFile } }
    )
    assert.equal(viaJson.exitCode, 0)
    assert.ok(!viaJson.stdout.includes(token))
    assert.deepEqual(JSON.parse(viaJson.stdout), {
      dryRun: true,
      method: 'POST',
      path: `/api/admin/review/tasks/${TASK_ID}/extraction-decision`,
      body: { decision: 'reject_tile', expectedVersion: 1, reasonCode: 'non_promo_content' },
    })

    const viaFile = await runWrapper(
      ['set-visibility', SOURCE_ID, '--dry-run', `--file=${payloadPath}`],
      { env: { RUMAQ_ADMIN_AGENT_ENV_FILE: envFile } }
    )
    assert.equal(viaFile.exitCode, 0)
    assert.deepEqual(JSON.parse(viaFile.stdout), {
      dryRun: true,
      method: 'POST',
      path: `/api/admin/sources/${SOURCE_ID}/visibility`,
      body: { publicVisibility: 'hidden', expectedVersion: 2 },
    })

    const viaStdin = await runWrapper(['create-batch', '--dry-run', '--stdin'], {
      env: { RUMAQ_ADMIN_AGENT_ENV_FILE: envFile },
      stdin: JSON.stringify({ revisionId: REV_ID }),
    })
    assert.equal(viaStdin.exitCode, 0)
    assert.deepEqual(JSON.parse(viaStdin.stdout), {
      dryRun: true,
      method: 'POST',
      path: '/api/admin/publication-batches',
      body: { revisionId: REV_ID },
    })
  })

  test('status aggregates queues, sources, flags, reports, and active revision held counts; errors redact token', async () => {
    const token = randomBytes(32).toString('hex')
    const seenAuth: string[] = []
    const { port } = await startServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      seenAuth.push(req.headers.authorization ?? '')
      res.setHeader('content-type', 'application/json')
      if (url.pathname === '/api/admin/review/queues') {
        res.end(
          JSON.stringify({
            counts: { coverage: 0, extraction: 2, identity: 1, category: 0, publication: 0 },
            tasks: [],
            revisions: [
              {
                id: REV_ID,
                title: 'Active Promo',
                storeName: 'Superindo',
                coverageState: 'capturing',
                openTaskCount: 3,
                pageCount: 2,
              },
            ],
          })
        )
        return
      }
      if (url.pathname === '/api/admin/sources') {
        res.end(
          JSON.stringify({
            sources: [
              {
                id: SOURCE_ID,
                storeCode: 'superindo',
                name: 'Superindo',
                runMode: 'manual_only',
                publicVisibility: 'public',
                certificationState: 'certified',
                runnable: true,
                version: 4,
              },
            ],
          })
        )
        return
      }
      if (url.pathname === '/api/admin/non-promo-flags') {
        res.end(JSON.stringify({ openCount: 5, items: [] }))
        return
      }
      if (url.pathname === '/api/admin/reports') {
        res.end(JSON.stringify({ total: 2, items: [] }))
        return
      }
      if (url.pathname === `/api/admin/revisions/${REV_ID}/held-tiles`) {
        res.end(JSON.stringify({ total: 7, reasonCounts: { non_promo_content: 4, blurry: 3 } }))
        return
      }
      if (url.pathname === '/api/admin/categories') {
        res.statusCode = 500
        res.end(JSON.stringify({ error: `echoed ${token}` }))
        return
      }
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'not_found' }))
    })

    const statusRes = await runWrapper(['status'], {
      env: {
        RUMAQ_ADMIN_AGENT_TOKEN: token,
        RUMAQ_ADMIN_BASE_URL: `http://127.0.0.1:${port}`,
      },
    })
    assert.equal(statusRes.exitCode, 0)
    assert.ok(seenAuth.every((h) => h === `Bearer ${token}`))
    assert.deepEqual(JSON.parse(statusRes.stdout), {
      queues: { coverage: 0, extraction: 2, identity: 1, category: 0, publication: 0 },
      sources: [
        {
          id: SOURCE_ID,
          storeCode: 'superindo',
          name: 'Superindo',
          runMode: 'manual_only',
          publicVisibility: 'public',
          certificationState: 'certified',
          runnable: true,
          version: 4,
        },
      ],
      nonPromoFlags: { openCount: 5 },
      reports: { openCount: 2 },
      pendingRevisions: [
        {
          revisionId: REV_ID,
          title: 'Active Promo',
          storeName: 'Superindo',
          coverageState: 'capturing',
          openTaskCount: 3,
          pageCount: 2,
          heldTotal: 7,
          heldReasonCounts: { non_promo_content: 4, blurry: 3 },
        },
      ],
    })

    const errRes = await runWrapper(['categories'], {
      env: {
        RUMAQ_ADMIN_AGENT_TOKEN: token,
        RUMAQ_ADMIN_BASE_URL: `http://127.0.0.1:${port}`,
      },
    })
    assert.notEqual(errRes.exitCode, 0)
    assert.ok(errRes.stderr.includes('[REDACTED]'))
    assert.ok(!errRes.stderr.includes(token))
  })

  test('download-evidence enforces origin, /public/<64-hex>, no auth header, no redirect, and 20 MiB cap', async () => {
    const root = makeTempDir()
    const token = randomBytes(32).toString('hex')
    const bytes = new TextEncoder().encode('fake-jpeg-bytes')
    const hash = sha256Hex(bytes)
    let sawAuthHeader: string | undefined

    const { port } = await startServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      sawAuthHeader = req.headers.authorization
      if (url.pathname === `/public/${hash}`) {
        res.setHeader('content-type', 'image/jpeg')
        res.end(bytes)
        return
      }
      if (url.pathname === `/public/${'a'.repeat(64)}`) {
        res.statusCode = 302
        res.setHeader('location', 'https://evil.example/secret')
        res.end()
        return
      }
      if (url.pathname === `/public/${'b'.repeat(64)}`) {
        res.setHeader('content-length', String(21 * 1024 * 1024))
        res.end()
        return
      }
      if (url.pathname === `/public/${'c'.repeat(64)}`) {
        res.setHeader('content-type', 'image/jpeg')
        res.end(new TextEncoder().encode('tampered-bytes'))
        return
      }
      res.statusCode = 404
      res.end('not found')
    })

    const base = `http://127.0.0.1:${port}`
    const env = {
      RUMAQ_ADMIN_AGENT_TOKEN: token,
      RUMAQ_PUBLIC_EVIDENCE_BASE_URL: base,
    }

    // Valid download succeeds with NO Authorization header
    const outPath = join(root, 'nested', 'page.jpg')
    const okRes = await runWrapper(['download-evidence', `${base}/public/${hash}`, outPath], {
      env,
    })
    assert.equal(okRes.exitCode, 0)
    assert.equal(sawAuthHeader, undefined)
    assert.deepEqual(readFileSync(outPath), Buffer.from(bytes))
    assert.equal(JSON.parse(okRes.stdout).bytes, bytes.byteLength)
    assert.equal(JSON.parse(okRes.stdout).sha256, hash)

    // Wrong origin rejected
    const badOrigin = await runWrapper(
      ['download-evidence', `https://evil.example/public/${hash}`, join(root, 'x.jpg')],
      { env }
    )
    assert.notEqual(badOrigin.exitCode, 0)
    assert.ok(badOrigin.stderr.includes('origin'))

    // Wrong path rejected
    const badPath = await runWrapper(
      ['download-evidence', `${base}/private/${hash}`, join(root, 'x.jpg')],
      { env }
    )
    assert.notEqual(badPath.exitCode, 0)
    assert.ok(badPath.stderr.includes('/public/'))

    // Redirect rejected
    const redirectRes = await runWrapper(
      ['download-evidence', `${base}/public/${'a'.repeat(64)}`, join(root, 'redir.jpg')],
      { env }
    )
    assert.notEqual(redirectRes.exitCode, 0)
    assert.ok(redirectRes.stderr.includes('redirect'))

    // Oversized file (>20 MiB) rejected
    const hugeRes = await runWrapper(
      ['download-evidence', `${base}/public/${'b'.repeat(64)}`, join(root, 'huge.jpg')],
      { env }
    )
    assert.notEqual(hugeRes.exitCode, 0)
    assert.ok(hugeRes.stderr.includes('maximum size'))

    // SHA-256 mismatch rejected without creating output file
    const badHashOut = join(root, 'tampered.jpg')
    const badHashRes = await runWrapper(
      ['download-evidence', `${base}/public/${'c'.repeat(64)}`, badHashOut],
      { env }
    )
    assert.notEqual(badHashRes.exitCode, 0)
    assert.ok(badHashRes.stderr.includes('SHA-256 mismatch'))
    assert.throws(() => statSync(badHashOut))
  })

  test('upload-product-image supports dry-run and multipart POST with metadata and token redaction', async () => {
    const root = makeTempDir()
    const token = randomBytes(32).toString('hex')
    const filePath = join(root, 'photo.jpg')
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    writeFileSync(filePath, bytes)
    let seenMethod = ''
    let seenUrl = ''
    let seenAuth = ''
    let seenContentType = ''
    let seenBody = ''

    const { port } = await startServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        seenMethod = req.method ?? ''
        seenUrl = req.url ?? ''
        seenAuth = req.headers.authorization ?? ''
        seenContentType = req.headers['content-type'] ?? ''
        seenBody = Buffer.concat(chunks).toString('utf8')
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ ok: true, echoedToken: token }))
      })
    })
    const env = {
      RUMAQ_ADMIN_AGENT_TOKEN: token,
      RUMAQ_ADMIN_BASE_URL: `http://127.0.0.1:${port}`,
    }
    const args = [
      'upload-product-image',
      PRODUCT_ID,
      filePath,
      '--image-kind=exact_packshot',
      '--expected-version=7',
      '--source-url=https://example.test/source.jpg',
      '--attribution=Curated Upload',
      '--source-brand=Example Brand',
    ]

    const dry = await runWrapper([...args, '--dry-run'], { env })
    assert.equal(dry.exitCode, 0)
    const dryBody = JSON.parse(dry.stdout)
    assert.equal(dryBody.dryRun, true)
    assert.equal(dryBody.method, 'POST')
    assert.equal(dryBody.path, `/api/admin/products/${PRODUCT_ID}/image`)
    assert.deepEqual(dryBody.body, {
      imageKind: 'exact_packshot',
      expectedVersion: '7',
      sourceUrl: 'https://example.test/source.jpg',
      attribution: 'Curated Upload',
      sourceBrand: 'Example Brand',
    })
    assert.equal(dryBody.file.bytes, bytes.byteLength)
    assert.equal(dryBody.file.sha256Hex, sha256Hex(bytes))
    assert.equal(dryBody.file.mimeType, 'image/jpeg')
    assert.ok(!dry.stdout.includes(token))

    const res = await runWrapper(args, { env })
    assert.equal(res.exitCode, 0)
    assert.ok(res.stdout.includes('[REDACTED]'))
    assert.ok(!res.stdout.includes(token))
    assert.equal(seenMethod, 'POST')
    assert.equal(seenUrl, `/api/admin/products/${PRODUCT_ID}/image`)
    assert.equal(seenAuth, `Bearer ${token}`)
    assert.ok(seenContentType.startsWith('multipart/form-data; boundary='))
    assert.ok(seenBody.includes('name="imageKind"'))
    assert.ok(seenBody.includes('exact_packshot'))
    assert.ok(seenBody.includes('name="expectedVersion"'))
    assert.ok(seenBody.includes('7'))
    assert.ok(seenBody.includes('name="sourceUrl"'))
    assert.ok(seenBody.includes('https://example.test/source.jpg'))
    assert.ok(seenBody.includes('filename="photo.jpg"'))
  })

  test('clear-product-image sends DELETE with JSON expectedVersion and supports dry-run', async () => {
    const token = randomBytes(32).toString('hex')
    let seenMethod = ''
    let seenUrl = ''
    let seenAuth = ''
    let seenBody = ''
    const { port } = await startServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        seenMethod = req.method ?? ''
        seenUrl = req.url ?? ''
        seenAuth = req.headers.authorization ?? ''
        seenBody = Buffer.concat(chunks).toString('utf8')
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ decisionId: 'd1', cleared: true, productVersion: 8, token }))
      })
    })
    const env = {
      RUMAQ_ADMIN_AGENT_TOKEN: token,
      RUMAQ_ADMIN_BASE_URL: `http://127.0.0.1:${port}`,
    }
    const dry = await runWrapper(
      ['clear-product-image', PRODUCT_ID, '--expected-version=7', '--dry-run'],
      { env }
    )
    assert.equal(dry.exitCode, 0)
    assert.deepEqual(JSON.parse(dry.stdout), {
      dryRun: true,
      method: 'DELETE',
      path: `/api/admin/products/${PRODUCT_ID}/image`,
      body: { expectedVersion: 7 },
    })

    const res = await runWrapper(['clear-product-image', PRODUCT_ID, '--expected-version=7'], {
      env,
    })
    assert.equal(res.exitCode, 0)
    assert.ok(res.stdout.includes('[REDACTED]'))
    assert.ok(!res.stdout.includes(token))
    assert.equal(seenMethod, 'DELETE')
    assert.equal(seenUrl, `/api/admin/products/${PRODUCT_ID}/image`)
    assert.equal(seenAuth, `Bearer ${token}`)
    assert.deepEqual(JSON.parse(seenBody), { expectedVersion: 7 })
  })

  test('does not expose certify or run-mode commands', async () => {
    const token = randomBytes(32).toString('hex')
    for (const blocked of ['certify', 'run-mode']) {
      const res = await runWrapper([blocked, SOURCE_ID, '--json={}'], {
        env: { RUMAQ_ADMIN_AGENT_TOKEN: token },
      })
      assert.notEqual(res.exitCode, 0)
      assert.ok(res.stderr.includes('Unknown command'))
    }
  })

  test('pipeline-health calls GET /api/admin/pipeline-health, supports --store, rejects invalid --store client-side, and redacts token', async () => {
    const token = randomBytes(32).toString('hex')
    const seenUrls: string[] = []
    const seenAuth: string[] = []
    const { port } = await startServer((req, res) => {
      seenUrls.push(req.url ?? '')
      seenAuth.push(req.headers.authorization ?? '')
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({
          generatedAt: '2026-12-28T05:00:00.000Z',
          asOfWibDate: '2026-12-28',
          summary: {
            totalStores: 1,
            healthyStores: 1,
            storesWithAnomalies: 0,
            totalAnomalies: 0,
          },
          stores: [],
          echoedToken: token,
        })
      )
    })
    const env = {
      RUMAQ_ADMIN_AGENT_TOKEN: token,
      RUMAQ_ADMIN_BASE_URL: `http://127.0.0.1:${port}`,
    }

    const allRes = await runWrapper(['pipeline-health'], { env })
    assert.equal(allRes.exitCode, 0)
    assert.ok(!allRes.stdout.includes(token))
    assert.ok(allRes.stdout.includes('[REDACTED]'))

    const storeRes = await runWrapper(
      ['pipeline-health', '--store=superindo-jabodetabek-palembang'],
      { env }
    )
    assert.equal(storeRes.exitCode, 0)
    assert.deepEqual(seenUrls, [
      '/api/admin/pipeline-health',
      '/api/admin/pipeline-health?storeCode=superindo-jabodetabek-palembang',
    ])
    assert.ok(seenAuth.every((h) => h === `Bearer ${token}`))

    // Invalid store code fails client-side without calling server.
    const invalidRes = await runWrapper(['pipeline-health', '--store=BAD_CODE!'], { env })
    assert.equal(invalidRes.exitCode, 1)
    assert.ok(invalidRes.stderr.includes('Invalid --store'))
    assert.equal(seenUrls.length, 2)
  })

  test('products, product, update-product, and merge-product forward queries, validate UUIDs, support --dry-run, and redact secrets', async () => {
    const token = randomBytes(32).toString('hex')
    const prodA = '01930000-0000-7000-8000-000000000444'
    const prodB = '01930000-0000-7000-8000-000000000555'
    const seen: Array<{ method: string; path: string; search: string; auth: string }> = []

    const { port } = await startServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      seen.push({
        method: req.method ?? '',
        path: url.pathname,
        search: url.search,
        auth: req.headers.authorization ?? '',
      })
      res.setHeader('content-type', 'application/json')
      if (url.pathname === '/api/admin/products' && req.method === 'GET') {
        res.end(JSON.stringify({ items: [], total: 0, page: 2, limit: 10 }))
        return
      }
      if (url.pathname === `/api/admin/products/${prodA}` && req.method === 'GET') {
        res.end(JSON.stringify({ product: { id: prodA }, counts: {} }))
        return
      }
      if (url.pathname === `/api/admin/products/${prodA}/merge` && req.method === 'POST') {
        res.statusCode = 409
        res.end(JSON.stringify({ error: 'conflict', message: `secret ${token}` }))
        return
      }
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'not_found' }))
    })

    const env = {
      RUMAQ_ADMIN_AGENT_TOKEN: token,
      RUMAQ_ADMIN_BASE_URL: `http://127.0.0.1:${port}`,
    }

    const listRes = await runWrapper(
      [
        'products',
        '--q=daging sapi',
        '--category-slug=uncategorized',
        '--include-merged=true',
        '--page=2',
        '--limit=10',
      ],
      { env }
    )
    assert.equal(listRes.exitCode, 0)
    assert.deepEqual(JSON.parse(listRes.stdout), { items: [], total: 0, page: 2, limit: 10 })
    assert.equal(seen[0]?.path, '/api/admin/products')
    const sp = new URLSearchParams(seen[0]?.search)
    assert.equal(sp.get('q'), 'daging sapi')
    assert.equal(sp.get('categorySlug'), 'uncategorized')
    assert.equal(sp.get('includeMerged'), 'true')
    assert.equal(sp.get('page'), '2')
    assert.equal(sp.get('limit'), '10')
    assert.equal(seen[0]?.auth, `Bearer ${token}`)

    const detailRes = await runWrapper(['product', prodA], { env })
    assert.equal(detailRes.exitCode, 0)
    assert.equal(JSON.parse(detailRes.stdout).product.id, prodA)

    const badUuidRes = await runWrapper(['product', 'not-a-uuid'], { env })
    assert.notEqual(badUuidRes.exitCode, 0)
    assert.ok(badUuidRes.stderr.includes('productId'))

    const badMergeUuidRes = await runWrapper(
      ['merge-product', 'bad-id', '--dry-run', '--json={}'],
      {
        env,
      }
    )
    assert.notEqual(badMergeUuidRes.exitCode, 0)
    assert.ok(badMergeUuidRes.stderr.includes('sourceProductId'))

    const patchDry = await runWrapper(
      [
        'update-product',
        prodA,
        '--dry-run',
        '--json={"expectedVersion":2,"categorySlug":"sapi-beef"}',
      ],
      { env }
    )
    assert.equal(patchDry.exitCode, 0)
    assert.deepEqual(JSON.parse(patchDry.stdout), {
      dryRun: true,
      method: 'PATCH',
      path: `/api/admin/products/${prodA}`,
      body: { expectedVersion: 2, categorySlug: 'sapi-beef' },
    })

    const mergeDry = await runWrapper(
      [
        'merge-product',
        prodA,
        '--dry-run',
        `--json={"targetProductId":"${prodB}","expectedSourceVersion":2,"expectedTargetVersion":3,"createAlias":true}`,
      ],
      { env }
    )
    assert.equal(mergeDry.exitCode, 0)
    assert.deepEqual(JSON.parse(mergeDry.stdout), {
      dryRun: true,
      method: 'POST',
      path: `/api/admin/products/${prodA}/merge`,
      body: {
        targetProductId: prodB,
        expectedSourceVersion: 2,
        expectedTargetVersion: 3,
        createAlias: true,
      },
    })

    const mergeErr = await runWrapper(
      [
        'merge-product',
        prodA,
        `--json={"targetProductId":"${prodB}","expectedSourceVersion":2,"expectedTargetVersion":3}`,
      ],
      { env }
    )
    assert.notEqual(mergeErr.exitCode, 0)
    assert.ok(mergeErr.stderr.includes('[REDACTED]'))
    assert.ok(!mergeErr.stderr.includes(token))
  })
})
