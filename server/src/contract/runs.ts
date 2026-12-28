import { picklist } from 'valibot'
import type { InferOutput } from 'valibot'
import type { TransitionTable } from './machine'

// Design §5.2 (+ #1193 Slice 2a terminal run states): queued → discovering → capturing
// → extracting → normalizing → identity_review → release_review → publishing →
// published, with direct extract entry (queued → extracting), terminal
// `succeeded` for standalone discover/capture/extract runs, and ↘ failed /
// cancelled checkpoints. `published`, `succeeded`, `failed` and `cancelled`
// are terminal.
export const runStateSchema = picklist([
  'queued',
  'discovering',
  'capturing',
  'extracting',
  'normalizing',
  'identity_review',
  'release_review',
  'publishing',
  'published',
  'succeeded',
  'failed',
  'cancelled',
])
export type RunState = InferOutput<typeof runStateSchema>

export const runTransitions = {
  queued: ['discovering', 'extracting', 'failed', 'cancelled'],
  discovering: ['capturing', 'succeeded', 'failed', 'cancelled'],
  capturing: ['extracting', 'succeeded', 'failed', 'cancelled'],
  extracting: ['normalizing', 'succeeded', 'failed', 'cancelled'],
  normalizing: ['identity_review', 'failed', 'cancelled'],
  identity_review: ['release_review', 'failed', 'cancelled'],
  release_review: ['publishing', 'failed', 'cancelled'],
  publishing: ['published', 'failed', 'cancelled'],
  published: [],
  succeeded: [],
  failed: [],
  cancelled: [],
} as const satisfies TransitionTable<RunState>

// The command vocabulary the ingest wire carries (design §5.2's commands):
// the five pipeline verbs. Kernel-first at the wire-contract cut: core/runs
// derives its CommandKind type from this schema and the frozen wire
// fixtures name the same values, so the pipeline and the server validate
// one vocabulary.
export const commandKindSchema = picklist(['discover', 'extract', 'reprocess', 'review', 'publish'])
export type CommandKind = InferOutput<typeof commandKindSchema>
