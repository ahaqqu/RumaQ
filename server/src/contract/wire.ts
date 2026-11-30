import * as v from 'valibot'
import { commandKindSchema, runStateSchema } from './runs'

// The internal wire contract, frozen at the cut (M4; addendum D2b's
// "promoted to a package"): the exact request and response bodies of the
// /internal/v1 surface the pipeline consumes, as kernel schemas. The
// module mounts these schemas instead of inline literals, and the fixtures
// in fixtures/internal/ are the frozen examples — a schema edit that stops
// parsing a fixture (or lets a tampered one through) fails wire.test.ts.
//
// Freeze discipline: a change to any of these is a wire-contract change —
// pipeline PR first (its vendored copy), then this package's version, then
// the module. The barrel re-exports everything a consumer needs.

// The idempotency key travels as the Idempotency-Key header, not the body;
// the bound is part of the contract all the same.
export const idempotencyKeySchema = v.pipe(v.string(), v.minLength(1), v.maxLength(200))

// POST /internal/v1/runs — the idempotent ingest request.
export const ingestRunRequestSchema = v.strictObject({
  commandKind: commandKindSchema,
  pipelineReleaseRef: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  config: v.optional(v.record(v.string(), v.unknown()), {}),
})
export type IngestRunRequest = v.InferOutput<typeof ingestRunRequestSchema>

// The 201 receipt: the first attempt and the idempotent replay share it.
export const ingestRunResponseSchema = v.object({
  runId: v.string(),
  status: v.picklist(['queued']),
})
export type IngestRunResponse = v.InferOutput<typeof ingestRunResponseSchema>

// POST /internal/v1/runs/:runId/state — the checkpoint advance request.
export const advanceRunRequestSchema = v.strictObject({ to: runStateSchema })
export type AdvanceRunRequest = v.InferOutput<typeof advanceRunRequestSchema>

// The 200 advance response: the run's new status.
export const advanceRunResponseSchema = v.object({ runId: v.string(), status: runStateSchema })
export type AdvanceRunResponse = v.InferOutput<typeof advanceRunResponseSchema>

// Every non-2xx internal response body.
export const errorBodySchema = v.object({ error: v.string() })
export type ErrorBody = v.InferOutput<typeof errorBodySchema>
