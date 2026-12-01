import type { paths } from './api-types.gen'

export interface ApiValidationIssue {
  path?: string
  message: string
}

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly retryAfterSeconds: number | null
  readonly isNetworkOffline: boolean
  readonly issues?: ApiValidationIssue[]

  constructor(opts: {
    message: string
    status: number
    code: string
    retryAfterSeconds?: number | null
    isNetworkOffline?: boolean
    issues?: ApiValidationIssue[]
  }) {
    super(opts.message)
    this.name = 'ApiError'
    this.status = opts.status
    this.code = opts.code
    this.retryAfterSeconds = opts.retryAfterSeconds ?? null
    this.isNetworkOffline = opts.isNetworkOffline ?? false
    this.issues = opts.issues
  }
}

export type JsonSuccessResponse<
  Path extends keyof paths,
  Method extends keyof paths[Path],
> = paths[Path][Method] extends {
  responses: { 200: { content: { 'application/json': infer Body } } }
}
  ? Body
  : paths[Path][Method] extends {
        responses: { 201: { content: { 'application/json': infer Body201 } } }
      }
    ? Body201
    : paths[Path][Method] extends { responses: { 204: unknown } }
      ? undefined
      : unknown

export type PathParams<
  Path extends keyof paths,
  Method extends keyof paths[Path],
> = paths[Path][Method] extends { parameters: { path: infer P } } ? P : never

export type QueryParams<
  Path extends keyof paths,
  Method extends keyof paths[Path],
> = paths[Path][Method] extends { parameters: { query?: infer Q } } ? Q : never

export type JsonRequestBody<
  Path extends keyof paths,
  Method extends keyof paths[Path],
> = paths[Path][Method] extends {
  requestBody?: { content: { 'application/json': infer B } }
}
  ? B
  : never

function interpolatePath(template: string, pathParams?: Record<string, string>): string {
  if (!pathParams) {
    return template
  }
  return template.replace(/\{([^}]+)\}/g, (_, key: string) =>
    encodeURIComponent(pathParams[key] ?? '')
  )
}

function buildUrl(
  template: string,
  pathParams?: Record<string, string>,
  query?: Record<string, string | undefined>
): string {
  const path = interpolatePath(template, pathParams)
  if (!query) {
    return path
  }
  const search = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== '') {
      search.set(k, v)
    }
  }
  const qs = search.toString()
  return qs ? `${path}?${qs}` : path
}

function parseRetryAfter(headerVal: string | null): number | null {
  if (!headerVal) {
    return null
  }
  const seconds = Number(headerVal)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds)
  }
  return null
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  const retryAfterSeconds = parseRetryAfter(response.headers.get('retry-after'))
  let code = `http_${response.status}`
  let message = response.statusText || `HTTP ${response.status}`
  let issues: ApiValidationIssue[] | undefined

  try {
    const data = (await response.json()) as {
      error?: string
      message?: string
      issues?: ApiValidationIssue[]
    }
    if (typeof data.error === 'string' && data.error.length > 0) {
      code = data.error
    }
    if (typeof data.message === 'string' && data.message.length > 0) {
      message = data.message
    } else if (typeof data.error === 'string') {
      message = data.error
    }
    if (Array.isArray(data.issues)) {
      issues = data.issues
    }
  } catch {
    // Response had non-JSON body; preserve HTTP status and statusText.
  }

  return new ApiError({
    message,
    status: response.status,
    code,
    retryAfterSeconds,
    isNetworkOffline: false,
    issues,
  })
}

export interface ApiRequestOptions<
  Path extends keyof paths,
  Method extends keyof paths[Path] & ('get' | 'post' | 'patch' | 'delete'),
> {
  method: Method
  path: Path
  pathParams?: PathParams<Path, Method>
  query?: QueryParams<Path, Method>
  body?: JsonRequestBody<Path, Method>
  signal?: AbortSignal
}

export async function apiRequest<
  Path extends keyof paths,
  Method extends keyof paths[Path] & ('get' | 'post' | 'patch' | 'delete'),
>(opts: ApiRequestOptions<Path, Method>): Promise<JsonSuccessResponse<Path, Method>> {
  const pathStr = String(opts.path)
  const isPublicRead = pathStr.startsWith('/api/v1/') && opts.method === 'get'
  const url = buildUrl(
    pathStr,
    opts.pathParams as Record<string, string> | undefined,
    opts.query as Record<string, string | undefined> | undefined
  )

  const headers: Record<string, string> = {
    accept: 'application/json',
  }
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json'
  }

  let response: Response
  try {
    response = await fetch(url, {
      method: opts.method.toUpperCase(),
      credentials: isPublicRead ? 'omit' : 'same-origin',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
    })
  } catch (error) {
    const offline =
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? true
        : error instanceof TypeError
    throw new ApiError({
      message: error instanceof Error ? error.message : 'Network request failed',
      status: 0,
      code: offline ? 'network_offline' : 'network_error',
      isNetworkOffline: offline,
    })
  }

  if (!response.ok) {
    throw await parseErrorResponse(response)
  }

  if (response.status === 204) {
    return undefined as JsonSuccessResponse<Path, Method>
  }

  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    return undefined as JsonSuccessResponse<Path, Method>
  }

  return (await response.json()) as JsonSuccessResponse<Path, Method>
}
