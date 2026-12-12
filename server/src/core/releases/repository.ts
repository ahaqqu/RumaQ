import type { Sql, TransactionSql } from 'postgres'

// The releases tables' only SQL home (architecture rule R3).
export type ReleasesSql = Sql
export type ReleasesTx = TransactionSql
export type ReleasesSqlOrTx = Sql | TransactionSql
export type { Sql, TransactionSql } from 'postgres'

export type ModelProvider = 'google-ai-studio' | 'google_ai'
export type ThinkingLevel = '' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'

export interface PromptVersionRow {
  id: string
  promptKey: string
  version: string
  sha256Hex: string
  schemaVersion: string
  schemaSha256Hex: string
  createdAt: Date
}

export interface ModelReleaseRow {
  id: string
  provider: ModelProvider
  model: string
  thinkingLevel: ThinkingLevel
  pricingVersion: string
  createdAt: Date
}

export interface PipelineReleaseRow {
  id: string
  releaseRef: string
  gitSha: string
  createdAt: Date
}

function mapPromptVersion(row: unknown): PromptVersionRow | null {
  const r = row as
    | {
        id: string
        prompt_key: string
        version: string
        sha256_hex: string
        schema_version: string
        schema_sha256_hex: string
        created_at: Date
      }
    | undefined
  if (!r) return null
  return {
    id: r.id,
    promptKey: r.prompt_key,
    version: r.version,
    sha256Hex: r.sha256_hex,
    schemaVersion: r.schema_version,
    schemaSha256Hex: r.schema_sha256_hex,
    createdAt: new Date(r.created_at),
  }
}

function mapModelRelease(row: unknown): ModelReleaseRow | null {
  const r = row as
    | {
        id: string
        provider: ModelProvider
        model: string
        thinking_level: ThinkingLevel
        pricing_version: string
        created_at: Date
      }
    | undefined
  if (!r) return null
  return {
    id: r.id,
    provider: r.provider,
    model: r.model,
    thinkingLevel: r.thinking_level,
    pricingVersion: r.pricing_version,
    createdAt: new Date(r.created_at),
  }
}

function mapPipelineRelease(row: unknown): PipelineReleaseRow | null {
  const r = row as
    | {
        id: string
        release_ref: string
        git_sha: string
        created_at: Date
      }
    | undefined
  if (!r) return null
  return {
    id: r.id,
    releaseRef: r.release_ref,
    gitSha: r.git_sha,
    createdAt: new Date(r.created_at),
  }
}

export async function insertPromptVersionIfAbsent(
  sql: ReleasesSqlOrTx,
  row: {
    id: string
    promptKey: string
    version: string
    sha256Hex: string
    schemaVersion: string
    schemaSha256Hex: string
  }
): Promise<PromptVersionRow | null> {
  const rows = await sql`
    insert into app.prompt_versions
      (id, prompt_key, version, sha256, schema_version, schema_sha256)
    values (
      ${row.id}::uuid,
      ${row.promptKey},
      ${row.version},
      ${Buffer.from(row.sha256Hex, 'hex')}::bytea,
      ${row.schemaVersion},
      ${Buffer.from(row.schemaSha256Hex, 'hex')}::bytea
    )
    on conflict (prompt_key, version) do nothing
    returning id, prompt_key, version, encode(sha256, 'hex') as sha256_hex,
              schema_version, encode(schema_sha256, 'hex') as schema_sha256_hex, created_at`
  return mapPromptVersion(rows[0])
}

export async function findPromptVersion(
  sql: ReleasesSqlOrTx,
  { promptKey, version }: { promptKey: string; version: string }
): Promise<PromptVersionRow | null> {
  const rows = await sql`
    select id, prompt_key, version, encode(sha256, 'hex') as sha256_hex,
           schema_version, encode(schema_sha256, 'hex') as schema_sha256_hex, created_at
    from app.prompt_versions
    where prompt_key = ${promptKey} and version = ${version}`
  return mapPromptVersion(rows[0])
}

export async function findPromptVersionById(
  sql: ReleasesSqlOrTx,
  id: string
): Promise<PromptVersionRow | null> {
  const rows = await sql`
    select id, prompt_key, version, encode(sha256, 'hex') as sha256_hex,
           schema_version, encode(schema_sha256, 'hex') as schema_sha256_hex, created_at
    from app.prompt_versions
    where id = ${id}::uuid`
  return mapPromptVersion(rows[0])
}

export async function insertModelReleaseIfAbsent(
  sql: ReleasesSqlOrTx,
  row: {
    id: string
    provider: ModelProvider
    model: string
    thinkingLevel: ThinkingLevel
    pricingVersion: string
  }
): Promise<ModelReleaseRow | null> {
  const rows = await sql`
    insert into app.model_releases
      (id, provider, model, thinking_level, pricing_version)
    values (
      ${row.id}::uuid,
      ${row.provider},
      ${row.model},
      ${row.thinkingLevel},
      ${row.pricingVersion}
    )
    on conflict (provider, model, thinking_level) do nothing
    returning id, provider, model, thinking_level, pricing_version, created_at`
  return mapModelRelease(rows[0])
}

export async function findModelRelease(
  sql: ReleasesSqlOrTx,
  {
    provider,
    model,
    thinkingLevel,
  }: { provider: ModelProvider; model: string; thinkingLevel: ThinkingLevel }
): Promise<ModelReleaseRow | null> {
  const rows = await sql`
    select id, provider, model, thinking_level, pricing_version, created_at
    from app.model_releases
    where provider = ${provider} and model = ${model} and thinking_level = ${thinkingLevel}`
  return mapModelRelease(rows[0])
}

export async function findModelReleaseById(
  sql: ReleasesSqlOrTx,
  id: string
): Promise<ModelReleaseRow | null> {
  const rows = await sql`
    select id, provider, model, thinking_level, pricing_version, created_at
    from app.model_releases
    where id = ${id}::uuid`
  return mapModelRelease(rows[0])
}

export async function insertPipelineReleaseIfAbsent(
  sql: ReleasesSqlOrTx,
  row: { id: string; releaseRef: string; gitSha: string }
): Promise<PipelineReleaseRow | null> {
  const rows = await sql`
    insert into app.pipeline_releases (id, release_ref, git_sha)
    values (${row.id}::uuid, ${row.releaseRef}, ${row.gitSha})
    on conflict (release_ref) do nothing
    returning id, release_ref, git_sha, created_at`
  return mapPipelineRelease(rows[0])
}

export async function findPipelineReleaseByRef(
  sql: ReleasesSqlOrTx,
  releaseRef: string
): Promise<PipelineReleaseRow | null> {
  const rows = await sql`
    select id, release_ref, git_sha, created_at
    from app.pipeline_releases
    where release_ref = ${releaseRef}`
  return mapPipelineRelease(rows[0])
}

export async function findPipelineReleaseById(
  sql: ReleasesSqlOrTx,
  id: string
): Promise<PipelineReleaseRow | null> {
  const rows = await sql`
    select id, release_ref, git_sha, created_at
    from app.pipeline_releases
    where id = ${id}::uuid`
  return mapPipelineRelease(rows[0])
}
