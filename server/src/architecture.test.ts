import { describe, expect, it } from 'bun:test'
import { parse } from '@babel/parser'
import { readFileSync, readdirSync } from 'node:fs'
import { join, posix, relative } from 'node:path'

type Edge = { specifier: string; typeOnly: boolean }

type FileFacts = {
  edges: Edge[]
  sqlTagged: boolean
  deleteCommand: boolean
}

// server/ is the package root: every walked path is relative to it, with
// forward slashes ('src/platform/db/index.ts', 'test-support/pg.ts').
const SERVER_ROOT = join(import.meta.dir, '..')

// R8 and R10 scan every walked file, this test included, so every pattern and
// every synthetic source below is built from pieces: the literal tokens must
// not appear anywhere in this file's own text.
const RANDOM_ID_RE = new RegExp('\\brandom' + 'UUID\\s*\\(')
const GEN_UUID_RE = new RegExp('gen_' + 'random_uuid')
const LEGACY_NAME_RE = new RegExp('\\bD' + '1\\b')
const RECEIPTS_TOKEN = 'ru' + 'maq-receipts'
const BROCHURES_TOKEN = 'ru' + 'maq-brochures'

const EXEMPT_TABLE_TOKENS = [
  'private.auth_' + 'identities',
  'private.sess' + 'ions',
  'private.user_' + 'roles',
]
const EXEMPT_TABLE_RE = new RegExp(
  EXEMPT_TABLE_TOKENS.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
)
const EXEMPT_TABLE_HOMES = new Set([
  'src/core/accounts/repository.ts',
  'src/core/accounts/accounts.test.ts',
  'src/schema-shape.test.ts',
])

// R15 and the later rules scan every walked file, this test included, so
// the token is built from pieces — the file's own text cannot match.
const POINTER_TOKEN = 'published_' + 'current'
const POINTER_RE = new RegExp('\\b' + POINTER_TOKEN + '\\b')
const POINTER_HOMES = new Set(['src/core/publication/repository.ts'])

// R16: Google GenAI SDK and API key stay strictly out of server/ (the
// pipeline runs them in RumaQ-pipeline only). Constructed dynamically so
// this file's own text never matches.
const GENAI_PKG_TOKEN = '@' + 'google/genai'
const GENAI_ENV_TOKEN = 'GEMINI_' + 'API_KEY'

