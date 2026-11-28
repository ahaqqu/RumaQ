import { picklist } from 'valibot'
import type { InferOutput } from 'valibot'
import type { TransitionTable } from './machine'

// Design §5.2: queued → discovering → capturing → extracting → normalizing
// → identity_review → release_review → publishing → published, with
// ↘ failed / cancelled at a checkpoint. Checkpoints begin after discovery;
// `queued` has reached none yet, so it has only one move. `published`,
// `failed` and `cancelled` are terminal.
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
  'failed',
  'cancelled',
])
export type RunState = InferOutput<typeof runStateSchema>

export const runTransitions = {
  queued: ['discovering'],
  discovering: ['capturing', 'failed', 'cancelled'],
  capturing: ['extracting', 'failed', 'cancelled'],
  extracting: ['normalizing', 'failed', 'cancelled'],
  normalizing: ['identity_review', 'failed', 'cancelled'],
  identity_review: ['release_review', 'failed', 'cancelled'],
  release_review: ['publishing', 'failed', 'cancelled'],
  publishing: ['published', 'failed', 'cancelled'],
  published: [],
  failed: [],
  cancelled: [],
} as const satisfies TransitionTable<RunState>
