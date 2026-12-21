#!/usr/bin/env node
// Boots the plugin-built Worker bundle in the SAME workerd runtime the nightly
// Docker/automation harness uses, and asserts GET /api/health (ahaqqu/RumaQ#534).
//
// Why a second boot when `vp preview backend` already boots the bundle: the
// plugin ships a NEWER workerd than the repo's pinned `miniflare` dev
// dependency, and the two disagree on global-scope restrictions. `new
// AbortController()` at module scope — the exact #533 break — is rejected by
// the pinned workerd (the one automation/tests/support/worker-server.mjs boots
// in the nightly stack) but accepted by the plugin's newer one. A gate that
// only ran the plugin runtime would stay green on that line while the nightly
// went red again, which is precisely the failure #534 exists to stop. The
// plugin runtime still gets its own boot (preview fidelity; deploys build the
// same bundle through the same plugin); this one keeps the gate load-bearing
// for the nightly harness.
//
// No secrets, no D1 migrations, no Docker: /api/health is a static JSON handler
// and the runtime evaluates the whole bundle at startup, which is what fails on
// a module-scope forbidden call — including the shapes the static AST scan in
// backend/src/__tests__/worker-global-scope.test.ts cannot see (indirect calls,
// dependency code).

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Miniflare } from 'miniflare'

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
// Vite build output (Workers Build Output Specification): the plugin writes the
// bundled worker to workers/default/bundle under a VERSIONED output root — v0
// under the 2.0.0-beta plugin, v1 since 2.0.0-rc.2 — and each build prunes the
// versions it no longer writes. Resolve the newest version that actually holds
// a completed build instead of hardcoding one: a plugin bump must not red-line
// this gate with a stale path, while a genuinely missing build still fails loud
// right after this block, with the same run-`vp build backend` instruction.
const OUTPUT_ROOT = resolve(ROOT_DIR, 'backend/.cloudflare/output')

function resolveOutputDir() {
  let versions
  try {
    versions = readdirSync(OUTPUT_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^v\d+$/.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))
      .reverse()
  } catch {
    return undefined
  }
  // Newest first; worker.config.json is the marker of a COMPLETED build — a
  // half-written version directory (config not yet emitted) is skipped, never
  // booted.
  for (const version of versions) {
    const workerDir = resolve(OUTPUT_ROOT, version, 'workers', 'default')
    if (existsSync(resolve(workerDir, 'worker.config.json'))) return workerDir
  }
  return undefined
}

const OUTPUT_DIR = resolveOutputDir()
if (OUTPUT_DIR === undefined) {
  console.error(`  ✗  no Worker build output under ${OUTPUT_ROOT} — run \`vp build backend\` first`)
  process.exit(1)
}
const BUNDLE_DIR = resolve(OUTPUT_DIR, 'bundle')

// Compatibility settings, bindings, and the module manifest all come from the
// plugin's worker.config.json, so this harness never drifts from
// cloudflare.config.ts. Miniflare 5 boots exactly this shape. The plugin's
// `manifest.type` is plugin metadata, not a miniflare option; the assets
// block and its ASSETS binding are plugin-managed and dropped here — the
// boot smoke exercises /api/health only; and the manifest's modules record
// must be filled by us (mainModule must be present in it).
let workerConfig
try {
  workerConfig = JSON.parse(readFileSync(resolve(OUTPUT_DIR, 'worker.config.json'), 'utf-8'))
} catch {
  console.error(`  ✗  no worker.config.json at ${OUTPUT_DIR} — run \`vp build backend\` first`)
  process.exit(1)
}
delete workerConfig.manifest.type
delete workerConfig.assets
delete workerConfig.env.ASSETS
workerConfig.manifest.modulesRoot = BUNDLE_DIR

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
      modules[relative(BUNDLE_DIR, fullPath)] = {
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
workerConfig.manifest.modules = collectManifestModules(BUNDLE_DIR)

const BOOT_TIMEOUT_MS = 60_000
// Miniflare 5 takes the plugin-generated worker config as `config` inside the
// `workers` array; the top level only takes shared options
// (host/port/https/log/...).
const mf = new Miniflare({
  workers: [{ config: workerConfig }],
})

let timedOut = false
let bootFailed = false
let timeoutId
const deadline = new Promise((_, reject) => {
  timeoutId = setTimeout(() => {
    timedOut = true
    reject(new Error(`the Worker did not serve /api/health within ${BOOT_TIMEOUT_MS / 1000}s`))
  }, BOOT_TIMEOUT_MS)
})

try {
  const { response, body } = await Promise.race([
    (async () => {
      const response = await mf.dispatchFetch('http://localhost/api/health')
      return { response, body: await response.text() }
    })(),
    deadline,
  ])
  if (response.status !== 200 || !body.includes('"ok":true')) {
    console.error(
      `  ✗  GET /api/health on the nightly harness runtime: HTTP ${response.status} ${body}`
    )
    process.exitCode = 1
  } else {
    console.log(
      `  ✓  bundled Worker booted in the nightly harness runtime; GET /api/health → {"ok":true}`
    )
  }
} catch (error) {
  bootFailed = true
  if (timedOut) console.error(`  ✗  ${error instanceof Error ? error.message : String(error)}`)
  else console.error(error)
  process.exitCode = 1
} finally {
  clearTimeout(timeoutId)
  try {
    await mf.dispose()
  } catch (error) {
    // When the boot already failed, dispose fails for the same reason and
    // must not bury the real startup error under a secondary one.
    if (!bootFailed) {
      console.error('  ✗  failed to dispose the Miniflare runtime:', error)
      process.exitCode = 1
    }
  }
}