const ENV_RE =
  /\bBun\s*\.\s*env\b|\bBun\s*\[\s*(['"])env\1\s*\]|\bprocess\s*\.\s*env\b|\bprocess\s*\[\s*(['"])env\2\s*\]/

const SQL_HOME_RE = /^src\/core\/[^/]+\/repository\.ts$/

// The R1 layer matrix. A layer absent here (harness, none) may import nothing.
const ALLOWED: Record<string, Set<string>> = {
  contract: new Set(['contract']),
  domain: new Set(['domain', 'contract']),
  platform: new Set(['platform', 'domain', 'contract']),
  core: new Set(['platform', 'domain', 'contract', 'core']),
  modules: new Set(['core', 'platform', 'domain', 'contract']),
  entrypoints: new Set(['contract', 'domain', 'platform', 'core', 'modules', 'entrypoints']),
}

function layerOf(file: string): string {
  if (file.startsWith('src/contract/')) return 'contract'
  if (file.startsWith('src/domain/')) return 'domain'
  if (file.startsWith('src/platform/')) return 'platform'
  if (file.startsWith('src/core/')) return 'core'
  if (file.startsWith('src/modules/')) return 'modules'
  if (file.startsWith('src/entrypoints/')) return 'entrypoints'
  if (file.startsWith('test-support/')) return 'harness'
  return 'none'
}

function isSqlHome(file: string): boolean {
  return SQL_HOME_RE.test(file) || file.startsWith('src/platform/db/')
}

function listSourceFiles(): string[] {
  const files: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      if (!entry.name.endsWith('.ts') || entry.name.endsWith('.d.ts')) continue
      files.push(relative(SERVER_ROOT, full).split('\\').join('/'))
    }
  }
  walk(join(SERVER_ROOT, 'src'))
  walk(join(SERVER_ROOT, 'test-support'))
  return files
}

// One parse per file. The AST is walked with a small generic recursive visitor
// (a node is an object with a string `type`; recurse into object and array
// property values) that collects every import/export edge and the two facts
// the text rules cannot see: a tagged `sql` template and a delete-command
// identifier.
function analyze(text: string): FileFacts {
  const facts: FileFacts = { edges: [], sqlTagged: false, deleteCommand: false }
  const seen = new Set<object>()
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item)
      return
    }
    if (typeof node !== 'object' || node === null) return
    if (seen.has(node)) return
    seen.add(node)
    const n = node as Record<string, unknown>
    if (typeof n.type !== 'string') {
      for (const value of Object.values(n)) visit(value)
      return
    }
    switch (n.type) {
      case 'ImportDeclaration': {
        const source = n.source as { value?: unknown } | undefined
        if (typeof source?.value === 'string') {
          const specifiers = Array.isArray(n.specifiers)
            ? (n.specifiers as { importKind?: string }[])
            : []
          const typeOnly =
            n.importKind === 'type' ||
            (specifiers.length > 0 &&
              specifiers.every((specifier) => specifier.importKind === 'type'))
          facts.edges.push({ specifier: source.value, typeOnly })
        }
        break
      }
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration': {
        const source = n.source as { value?: unknown } | undefined
        if (typeof source?.value === 'string') {
          const specifiers = Array.isArray(n.specifiers)
            ? (n.specifiers as { exportKind?: string }[])
            : []
          const typeOnly =
            n.exportKind === 'type' ||
            (n.type === 'ExportNamedDeclaration' &&
              specifiers.length > 0 &&
              specifiers.every((specifier) => specifier.exportKind === 'type'))
          facts.edges.push({ specifier: source.value, typeOnly })
        }
        break
      }
      case 'CallExpression': {
        const callee = n.callee as { type?: string; name?: string } | undefined
        const args = Array.isArray(n.arguments)
          ? (n.arguments as { type?: string; value?: unknown }[])
          : []
        const first = args[0]
        const dynamic =
          callee?.type === 'Import' || (callee?.type === 'Identifier' && callee.name === 'require')
        if (dynamic && first?.type === 'StringLiteral' && typeof first.value === 'string') {
          facts.edges.push({ specifier: first.value, typeOnly: false })
        }
        break
      }
      case 'TSImportType': {
        const argument = n.argument as
          | { type?: string; value?: unknown; literal?: { value?: unknown } }
          | undefined
        const value =
          argument?.type === 'StringLiteral'
            ? argument.value
            : argument?.type === 'TSLiteralType'
              ? argument.literal?.value
              : undefined
        if (typeof value === 'string') {
          facts.edges.push({ specifier: value, typeOnly: true })
        }
        break
      }
      case 'TaggedTemplateExpression': {
        const tag = n.tag as
          | { type?: string; name?: string; property?: { type?: string; name?: string } }
          | undefined
        if (tag?.type === 'Identifier' && tag.name === 'sql') {
          facts.sqlTagged = true
        }
        if (
          tag?.type === 'MemberExpression' &&
          tag.property?.type === 'Identifier' &&
          tag.property.name === 'sql'
        ) {
          facts.sqlTagged = true
        }
        break
      }
      case 'Identifier': {
        if (n.name === 'DeleteObjectCommand' || n.name === 'DeleteObjectsCommand') {
          facts.deleteCommand = true
        }
        break
      }
    }
    for (const value of Object.values(n)) visit(value)
  }
  visit(parse(text, { sourceType: 'module', plugins: ['typescript'] }))
  return facts
}

function resolveTarget(target: string, files: Set<string>): string | null {
  const candidates = [target]
  if (/\.(m|c)?js$/.test(target)) {
    candidates.push(target.replace(/\.(m|c)?js$/, '.ts'))
  }
  if (!target.endsWith('.ts')) {
    candidates.push(`${target}.ts`)
  }
  candidates.push(`${target}/index.ts`)
  return candidates.find((candidate) => files.has(candidate)) ?? null
}

