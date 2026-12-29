import { createHash, randomBytes } from 'node:crypto'
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'

const DEFAULT_BASE_URL = 'https://rumaq.ahaqqu.com'
const DEFAULT_EVIDENCE_BASE_URL = 'https://media.rumaq.ahaqqu.com'
const MAX_EVIDENCE_BYTES = 20 * 1024 * 1024 // 20 MiB
const MAX_PRODUCT_IMAGE_BYTES = 5 * 1024 * 1024 // 5 MiB
const IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}
const REQUEST_TIMEOUT_MS = 30_000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const STORE_CODE_RE = /^[a-z0-9][a-z0-9-]{1,63}$/
const POSITIVE_INT_RE = /^[1-9]\d{0,5}$/
const SHA256_PATH_RE = /\/public\/([0-9a-f]{64})$/
const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

const BOOLEAN_FLAGS = new Set(['dry-run', 'force', 'stdin', 'help'])

type ParsedArgs = {
  positionals: string[]
  flags: Map<string, string>
  bools: Set<string>
}

type MutationDef = {
  method: 'POST' | 'PATCH' | 'DELETE'
  takesId: boolean
  idLabel?: string
  buildPath: (id?: string) => string
}

const MUTATIONS: Record<string, MutationDef> = {
  'decide-extraction': {
    method: 'POST',
    takesId: true,
    idLabel: 'taskId',
    buildPath: (id) => `/api/admin/review/tasks/${encodeURIComponent(id!)}/extraction-decision`,
  },
  'reopen-task': {
    method: 'POST',
    takesId: true,
    idLabel: 'taskId',
    buildPath: (id) => `/api/admin/review/tasks/${encodeURIComponent(id!)}/reopen`,
  },
  'decide-identity': {
    method: 'POST',
    takesId: true,
    idLabel: 'taskId',
    buildPath: (id) => `/api/admin/review/tasks/${encodeURIComponent(id!)}/identity-decision`,
  },
  'decide-category': {
    method: 'POST',
    takesId: true,
    idLabel: 'taskId',
    buildPath: (id) => `/api/admin/review/tasks/${encodeURIComponent(id!)}/category-decision`,
  },
  'update-product': {
    method: 'PATCH',
    takesId: true,
    idLabel: 'productId',
    buildPath: (id) => `/api/admin/products/${encodeURIComponent(id!)}`,
  },
  'merge-product': {
    method: 'POST',
    takesId: true,
    idLabel: 'sourceProductId',
    buildPath: (id) => `/api/admin/products/${encodeURIComponent(id!)}/merge`,
  },
  'bulk-accept': {
    method: 'POST',
    takesId: true,
    idLabel: 'revisionId',
    buildPath: (id) => `/api/admin/review/revisions/${encodeURIComponent(id!)}/bulk-accept`,
  },
  'batch-approve': {
    method: 'POST',
    takesId: true,
    idLabel: 'revisionId',
    buildPath: (id) => `/api/admin/review/revisions/${encodeURIComponent(id!)}/batch-approve`,
  },
  'auto-publish': {
    method: 'POST',
    takesId: true,
    idLabel: 'revisionId',
    buildPath: (id) => `/api/admin/review/revisions/${encodeURIComponent(id!)}/auto-publish`,
  },
  'complete-revision': {
    method: 'POST',
    takesId: true,
    idLabel: 'revisionId',
    buildPath: (id) => `/api/admin/campaigns/revisions/${encodeURIComponent(id!)}/complete`,
  },
  'create-batch': {
    method: 'POST',
    takesId: false,
    buildPath: () => '/api/admin/publication-batches',
  },
  'approve-batch': {
    method: 'POST',
    takesId: true,
    idLabel: 'batchId',
    buildPath: (id) => `/api/admin/publication-batches/${encodeURIComponent(id!)}/approve`,
  },
  'commit-batch': {
    method: 'POST',
    takesId: true,
    idLabel: 'batchId',
    buildPath: (id) => `/api/admin/publication-batches/${encodeURIComponent(id!)}/commit`,
  },
  'rescue-publish': {
    method: 'POST',
    takesId: true,
    idLabel: 'sourceTileId',
    buildPath: (id) => `/api/admin/tiles/${encodeURIComponent(id!)}/rescue-publish`,
  },
  'rescue-split-publish': {
    method: 'POST',
    takesId: true,
    idLabel: 'sourceTileId',
    buildPath: (id) => `/api/admin/tiles/${encodeURIComponent(id!)}/rescue-split-publish`,
  },
  'update-offer': {
    method: 'PATCH',
    takesId: true,
    idLabel: 'offerId',
    buildPath: (id) => `/api/admin/offers/${encodeURIComponent(id!)}`,
  },
  'hide-offer': {
    method: 'POST',
    takesId: true,
    idLabel: 'offerId',
    buildPath: (id) => `/api/admin/offers/${encodeURIComponent(id!)}/hide`,
  },
  'restore-offer': {
    method: 'POST',
    takesId: true,
    idLabel: 'offerId',
    buildPath: (id) => `/api/admin/offers/${encodeURIComponent(id!)}/restore`,
  },
  'flag-non-promo': {
    method: 'POST',
    takesId: false,
    buildPath: () => '/api/admin/non-promo-flags',
  },
  'resolve-non-promo': {
    method: 'POST',
    takesId: true,
    idLabel: 'flagId',
    buildPath: (id) => `/api/admin/non-promo-flags/${encodeURIComponent(id!)}/resolve`,
  },
  'resolve-report': {
    method: 'POST',
    takesId: true,
    idLabel: 'reportId',
    buildPath: (id) => `/api/admin/reports/${encodeURIComponent(id!)}/resolve`,
  },
  'set-visibility': {
    method: 'POST',
    takesId: true,
    idLabel: 'storeSourceId',
    buildPath: (id) => `/api/admin/sources/${encodeURIComponent(id!)}/visibility`,
  },
}

