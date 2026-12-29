import { Hono } from 'hono'
import type { Context, MiddlewareHandler } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { randomB64u } from '../crypto'
import type { Logger } from '../log'

// Bun's live HTTP server (the Bun.serve return type): serveHttp threads
// it into hono's env so a route can resolve the peer address for the
// session's created_ip (bun-types serve.d.ts requestIP).
export type BunServer = ReturnType<typeof Bun.serve>

// The bindings serveHttp puts in hono's env. `server` is the R5 binding
// (the session's created_ip resolves the peer through the live server);
// `peerIp` is R7's: the socket peer address the internal API's loopback
// check reads (plan-R7 Decided reading 14).
export type ServeBindings = { server?: BunServer; peerIp?: string | null }

const SESSION_HINT_PRIVATE_CONTEXT_KEY = 'sessionHintPrivate'

// Explicit opt-in marker for cookie-session responses that may receive the
// legacy session-hint Set-Cookie re-plant (#1048 B1, #1150). Public/static
// routes never set it, so a new public route defaults to no hint.
export function markSessionHintPrivate(c: Context): void {
  c.set(SESSION_HINT_PRIVATE_CONTEXT_KEY, true)
}

export function isSessionHintPrivate(c: Context): boolean {
  return c.get(SESSION_HINT_PRIVATE_CONTEXT_KEY) === true
}

// A3 (plan-R5): every authenticated response carries no-store — account
// data and session semantics must not sit in any cache. Mount it on each
// authenticated path (the account module does for me/logout); future
// session-bearing routes reuse it and opt into the legacy hint re-plant.
export function privateNoStore(): MiddlewareHandler {
  return async (c, next) => {
    await next()
    c.header('cache-control', 'no-store')
    markSessionHintPrivate(c)
  }
}

const SAFE_METHOD_RE = /^(GET|HEAD|OPTIONS)$/

export interface SameOriginOptions {
  // The deployment's public origin (env-provided per unit: web-api's
  // RUMAQ_PUBLIC_ORIGIN, e.g. https://rumaq.example). Behind the TLS
  // proxy the socket URL is http://127.0.0.1:<port> — never the browser's
  // origin — so the configured value is what an Origin header is compared
  // against there. Passed in origin form (scheme://host[:port]).
  publicOrigin?: string
  // Opt-in for non-cookie Bearer admin agent mutations on /api/admin/* (#1189).
  // Skips Origin/Sec-Fetch-Site strictly when no Cookie header is present so
  // browser CSRF protection is never weakened.
  allowBearerAdmin?: boolean
}

// The proxy's own claim of the public origin (W1): nginx terminates TLS
// and sets X-Forwarded-Proto/Host from its view of the request. Trusted
// because the server binds loopback (serveHttp: hostname 127.0.0.1 — the
// only peers are the co-located proxy and local processes) and because a
// browser cannot set these headers on a cross-site request, so they never
// weaken the property the Origin comparison carries. A comma means
// append-style multi-hop headers from somewhere else: ambiguous, refused.
function forwardedOrigin(proto: string | undefined, host: string | undefined): string | null {
  const p = proto?.trim().toLowerCase()
  const h = host?.trim().toLowerCase()
  if (p === undefined || h === undefined || p === '' || h === '') return null
  if (p !== 'http' && p !== 'https') return null
  if (p.includes(',') || h.includes(',')) return null
  return `${p}://${h}`
}

// R5's Origin rule (issue #786). Design §8 item 7 names hono/csrf, but
// hono 4.13.22's csrf only inspects form/multipart/text content types
// (dist/middleware/csrf/index.js:98-101) — a JSON mutation with a
// foreign Origin passes it, which fails R5's acceptance — so the rule
// is written here, against every mutation regardless of content type
// (plan-R5, decided reading 13). Same-origin evidence means either
// Sec-Fetch-Site: same-origin, or an Origin header equal to the
// request's own origin. A mutation with no origin evidence is
// rejected: fail closed.
//
// Behind a TLS proxy the request's own origin is the socket URL
// (http://127.0.0.1:<port>) while the browser sends the public origin —
// comparing against the socket URL alone 403s every mutation (W1). The
// accepted set is therefore: the configured public origin, the proxy's
// forwarded pair, and the socket origin (direct loopback calls keep
// working). Loopback-only binding is what makes the forwarded pair
// trustworthy; the H1 unit writes both headers itself.
//
// The internal API (R7) is skipped: /internal/ paths are bearer-token,
// loopback-only, and carry no ambient credential — CSRF does not apply
// (plan-R7 Decided reading 12). A pipeline client sends no Origin and no
// Sec-Fetch-Site and must not be 403'd for it; the internal module's own
// middlewares refuse instead (socket-peer loopback, timing-safe bearer).
export function sameOriginMutations(options: SameOriginOptions = {}): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.path.startsWith('/internal/')) return next()
    if (SAFE_METHOD_RE.test(c.req.method)) return next()
    if (
      options.allowBearerAdmin === true &&
      c.req.path.startsWith('/api/admin/') &&
      c.req.header('authorization')?.startsWith('Bearer ') === true &&
      c.req.header('cookie') === undefined
    ) {
      return next()
    }
    const origin = c.req.header('origin')
    if (origin === undefined) {
      if (c.req.header('sec-fetch-site') === 'same-origin') return next()
      return c.json({ error: 'cross_origin' }, 403)
    }
    const forwarded = forwardedOrigin(
      c.req.header('x-forwarded-proto'),
      c.req.header('x-forwarded-host')
    )
    if (
      (options.publicOrigin !== undefined && origin === options.publicOrigin) ||
      (forwarded !== null && origin === forwarded) ||
      origin === new URL(c.req.url).origin
    ) {
      return next()
    }
    return c.json({ error: 'cross_origin' }, 403)
  }
}

