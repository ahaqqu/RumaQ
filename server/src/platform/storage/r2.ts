import { createHash } from 'node:crypto'
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import type { S3ServiceException } from '@aws-sdk/client-s3'
import {
  EvidenceCorruptionError,
  assertSha256Hex,
  bucketFor,
  objectKey,
  type EvidenceVisibility,
  type PutIfAbsentResult,
  type R2StorageConfig,
  type StoragePort,
} from './port'

// Public evidence objects are content-addressed and served by the public media
// host, so a public object never changes at its key.
const PUBLIC_OBJECT_CACHE_CONTROL = 'public, max-age=31536000, immutable'

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function httpStatus(error: unknown): number | undefined {
  return (error as S3ServiceException)?.$metadata?.httpStatusCode
}

// R2's region is the literal 'auto' (Cloudflare's S3 compatibility), so there
// is no env var for it. Path-style addressing keeps one key layout for the
// real endpoint and the in-process fake alike; R2 honours path style.
export function createR2Client(config: R2StorageConfig): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: config.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  })
}

// The one read path (G3's read-back and every fail-closed read share it):
// null when the object is missing, the bytes when their hash is the
// address, EvidenceCorruptionError when it is not.
async function readObject(
  client: S3Client,
  config: R2StorageConfig,
  visibility: EvidenceVisibility,
  address: string
): Promise<Uint8Array | null> {
  let response
  try {
    response = await client.send(
      new GetObjectCommand({
        Bucket: bucketFor(config, visibility),
        Key: objectKey(visibility, address),
      })
    )
  } catch (error) {
    if (httpStatus(error) === 404) return null
    throw error
  }
  const bytes = new Uint8Array(await response.Body!.transformToByteArray())
  if (sha256Hex(bytes) !== address) {
    throw new EvidenceCorruptionError(visibility, address)
  }
  return bytes
}

export function createR2Storage(client: S3Client, config: R2StorageConfig): StoragePort {
  return {
    async putIfAbsent({ visibility, bytes, mimeType }): Promise<PutIfAbsentResult> {
      const sha256 = sha256Hex(bytes)
      let outcome: 'written' | 'present'
      try {
        // The conditional put (decision 22): If-None-Match: * — R2 honours
        // it, which is what the owner-gated live check proves. The 412 and
        // the read-back are the UNVERIFIED's whole surface (risk 5),
        // confined to this function.
        await client.send(
          new PutObjectCommand({
            Bucket: bucketFor(config, visibility),
            Key: objectKey(visibility, sha256),
            Body: bytes,
            ContentType: mimeType,
            IfNoneMatch: '*',
            ...(visibility === 'public' ? { CacheControl: PUBLIC_OBJECT_CACHE_CONTROL } : {}),
          })
        )
        outcome = 'written'
      } catch (error) {
        if (httpStatus(error) !== 412) throw error
        outcome = 'present'
      }
      // The read-back, on both branches (G2/G3): no "present", no "written"
      // is ever claimed from a declared hash alone. A mismatch here is the
      // out-of-band overwrite the design says a token holder can do.
      const readBack = await readObject(client, config, visibility, sha256)
      if (readBack === null || readBack.length !== bytes.length) {
        throw new EvidenceCorruptionError(visibility, sha256)
      }
      return { sha256Hex: sha256, sizeBytes: bytes.length, outcome }
    },

    async getVerified({ visibility, sha256Hex }) {
      assertSha256Hex(sha256Hex)
      return readObject(client, config, visibility, sha256Hex)
    },

    async exists({ visibility, sha256Hex }) {
      assertSha256Hex(sha256Hex)
      try {
        await client.send(
          new HeadObjectCommand({
            Bucket: bucketFor(config, visibility),
            Key: objectKey(visibility, sha256Hex),
          })
        )
        return true
      } catch (error) {
        if (httpStatus(error) === 404) return false
        throw error
      }
    },

    async verifyAsset({ visibility, sha256Hex }) {
      assertSha256Hex(sha256Hex)
      return (await readObject(client, config, visibility, sha256Hex)) !== null
    },
  }
}