function sha256Hex(input: string | Uint8Array): string {
  return createHash('sha256').update(input).digest('hex')
}

function redactSecret(text: string, secret: string | undefined): string {
  if (!secret || secret.length === 0) return text
  return text.replaceAll(secret, '[REDACTED]')
}

function defaultEnvFilePath(): string {
  return (
    process.env.RUMAQ_ADMIN_AGENT_ENV_FILE?.trim() ||
    join(homedir(), '.config', 'rumaq', 'admin-agent.env')
  )
}

export function parseEnvFile(content: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    const line = trimmed.startsWith('export ') ? trimmed.slice('export '.length).trim() : trimmed
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    if (!ENV_KEY_RE.test(key)) continue
    let value = line.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1)
    }
    result[key] = value
  }
  return result
}

function loadEnvFile(path: string): Record<string, string> {
  if (!existsSync(path)) return {}
  return parseEnvFile(readFileSync(path, 'utf8'))
}

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = []
  const flags = new Map<string, string>()
  const bools = new Set<string>()
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1))
      break
    }
    if (arg === '-h') {
      bools.add('help')
      continue
    }
    if (arg.startsWith('--')) {
      const rest = arg.slice(2)
      const eq = rest.indexOf('=')
      if (eq !== -1) {
        flags.set(rest.slice(0, eq), rest.slice(eq + 1))
        continue
      }
      if (BOOLEAN_FLAGS.has(rest)) {
        bools.add(rest)
        continue
      }
      const next = argv[i + 1]
      if (next === undefined) {
        throw new Error(`Missing value for flag --${rest}`)
      }
      flags.set(rest, next)
      i += 1
      continue
    }
    positionals.push(arg)
  }
  return { positionals, flags, bools }
}

export function validateServiceUrl(raw: string, label: string): URL {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new Error(`Invalid ${label}: must be a valid URL`)
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error(`Invalid ${label}: credentials are not allowed`)
  }
  if (url.search !== '' || url.hash !== '') {
    throw new Error(`Invalid ${label}: query strings and fragments are not allowed`)
  }
  if (url.protocol === 'https:') {
    return url
  }
  if (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname)) {
    return url
  }
  throw new Error(`Invalid ${label}: must use https:// (http:// is allowed only for loopback)`)
}

function normalizeBaseUrl(raw: string, label: string): string {
  const url = validateServiceUrl(raw, label)
  const pathname = url.pathname.replace(/\/+$/, '')
  return `${url.origin}${pathname}`
}

