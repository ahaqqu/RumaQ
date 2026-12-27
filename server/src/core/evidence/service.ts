import type { EvidenceVisibility, StoragePort } from '../../platform/storage/port'
import type { EvidenceSqlOrTx } from './repository'
import { findAsset, insertAsset, insertPin } from './repository'
import type { EvidenceAsset } from './repository'

// Verify, then transact (design §5.2): the external effect (the conditional
// put with its read-back verification) precedes the row. A crash between the
// two leaves an orphan object, never an unverified row; a re-register of the
// same content heals the pair (the row already exists, the object is
// re-written at the same address). A declared hash is never trusted — the
// adapter computes the address from the bytes and refuses any mismatch.
export async function registerVerifiedAsset(
  sql: EvidenceSqlOrTx,
  storage: StoragePort,
  input: {
    bytes: Uint8Array
    mimeType: string
    kind: string
    visibility: EvidenceVisibility
    sourceUrl?: string | null
    attribution?: string | null
  },
  now: Date = new Date()
): Promise<EvidenceAsset> {
  if (
    input.visibility === 'public' &&
    (input.sourceUrl === undefined || input.sourceUrl === null || input.sourceUrl.trim() === '')
  ) {
    throw new Error(
      'a public evidence asset must name its source_url (rehosted brochure pages carry the official source)'
    )
  }
  const stored = await storage.putIfAbsent({
    visibility: input.visibility,
    bytes: input.bytes,
    mimeType: input.mimeType,
  })
  const inserted = await insertAsset(sql, {
    sha256Hex: stored.sha256Hex,
    sizeBytes: stored.sizeBytes,
    mimeType: input.mimeType,
    kind: input.kind,
    visibility: input.visibility,
    sourceUrl: input.sourceUrl ?? null,
    attribution: input.attribution ?? null,
    firstSeenAt: now,
    verifiedAt: now,
  })
  if (inserted !== null) {
    return inserted
  }
  // The row already exists (the same content was registered before): the
  // register is idempotent — one row per address.
  const existing = await findAsset(sql, stored.sha256Hex)
  if (existing === null) {
    throw new Error(`the evidence asset ${stored.sha256Hex} is neither insertable nor findable`)
  }
  return existing
}

// The read path: the row is the verified claim, so a missing row means null
// even if an object exists (an object without a row was never verified).
// With a row, the read fails closed: null for a missing object,
// EvidenceCorruptionError for bytes that do not match their address — it
// never returns mismatched bytes.
export async function getVerifiedAsset(
  sql: EvidenceSqlOrTx,
  storage: StoragePort,
  { visibility, sha256Hex }: { visibility: EvidenceVisibility; sha256Hex: string }
): Promise<{ asset: EvidenceAsset; bytes: Uint8Array } | null> {
  const asset = await findAsset(sql, sha256Hex)
  if (asset === null) {
    return null
  }
  const bytes = await storage.getVerified({ visibility, sha256Hex })
  if (bytes === null) {
    return null
  }
  return { asset, bytes }
}

// The re-verify backstop's core (decision 22; the pinned-asset sweep that
// calls it is the R7 worker slice): the row exists and the object still
// matches its address. Propagates EvidenceCorruptionError.
export async function verifyRegisteredAsset(
  sql: EvidenceSqlOrTx,
  storage: StoragePort,
  sha256Hex: string
): Promise<boolean> {
  const asset = await findAsset(sql, sha256Hex)
  if (asset === null) {
    return false
  }
  return storage.verifyAsset({ visibility: asset.visibility, sha256Hex })
}

// The only pin writer in Phase 2 (tests, then R7/R8 in production). The
// composite PK deduplicates a repeat pin.
export async function pinAsset(
  sql: EvidenceSqlOrTx,
  { sha256Hex, ownerType, ownerId }: { sha256Hex: string; ownerType: string; ownerId: string }
): Promise<void> {
  await insertPin(sql, { sha256Hex, ownerType, ownerId })
}