export function noStoreJson<T>(c: Context, body: T, status: ContentfulStatusCode = 400): Response {
  c.header('cache-control', 'no-store')
  return c.json(body, status)
}

// Hono's validator('json'/'form') throws HTTPException(400) with these fixed
// messages before its validation hook runs. Only these messages are echoed to
// clients; any other HTTPException(400) message is normalized to a generic one
// so internal details never leak through the error body.
const VALIDATOR_BODY_ERROR_MESSAGES: ReadonlySet<string> = new Set([
  'Malformed JSON in request body',
  'Invalid Content-Type',
])

export function parseOrigin(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim()
  if (trimmed === '') return undefined
  try {
    const parsed = new URL(trimmed)
    return parsed.origin === 'null' ? undefined : parsed.origin
  } catch {
    return undefined
  }
}

const CSP_NONCE_CONTEXT_KEY = 'cspNonce'
const CSP_NONCE_PATTERN = /^[A-Za-z0-9+/=_-]+$/

// Fresh, unpredictable per-response script nonce for SSR HTML (#1116). 128
// bits of Web Crypto randomness; base64url is shared with account tokens.
export function generateCspNonce(byteLength = 16): string {
  return randomB64u(byteLength)
}

export interface ContentSecurityPolicyOptions {
  evidenceOrigin?: string
  oidcOrigin?: string
  scriptNonce?: string
}

// One builder for every response CSP (#1116): createBaseApp serves static
// responses from it and SSR routes obtain their nonce from the same context
// key, so the header and the nonce embedded in React's inline Fizz scripts
// cannot drift. script-src stays free of 'unsafe-inline'.
function buildPolicyString(
  parsedEvidenceOrigin: string | undefined,
  parsedOidcOrigin: string | undefined,
  scriptNonce?: string
): string {
  if (scriptNonce !== undefined && !CSP_NONCE_PATTERN.test(scriptNonce)) {
    throw new Error('Invalid CSP script nonce')
  }
  const scriptSrc = [
    "'self'",
    // Cloudflare Web Analytics (#1036): the edge-injected beacon script
    // loads from static.cloudflareinsights.com and reports to the
    // same-origin /cdn-cgi/rum (covered by 'self'); manual embedding and
    // the beacon's fallback report to cloudflareinsights.com/cdn-cgi/rum.
    'https://static.cloudflareinsights.com',
    ...(scriptNonce !== undefined ? [`'nonce-${scriptNonce}'`] : []),
  ]
  return [
    "default-src 'self'",
    `script-src ${scriptSrc.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob:${parsedEvidenceOrigin ? ` ${parsedEvidenceOrigin}` : ''}`,
    "font-src 'self' data:",
    "connect-src 'self' https://cloudflareinsights.com",
    "object-src 'none'",
    "base-uri 'self'",
    `form-action 'self'${parsedOidcOrigin ? ` ${parsedOidcOrigin}` : ''}`,
    "frame-ancestors 'none'",
  ].join('; ')
}

export function buildContentSecurityPolicy({
  evidenceOrigin,
  oidcOrigin,
  scriptNonce,
}: ContentSecurityPolicyOptions = {}): string {
  return buildPolicyString(parseOrigin(evidenceOrigin), parseOrigin(oidcOrigin), scriptNonce)
}

export function readCspNonce(c: Context): string | undefined {
  return c.get(CSP_NONCE_CONTEXT_KEY) as string | undefined
}

// Allocate (or reuse) the per-response nonce an SSR renderer embeds in its
// inline Fizz reveal scripts. contentSecurityPolicy() reads it after next().
export function allocateCspNonce(c: Context): string {
  const existing = readCspNonce(c)
  if (existing !== undefined) {
    return existing
  }
  const nonce = generateCspNonce()
  c.set(CSP_NONCE_CONTEXT_KEY, nonce)
  return nonce
}

