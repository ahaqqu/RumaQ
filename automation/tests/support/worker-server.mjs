import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve, dirname, extname, join, relative } from 'node:path'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '../../..')
const BACKEND_DIR = resolve(ROOT, 'backend')
// Vite build output (Workers Build Output Specification): the plugin writes
// the bundled worker to workers/default/bundle under a VERSIONED output root —
// v0 under the 2.0.0-beta plugin, v1 since 2.0.0-rc.2 — and each build prunes
// the versions it no longer writes. Resolve the newest version that actually
// holds a completed build (worker.config.json) instead of hardcoding one, so a
// plugin bump cannot strand this server on a stale path; a genuinely missing
// build still fails loud below.
const OUTPUT_ROOT = resolve(BACKEND_DIR, '.cloudflare/output')

function resolveWorkerDir() {
  const versions = readdirSync(OUTPUT_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^v\d+$/.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
    .reverse()
  // Newest first; worker.config.json is the marker of a COMPLETED build — a
  // half-written version directory (config not yet emitted) is never served.
  for (const version of versions) {
    const workerDir = resolve(OUTPUT_ROOT, version, 'workers', 'default')
    if (existsSync(resolve(workerDir, 'worker.config.json'))) {
      return workerDir
    }
  }
  throw new Error(
    `no Worker build output under ${OUTPUT_ROOT} — run \`vp build backend\` first (entrypoint-api.sh normally builds it)`
  )
}

const WORKER_DIR = resolveWorkerDir()
const DIST_DIR = resolve(WORKER_DIR, 'bundle')

// --- Load the plugin-generated worker config (miniflare 5's config form) ---
// Compatibility settings, bindings, and the module manifest all come from the
// plugin's worker.config.json, so this server never drifts from
// cloudflare.config.ts. The plugin's `manifest` (type: partial, mainModule)
// points miniflare 5 at the on-disk bundle; the modules record must be filled
// by us (mainModule must be present in it) and `manifest.type` is plugin
// metadata, not a miniflare option.
const workerConfig = JSON.parse(readFileSync(resolve(WORKER_DIR, 'worker.config.json'), 'utf-8'))
delete workerConfig.manifest.type
delete workerConfig.assets
delete workerConfig.env.ASSETS
workerConfig.manifest.modulesRoot = DIST_DIR

// Module types by extension, matching the plugin's manifest vocabulary.
const MODULE_TYPES = {
  '.js': 'esm',
  '.mjs': 'esm',
  '.json': 'json',
  '.txt': 'text',
  '.wasm': 'wasm',
  '.map': 'sourcemap',
}

function collectManifestModules(dir) {
  const modules = {}
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) {
      Object.assign(modules, collectManifestModules(fullPath))
    } else {
      const type = MODULE_TYPES[extname(entry.name)] ?? 'data'
      modules[relative(DIST_DIR, fullPath)] = {
        type,
        contents:
          type === 'wasm' || type === 'data'
            ? new Uint8Array(readFileSync(fullPath))
            : readFileSync(fullPath, 'utf-8'),
      }
    }
  }
  return modules
}

workerConfig.manifest.modules = collectManifestModules(DIST_DIR)

// --- Read SQL files ---
// All D1 migrations are applied in filename order, so new migrations
// (e.g. haqita's 0007) exist in the Docker stack without edits here.
const migrationSql = readdirSync(resolve(BACKEND_DIR, 'migrations'))
  .filter((file) => file.endsWith('.sql'))
  .sort()
  .map((file) => readFileSync(resolve(BACKEND_DIR, 'migrations', file), 'utf-8'))
const seedSql = readFileSync(resolve(ROOT, 'automation/tests/fixtures/seed.sql'), 'utf-8')
const resetSql = readFileSync(resolve(ROOT, 'automation/tests/fixtures/reset.sql'), 'utf-8')