function assertUuid(value: string | undefined, label: string): string {
  if (!value || !UUID_RE.test(value)) {
    throw new Error(`Invalid or missing ${label}: expected UUID`)
  }
  return value
}

function assertPositiveInt(value: string | undefined, label: string): string {
  if (!value || !POSITIVE_INT_RE.test(value)) {
    throw new Error(`Invalid or missing ${label}: expected positive integer`)
  }
  return value
}

function assertStoreCode(value: string, label: string): string {
  const trimmed = value.trim()
  if (!STORE_CODE_RE.test(trimmed)) {
    throw new Error(`Invalid ${label}: expected lowercase store code matching ${STORE_CODE_RE}`)
  }
  return trimmed
}

function buildQuery(params: Array<[string, string | undefined]>): string {
  const sp = new URLSearchParams()
  for (const [key, value] of params) {
    if (value !== undefined && value !== '') {
      sp.set(key, value)
    }
  }
  const qs = sp.toString()
  return qs === '' ? '' : `?${qs}`
}

function printJson(value: unknown, secret?: string): void {
  process.stdout.write(`${redactSecret(JSON.stringify(value, null, 2), secret)}\n`)
}

function readMutationPayload(args: ParsedArgs): unknown {
  const hasJson = args.flags.has('json')
  const hasFile = args.flags.has('file')
  const hasStdin = args.bools.has('stdin')
  const sources = Number(hasJson) + Number(hasFile) + Number(hasStdin)
  if (sources > 1) {
    throw new Error('Specify only one payload source: --json, --file, or --stdin')
  }
  if (sources === 0) {
    throw new Error('Mutation payload required via --json=<str>, --file=<path>, or --stdin')
  }
  let raw: string
  if (hasJson) {
    raw = args.flags.get('json')!
  } else if (hasFile) {
    raw = readFileSync(args.flags.get('file')!, 'utf8')
  } else {
    raw = readFileSync(0, 'utf8')
  }
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error('Invalid JSON payload')
  }
}

async function parseApiResponse(
  response: Response,
  method: string,
  path: string,
  token: string
): Promise<unknown> {
  const text = await response.text()
  const safeText = redactSecret(text, token)
  let parsed: unknown = null
  if (safeText !== '') {
    try {
      parsed = JSON.parse(safeText)
    } catch {
      parsed = safeText
    }
  }
  if (response.status >= 400) {
    const detail = typeof parsed === 'string' ? parsed : JSON.stringify(parsed, null, 2)
    throw new Error(`HTTP ${response.status} on ${method} ${path}: ${detail}`)
  }
  return parsed
}

async function apiRequest(
  baseUrl: string,
  token: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown
): Promise<unknown> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    accept: 'application/json',
  }
  const init: RequestInit = {
    method,
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json'
    init.body = JSON.stringify(body)
  }
  const response = await fetch(`${baseUrl}${path}`, init)
  return await parseApiResponse(response, method, path, token)
}

async function apiMultipartRequest(
  baseUrl: string,
  token: string,
  path: string,
  formData: FormData
): Promise<unknown> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/json',
    },
    body: formData,
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  return await parseApiResponse(response, 'POST', path, token)
}

function optionalTrimmedFlag(args: ParsedArgs, name: string): string | undefined {
  const raw = args.flags.get(name)
  const trimmed = raw?.trim()
  return trimmed ? trimmed : undefined
}

function imageMimeTypeForPath(filePath: string): string {
  const mimeType = IMAGE_MIME_BY_EXTENSION[extname(filePath).toLowerCase()]
  if (!mimeType) {
    throw new Error('Unsupported image file extension: expected .jpg, .jpeg, .png, or .webp')
  }
  return mimeType
}

