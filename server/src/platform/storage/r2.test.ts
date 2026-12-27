import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { startFakeS3, type FakeS3 } from '../../../test-support/fake-s3'
import {
  EvidenceCorruptionError,
  assertSha256Hex,
  type R2StorageConfig,
  type StoragePort,
} from './port'
import { createR2Client, createR2Storage, sha256Hex } from './r2'

// The byte sources are synthetic fixtures — nothing here is fetched or
// derived from a retailer or any external system; the only I/O is the
// loopback fake's ephemeral socket.
const PRIVATE_BYTES = new TextEncoder().encode('rumaq-r6-adapter-test-private-v1\n')
const PUBLIC_BYTES = new TextEncoder().encode('rumaq-r6-adapter-test-public-v1\n')
const CORRUPT_BYTES = new TextEncoder().encode('rumaq-r6-adapter-test-corrupted-out-of-band\n')
const MIME_TYPE = 'image/webp'
const PUBLIC_CACHE_CONTROL = 'public, max-age=31536000, immutable'

// The buckets are test-only names; the credentials are throwaway strings the
// fake only checks for presence (the SDK signs them, the fake never verifies
// the signature).
let fake: FakeS3
let config: R2StorageConfig
let storage: StoragePort

function hashOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

beforeAll(async () => {
  fake = await startFakeS3()
  config = {
    endpoint: fake.url,
    publicBucket: 'evidence-public-test',
    privateBucket: 'evidence-private-test',
    accessKeyId: 'test-access-key-id',
    secretAccessKey: 'test-secret-access-key',
  }
  storage = createR2Storage(createR2Client(config), config)
})

afterAll(() => {
  return fake.stop()
})