export function contentSecurityPolicy(
  options: Pick<ContentSecurityPolicyOptions, 'evidenceOrigin' | 'oidcOrigin'> = {}
): MiddlewareHandler {
  // Parse configured origins and build the static policy once at middleware
  // creation, not on every response. SSR responses only rebuild the policy
  // string when they carry a per-response nonce.
  const parsedEvidenceOrigin = parseOrigin(options.evidenceOrigin)
  const parsedOidcOrigin = parseOrigin(options.oidcOrigin)
  const staticPolicy = buildPolicyString(parsedEvidenceOrigin, parsedOidcOrigin)
  return async (c, next) => {
    await next()
    // A 304 reuses the cached body. Sending a freshly built policy would drop
    // the nonce that cached HTML carries, blocking its reveal scripts on
    // revalidation; omitting the header keeps the stored response's policy.
    if (c.res.status === 304) {
      return
    }
    const nonce = readCspNonce(c)
    c.res.headers.set(
      'content-security-policy',
      nonce === undefined
        ? staticPolicy
        : buildPolicyString(parsedEvidenceOrigin, parsedOidcOrigin, nonce)
    )
  }
}

export interface CreateBaseAppOptions {
  log: Logger
  evidenceOrigin?: string
  oidcOrigin?: string
}

export function createBaseApp({ log, evidenceOrigin, oidcOrigin }: CreateBaseAppOptions): Hono {
  const app = new Hono()
  app.use(
    secureHeaders({
      xFrameOptions: 'DENY',
      strictTransportSecurity: 'max-age=31536000; includeSubDomains',
    })
  )
  // CSP is built by contentSecurityPolicy rather than secureHeaders so SSR
  // responses can carry a per-response nonce from the shared builder (#1116).
  app.use(contentSecurityPolicy({ evidenceOrigin, oidcOrigin }))
  app.onError((error, c) => {
    // Hono's validator('json'/'form') throws HTTPException(400) for client-side
    // body errors (malformed/empty JSON, invalid Content-Type). It is not an
    // internal server fault: answer 400 bad_request without error-level logging.
    // A caller-provided response (error.res) is preserved with no-store added;
    // otherwise only the validator's known fixed messages are forwarded.
    if (error instanceof HTTPException && error.status === 400) {
      if (error.res !== undefined) {
        const response = error.getResponse()
        const headers = new Headers(response.headers)
        headers.set('cache-control', 'no-store')
        return c.newResponse(response.body, { status: error.status, headers })
      }
      const message = VALIDATOR_BODY_ERROR_MESSAGES.has(error.message)
        ? error.message
        : 'Bad Request'
      return noStoreJson(c, { error: 'bad_request', issues: [{ path: '', message }] }, 400)
    }
    log.error('request failed', { error })
    c.header('cache-control', 'no-store')
    return c.json({ error: 'internal' }, 500)
  })
  app.notFound((c) => {
    c.header('cache-control', 'no-store')
    return c.json({ error: 'not_found' }, 404)
  })
  return app
}

export interface ServeHttpOptions {
  port: number
  // Explicit listener-level request body ceiling passed through to
  // Bun.serve (default 128 MiB). W5 §1.4: the public listener uses
  // PUBLIC_MAX_REQUEST_BODY_BYTES and the internal listener uses
  // INTERNAL_MAX_REQUEST_BODY_BYTES.
  maxRequestBodySize?: number
}

export function serveHttp(
  app: { fetch: (request: Request, env?: ServeBindings) => Response | Promise<Response> },
  { port, maxRequestBodySize }: ServeHttpOptions
): { port: number; url: string; stop: () => Promise<void> } {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    ...(maxRequestBodySize === undefined ? {} : { maxRequestBodySize }),
    // Bun hands the live Server to the fetch handler; it rides into hono's
    // env as a binding (created_ip, plan-R5 PR-2), alongside the socket
    // peer the internal API's loopback check reads (c.env.peerIp, plan-R7
    // Decided reading 14) — the connection, never a header. null when
    // requestIP has nothing: the check fails closed on an absent peer.
    fetch: (request, serverInstance) =>
      app.fetch(request, {
        server: serverInstance,
        peerIp: serverInstance.requestIP(request)?.address ?? null,
      }),
  })
  const boundPort = server.port ?? 0
  return {
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    // Bun's stop() resolves once every connection is closed; it does not
    // cancel in-flight requests (bun-types/serve.d.ts). An earlier local drain
    // duplicated that and could not work: its promise resolved after the first
    // completed request, not when stop() was called.
    stop: () => server.stop(),
  }
}

export {
  isLoopbackIp,
  normalizeClientIp,
  resolveClientKey,
  type ClientKeyResolution,
  type ResolveClientKeyInput,
} from './client-ip'
export {
  INTERNAL_MAX_REQUEST_BODY_BYTES,
  JSON_MAX_REQUEST_BODY_BYTES,
  jsonBodyLimit,
  payloadTooLarge,
  PUBLIC_MAX_REQUEST_BODY_BYTES,
} from './body-limit'
export {
  FixedWindowLimiter,
  clientKeyLogPrefix,
  createRateLimitEventLogger,
  tooManyRequests,
  type FixedWindowPolicy,
  type RateLimitClass,
  type RateLimitEventLogger,
  type RateLimitLimitedEvent,
  type RateLimitVerdict,
  type TooManyRequestsInput,
} from './rate-limit'
