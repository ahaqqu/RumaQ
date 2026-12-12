import { resolver } from 'hono-openapi'
import { errorBodySchema } from '../../contract'
import type { IngestSql } from '../../core/ingest'
import type { StoragePort } from '../../platform/storage/port'

export interface InternalRouteDeps {
  readonly sql: IngestSql
  readonly storage?: StoragePort
}

export type InternalEnv = { Bindings: { peerIp?: string | null } }

export const PAGE_NO_RE = /^[1-9]\d{0,5}$/

export function errorResponse(description: string) {
  return { description, content: { 'application/json': { schema: resolver(errorBodySchema) } } }
}

export function requireDeps(deps: InternalRouteDeps | undefined): InternalRouteDeps {
  if (deps === undefined) {
    throw new Error('the internal routes are wired without deps')
  }
  return deps
}

export async function readBoundedRawBody(
  request: Request,
  maxBytes: number
): Promise<{ kind: 'ok'; bytes: Uint8Array } | { kind: 'too_large' } | { kind: 'empty' }> {
  const contentLengthHeader = request.headers.get('content-length')
  if (contentLengthHeader !== null) {
    const declared = Number(contentLengthHeader)
    if (!Number.isFinite(declared) || declared < 0) {
      return { kind: 'empty' }
    }
    if (declared > maxBytes) {
      return { kind: 'too_large' }
    }
  }
  if (request.body === null) {
    return { kind: 'empty' }
  }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value === undefined || value.byteLength === 0) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return { kind: 'too_large' }
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (total === 0) {
    return { kind: 'empty' }
  }
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { kind: 'ok', bytes: out }
}