describe('the R2 storage adapter against the in-process fake', () => {
  test('putIfAbsent writes a new object and the read-back verifies', async () => {
    const result = await storage.putIfAbsent({
      visibility: 'private',
      bytes: PRIVATE_BYTES,
      mimeType: MIME_TYPE,
    })
    expect(result.outcome).toBe('written')
    expect(result.sha256Hex).toBe(hashOf(PRIVATE_BYTES))
    expect(result.sha256Hex).toBe(sha256Hex(PRIVATE_BYTES))
    expect(result.sizeBytes).toBe(PRIVATE_BYTES.length)
    expect(fake.store.size).toBe(1)
  })

  test('same bytes → same address: the second put is present, one object, one address', async () => {
    const result = await storage.putIfAbsent({
      visibility: 'private',
      bytes: PRIVATE_BYTES,
      mimeType: MIME_TYPE,
    })
    expect(result.outcome).toBe('present')
    expect(result.sha256Hex).toBe(hashOf(PRIVATE_BYTES))
    expect(result.sizeBytes).toBe(PRIVATE_BYTES.length)
    expect(fake.store.size).toBe(1)
    expect(fake.store.has(`evidence-private-test/private/${hashOf(PRIVATE_BYTES)}`)).toBe(true)
  })

  test('same address, different bytes → refused, the stored object untouched', async () => {
    fake.corrupt('evidence-private-test', `private/${hashOf(PRIVATE_BYTES)}`, CORRUPT_BYTES)
    const error = await storage
      .putIfAbsent({ visibility: 'private', bytes: PRIVATE_BYTES, mimeType: MIME_TYPE })
      .catch((e) => e)
    expect(error).toBeInstanceOf(EvidenceCorruptionError)
    expect(error.visibility).toBe('private')
    expect(error.sha256Hex).toBe(hashOf(PRIVATE_BYTES))
    const stored = fake.store.get(`evidence-private-test/private/${hashOf(PRIVATE_BYTES)}`)
    expect(stored?.bytes).toEqual(CORRUPT_BYTES)
  })

  test('a corrupted object fails closed on read', async () => {
    expect(await storage.exists({ visibility: 'private', sha256Hex: hashOf(PRIVATE_BYTES) })).toBe(
      true
    )
    const getError = await storage
      .getVerified({ visibility: 'private', sha256Hex: hashOf(PRIVATE_BYTES) })
      .catch((e) => e)
    expect(getError).toBeInstanceOf(EvidenceCorruptionError)
    const verifyError = await storage
      .verifyAsset({ visibility: 'private', sha256Hex: hashOf(PRIVATE_BYTES) })
      .catch((e) => e)
    expect(verifyError).toBeInstanceOf(EvidenceCorruptionError)
  })

  test('G1 key derivation, observed: the adapter derives the visibility-prefixed key', async () => {
    fake.reset()
    await storage.putIfAbsent({ visibility: 'private', bytes: PRIVATE_BYTES, mimeType: MIME_TYPE })
    expect([...fake.store.keys()]).toEqual([
      `evidence-private-test/private/${hashOf(PRIVATE_BYTES)}`,
    ])
    await storage.putIfAbsent({ visibility: 'public', bytes: PUBLIC_BYTES, mimeType: MIME_TYPE })
    expect([...fake.store.keys()].sort()).toEqual(
      [
        `evidence-private-test/private/${hashOf(PRIVATE_BYTES)}`,
        `evidence-public-test/public/${hashOf(PUBLIC_BYTES)}`,
      ].sort()
    )
  })

  test('namespace separation: a private object is invisible through the public namespace and vice versa', async () => {
    expect(
      await storage.getVerified({ visibility: 'public', sha256Hex: hashOf(PRIVATE_BYTES) })
    ).toBeNull()
    expect(
      await storage.getVerified({ visibility: 'private', sha256Hex: hashOf(PUBLIC_BYTES) })
    ).toBeNull()
    expect(await storage.exists({ visibility: 'public', sha256Hex: hashOf(PRIVATE_BYTES) })).toBe(
      false
    )
    expect(await storage.exists({ visibility: 'private', sha256Hex: hashOf(PUBLIC_BYTES) })).toBe(
      false
    )
  })

  test("the fake's own contract: a PUT without If-None-Match is a 400", async () => {
    const response = await fetch(`${fake.url}/evidence-public-test/public/probe`, {
      method: 'PUT',
      body: 'x',
    })
    expect(response.status).toBe(400)
    expect(await response.text()).toContain('<Code>PreconditionRequired</Code>')
    expect(fake.store.has('evidence-public-test/public/probe')).toBe(false)
  })

  test('missing objects: null, false, false; a malformed address is rejected by the port guard', async () => {
    fake.reset()
    const missing = hashOf(new TextEncoder().encode('rumaq-r6-adapter-test-missing-v1\n'))
    expect(await storage.getVerified({ visibility: 'private', sha256Hex: missing })).toBeNull()
    expect(await storage.exists({ visibility: 'private', sha256Hex: missing })).toBe(false)
    expect(await storage.verifyAsset({ visibility: 'private', sha256Hex: missing })).toBe(false)
    expect(() => assertSha256Hex('not-hex')).toThrow('not a lowercase sha256 hex string')
    expect(() => assertSha256Hex('deadbeef')).toThrow('not a lowercase sha256 hex string')
    expect(() => assertSha256Hex(hashOf(PRIVATE_BYTES).toUpperCase())).toThrow(
      'not a lowercase sha256 hex string'
    )
    expect(assertSha256Hex(hashOf(PRIVATE_BYTES))).toBe(hashOf(PRIVATE_BYTES))
  })

  test('public puts send the immutable cache-control header and corrupt preserves it', async () => {
    fake.reset()
    await storage.putIfAbsent({ visibility: 'public', bytes: PUBLIC_BYTES, mimeType: MIME_TYPE })
    const key = `public/${hashOf(PUBLIC_BYTES)}`
    const stored = fake.store.get(`evidence-public-test/${key}`)
    expect(stored?.cacheControl).toBe(PUBLIC_CACHE_CONTROL)
    fake.corrupt('evidence-public-test', key, CORRUPT_BYTES)
    expect(fake.store.get(`evidence-public-test/${key}`)?.cacheControl).toBe(PUBLIC_CACHE_CONTROL)
  })

  test('private puts do not carry the public cache-control header', async () => {
    fake.reset()
    await storage.putIfAbsent({ visibility: 'private', bytes: PRIVATE_BYTES, mimeType: MIME_TYPE })
    const stored = fake.store.get(`evidence-private-test/private/${hashOf(PRIVATE_BYTES)}`)
    expect(stored?.cacheControl).toBeUndefined()
    expect(stored?.cacheControl).not.toBe(PUBLIC_CACHE_CONTROL)
  })
})
