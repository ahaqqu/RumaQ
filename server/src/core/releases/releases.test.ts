import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { describePg, pgDb } from '../../../test-support/pg'
import {
  findModelRelease,
  findPipelineReleaseByRef,
  findPromptVersion,
  registerModelRelease,
  registerPipelineRelease,
  registerPromptVersion,
  ReleaseMetadataConflictError,
} from './index'

function hexDigest(label: string): string {
  return createHash('sha256').update(label).digest('hex')
}

describePg('releases provenance registry', () => {
  test('idempotent register and lookup for prompt_versions, model_releases, and pipeline_releases', async () => {
    const db = pgDb()
    const promptSha = hexDigest('superindo-extract-v2-1')
    const schemaSha = hexDigest('superindo-schema-v1')

    const pv1 = await registerPromptVersion(db.app, {
      promptKey: 'superindo_extract',
      version: 'v2.1',
      sha256Hex: promptSha,
      schemaVersion: 'v1',
      schemaSha256Hex: schemaSha,
    })
    const pv2 = await registerPromptVersion(db.app, {
      promptKey: 'superindo_extract',
      version: 'v2.1',
      sha256Hex: promptSha,
      schemaVersion: 'v1',
      schemaSha256Hex: schemaSha,
    })
    expect(pv2.id).toBe(pv1.id)
    expect(
      (await findPromptVersion(db.readonly, { promptKey: 'superindo_extract', version: 'v2.1' }))
        ?.id
    ).toBe(pv1.id)

    const conflictPrompt = await registerPromptVersion(db.app, {
      promptKey: 'superindo_extract',
      version: 'v2.1',
      sha256Hex: hexDigest('tampered'),
      schemaVersion: 'v1',
      schemaSha256Hex: schemaSha,
    }).catch((e) => e)
    expect(conflictPrompt).toBeInstanceOf(ReleaseMetadataConflictError)

    const mr1 = await registerModelRelease(db.app, {
      provider: 'google-ai-studio',
      model: 'gemini-4-hydrogen',
      thinkingLevel: 'high',
      pricingVersion: '2026-12-v1',
    })
    const mr2 = await registerModelRelease(db.app, {
      provider: 'google-ai-studio',
      model: 'gemini-4-hydrogen',
      thinkingLevel: 'high',
      pricingVersion: '2026-12-v1',
    })
    expect(mr2.id).toBe(mr1.id)
    expect(
      (
        await findModelRelease(db.readonly, {
          provider: 'google-ai-studio',
          model: 'gemini-4-hydrogen',
          thinkingLevel: 'high',
        })
      )?.id
    ).toBe(mr1.id)

    const pr1 = await registerPipelineRelease(db.app, {
      releaseRef: 'pipeline-2026-12-12',
      gitSha: 'e4132fba',
    })
    const pr2 = await registerPipelineRelease(db.app, {
      releaseRef: 'pipeline-2026-12-12',
      gitSha: 'e4132fba',
    })
    expect(pr2.id).toBe(pr1.id)
    expect((await findPipelineReleaseByRef(db.readonly, 'pipeline-2026-12-12'))?.gitSha).toBe(
      'e4132fba'
    )
  })
})