// --- Test env overrides on the plugin-generated config ---
const { Miniflare } = await import('miniflare')
// Miniflare 5 takes the plugin-generated worker config as `config` inside the
// `workers` array; the top level only takes shared options
// (host/port/https/log/...). The plugin leaves the secret bindings
// value-less (dev secrets ride .dev.vars in plugin-driven runs), so the
// compose stack's values go back in as text entries, alongside the local
// D1/R2 names and the optional rate-limit overrides.
const TEST_ENV_OVERRIDES = {
  DB: { type: 'd1', name: 'rumaq-test' },
  RECEIPTS: { type: 'r2', name: 'rumaq-receipts-test' },
  BROCHURES: { type: 'r2', name: 'rumaq-brochures-test' },
  GOOGLE_CLIENT_ID: { type: 'text', value: 'test-client-id' },
  GOOGLE_CLIENT_SECRET: { type: 'text', value: 'test-secret' },
  WORKER_JWT_SECRET: { type: 'text', value: 'test-jwt-secret' },
  WORKER_ENCRYPTION_KEY: { type: 'text', value: 'a'.repeat(32) },
  // Bearer secret for the internal price ingest endpoint (haqita PR1).
  HAQITA_INGEST_SECRET: { type: 'text', value: 'test-ingest-secret' },
  // Bearer token for the two scripted review surfaces (#656).
  REVIEW_SCRIPT_TOKEN: { type: 'text', value: 'test-review-script-token' },
  TEST_MODE: { type: 'text', value: 'true' },
  // Rate-limit overrides are optional; only pass them when actually set.
  ...(process.env.RATE_LIMIT_WINDOW_MS && {
    RATE_LIMIT_WINDOW_MS: { type: 'text', value: process.env.RATE_LIMIT_WINDOW_MS },
  }),
  ...(process.env.RATE_LIMIT_MAX_REQUESTS && {
    RATE_LIMIT_MAX_REQUESTS: { type: 'text', value: process.env.RATE_LIMIT_MAX_REQUESTS },
  }),
  // Login limiter (QA-F4, #499): the suite logs in from one Docker IP, far
  // past the production 10/60 s budget, so docker-compose raises it here.
  ...(process.env.LOGIN_RATE_MAX && {
    LOGIN_RATE_MAX: { type: 'text', value: process.env.LOGIN_RATE_MAX },
  }),
  ...(process.env.LOGIN_RATE_WINDOW_SEC && {
    LOGIN_RATE_WINDOW_SEC: { type: 'text', value: process.env.LOGIN_RATE_WINDOW_SEC },
  }),
}
Object.assign(workerConfig.env, TEST_ENV_OVERRIDES)

const mf = new Miniflare({
  // The compose network has no egress: leave miniflare's telemetry dial
  // hanging forever and every dispatch behind it stalls. Disabled, the first
  // request answers in milliseconds (verified in-container).
  telemetry: { enabled: false },
  workers: [{ config: workerConfig }],
})

// --- Apply migrations & seed ---
const db = await mf.getD1Database('DB')

function flattenSql(sql) {
  return sql
    .replace(/--.*$/gm, '')
    .replace(/\n\s*/g, ' ')
    .replace(/\s*;\s*/g, ';\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

for (const sql of migrationSql) {
  await db.exec(flattenSql(sql))
}
// Some migrations seed their own test users (e.g. 0002 with INSERT OR IGNORE).
// Reset before the fixture seed so startup always lands on a clean, fully
// seeded state, exactly like the /api/__test/reset + seed flow tests use.
await db.exec(flattenSql(resetSql))
await db.exec(flattenSql(seedSql))

console.log('✓ D1 migrations applied and database seeded')

// --- Start HTTP server wrapping Miniflare's fetch ---
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost:8787')

    if (process.env.TEST_MODE === 'true') {
      if (url.pathname === '/api/__test/reset' && req.method === 'POST') {
        await db.exec(flattenSql(resetSql))
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
        return
      }
      if (url.pathname === '/api/__test/seed' && req.method === 'POST') {
        await db.exec(flattenSql(seedSql))
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
        return
      }
      if (url.pathname === '/api/__test/direct-sql' && req.method === 'POST') {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        const body = JSON.parse(Buffer.concat(chunks).toString())
        const { sql } = body
        if (sql) {
          await db.exec(sql)
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
        return
      }
    }

    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (value != null) headers.set(key, value)
    }

    let body = null
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      body = Buffer.concat(chunks)
    }

    // If the proxy already passed X-Forwarded-* headers, keep them. Otherwise
    // fill in sensible defaults for this local Docker stack so handlers like
    // auth can reconstruct the public origin for redirect URIs.
    if (!headers.has('X-Forwarded-Proto')) {
      headers.set('X-Forwarded-Proto', 'http')
    }
    if (!headers.has('X-Forwarded-Host')) {
      headers.set('X-Forwarded-Host', req.headers.host || 'localhost:3000')
    }
    if (!headers.has('X-Forwarded-Port')) {
      headers.set('X-Forwarded-Port', '3000')
    }

    // redirect: 'manual' — dispatchFetch otherwise follows 3xx responses and
    // returns the redirect target's body (e.g. Google's login page instead of
    // the expected 302), breaking redirect-asserting scenarios.
    const workerResponse = await mf.dispatchFetch(url.toString(), {
      method: req.method,
      headers,
      body,
      redirect: 'manual',
    })
    // Buffer the body — .text() would UTF-8-decode binary responses (R2
    // images) with replacement characters, corrupting every non-ASCII byte.
    const responseBody = Buffer.from(await workerResponse.arrayBuffer())

    // Strip headers that conflict with Node.js http.ServerResponse
    const sanitizedHeaders = Object.fromEntries(
      [...workerResponse.headers].filter(
        ([key]) =>
          !['content-length', 'transfer-encoding', 'connection', 'date', 'keep-alive'].includes(key)
      )
    )
    res.writeHead(workerResponse.status, sanitizedHeaders)
    res.end(responseBody)
  } catch (err) {
    console.error('Worker server error:', err)
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: err.message }))
  }
})

server.listen(8787, '0.0.0.0', () => {
  console.log('✓ Worker server listening on http://0.0.0.0:8787')
})

process.on('SIGTERM', async () => {
  console.log('Shutting down...')
  server.close()
  await mf.dispose()
  process.exit(0)
})
