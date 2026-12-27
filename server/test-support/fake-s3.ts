// The in-process S3 fake for the storage adapter tests: an HTTP server on the
// loopback interface only (port 0 — an ephemeral local port, zero external
// network). It speaks enough of the S3 protocol for @aws-sdk/client-s3 to be
// exercised for real — SigV4-signed requests with an authorization header,
// path-style addressing — and enforces exactly the semantics the adapter's
// guarantees depend on: a PUT must carry If-None-Match: * (a PUT without it
// is a 400, so a regression that drops the conditional header fails loudly,
// not silently), an existing address is a 412, GET/HEAD/DELETE behave as S3
// does. It imports nothing from the SDK (harness rule) and holds no real
// names: buckets and credentials come from the tests, all synthetic.

export interface FakeS3Object {
  bytes: Uint8Array
  contentType: string
  cacheControl?: string
}

export interface FakeS3 {
  /** The endpoint the adapter's `R2StorageConfig.endpoint` takes. */
  url: string
  /** The store, keyed `<bucket>/<key>`. */
  store: Map<string, FakeS3Object>
  /** The out-of-band overwrite/corruption hook: replaces the bytes at an address. */
  corrupt(bucket: string, key: string, bytes: Uint8Array): void
  reset(): void
  stop(): Promise<void>
}

function xmlError(code: string, message: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`
}

function jsonResponse(status: number, body: string, contentType = 'application/xml'): Response {
  return new Response(body, { status, headers: { 'content-type': contentType } })
}

export async function startFakeS3(): Promise<FakeS3> {
  const store = new Map<string, FakeS3Object>()
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const url = new URL(request.url)
      // Path-style: /<bucket>/<key...>
      const [, bucket = '', ...keyParts] = url.pathname.split('/')
      const key = keyParts.join('/')
      if (bucket === '' || key === '') {
        return jsonResponse(400, xmlError('InvalidURI', 'the fake serves /<bucket>/<key> only'))
      }
      const storeKey = `${bucket}/${key}`

      if (request.method === 'PUT') {
        if (request.headers.get('if-none-match') !== '*') {
          return jsonResponse(
            400,
            xmlError('PreconditionRequired', 'the fake requires If-None-Match: * on every put')
          )
        }
        if (!request.headers.has('authorization')) {
          return jsonResponse(
            401,
            xmlError('AccessDenied', 'the fake requires an authorization header')
          )
        }
        if (store.has(storeKey)) {
          return jsonResponse(
            412,
            xmlError(
              'PreconditionFailed',
              'At least one of the pre-conditions you specified did not hold'
            )
          )
        }
        const cacheControl = request.headers.get('cache-control')
        store.set(storeKey, {
          bytes: new Uint8Array(await request.arrayBuffer()),
          contentType: request.headers.get('content-type') ?? 'application/octet-stream',
          ...(cacheControl !== null ? { cacheControl } : {}),
        })
        return new Response(null, { status: 200 })
      }

      if (request.method === 'GET') {
        const object = store.get(storeKey)
        if (!object) {
          return jsonResponse(404, xmlError('NoSuchKey', 'The specified key does not exist.'))
        }
        return new Response(object.bytes, {
          status: 200,
          headers: { 'content-type': object.contentType },
        })
      }

      if (request.method === 'HEAD') {
        return new Response(null, { status: store.has(storeKey) ? 200 : 404 })
      }

      if (request.method === 'DELETE') {
        // Real R2/S3's DeleteObject is idempotent: 204 whether or not the
        // key existed (plan-R7 obligation 1, the fake half) — the delete
        // path matches real R2 regardless of existence.
        store.delete(storeKey)
        return new Response(null, { status: 204 })
      }

      return jsonResponse(
        405,
        xmlError('MethodNotAllowed', 'the fake serves PUT, GET, HEAD and DELETE')
      )
    },
  })
  return {
    url: server.url.origin,
    store,
    corrupt(bucket, key, bytes) {
      const existing = store.get(`${bucket}/${key}`)
      store.set(`${bucket}/${key}`, {
        bytes,
        contentType: existing?.contentType ?? 'application/octet-stream',
        ...(existing?.cacheControl !== undefined ? { cacheControl: existing.cacheControl } : {}),
      })
    },
    reset() {
      store.clear()
    },
    stop() {
      return server.stop(true)
    },
  }
}
