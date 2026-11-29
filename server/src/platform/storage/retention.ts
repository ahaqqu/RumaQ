// The only home of object deletion (design §8 G4, architecture rule R5).
// Imported only by src/entrypoints/worker/; the web-api bundle must not
// contain it (the bundle test pins that). Rows are permanent — retention
// deletes objects only; a re-register of the same content re-writes the
// object under the row that already exists (plan, Decided reading 1).
import { DeleteObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import {
  bucketFor,
  objectKey,
  type RetentionCandidate,
  type RetentionDeps,
  type RetentionOptions,
  type RetentionReport,
  type R2StorageConfig,
} from './port'

export async function deleteObject(
  client: S3Client,
  config: R2StorageConfig,
  candidate: RetentionCandidate
): Promise<void> {
  await client.send(
    new DeleteObjectCommand({
      Bucket: bucketFor(config, candidate.visibility),
      Key: objectKey(candidate.visibility, candidate.sha256Hex),
    })
  )
}

export async function runRetention(
  client: S3Client,
  config: R2StorageConfig,
  deps: RetentionDeps,
  options: RetentionOptions
): Promise<RetentionReport> {
  const candidates = await deps.listCandidates(options)
  const report: RetentionReport = {
    considered: candidates.length,
    skippedPinned: 0,
    skippedMissing: 0,
    deleted: 0,
    failures: [],
  }
  for (const candidate of candidates) {
    try {
      // The second of the two layers: the selection is pin-aware and this
      // re-check is too, so a pin added after the selection still spares
      // the object.
      if (await deps.isPinned(candidate.sha256Hex)) {
        report.skippedPinned += 1
        continue
      }
      // The HEAD-skip (plan-R7 Decided reading 19): rows are permanent (the
      // R6 plan's Decided reading 1), so a swept row is re-selected on every
      // pass. The HEAD keeps the report truthful — deleted counts objects
      // this pass actually removed — and makes no delete call for a
      // phantom candidate whose object is already gone.
      if (!(await deps.objectExists(candidate))) {
        report.skippedMissing += 1
        continue
      }
      await deleteObject(client, config, candidate)
      report.deleted += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      report.failures.push({
        sha256Hex: candidate.sha256Hex,
        error: `object retention failed for ${candidate.visibility}/${candidate.sha256Hex}: ${message}`,
      })
    }
  }
  return report
}