function writeAtomicFile(outPath: string, data: Uint8Array): void {
  const resolved = resolve(outPath)
  const dir = dirname(resolved)
  mkdirSync(dir, { recursive: true })
  const tmpPath = `${resolved}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`
  const fd = openSync(tmpPath, 'wx', 0o600)
  try {
    let offset = 0
    while (offset < data.byteLength) {
      offset += writeSync(fd, data, offset, data.byteLength - offset)
    }
    closeSync(fd)
    chmodSync(tmpPath, 0o600)
    renameSync(tmpPath, resolved)
  } catch (err) {
    try {
      closeSync(fd)
    } catch {
      // ignore if already closed
    }
    if (existsSync(tmpPath)) {
      try {
        unlinkSync(tmpPath)
      } catch {
        // ignore cleanup error
      }
    }
    throw err
  }
}

export async function downloadEvidence(
  rawUrl: string,
  outPath: string,
  allowedBaseRaw: string
): Promise<{ url: string; outPath: string; bytes: number; sha256: string }> {
  const allowedBase = validateServiceUrl(allowedBaseRaw, 'RUMAQ_PUBLIC_EVIDENCE_BASE_URL')
  const basePath = allowedBase.pathname.replace(/\/+$/, '')

  let target: URL
  try {
    target = new URL(rawUrl.trim())
  } catch {
    throw new Error('Invalid evidence URL')
  }
  if (target.username !== '' || target.password !== '') {
    throw new Error('Evidence URL must not contain credentials')
  }
  if (target.search !== '' || target.hash !== '') {
    throw new Error('Evidence URL must not contain query strings or fragments')
  }
  if (target.origin !== allowedBase.origin || target.protocol !== allowedBase.protocol) {
    throw new Error(`Evidence URL origin must match ${allowedBase.origin}`)
  }
  const expectedPrefix = `${basePath}/public/`
  if (!target.pathname.startsWith(expectedPrefix)) {
    throw new Error(`Evidence URL path must start with ${expectedPrefix}<64-hex>`)
  }
  const match = target.pathname.match(SHA256_PATH_RE)
  if (!match || target.pathname !== `${expectedPrefix}${match[1]}`) {
    throw new Error('Evidence URL path must match /public/<64-hex>')
  }

  // Never send Authorization or Cookie headers to the evidence CDN.
  const expectedSha256 = match[1]!.toLowerCase()
  const response = await fetch(target.href, {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`Evidence download rejected redirect (HTTP ${response.status})`)
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`Evidence download failed with HTTP ${response.status}`)
  }

  const contentLengthHeader = response.headers.get('content-length')
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader)
    if (Number.isFinite(declared) && declared > MAX_EVIDENCE_BYTES) {
      await response.body?.cancel().catch(() => {})
      throw new Error(`Evidence file exceeds maximum size of ${MAX_EVIDENCE_BYTES} bytes`)
    }
  }

  const chunks: Uint8Array[] = []
  let total = 0
  if (response.body !== null) {
    const reader = response.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          total += value.byteLength
          if (total > MAX_EVIDENCE_BYTES) {
            await reader.cancel()
            throw new Error(`Evidence file exceeds maximum size of ${MAX_EVIDENCE_BYTES} bytes`)
          }
          chunks.push(value)
        }
      }
    } finally {
      reader.releaseLock()
    }
  }

  const combined = new Uint8Array(total)
  let pos = 0
  for (const chunk of chunks) {
    combined.set(chunk, pos)
    pos += chunk.byteLength
  }
  const actualSha256 = sha256Hex(combined)
  if (actualSha256 !== expectedSha256) {
    throw new Error(
      `Evidence SHA-256 mismatch: expected ${expectedSha256}, received ${actualSha256}`
    )
  }
  writeAtomicFile(outPath, combined)
  return {
    url: target.href,
    outPath: resolve(outPath),
    bytes: total,
    sha256: actualSha256,
  }
}

