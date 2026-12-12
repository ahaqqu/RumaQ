import { newId } from '../../domain'
import {
  findModelRelease,
  findPipelineReleaseByRef,
  findPromptVersion,
  insertModelReleaseIfAbsent,
  insertPipelineReleaseIfAbsent,
  insertPromptVersionIfAbsent,
  type ModelProvider,
  type ModelReleaseRow,
  type PipelineReleaseRow,
  type PromptVersionRow,
  type ReleasesSql,
  type ReleasesSqlOrTx,
  type ThinkingLevel,
} from './repository'

export class ReleaseMetadataConflictError extends Error {
  readonly name = 'ReleaseMetadataConflictError'

  constructor(message: string) {
    super(message)
  }
}

export async function registerPromptVersion(
  sql: ReleasesSqlOrTx,
  input: {
    id?: string
    promptKey: string
    version: string
    sha256Hex: string
    schemaVersion: string
    schemaSha256Hex: string
  }
): Promise<PromptVersionRow> {
  const inserted = await insertPromptVersionIfAbsent(sql, {
    id: input.id ?? newId(),
    promptKey: input.promptKey,
    version: input.version,
    sha256Hex: input.sha256Hex.toLowerCase(),
    schemaVersion: input.schemaVersion,
    schemaSha256Hex: input.schemaSha256Hex.toLowerCase(),
  })
  if (inserted !== null) return inserted

  const existing = await findPromptVersion(sql, {
    promptKey: input.promptKey,
    version: input.version,
  })
  if (existing === null) {
    throw new Error(`prompt version (${input.promptKey}, ${input.version}) missing after conflict`)
  }
  if (
    existing.sha256Hex !== input.sha256Hex.toLowerCase() ||
    existing.schemaVersion !== input.schemaVersion ||
    existing.schemaSha256Hex !== input.schemaSha256Hex.toLowerCase()
  ) {
    throw new ReleaseMetadataConflictError(
      `prompt version (${input.promptKey}, ${input.version}) already registered with different hashes/schema`
    )
  }
  return existing
}

export async function registerModelRelease(
  sql: ReleasesSqlOrTx,
  input: {
    id?: string
    provider: ModelProvider
    model: string
    thinkingLevel?: ThinkingLevel
    pricingVersion: string
  }
): Promise<ModelReleaseRow> {
  const thinkingLevel = input.thinkingLevel ?? ''
  const inserted = await insertModelReleaseIfAbsent(sql, {
    id: input.id ?? newId(),
    provider: input.provider,
    model: input.model,
    thinkingLevel,
    pricingVersion: input.pricingVersion,
  })
  if (inserted !== null) return inserted

  const existing = await findModelRelease(sql, {
    provider: input.provider,
    model: input.model,
    thinkingLevel,
  })
  if (existing === null) {
    throw new Error(
      `model release (${input.provider}, ${input.model}, ${thinkingLevel}) missing after conflict`
    )
  }
  if (existing.pricingVersion !== input.pricingVersion) {
    throw new ReleaseMetadataConflictError(
      `model release (${input.provider}, ${input.model}, ${thinkingLevel}) already registered with pricing_version=${existing.pricingVersion}`
    )
  }
  return existing
}

export async function registerPipelineRelease(
  sql: ReleasesSqlOrTx,
  input: {
    id?: string
    releaseRef: string
    gitSha: string
  }
): Promise<PipelineReleaseRow> {
  const inserted = await insertPipelineReleaseIfAbsent(sql, {
    id: input.id ?? newId(),
    releaseRef: input.releaseRef,
    gitSha: input.gitSha,
  })
  if (inserted !== null) return inserted

  const existing = await findPipelineReleaseByRef(sql, input.releaseRef)
  if (existing === null) {
    throw new Error(`pipeline release ${input.releaseRef} missing after conflict`)
  }
  if (existing.gitSha !== input.gitSha) {
    throw new ReleaseMetadataConflictError(
      `pipeline release ${input.releaseRef} already registered with git_sha=${existing.gitSha}`
    )
  }
  return existing
}

/**
 * Atomically registers or verifies any combination of prompt version, model
 * release, and pipeline release in a single transaction.
 */
export async function registerReleaseBundle(
  sql: ReleasesSql,
  input: {
    promptVersion?: {
      promptKey: string
      version: string
      sha256Hex: string
      schemaVersion: string
      schemaSha256Hex: string
    }
    modelRelease?: {
      provider: ModelProvider
      model: string
      thinkingLevel?: ThinkingLevel
      pricingVersion: string
    }
    pipelineRelease?: {
      releaseRef: string
      gitSha: string
    }
  }
): Promise<{
  promptVersion: PromptVersionRow | null
  modelRelease: ModelReleaseRow | null
  pipelineRelease: PipelineReleaseRow | null
}> {
  return sql.begin(async (tx) => {
    const promptVersion = input.promptVersion
      ? await registerPromptVersion(tx, input.promptVersion)
      : null
    const modelRelease = input.modelRelease
      ? await registerModelRelease(tx, input.modelRelease)
      : null
    const pipelineRelease = input.pipelineRelease
      ? await registerPipelineRelease(tx, input.pipelineRelease)
      : null
    return { promptVersion, modelRelease, pipelineRelease }
  })
}
