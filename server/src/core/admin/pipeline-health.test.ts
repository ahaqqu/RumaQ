import { describe, expect, test } from 'bun:test'
import {
  PIPELINE_HEALTH_ANOMALY_FLAGS,
  evaluatePipelineHealthAnomalies,
  type PipelineHealthAnomalyInput,
} from './index'

const NOW = new Date('2026-12-28T10:00:00.000Z')
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

function makeInput(
  overrides: Partial<PipelineHealthAnomalyInput> = {}
): PipelineHealthAnomalyInput {
  return {
    source: {
      runMode: 'scheduled',
      publicVisibility: 'public',
    },
    activeCampaignCount: 1,
    openNonPromoFlagsCount: 0,
    stuckCapturingCount: 0,
    latestRevision: {
      coverageState: 'complete',
      createdAt: new Date(NOW.getTime() - 2 * DAY_MS),
    },
    latestRuns: {
      discover: null,
      extract: null,
      reprocess: null,
    },
    latestScheduledStatus: null,
    ...overrides,
  }
}

describe('evaluatePipelineHealthAnomalies', () => {
  test('returns empty array for a healthy scheduled public store', () => {
    expect(evaluatePipelineHealthAnomalies(makeInput(), NOW)).toEqual([])
  })

  test('no_active_campaign fires for public or scheduled stores only', () => {
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          source: { runMode: 'manual_only', publicVisibility: 'hidden' },
          activeCampaignCount: 0,
        }),
        NOW
      )
    ).toEqual([])
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          source: { runMode: 'disabled', publicVisibility: 'hidden' },
          activeCampaignCount: 0,
        }),
        NOW
      )
    ).toEqual([])
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          source: { runMode: 'manual_only', publicVisibility: 'public' },
          activeCampaignCount: 0,
        }),
        NOW
      )
    ).toEqual(['no_active_campaign'])
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          source: { runMode: 'scheduled', publicVisibility: 'hidden' },
          activeCampaignCount: 0,
          latestRevision: {
            coverageState: 'complete',
            createdAt: new Date(NOW.getTime() - DAY_MS),
          },
        }),
        NOW
      )
    ).toEqual(['no_active_campaign'])
  })

  test('no_recent_revision_7d respects exact 7d boundary and scheduled scope', () => {
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          source: { runMode: 'scheduled', publicVisibility: 'public' },
          latestRevision: {
            coverageState: 'complete',
            createdAt: new Date(NOW.getTime() - 7 * DAY_MS + 1),
          },
        }),
        NOW
      )
    ).toEqual([])
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          source: { runMode: 'scheduled', publicVisibility: 'public' },
          latestRevision: {
            coverageState: 'complete',
            createdAt: new Date(NOW.getTime() - 7 * DAY_MS - 1),
          },
        }),
        NOW
      )
    ).toEqual(['no_recent_revision_7d'])
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          source: { runMode: 'scheduled', publicVisibility: 'public' },
          latestRevision: null,
        }),
        NOW
      )
    ).toEqual(['no_recent_revision_7d'])
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          source: { runMode: 'manual_only', publicVisibility: 'public' },
          latestRevision: null,
        }),
        NOW
      )
    ).toEqual([])
  })

  test('partial_capture_stuck fires when stuckCapturingCount > 0', () => {
    expect(evaluatePipelineHealthAnomalies(makeInput({ stuckCapturingCount: 1 }), NOW)).toEqual([
      'partial_capture_stuck',
    ])
  })

  test('coverage_blocked fires for coverage_failed and review_required', () => {
    for (const coverageState of ['coverage_failed', 'review_required'] as const) {
      expect(
        evaluatePipelineHealthAnomalies(
          makeInput({
            latestRevision: {
              coverageState,
              createdAt: NOW,
            },
          }),
          NOW
        )
      ).toEqual(['coverage_blocked'])
    }
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          latestRevision: {
            coverageState: 'capturing',
            createdAt: NOW,
          },
        }),
        NOW
      )
    ).toEqual([])
  })

  test('open_non_promo_flags fires when openNonPromoFlagsCount > 0', () => {
    expect(evaluatePipelineHealthAnomalies(makeInput({ openNonPromoFlagsCount: 2 }), NOW)).toEqual([
      'open_non_promo_flags',
    ])
  })

  test('last_scheduled_failed ignores exit-0 statuses and flags failure statuses', () => {
    for (const status of ['ok', 'noop', 'skipped', 'paused_mid_run'] as const) {
      expect(
        evaluatePipelineHealthAnomalies(makeInput({ latestScheduledStatus: { status } }), NOW)
      ).toEqual([])
    }
    for (const status of [
      'error',
      'sentinel',
      'auto_publish_incomplete',
      'budget_aborted',
    ] as const) {
      expect(
        evaluatePipelineHealthAnomalies(makeInput({ latestScheduledStatus: { status } }), NOW)
      ).toEqual(['last_scheduled_failed'])
    }
  })

  test('last_run_non_terminal respects 6h boundary, terminal states, and legacy completion events', () => {
    // 6h - 1ms -> healthy
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          latestRuns: {
            discover: {
              status: 'capturing',
              quarantined: false,
              createdAt: new Date(NOW.getTime() - 6 * HOUR_MS + 1),
              latestEvent: null,
            },
            extract: null,
            reprocess: null,
          },
        }),
        NOW
      )
    ).toEqual([])

    // 6h + 1ms with no event -> flagged
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          latestRuns: {
            discover: null,
            extract: {
              status: 'queued',
              quarantined: false,
              createdAt: new Date(NOW.getTime() - 6 * HOUR_MS - 1),
              latestEvent: null,
            },
            reprocess: null,
          },
        }),
        NOW
      )
    ).toEqual(['last_run_non_terminal'])

    // Created >6h ago, but latestEvent is recent -> healthy
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          latestRuns: {
            discover: {
              status: 'capturing',
              quarantined: false,
              createdAt: new Date(NOW.getTime() - 10 * HOUR_MS),
              latestEvent: {
                eventType: 'discovery.manifest_registered',
                recordedAt: new Date(NOW.getTime() - 5 * HOUR_MS),
              },
            },
            extract: null,
            reprocess: null,
          },
        }),
        NOW
      )
    ).toEqual([])

    // Legacy completion events suppress false positives on stale non-terminal runs
    for (const [kind, eventType] of [
      ['discover', 'discovery.completed'],
      ['extract', 'extraction.completed'],
      ['reprocess', 'reprocess.completed'],
    ] as const) {
      expect(
        evaluatePipelineHealthAnomalies(
          makeInput({
            latestRuns: {
              discover: null,
              extract: null,
              reprocess: null,
              [kind]: {
                status: kind === 'discover' ? 'capturing' : 'queued',
                quarantined: false,
                createdAt: new Date(NOW.getTime() - 24 * HOUR_MS),
                latestEvent: {
                  eventType,
                  recordedAt: new Date(NOW.getTime() - 24 * HOUR_MS),
                },
              },
            },
          }),
          NOW
        )
      ).toEqual([])
    }

    // Terminal statuses never trigger last_run_non_terminal
    for (const status of ['published', 'succeeded', 'failed', 'cancelled']) {
      expect(
        evaluatePipelineHealthAnomalies(
          makeInput({
            latestRuns: {
              discover: {
                status,
                quarantined: false,
                createdAt: new Date(NOW.getTime() - 48 * HOUR_MS),
                latestEvent: null,
              },
              extract: null,
              reprocess: null,
            },
          }),
          NOW
        )
      ).toEqual([])
    }
  })

  test('run_quarantined fires when any latest run is quarantined', () => {
    expect(
      evaluatePipelineHealthAnomalies(
        makeInput({
          latestRuns: {
            discover: null,
            extract: null,
            reprocess: {
              status: 'failed',
              quarantined: true,
              createdAt: NOW,
              latestEvent: null,
            },
          },
        }),
        NOW
      )
    ).toEqual(['run_quarantined'])
  })

  test('emits all 8 flags simultaneously in exact deterministic design order', () => {
    const flags = evaluatePipelineHealthAnomalies(
      {
        source: { runMode: 'scheduled', publicVisibility: 'public' },
        activeCampaignCount: 0,
        openNonPromoFlagsCount: 3,
        stuckCapturingCount: 1,
        latestRevision: {
          coverageState: 'review_required',
          createdAt: new Date(NOW.getTime() - 8 * DAY_MS),
        },
        latestRuns: {
          discover: {
            status: 'capturing',
            quarantined: true,
            createdAt: new Date(NOW.getTime() - 8 * HOUR_MS),
            latestEvent: {
              eventType: 'run.state_changed',
              recordedAt: new Date(NOW.getTime() - 7 * HOUR_MS),
            },
          },
          extract: null,
          reprocess: null,
        },
        latestScheduledStatus: { status: 'sentinel' },
      },
      NOW
    )
    expect(flags).toEqual([...PIPELINE_HEALTH_ANOMALY_FLAGS])
    expect(flags).toEqual([
      'no_active_campaign',
      'no_recent_revision_7d',
      'partial_capture_stuck',
      'coverage_blocked',
      'open_non_promo_flags',
      'last_scheduled_failed',
      'last_run_non_terminal',
      'run_quarantined',
    ])
  })
})