function printUsage(): void {
  process.stdout.write(`Usage: ./scripts/admin-review.sh <command> [args] [flags]

Setup:
  init-token [--force] [--base-url=${DEFAULT_BASE_URL}]

Read commands:
  status
  pipeline-health [--store=<code>]
  queues [--queue=<q>] [--state=<s>] [--revision=<id>] [--limit=<n>]
  task <taskId>
  compact-queue <revisionId> [--limit=<n>]
  pages <revisionId>
  page-tiles <revisionId> <pageNo>
  held-tiles <revisionId> [--reason=<r>] [--q=<search>] [--page=<n>] [--limit=<n>] [--offset=<n>]
  report <revisionId>
  sources
  categories
  products [--q=<search>] [--category-slug=<slug>] [--include-merged=<true|false>] [--page=<n>] [--limit=<n>]
  product <productId>
  live-offers [--status=<s>] [--q=<search>] [--store-source-id=<id>] [--has-open-reports=<true|false>] [--page=<n>] [--limit=<n>]
  reports [--status=<s>] [--offer-id=<id>] [--page=<n>] [--limit=<n>]
  non-promo-flags [--status=<s>] [--store-code=<code>] [--limit=<n>]
  download-evidence <url> <outPath>

Mutation commands (all accept --dry-run and --json=<str> | --file=<path> | --stdin):
  decide-extraction <taskId>
  reopen-task <taskId>
  decide-identity <taskId>
  decide-category <taskId>
  update-product <productId>
  merge-product <sourceProductId>
  bulk-accept <revisionId>
  batch-approve <revisionId>
  auto-publish <revisionId>
  complete-revision <revisionId>
  create-batch
  approve-batch <batchId>
  commit-batch <batchId>
  rescue-publish <sourceTileId>
  rescue-split-publish <sourceTileId>
  update-offer <offerId>
  hide-offer <offerId>
  restore-offer <offerId>
  flag-non-promo
  resolve-non-promo <flagId>
  resolve-report <reportId>
  set-visibility <storeSourceId>
  upload-product-image <productId> <filePath> --image-kind=<exact_packshot|illustrative_placeholder> --expected-version=<n> [--source-url=<url>] [--attribution=<text>] [--source-brand=<text>] [--dry-run]
  clear-product-image <productId> --expected-version=<n> [--dry-run]
`)
}