// Pure over its inputs, so every rule can demonstrably fire on a synthetic
// file (a checker that silently stops matching is worse than no checker).
export function findArchitectureViolations(
  files: string[],
  read: (file: string) => string
): string[] {
  const violations: string[] = []
  const fileSet = new Set(files)
  const factsOf = new Map<string, FileFacts>()

  for (const file of files) {
    const text = read(file)
    const isTest = file.endsWith('.test.ts')
    const isSource = !isTest && file.startsWith('src/')
    const layer = layerOf(file)
    let facts: FileFacts
    try {
      facts = analyze(text)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      violations.push(`${file} could not be parsed: ${message}`)
      facts = { edges: [], sqlTagged: false, deleteCommand: false }
    }
    factsOf.set(file, facts)

    // R0
    if (isSource && layer === 'none') {
      violations.push(`${file} is in no layer directory (R0 layer)`)
    }

    // R2
    if (isSource && (layer === 'contract' || layer === 'domain')) {
      for (const edge of facts.edges) {
        if (edge.specifier.startsWith('.')) continue
        const allowed = layer === 'contract' && edge.specifier === 'valibot'
        if (!allowed) {
          violations.push(`${file} imports ${edge.specifier} — ${layer} is pure (R2 purity)`)
        }
      }
    }

    // R3
    if (isSource && !isSqlHome(file)) {
      const postgres = facts.edges.some(
        (edge) =>
          !edge.specifier.startsWith('.') &&
          (edge.specifier === 'postgres' || edge.specifier.startsWith('postgres/'))
      )
      if (postgres || facts.sqlTagged) {
        violations.push(
          `${file} uses SQL outside core/<feature>/repository.ts and platform/db (R3 SQL)`
        )
      }
    }

    // R4
    if (isSource && !file.startsWith('src/platform/storage/')) {
      for (const edge of facts.edges) {
        if (!edge.specifier.startsWith('.') && edge.specifier.startsWith('@aws-sdk/')) {
          violations.push(
            `${file} imports ${edge.specifier} — the S3 SDK lives in platform/storage only (R4 S3 SDK)`
          )
        }
      }
    }

    // R6
    if (
      isSource &&
      !file.startsWith('src/platform/http/') &&
      !file.startsWith('src/modules/') &&
      !file.startsWith('src/entrypoints/')
    ) {
      for (const edge of facts.edges) {
        const specifier = edge.specifier
        const hono =
          !specifier.startsWith('.') &&
          (specifier === 'hono' ||
            specifier.startsWith('hono/') ||
            specifier === 'hono-openapi' ||
            specifier.startsWith('hono-openapi/') ||
            specifier.startsWith('@hono/'))
        if (hono) {
          violations.push(
            `${file} imports ${specifier} — hono lives in platform/http, modules and entrypoints only (R6 hono)`
          )
        }
      }
    }

    // R7
    if (isSource && !file.startsWith('src/platform/config/') && ENV_RE.test(text)) {
      violations.push(`${file} reads the environment outside platform/config (R7 environment)`)
    }

    // R13 — the three exempt tables are reachable only through the
    // accounts repository (design §5.4 item 6): their lookup precedes
    // any tenant context, so RLS cannot protect them and this pin is
    // what keeps every other module from naming them. Tests colocated
    // with the repository and the catalog lint's own list are the
    // homes (plan-R5, decided reading 16).
    if (EXEMPT_TABLE_RE.test(text) && !EXEMPT_TABLE_HOMES.has(file)) {
      violations.push(
        `${file} names an exempt table outside core/accounts/repository.ts (R13 exempt tables)`
      )
    }

    // R15 — the current-offer rule is one primitive (design §4.3): the
    // pointer table is the liveness truth, and naming it anywhere outside
    // its one SQL home would build a second current-offer query. isSource
    // scope: tests probe raw tables everywhere and are exempt; the
    // migrations are .sql and never walked.
    if (isSource && POINTER_RE.test(text) && !POINTER_HOMES.has(file)) {
      violations.push(
        `${file} names the current-offer pointer outside core/publication/repository.ts (R15 current-offer primitive)`
      )
    }

    // R14 — the OIDC client library is importable only under
    // platform/auth (design decision 23): every other layer reaches the
    // provider through the ProviderPort (plan-R5 PR-2; the R4 pattern).
    if (isSource && !file.startsWith('src/platform/auth/')) {
      for (const edge of facts.edges) {
        if (
          !edge.specifier.startsWith('.') &&
          (edge.specifier === 'openid-client' || edge.specifier.startsWith('openid-client/'))
        ) {
          violations.push(
            `${file} imports ${edge.specifier} — the OIDC client lives in platform/auth only (R14 OIDC client)`
          )
        }
      }
    }

    // R8
    if (RANDOM_ID_RE.test(text) || GEN_UUID_RE.test(text)) {
      violations.push(`${file} generates a random identifier (R8 no identifiers in Wave A)`)
    }

    // R5, identifier half (its import half runs with resolution below)
    if (isSource && file !== 'src/platform/storage/retention.ts' && facts.deleteCommand) {
      violations.push(`${file} reaches object deletion outside its two homes (R5 object deletion)`)
    }

    // R9 first (it also owns unresolved edges), then R5's import half, R1, R11.
    for (const edge of facts.edges) {
      if (!edge.specifier.startsWith('.')) {
        if (edge.specifier === '@rumaq/contract') {
          violations.push(
            `${file} imports the legacy tree — server/ never imports backend/, frontend/ or the legacy contract (R9 legacy)`
          )
        }
        continue
      }
      const target = posix.normalize(posix.join(posix.dirname(file), edge.specifier))
      // A relative target outside src/ and test-support/ is above server/ —
      // the legacy tree. A surviving '../' is one of these; so is a join that
      // climbed out of the package root ('../../../backend/…' from a
      // three-deep file normalizes to 'backend/…').
      if (!target.startsWith('src/') && !target.startsWith('test-support/')) {
        violations.push(
          `${file} imports the legacy tree — server/ never imports backend/, frontend/ or the legacy contract (R9 legacy)`
        )
        continue
      }
      const resolved = resolveTarget(target, fileSet)
      if (
        isSource &&
        !file.startsWith('src/entrypoints/worker/') &&
        (resolved === 'src/platform/storage/retention.ts' ||
          resolved === 'src/platform/storage/retention/index.ts')
      ) {
        violations.push(
          `${file} reaches object deletion outside its two homes (R5 object deletion)`
        )
      }
      if (!resolved) continue
      const targetLayer = layerOf(resolved)
      const allowed = ALLOWED[layer]
      const sameModule =
        layer === 'modules' &&
        targetLayer === 'modules' &&
        file.split('/')[2] !== undefined &&
        file.split('/')[2] === resolved.split('/')[2]
      if (isSource && allowed && !allowed.has(targetLayer) && !sameModule) {
        violations.push(
          `${file} imports ${resolved} — ${layer} may not import ${targetLayer} (R1 layer matrix)`
        )
      }
      if (
        isSource &&
        (layer === 'core' || layer === 'modules' || layer === 'entrypoints') &&
        resolved.startsWith('src/core/')
      ) {
        const feature = resolved.split('/')[2]
        const sameFeature = layer === 'core' && file.split('/')[2] === feature
        if (!sameFeature && resolved !== `src/core/${feature}/index.ts`) {
          violations.push(
            `${file} imports ${resolved} — a feature is reached through its index.ts only (R11 feature surface)`
          )
        }
      }
    }

    // R10
    if (
      LEGACY_NAME_RE.test(text) ||
      text.includes(RECEIPTS_TOKEN) ||
      text.includes(BROCHURES_TOKEN)
    ) {
      violations.push(`${file} names a legacy binding (R10 legacy bindings)`)
    }

    // R16 — Google GenAI SDK and API key never live in server/ (pipeline-only)
    if (file.startsWith('src/')) {
      const importsGenai = facts.edges.some(
        (edge) =>
          edge.specifier === GENAI_PKG_TOKEN || edge.specifier.startsWith(`${GENAI_PKG_TOKEN}/`)
      )
      if (importsGenai || text.includes(GENAI_PKG_TOKEN) || text.includes(GENAI_ENV_TOKEN)) {
        violations.push(
          `${file} references ${GENAI_PKG_TOKEN} or ${GENAI_ENV_TOKEN} (R16 GenAI isolation)`
        )
      }
    }
  }

  // R12 — depth-first search with three colours over the resolved relative
  // runtime edges of the source files; self-imports count. Type-only edges do
  // not build the graph, so a feature pair joined only by `import type` stays
  // clean.
  const adjacency = new Map<string, string[]>()
  for (const file of files) {
    if (!file.startsWith('src/') || file.endsWith('.test.ts')) continue
    const targets: string[] = []
    for (const edge of factsOf.get(file)?.edges ?? []) {
      if (edge.typeOnly || !edge.specifier.startsWith('.')) continue
      const target = posix.normalize(posix.join(posix.dirname(file), edge.specifier))
      const resolved = resolveTarget(target, fileSet)
      if (resolved) targets.push(resolved)
    }
    adjacency.set(file, targets)
  }
  const WHITE = 0
  const GREY = 1
  const BLACK = 2
  const colour = new Map<string, number>()
  const stack: string[] = []
  const inCycle = new Set<string>()
  const visit = (file: string): void => {
    colour.set(file, GREY)
    stack.push(file)
    for (const next of adjacency.get(file) ?? []) {
      const state = colour.get(next) ?? WHITE
      if (state === GREY) {
        for (let i = stack.lastIndexOf(next); i < stack.length; i++) {
          inCycle.add(stack[i])
        }
      } else if (state === WHITE) {
        visit(next)
      }
    }
    stack.pop()
    colour.set(file, BLACK)
  }
  for (const file of adjacency.keys()) {
    if ((colour.get(file) ?? WHITE) === WHITE) visit(file)
  }
  for (const file of inCycle) {
    if (adjacency.has(file)) {
      violations.push(`${file} is in an import cycle (R12 no import cycle)`)
    }
  }

  return violations
}

