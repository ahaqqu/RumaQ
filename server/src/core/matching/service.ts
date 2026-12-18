import {
  newId,
  normalizeBrand,
  normalizeForm,
  normalizeName,
  normalizeVariant,
  parseSizeTuple,
  resolveIdentityMatch,
  type CanonicalSizeUnit,
  type EvaluatedMatchCandidate,
  type IdentityDisposition,
  type MatchCandidateInput,
  type MatchItemInput,
} from '../../domain'
import {
  findExactActiveAlias,
  hasIdentityMatchCandidatesForStage,
  insertIdentityMatchCandidate,
  insertProductAlias,
  markProductAliasRevoked,
  searchTrigramCandidates,
  type IdentityMatchCandidateRow,
  type IdentityMatchStage,
  type MatchingSqlOrTx,
  type ProductAliasRow,
} from './repository'

export class AliasDecisionRequiredError extends Error {
  readonly name = 'AliasDecisionRequiredError'

  constructor() {
    super('creating a product alias requires a human decisionId and approvedBy')
  }
}

export class AliasRevocationError extends Error {
  readonly name = 'AliasRevocationError'

  constructor(aliasId: string) {
    super(`product alias ${aliasId} does not exist or is already revoked`)
  }
}

export interface EvaluateItemMatchInput extends MatchItemInput {
  aliasRawName?: string | null
  retailerId?: string | null
  minSimilarity?: number
  maxCandidates?: number
}

export interface EvaluateItemMatchResult {
  identityDisposition: IdentityDisposition
  matchedProductId: string | null
  exactAliasMatched: boolean
  evaluatedCandidates: EvaluatedMatchCandidate[]
}

function buildProductSearchText(rawName: string, rawBrand?: string | null): string {
  const normName = normalizeName(rawName)
  const normBrand = normalizeBrand(rawBrand)
  if (!normBrand) return normName
  const nameTokens = new Set(normName.split(' ').filter(Boolean))
  const brandTokens = normBrand.split(' ').filter(Boolean)
  const hasBrand = brandTokens.length > 0 && brandTokens.every((t) => nameTokens.has(t))
  return hasBrand ? normName : `${normBrand} ${normName}`.trim()
}

export async function evaluateItemMatch(
  sql: MatchingSqlOrTx,
  input: EvaluateItemMatchInput
): Promise<EvaluateItemMatchResult> {
  const normalizedCanonicalName = normalizeName(input.rawName)
  const normalizedAlias = normalizeName(input.aliasRawName ?? input.rawName)
  const parsedSize = parseSizeTuple(
    {
      raw: input.sizeRaw,
      value: input.sizeValue,
      unit: input.sizeUnit,
      packCount: input.packCount,
    },
    input.rawName
  )
  const form = normalizeForm(input.form, input.rawName)
  const variant = normalizeVariant(input.variant)
  const retailerId = input.retailerId ?? null

  let exactAlias = await findExactActiveAlias(sql, {
    retailerId,
    normalizedAlias,
    sizeValue: parsedSize?.sizeValue ?? null,
    sizeUnit: parsedSize?.sizeUnit ?? null,
    packCount: parsedSize?.packCount ?? 1,
    form,
    variant,
  })
  if (exactAlias === null && input.aliasRawName && normalizedCanonicalName !== normalizedAlias) {
    exactAlias = await findExactActiveAlias(sql, {
      retailerId,
      normalizedAlias: normalizedCanonicalName,
      sizeValue: parsedSize?.sizeValue ?? null,
      sizeUnit: parsedSize?.sizeUnit ?? null,
      packCount: parsedSize?.packCount ?? 1,
      form,
      variant,
    })
  }

  const searchText = buildProductSearchText(input.rawName, input.rawBrand)
  const trgmRows = await searchTrigramCandidates(sql, {
    searchText,
    aliasSearchText: normalizedAlias,
    retailerId,
    minSimilarity: input.minSimilarity ?? 0.25,
    limit: input.maxCandidates ?? 5,
  })

  const mergedByProductId = new Map<string, MatchCandidateInput>()
  if (exactAlias !== null) {
    mergedByProductId.set(exactAlias.productId, exactAlias)
  }
  for (const row of trgmRows) {
    if (!mergedByProductId.has(row.productId)) {
      mergedByProductId.set(row.productId, row)
    }
  }

  const candidates = [...mergedByProductId.values()].slice(0, input.maxCandidates ?? 5)
  const { decision, evaluatedCandidates } = resolveIdentityMatch(input, candidates)

  return {
    identityDisposition: decision.identityDisposition,
    matchedProductId: decision.matchedProductId,
    exactAliasMatched: exactAlias !== null,
    evaluatedCandidates,
  }
}

export async function recordIdentityMatchCandidates(
  sql: MatchingSqlOrTx,
  extractionItemId: string,
  candidates: readonly EvaluatedMatchCandidate[],
  matchStage: IdentityMatchStage = 'raw_ocr'
): Promise<IdentityMatchCandidateRow[]> {
  if (
    matchStage === 'canonicalized' &&
    (await hasIdentityMatchCandidatesForStage(sql, extractionItemId, matchStage))
  ) {
    return []
  }
  const inserted: IdentityMatchCandidateRow[] = []
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]!
    const row = await insertIdentityMatchCandidate(sql, {
      id: newId(),
      extractionItemId,
      candidateProductId: c.productId,
      matchStage,
      rank: i + 1,
      trgmSimilarity: c.trgmSimilarity,
      aliasSimilarity: c.aliasSimilarity,
      blockingPassed: c.blockingPassed,
      blockingReasons: c.blockingReasons,
    })
    inserted.push(row)
  }
  return inserted
}

export async function createProductAlias(
  sql: MatchingSqlOrTx,
  input: {
    id?: string
    productId: string
    retailerId?: string | null
    rawAlias: string
    sizeValue?: number | null
    sizeUnit?: CanonicalSizeUnit | null
    packCount?: number
    form?: string | null
    variant?: string | null
    approvedBy: string
    decisionId: string
  }
): Promise<ProductAliasRow> {
  if (!input.decisionId || !input.approvedBy) {
    throw new AliasDecisionRequiredError()
  }
  const normalizedAlias = normalizeName(input.rawAlias)
  if (!normalizedAlias) {
    throw new Error('rawAlias must normalize to a non-empty alias')
  }
  return insertProductAlias(sql, {
    id: input.id ?? newId(),
    productId: input.productId,
    retailerId: input.retailerId ?? null,
    rawAlias: input.rawAlias,
    normalizedAlias,
    sizeValue: input.sizeValue ?? null,
    sizeUnit: input.sizeUnit ?? null,
    packCount: input.packCount ?? 1,
    form: normalizeForm(input.form),
    variant: normalizeVariant(input.variant),
    approvedBy: input.approvedBy,
    decisionId: input.decisionId,
  })
}

export async function revokeProductAlias(
  sql: MatchingSqlOrTx,
  input: { aliasId: string; revokedBy: string }
): Promise<ProductAliasRow> {
  const updated = await markProductAliasRevoked(sql, input)
  if (updated === null) {
    throw new AliasRevocationError(input.aliasId)
  }
  return updated
}
