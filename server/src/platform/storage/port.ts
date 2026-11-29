// The evidence storage port (design §8, manager's position (iii)). G1: the
// object address is derived from (visibility, sha256) inside the adapter —
// no caller supplies a key, and the port's surface has no key parameter.
// G2: the only write is putIfAbsent; a 412 counts as "already present"
// only after a read-back matched. G3: a declared hash is never trusted —
// callers hand over bytes, the adapter computes the address. The S3 SDK is
// imported only by platform/storage (architecture rule R4); this file is
// SDK-free so core may import the types.

export type EvidenceVisibility = 'public' | 'private'

export const SHA256_HEX_RE = /^[0-9a-f]{64}$/

export interface R2StorageConfig {
  endpoint: string
  publicBucket: string
  privateBucket: string
  accessKeyId: string
  secretAccessKey: string
}

export function bucketFor(config: R2StorageConfig, visibility: EvidenceVisibility): string {
  return visibility === 'public' ? config.publicBucket : config.privateBucket
}

// The G1 derivation: keys are visibility-prefixed inside their own bucket,
// so the two namespaces never share an address even if a bucket name is
// ever misconfigured equal.
export function objectKey(visibility: EvidenceVisibility, sha256Hex: string): string {
  return `${visibility}/${sha256Hex}`
}

// A corrupted or out-of-band-overwritten object: the bytes at an address do
// not match the address. Reads fail closed on it; a 412 read-back mismatch
// refuses the register.
export class EvidenceCorruptionError extends Error {
  readonly name = 'EvidenceCorruptionError'

  readonly visibility: EvidenceVisibility

  readonly sha256Hex: string

  constructor(visibility: EvidenceVisibility, sha256Hex: string) {
    super(
      `the object at ${visibility}/${sha256Hex} does not match its sha256 address (corrupted or overwritten out of band)`
    )
    this.visibility = visibility
    this.sha256Hex = sha256Hex
  }
}

export function assertSha256Hex(sha256Hex: string): string {
  if (!SHA256_HEX_RE.test(sha256Hex)) {
    throw new Error(`not a lowercase sha256 hex string: ${sha256Hex}`)
  }
  return sha256Hex
}

export interface PutIfAbsentResult {
  sha256Hex: string
  sizeBytes: number
  outcome: 'written' | 'present'
}

export interface StoragePort {
  // The only write (G2). Computes the address from the bytes, puts with
  // If-None-Match: *, then reads the object back and verifies size and hash
  // on BOTH branches — 'present' is returned only after the read-back
  // matched. Throws EvidenceCorruptionError if the bytes at the address do
  // not match it.
  putIfAbsent(input: {
    visibility: EvidenceVisibility
    bytes: Uint8Array
    mimeType: string
  }): Promise<PutIfAbsentResult>
  // Fail-closed read: null when the object is missing, throws
  // EvidenceCorruptionError when the bytes do not match the address, never
  // returns bytes that are not the addressed content.
  getVerified(input: {
    visibility: EvidenceVisibility
    sha256Hex: string
  }): Promise<Uint8Array | null>
  exists(input: { visibility: EvidenceVisibility; sha256Hex: string }): Promise<boolean>
  // The re-verify function (decision 22): false when missing, true when the
  // read-back matched, throws on mismatch. The pinned-asset sweep that calls
  // it arrives with the R7 worker slice; every read shares this logic.
  verifyAsset(input: { visibility: EvidenceVisibility; sha256Hex: string }): Promise<boolean>
}

// Retention (G4): deletion exists only in platform/storage/retention.ts,
// which only the worker entrypoint imports (architecture rule R5). The DB
// half is injected so platform never imports core: the worker composes this
// with core/evidence's repository functions.
export interface RetentionCandidate {
  sha256Hex: string
  visibility: EvidenceVisibility
}

export interface RetentionOptions {
  before: Date
  limit: number
}

export interface RetentionDeps {
  // Pin-aware selection (the repository's SQL): private, older than
  // `before`, never pinned, oldest first, bounded.
  listCandidates(options: RetentionOptions): Promise<RetentionCandidate[]>
  // The pre-delete re-check: a pin added after the selection still spares
  // the object. The only two layers between a pin and a deleted object.
  isPinned(sha256Hex: string): Promise<boolean>
  // The HEAD-skip (plan-R7 Decided reading 19, the R6 obligation): a
  // phantom candidate (a surviving row whose object was already swept) is
  // skipped without a delete call, keeping the report truthful. The
  // caller wires it to the storage port's exists.
  objectExists(candidate: RetentionCandidate): Promise<boolean>
}

export interface RetentionFailure {
  sha256Hex: string
  error: string
}

export interface RetentionReport {
  considered: number
  skippedPinned: number
  skippedMissing: number
  deleted: number
  failures: RetentionFailure[]
}