describe('server architecture rules', () => {
  const realRead = (file: string) => readFileSync(join(SERVER_ROOT, file), 'utf8')

  // One synthetic map per rule: a rogue file that must fire it and clean
  // counterparts that exercise the same rule and must stay silent.
  function proveRule(
    map: Record<string, string>,
    rogue: string,
    tag: string,
    clean: string[]
  ): void {
    const violations = findArchitectureViolations(Object.keys(map), (file) => map[file])
    expect(violations.some((v) => v.startsWith(`${rogue} `) && v.includes(tag))).toBe(true)
    for (const file of clean) {
      expect(violations.some((v) => v.startsWith(file))).toBe(false)
    }
  }

  it('every server source file passes the architecture rules', () => {
    const files = listSourceFiles()
    expect(files.length).toBeGreaterThan(10)
    expect(findArchitectureViolations(files, realRead)).toEqual([])
  }, 30_000)

  it('R0 — a source file in no layer directory is flagged', () => {
    proveRule(
      {
        'src/rogue.ts': 'export const rogue = 1\n',
        'src/domain/clean.ts': 'export const clean = 1\n',
      },
      'src/rogue.ts',
      'R0 layer',
      ['src/domain/clean.ts']
    )
  })

  it('R1 — a domain file may not import platform', () => {
    proveRule(
      {
        'src/domain/rogue.ts':
          "import { x } from '../platform/db/index.js'\nexport const rogue = x\n",
        'src/platform/db/index.ts':
          "import { rules } from '../../domain/rules.js'\nexport const db = rules\n",
        'src/domain/rules.ts': 'export const rules = 1\n',
      },
      'src/domain/rogue.ts',
      'R1 layer matrix',
      ['src/platform/db/index.ts', 'src/domain/rules.ts']
    )
  })

  it('R1 — modules may import within their own module directory but never another module', () => {
    proveRule(
      {
        'src/modules/public/rogue.ts':
          "import { a } from '../account/index.js'\nexport const rogue = a\n",
        'src/modules/public/index.ts': "import { c } from './cache.js'\nexport const pub = c\n",
        'src/modules/public/cache.ts': 'export const c = 1\n',
        'src/modules/account/index.ts': 'export const a = 1\n',
      },
      'src/modules/public/rogue.ts',
      'R1 layer matrix',
      ['src/modules/public/index.ts', 'src/modules/public/cache.ts', 'src/modules/account/index.ts']
    )
  })

  it('R2 — contract is pure but may use valibot', () => {
    proveRule(
      {
        'src/contract/rogue.ts': "import { z } from 'zod'\nexport const rogue = z\n",
        'src/contract/clean.ts': "import { string } from 'valibot'\nexport const clean = string\n",
      },
      'src/contract/rogue.ts',
      'R2 purity',
      ['src/contract/clean.ts']
    )
  })

  it('R3 — SQL lives in platform/db and core repositories only', () => {
    proveRule(
      {
        'src/modules/public/rogue.ts':
          "import postgres from 'postgres'\nconst rows = sql`select 1`\nexport const rogue = [postgres, rows]\n",
        'src/platform/db/index.ts':
          "import postgres from 'postgres'\nexport const db = postgres()\nexport const query = sql`select 1`\n",
      },
      'src/modules/public/rogue.ts',
      'R3 SQL',
      ['src/platform/db/index.ts']
    )
  })

  it('R4 — the S3 SDK lives in platform/storage only', () => {
    proveRule(
      {
        'src/domain/rogue.ts':
          "import { S3Client } from '@aws-sdk/client-s3'\nexport const rogue = S3Client\n",
        'src/platform/storage/index.ts':
          "import { S3Client } from '@aws-sdk/client-s3'\nexport const client = S3Client\n",
      },
      'src/domain/rogue.ts',
      'R4 S3 SDK',
      ['src/platform/storage/index.ts']
    )
  })

  it('R5 — object deletion stays in worker and retention', () => {
    proveRule(
      {
        'src/modules/public/rogue.ts':
          "import { purge } from '../../platform/storage/retention.js'\nexport const rogue = purge\n",
        'src/platform/storage/retention.ts':
          "import { DeleteObjectCommand } from '@aws-sdk/client-s3'\nexport const purge = new DeleteObjectCommand({})\n",
        'src/entrypoints/worker/main.ts':
          "import { purge } from '../../platform/storage/retention.js'\nexport const worker = purge\n",
      },
      'src/modules/public/rogue.ts',
      'R5 object deletion',
      ['src/platform/storage/retention.ts', 'src/entrypoints/worker/main.ts']
    )
  })

  it('R6 — hono lives in platform/http, modules and entrypoints only', () => {
    proveRule(
      {
        'src/domain/rogue.ts':
          "import { Hono } from 'hono'\nimport { openapi } from 'hono-openapi'\nexport const rogue = [Hono, openapi]\n",
        'src/platform/http/index.ts':
          "import { Hono } from 'hono'\nimport { openapi } from 'hono-openapi'\nexport const app = [Hono, openapi]\n",
      },
      'src/domain/rogue.ts',
      'R6 hono',
      ['src/platform/http/index.ts']
    )
  })

  it('R7 — the environment is read in platform/config only', () => {
    proveRule(
      {
        'src/domain/rogue.ts':
          "const port = process.env.PORT\nconst bun = Bun['env']\nexport const rogue = [port, bun]\n",
        'src/platform/config/index.ts': 'export const env = process.env\n',
      },
      'src/domain/rogue.ts',
      'R7 environment',
      ['src/platform/config/index.ts']
    )
  })

  it('R8 — no random identifiers anywhere', () => {
    proveRule(
      {
        'src/domain/rogue.ts': 'const id = crypto.random' + 'UUID()\nexport const rogue = id\n',
        'src/domain/clean.ts': 'export const id = 1\n',
      },
      'src/domain/rogue.ts',
      'R8 no identifiers in Wave A',
      ['src/domain/clean.ts']
    )
  })

  it('R9 — server never imports the legacy tree', () => {
    proveRule(
      {
        'src/platform/db/rogue.ts': "import '../../../backend/src/apps/api.js'\n",
        'src/platform/db/clean.ts': "import { db } from './index.js'\nexport const clean = db\n",
        'src/platform/db/index.ts': 'export const db = 1\n',
      },
      'src/platform/db/rogue.ts',
      'R9 legacy',
      ['src/platform/db/clean.ts', 'src/platform/db/index.ts']
    )
  })

  it('R10 — legacy bindings are named nowhere', () => {
    proveRule(
      {
        'src/domain/rogue.ts':
          'const x = D' +
          '1\nconst binding = "ru' +
          'maq-receipts"\nexport const rogue = [x, binding]\n',
        'src/domain/clean.ts': 'export const d1 = 1\n',
      },
      'src/domain/rogue.ts',
      'R10 legacy bindings',
      ['src/domain/clean.ts']
    )
  })

  it('R11 — a feature is reached through its index.ts only', () => {
    proveRule(
      {
        'src/core/a/service.ts':
          "import { log } from '../../platform/log'\nexport const service = 1\n",
        'src/core/a/index.ts': "export * from './service.js'\n",
        'src/modules/public/index.ts':
          "import { service } from '../../core/a/index.js'\nexport const publicRoutes = service\n",
        'src/modules/public/rogue.ts':
          "import { service } from '../../core/a/service.js'\nexport const rogue = service\n",
        'src/platform/log.ts': 'export const log = 1\n',
      },
      'src/modules/public/rogue.ts',
      'R11 feature surface',
      [
        'src/core/a/service.ts',
        'src/core/a/index.ts',
        'src/modules/public/index.ts',
        'src/platform/log.ts',
      ]
    )
  })

  it('R12 — source files form no import cycle', () => {
    proveRule(
      {
        'src/core/a/index.ts': "import { b } from '../b/index.js'\nexport const a = 1\n",
        'src/core/b/index.ts': "import { c } from '../c/index.js'\nexport const b = 1\n",
        'src/core/c/index.ts': "import { a } from '../a/index.js'\nexport const c = 1\n",
        'src/core/d/x.ts': "import type { y } from './y.js'\nexport const x = y\n",
        'src/core/d/y.ts': 'export const y = 1\n',
      },
      'src/core/a/index.ts',
      'R12 no import cycle',
      ['src/core/d/x.ts', 'src/core/d/y.ts']
    )
  })

  it('R13 fires on a rogue namer and stays silent in its three homes', () => {
    const rogue = 'src/modules/rogue/rogue.ts'
    const files = [rogue, ...EXEMPT_TABLE_HOMES]
    const token = 'private.sess' + 'ions'
    const read = (file: string) =>
      file === rogue
        ? 'export const q = 1 /* ' + token + ' */'
        : 'export const q = 2 /* ' + token + ' */'
    const violations = findArchitectureViolations(files, read)
    expect(violations).toContain(
      `${rogue} names an exempt table outside core/accounts/repository.ts (R13 exempt tables)`
    )
    for (const home of EXEMPT_TABLE_HOMES) {
      expect(violations).not.toContain(
        `${home} names an exempt table outside core/accounts/repository.ts (R13 exempt tables)`
      )
    }
  })

  it('R14 — the OIDC client lives in platform/auth only', () => {
    proveRule(
      {
        'src/modules/rogue.ts':
          "import * as oidc from 'openid-client'\nexport const rogue = oidc\n",
        'src/platform/auth/oidc.ts':
          "import * as oidc from 'openid-client'\nexport const adapter = oidc\n",
      },
      'src/modules/rogue.ts',
      'R14 OIDC client',
      ['src/platform/auth/oidc.ts']
    )
  })

  it('R15 — the current-offer pointer is named in its one SQL home only', () => {
    const rogue = 'src/core/offers/rogue.ts'
    const files = [rogue, ...POINTER_HOMES]
    const token = 'published_' + 'current'
    const read = (file: string) =>
      file === rogue
        ? 'export const q = 1 /* ' + token + ' */'
        : 'export const q = 2 /* ' + token + ' */'
    const violations = findArchitectureViolations(files, read)
    expect(violations).toContain(
      `${rogue} names the current-offer pointer outside core/publication/repository.ts (R15 current-offer primitive)`
    )
    for (const home of POINTER_HOMES) {
      expect(violations).not.toContain(
        `${home} names the current-offer pointer outside core/publication/repository.ts (R15 current-offer primitive)`
      )
    }
  })

  it('R16 — GenAI SDK and API key never appear in server/src/ or server/package.json', () => {
    const pkgText = readFileSync(join(SERVER_ROOT, 'package.json'), 'utf8')
    const pkg = JSON.parse(pkgText) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
      peerDependencies?: Record<string, string>
      optionalDependencies?: Record<string, string>
    }
    for (const section of [
      pkg.dependencies,
      pkg.devDependencies,
      pkg.peerDependencies,
      pkg.optionalDependencies,
    ]) {
      expect(section?.[GENAI_PKG_TOKEN]).toBeUndefined()
    }
    expect(pkgText).not.toContain(GENAI_PKG_TOKEN)
    expect(pkgText).not.toContain(GENAI_ENV_TOKEN)

    proveRule(
      {
        'src/domain/rogue_pkg.ts': `import { GoogleGenAI } from '${GENAI_PKG_TOKEN}'\nexport const g = GoogleGenAI\n`,
        'src/domain/clean.ts': 'export const clean = 1\n',
      },
      'src/domain/rogue_pkg.ts',
      'R16 GenAI isolation',
      ['src/domain/clean.ts']
    )
    proveRule(
      {
        'src/platform/config/rogue_env.ts': `export const key = '${GENAI_ENV_TOKEN}'\n`,
        'src/platform/config/clean.ts': 'export const ok = 1\n',
      },
      'src/platform/config/rogue_env.ts',
      'R16 GenAI isolation',
      ['src/platform/config/clean.ts']
    )
  })
})
