import * as v from 'valibot'
import { parseEnv, readUnitEnv, EnvError } from '../../platform/config'
import type { R2StorageConfig } from '../../platform/storage/port'
import { createR2Client, createR2Storage, sha256Hex } from '../../platform/storage/r2'

// The owner-gated real-R2 check ([LAPTOP], MANUAL_ACTIONS AB): the one place
// the adapter meets real R2. It proves the UNVERIFIED of decision 22 — that
// R2 honours If-None-Match: * on PutObjectCommand and surfaces the 412 the
// way the SDK reports it — with one put/get/verify against the v2 private
// bucket. The probe object (a few bytes at private/<sha256>) remains in the
// bucket: this entrypoint is not the retention module, so it never deletes.
// Secrets are env names only; no value ever enters a file.

export const liveCheckEnv = v.strictObject({
  RUMAQ_LIVE_R2_ENDPOINT: v.pipe(v.string(), v.url()),
  RUMAQ_LIVE_R2_BUCKET: v.pipe(v.string(), v.minLength(1)),
  RUMAQ_LIVE_R2_ACCESS_KEY_ID: v.pipe(v.string(), v.minLength(1)),
  RUMAQ_LIVE_R2_SECRET_ACCESS_KEY: v.pipe(v.string(), v.minLength(1)),
})

// The check exercises only the private namespace (the conditional-put
// semantics are bucket-independent), so the one live bucket fills both
// fields of the config — nothing public is exposed or needed.
export function parseLiveCheckEnv(unitEnv: Record<string, string>): R2StorageConfig {
  const parsed = parseEnv(liveCheckEnv, unitEnv)
  return {
    endpoint: parsed.RUMAQ_LIVE_R2_ENDPOINT,
    publicBucket: parsed.RUMAQ_LIVE_R2_BUCKET,
    privateBucket: parsed.RUMAQ_LIVE_R2_BUCKET,
    accessKeyId: parsed.RUMAQ_LIVE_R2_ACCESS_KEY_ID,
    secretAccessKey: parsed.RUMAQ_LIVE_R2_SECRET_ACCESS_KEY,
  }
}

export interface LiveCheckReport {
  sha256: string
  sizeBytes: number
  firstPut: 'written' | 'present'
  readBackVerified: boolean
  secondPut: 'written' | 'present'
  verified: boolean
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index])
}

// The four steps, in order: (1) the conditional put writes the probe;
// (2) the read-back returns the probe's bytes; (3) the same put again is a
// present (the 412 honoured, the read-back matched) — decision 22's
// UNVERIFIED, closed on real R2; (4) the re-verify agrees.
export async function runLiveCheck(
  config: R2StorageConfig,
  probe: Uint8Array
): Promise<LiveCheckReport> {
  const storage = createR2Storage(createR2Client(config), config)
  const first = await storage.putIfAbsent({
    visibility: 'private',
    bytes: probe,
    mimeType: 'text/plain',
  })
  const readBack = await storage.getVerified({ visibility: 'private', sha256Hex: first.sha256Hex })
  const readBackVerified = readBack !== null && bytesEqual(readBack, probe)
  const second = await storage.putIfAbsent({
    visibility: 'private',
    bytes: probe,
    mimeType: 'text/plain',
  })
  const verified = await storage.verifyAsset({ visibility: 'private', sha256Hex: first.sha256Hex })
  return {
    sha256: sha256Hex(probe),
    sizeBytes: probe.length,
    firstPut: first.outcome,
    readBackVerified,
    secondPut: second.outcome,
    verified,
  }
}

const LIVE_PROBE_BYTES = new TextEncoder().encode('rumaq-r6-live-check-v1\n')

if (import.meta.main) {
  try {
    const config = parseLiveCheckEnv(readUnitEnv())
    const report = await runLiveCheck(config, LIVE_PROBE_BYTES)
    console.log(JSON.stringify(report))
    const ok =
      report.firstPut === 'written' &&
      report.readBackVerified &&
      report.secondPut === 'present' &&
      report.verified
    if (!ok) {
      console.error(`the live R2 check failed: ${JSON.stringify(report)}`)
      process.exit(1)
    }
    process.exit(0)
  } catch (error) {
    console.error(
      error instanceof EnvError
        ? `env: ${error.problems.join('; ')}`
        : `the live R2 check failed: ${String(error)}`
    )
    process.exit(1)
  }
}