export async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv)
  const cmd = args.positionals[0]
  if (!cmd || cmd === 'help' || args.bools.has('help')) {
    printUsage()
    return
  }

  const envFilePath = defaultEnvFilePath()

  if (cmd === 'init-token') {
    const force = args.bools.has('force')
    const baseUrl = normalizeBaseUrl(
      args.flags.get('base-url') ?? process.env.RUMAQ_ADMIN_BASE_URL ?? DEFAULT_BASE_URL,
      '--base-url'
    )
    const rawToken = randomBytes(32).toString('hex')
    const tokenHash = sha256Hex(rawToken)
    const parentDir = dirname(envFilePath)
    const parentExisted = existsSync(parentDir)
    mkdirSync(parentDir, { recursive: true, mode: 0o700 })
    if (!parentExisted) {
      chmodSync(parentDir, 0o700)
    }
    const content = `RUMAQ_ADMIN_AGENT_TOKEN=${rawToken}\nRUMAQ_ADMIN_BASE_URL=${baseUrl}\n`
    if (force) {
      writeAtomicFile(envFilePath, new TextEncoder().encode(content))
    } else {
      try {
        writeFileSync(envFilePath, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
          throw new Error(`Env file already exists: ${envFilePath} (pass --force to overwrite)`)
        }
        throw error
      }
      chmodSync(envFilePath, 0o600)
    }
    process.stdout.write(`RUMAQ_ADMIN_AGENT_TOKEN_HASH=${tokenHash}\n`)
    process.stdout.write(`Env file: ${envFilePath}\n`)
    return
  }

  const fileEnv = loadEnvFile(envFilePath)
  const token = process.env.RUMAQ_ADMIN_AGENT_TOKEN || fileEnv.RUMAQ_ADMIN_AGENT_TOKEN || ''
  if (token === '') {
    throw new Error(
      'Missing RUMAQ_ADMIN_AGENT_TOKEN. Run ./scripts/admin-review.sh init-token and complete action AT1 in docs/MANUAL_ACTIONS.md.'
    )
  }

  const baseUrlRaw =
    args.flags.get('base-url') ??
    process.env.RUMAQ_ADMIN_BASE_URL ??
    fileEnv.RUMAQ_ADMIN_BASE_URL ??
    DEFAULT_BASE_URL
  const baseUrl = normalizeBaseUrl(baseUrlRaw, 'RUMAQ_ADMIN_BASE_URL')

  try {
    if (cmd === 'download-evidence') {
      const url = args.positionals[1]
      const outPath = args.positionals[2]
      if (!url || !outPath) {
        throw new Error('Usage: download-evidence <url> <outPath>')
      }
      const evidenceBase =
        process.env.RUMAQ_PUBLIC_EVIDENCE_BASE_URL ??
        fileEnv.RUMAQ_PUBLIC_EVIDENCE_BASE_URL ??
        DEFAULT_EVIDENCE_BASE_URL
      const result = await downloadEvidence(url, outPath, evidenceBase)
      printJson(result, token)
      return
    }

    if (cmd === 'status') {
      const [queuesData, sourcesData, flagsData, reportsData] = (await Promise.all([
        apiRequest(baseUrl, token, 'GET', '/api/admin/review/queues?limit=1'),
        apiRequest(baseUrl, token, 'GET', '/api/admin/sources'),
        apiRequest(baseUrl, token, 'GET', '/api/admin/non-promo-flags?status=open&limit=200'),
        apiRequest(baseUrl, token, 'GET', '/api/admin/reports?status=open&limit=100'),
      ])) as [
        {
          counts: Record<string, number>
          revisions: Array<{
            id: string
            title: string
            storeName: string | null
            coverageState: string
            openTaskCount: number
            pageCount: number
          }>
        },
        {
          sources: Array<{
            id: string
            storeCode: string
            name: string
            runMode: string
            publicVisibility: string
            certificationState: string
            runnable: boolean
            version: number
          }>
        },
        { openCount: number; items: Array<unknown> },
        { total?: number; items?: Array<unknown> },
      ]

      const activeRevisions = (queuesData.revisions ?? []).filter(
        (rev) => rev.coverageState !== 'complete'
      )
      const revisionHeldCounts = await Promise.all(
        activeRevisions.map(async (rev) => {
          const held = (await apiRequest(
            baseUrl,
            token,
            'GET',
            `/api/admin/revisions/${encodeURIComponent(rev.id)}/held-tiles?limit=1`
          )) as { total: number; reasonCounts: Record<string, number> }
          return {
            revisionId: rev.id,
            title: rev.title,
            storeName: rev.storeName,
            coverageState: rev.coverageState,
            openTaskCount: rev.openTaskCount,
            pageCount: rev.pageCount,
            heldTotal: held.total,
            heldReasonCounts: held.reasonCounts,
          }
        })
      )

      printJson(
        {
          queues: queuesData.counts,
          sources: (sourcesData.sources ?? []).map((s) => ({
            id: s.id,
            storeCode: s.storeCode,
            name: s.name,
            runMode: s.runMode,
            publicVisibility: s.publicVisibility,
            certificationState: s.certificationState,
            runnable: s.runnable,
            version: s.version,
          })),
          nonPromoFlags: {
            openCount: flagsData.openCount ?? 0,
          },
          reports: {
            openCount: reportsData.total ?? reportsData.items?.length ?? 0,
          },
          pendingRevisions: revisionHeldCounts,
        },
        token
      )
      return
    }

    if (cmd === 'queues') {
      const qs = buildQuery([
        ['queue', args.flags.get('queue')],
        ['state', args.flags.get('state')],
        ['revisionId', args.flags.get('revision')],
        ['limit', args.flags.get('limit')],
      ])
      printJson(await apiRequest(baseUrl, token, 'GET', `/api/admin/review/queues${qs}`), token)
      return
    }

    if (cmd === 'task') {
      const taskId = assertUuid(args.positionals[1], 'taskId')
      printJson(
        await apiRequest(
          baseUrl,
          token,
          'GET',
          `/api/admin/review/tasks/${encodeURIComponent(taskId)}`
        ),
        token
      )
      return
    }

    if (cmd === 'compact-queue') {
      const revisionId = assertUuid(args.positionals[1], 'revisionId')
      const qs = buildQuery([['limit', args.flags.get('limit')]])
      printJson(
        await apiRequest(
          baseUrl,
          token,
          'GET',
          `/api/admin/review/revisions/${encodeURIComponent(revisionId)}/compact-queue${qs}`
        ),
        token
      )
      return
    }

    if (cmd === 'pages') {
      const revisionId = assertUuid(args.positionals[1], 'revisionId')
      printJson(
        await apiRequest(
          baseUrl,
          token,
          'GET',
          `/api/admin/revisions/${encodeURIComponent(revisionId)}/pages`
        ),
        token
      )
      return
    }

    if (cmd === 'page-tiles') {
      const revisionId = assertUuid(args.positionals[1], 'revisionId')
      const pageNo = assertPositiveInt(args.positionals[2], 'pageNo')
      printJson(
        await apiRequest(
          baseUrl,
          token,
          'GET',
          `/api/admin/revisions/${encodeURIComponent(revisionId)}/pages/${encodeURIComponent(pageNo)}/tiles`
        ),
        token
      )
      return
    }

    if (cmd === 'held-tiles') {
      const revisionId = assertUuid(args.positionals[1], 'revisionId')
      const qs = buildQuery([
        ['reason', args.flags.get('reason')],
        ['q', args.flags.get('q')],
        ['pageNo', args.flags.get('page-no') ?? args.flags.get('page')],
        ['limit', args.flags.get('limit')],
        ['offset', args.flags.get('offset')],
      ])
      printJson(
        await apiRequest(
          baseUrl,
          token,
          'GET',
          `/api/admin/revisions/${encodeURIComponent(revisionId)}/held-tiles${qs}`
        ),
        token
      )
      return
    }

    if (cmd === 'report') {
      const revisionId = assertUuid(args.positionals[1], 'revisionId')
      printJson(
        await apiRequest(
          baseUrl,
          token,
          'GET',
          `/api/admin/campaigns/revisions/${encodeURIComponent(revisionId)}/report`
        ),
        token
      )
      return
    }

    if (cmd === 'sources') {
      printJson(await apiRequest(baseUrl, token, 'GET', '/api/admin/sources'), token)
      return
    }

    if (cmd === 'categories') {
      printJson(await apiRequest(baseUrl, token, 'GET', '/api/admin/categories'), token)
      return
    }

    if (cmd === 'products') {
      const qs = buildQuery([
        ['q', args.flags.get('q')],
        ['categorySlug', args.flags.get('category-slug')],
        ['includeMerged', args.flags.get('include-merged')],
        ['page', args.flags.get('page')],
        ['limit', args.flags.get('limit')],
      ])
      printJson(await apiRequest(baseUrl, token, 'GET', `/api/admin/products${qs}`), token)
      return
    }

    if (cmd === 'product') {
      const productId = assertUuid(args.positionals[1], 'productId')
      printJson(
        await apiRequest(
          baseUrl,
          token,
          'GET',
          `/api/admin/products/${encodeURIComponent(productId)}`
        ),
        token
      )
      return
    }

    if (cmd === 'live-offers') {
      const qs = buildQuery([
        ['status', args.flags.get('status')],
        ['q', args.flags.get('q')],
        ['storeSourceId', args.flags.get('store-source-id')],
        ['hasOpenReports', args.flags.get('has-open-reports')],
        ['page', args.flags.get('page')],
        ['limit', args.flags.get('limit')],
      ])
      printJson(await apiRequest(baseUrl, token, 'GET', `/api/admin/offers/live${qs}`), token)
      return
    }

    if (cmd === 'reports') {
      const qs = buildQuery([
        ['status', args.flags.get('status')],
        ['offerId', args.flags.get('offer-id')],
        ['page', args.flags.get('page')],
        ['limit', args.flags.get('limit')],
      ])
      printJson(await apiRequest(baseUrl, token, 'GET', `/api/admin/reports${qs}`), token)
      return
    }

    if (cmd === 'non-promo-flags') {
      const qs = buildQuery([
        ['status', args.flags.get('status')],
        ['storeCode', args.flags.get('store-code')],
        ['limit', args.flags.get('limit')],
      ])
      printJson(await apiRequest(baseUrl, token, 'GET', `/api/admin/non-promo-flags${qs}`), token)
      return
    }

    if (cmd === 'pipeline-health') {
      const rawStore = args.flags.get('store')
      const storeCode = rawStore !== undefined ? assertStoreCode(rawStore, '--store') : undefined
      const qs = buildQuery([['storeCode', storeCode]])
      printJson(await apiRequest(baseUrl, token, 'GET', `/api/admin/pipeline-health${qs}`), token)
      return
    }

    if (cmd === 'upload-product-image') {
      const productId = assertUuid(args.positionals[1], 'productId')
      const rawFilePath = args.positionals[2]
      if (!rawFilePath) {
        throw new Error(
          'Usage: upload-product-image <productId> <filePath> --image-kind=<exact_packshot|illustrative_placeholder> --expected-version=<n> [--source-url=<url>] [--attribution=<text>] [--source-brand=<text>] [--dry-run]'
        )
      }
      const imageKind = args.flags.get('image-kind')
      if (imageKind !== 'exact_packshot' && imageKind !== 'illustrative_placeholder') {
        throw new Error('--image-kind must be exact_packshot or illustrative_placeholder')
      }
      const expectedVersion = assertPositiveInt(
        args.flags.get('expected-version'),
        '--expected-version'
      )
      const filePath = resolve(rawFilePath)
      if (!existsSync(filePath)) {
        throw new Error(`Image file not found: ${rawFilePath}`)
      }
      const bytes = new Uint8Array(readFileSync(filePath))
      if (bytes.byteLength === 0) {
        throw new Error('Image file must not be empty')
      }
      if (bytes.byteLength > MAX_PRODUCT_IMAGE_BYTES) {
        throw new Error('Image exceeds 5 MiB limit')
      }
      const mimeType = imageMimeTypeForPath(filePath)
      const sha256 = sha256Hex(bytes)
      const sourceUrl = optionalTrimmedFlag(args, 'source-url')
      const attribution = optionalTrimmedFlag(args, 'attribution')
      const sourceBrand = optionalTrimmedFlag(args, 'source-brand')
      const path = `/api/admin/products/${encodeURIComponent(productId)}/image`
      const dryRunBody = {
        imageKind,
        expectedVersion,
        ...(sourceUrl !== undefined ? { sourceUrl } : {}),
        ...(attribution !== undefined ? { attribution } : {}),
        ...(sourceBrand !== undefined ? { sourceBrand } : {}),
      }
      if (args.bools.has('dry-run')) {
        printJson(
          {
            dryRun: true,
            method: 'POST',
            path,
            body: dryRunBody,
            file: {
              path: filePath,
              bytes: bytes.byteLength,
              sha256Hex: sha256,
              mimeType,
            },
          },
          token
        )
        return
      }
      const formData = new FormData()
      formData.set('file', new Blob([bytes], { type: mimeType }), basename(filePath))
      formData.set('imageKind', imageKind)
      formData.set('expectedVersion', expectedVersion)
      if (sourceUrl !== undefined) formData.set('sourceUrl', sourceUrl)
      if (attribution !== undefined) formData.set('attribution', attribution)
      if (sourceBrand !== undefined) formData.set('sourceBrand', sourceBrand)
      printJson(await apiMultipartRequest(baseUrl, token, path, formData), token)
      return
    }

    if (cmd === 'clear-product-image') {
      const productId = assertUuid(args.positionals[1], 'productId')
      const expectedVersion = Number(
        assertPositiveInt(args.flags.get('expected-version'), '--expected-version')
      )
      const path = `/api/admin/products/${encodeURIComponent(productId)}/image`
      const body = { expectedVersion }
      if (args.bools.has('dry-run')) {
        printJson({ dryRun: true, method: 'DELETE', path, body }, token)
        return
      }
      printJson(await apiRequest(baseUrl, token, 'DELETE', path, body), token)
      return
    }

    const mutation = MUTATIONS[cmd]
    if (mutation) {
      const id = mutation.takesId
        ? assertUuid(args.positionals[1], mutation.idLabel ?? 'id')
        : undefined
      const path = mutation.buildPath(id)
      const body = readMutationPayload(args)
      if (args.bools.has('dry-run')) {
        printJson({ dryRun: true, method: mutation.method, path, body }, token)
        return
      }
      printJson(await apiRequest(baseUrl, token, mutation.method, path, body), token)
      return
    }

    throw new Error(`Unknown command: ${cmd}. Run with --help for usage.`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(redactSecret(message, token))
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`${message}\n`)
    process.exit(1)
  })
}
