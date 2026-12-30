import type { IngestMarketBenchmarksRequest, IngestMarketBenchmarksResponse } from '../../contract'
import { canonicalJson, digestsEqual, sha256Hex } from '../../platform/crypto'
import {
  CLIENT_ID_PIPELINE,
  IdempotencyConflictError,
  findIngestRequest,
  insertIngestRequest,
} from '../ingest'
import {
  CROSS_SOURCE_CONFIRM_WINDOW_DAYS,
  INGEST_MAX_AGE_DAYS,
  JUMP_LOOKBACK_DAYS,
  PUBLIC_ACTIVE_WINDOW_DAYS,
  calendarDayDiff,
  evaluateIngestBatchGates,
  isStrictCalendarDate,
  resolveAreaBenchmarks,
  resolveCommodityBenchmarkDetail,
  resolveProductBenchmarksFromRows,
  shiftIsoDate,
} from './gates'
import { matchProductsToCommodities } from './matcher'
import {
  findCommodityBySlugTx,
  isPostgresUniqueViolation,
  listCommoditiesTx,
  listCommodityProductLinksTx,
  listMatchableProductsTx,
  listPublicAcceptedBenchmarksTx,
  listPublicAcceptedCommodityHistoryTx,
  listRecentAcceptedBenchmarksForIngestTx,
  lockMarketBenchmarksIngestTx,
  readMarketBenchmarksVersionClockTx,
  readTodayWibDateTx,
  syncDeterministicCommodityLinksTx,
  upsertMarketBenchmarksTx,
  type MarketBenchmarkSql,
  type MarketBenchmarkSqlOrTx,
  type MarketBenchmarkTx,
} from './repository'
import type {
  CommodityRecord,
  JabodetabekAreaCode,
  MarketBenchmarkHistoryDays,
  MarketBenchmarkReadEnvelope,
  PublicMarketBenchmarkDetailResponse,
  PublicMarketBenchmarksResponse,
  PublicProductMarketBenchmark,
} from './types'

const MAX_INGEST_ATTEMPTS = 3

export async function refreshDeterministicCommodityLinksTx(
  tx: MarketBenchmarkTx,
  commoditiesInput?: readonly CommodityRecord[]
): Promise<number> {
  const commodities = commoditiesInput ?? (await listCommoditiesTx(tx))
  const products = await listMatchableProductsTx(tx)
  const links = matchProductsToCommodities(products, commodities)
  return syncDeterministicCommodityLinksTx(tx, links)
}

export interface IngestMarketBenchmarksInput {
  readonly idempotencyKey: string
  readonly route: string
  readonly body: IngestMarketBenchmarksRequest
  readonly now?: Date
}

export interface IngestMarketBenchmarksResult {
  readonly status: number
  readonly body: IngestMarketBenchmarksResponse
}

export async function ingestMarketBenchmarks(
  sql: MarketBenchmarkSql,
  input: IngestMarketBenchmarksInput
): Promise<IngestMarketBenchmarksResult> {
  const requestHash = Buffer.from(sha256Hex(input.route + '\n' + canonicalJson(input.body)), 'hex')
  const requestHashHex = requestHash.toString('hex')

  const prior = await findIngestRequest(sql, {
    clientId: CLIENT_ID_PIPELINE,
    idempotencyKey: input.idempotencyKey,
  })
  if (prior !== null) {
    if (!digestsEqual(prior.requestHashHex, requestHashHex)) {
      throw new IdempotencyConflictError(input.idempotencyKey)
    }
    return {
      status: prior.responseStatus,
      body: prior.responseBody as IngestMarketBenchmarksResponse,
    }
  }

  for (let attempt = 1; attempt <= MAX_INGEST_ATTEMPTS; attempt++) {
    try {
      return await sql.begin(async (tx) => {
        // Serialize concurrent ingest transactions so jump-gate history reads and
        // deterministic link syncs never interleave or deadlock on commodity_product_links.
        await lockMarketBenchmarksIngestTx(tx)

        const existingInTx = await findIngestRequest(tx, {
          clientId: CLIENT_ID_PIPELINE,
          idempotencyKey: input.idempotencyKey,
        })
        if (existingInTx !== null) {
          if (!digestsEqual(existingInTx.requestHashHex, requestHashHex)) {
            throw new IdempotencyConflictError(input.idempotencyKey)
          }
          return {
            status: existingInTx.responseStatus,
            body: existingInTx.responseBody as IngestMarketBenchmarksResponse,
          }
        }

        const [todayWib, commodities] = await Promise.all([
          readTodayWibDateTx(tx, input.now),
          listCommoditiesTx(tx),
        ])
        const commoditiesBySlug = new Map(commodities.map((c) => [c.slug, c]))

        // Bound lookback strictly to in-window dates so extreme stale/future inputs
        // (e.g. 0001-01-01 or 9999-12-31) never overflow PG dates or scan years of history.
        const inWindowDates = input.body.observations
          .map((o) => o.observedDate)
          .filter((d) => {
            if (!isStrictCalendarDate(d)) return false
            const age = calendarDayDiff(todayWib, d)
            return age >= 0 && age <= INGEST_MAX_AGE_DAYS
          })
          .sort()

        const priorAccepted =
          inWindowDates.length === 0
            ? []
            : await listRecentAcceptedBenchmarksForIngestTx(tx, {
                minObservedDate: shiftIsoDate(inWindowDates[0]!, -JUMP_LOOKBACK_DAYS),
                maxObservedDate: shiftIsoDate(
                  inWindowDates[inWindowDates.length - 1]!,
                  CROSS_SOURCE_CONFIRM_WINDOW_DAYS
                ),
              })

        const evaluated = evaluateIngestBatchGates({
          observations: input.body.observations,
          commoditiesBySlug,
          priorAccepted,
          todayWib,
        })

        await upsertMarketBenchmarksTx(tx, evaluated.persistedRows)
        const linkedProductsCount = await refreshDeterministicCommodityLinksTx(tx, commodities)

        const responseBody: IngestMarketBenchmarksResponse = {
          receivedCount: evaluated.receivedCount,
          acceptedCount: evaluated.acceptedCount,
          quarantinedCount: evaluated.quarantinedCount,
          rejectedFutureCount: evaluated.rejectedFutureCount,
          rejectedStaleCount: evaluated.rejectedStaleCount,
          unknownCommodityCount: evaluated.unknownCommodityCount,
          linkedProductsCount,
          quarantined: evaluated.quarantined,
        }

        await insertIngestRequest(tx, {
          clientId: CLIENT_ID_PIPELINE,
          idempotencyKey: input.idempotencyKey,
          requestHash,
          route: input.route,
          body: input.body,
          responseStatus: 200,
          responseBody,
          runId: null,
        })

        return { status: 200, body: responseBody }
      })
    } catch (error) {
      if (isPostgresUniqueViolation(error)) {
        const stored = await findIngestRequest(sql, {
          clientId: CLIENT_ID_PIPELINE,
          idempotencyKey: input.idempotencyKey,
        })
        if (stored !== null) {
          if (!digestsEqual(stored.requestHashHex, requestHashHex)) {
            throw new IdempotencyConflictError(input.idempotencyKey)
          }
          return {
            status: stored.responseStatus,
            body: stored.responseBody as IngestMarketBenchmarksResponse,
          }
        }
        if (attempt < MAX_INGEST_ATTEMPTS) {
          continue
        }
      }
      throw error
    }
  }

  throw new Error('exhausted retries ingesting market benchmarks')
}

export async function getPublicMarketBenchmarks(
  sql: MarketBenchmarkSql,
  input: {
    area?: JabodetabekAreaCode
    asOf?: string
    now?: Date
  } = {}
): Promise<MarketBenchmarkReadEnvelope<PublicMarketBenchmarksResponse>> {
  const area: JabodetabekAreaCode = input.area ?? 'dki-jakarta'
  return sql.begin('read only', async (tx) => {
    const clock = await readMarketBenchmarksVersionClockTx(tx, input.asOf, input.now)
    const [commodities, acceptedRows] = await Promise.all([
      listCommoditiesTx(tx),
      listPublicAcceptedBenchmarksTx(tx, {
        areaCode: area,
        effectiveAsOf: clock.effectiveAsOf,
      }),
    ])
    const data = resolveAreaBenchmarks({
      commodities,
      acceptedRows,
      area,
      asOfDate: clock.effectiveAsOf,
      nextTransitionAt: clock.nextTransitionAt,
    })
    const digest = sha256Hex(
      `mb-v1|${clock.benchVer}|${clock.commVer}|${clock.jakartaDate}|${clock.effectiveAsOf}|${area}`
    )
    return {
      data,
      etag: `W/"${digest.slice(0, 24)}"`,
      nextTransitionAt: clock.nextTransitionAt,
    }
  })
}

export async function getPublicMarketBenchmarkBySlug(
  sql: MarketBenchmarkSql,
  input: {
    slug: string
    area?: JabodetabekAreaCode
    days?: MarketBenchmarkHistoryDays
    asOf?: string
    now?: Date
  }
): Promise<MarketBenchmarkReadEnvelope<PublicMarketBenchmarkDetailResponse> | null> {
  const area: JabodetabekAreaCode = input.area ?? 'dki-jakarta'
  const days: MarketBenchmarkHistoryDays = input.days ?? 30
  return sql.begin('read only', async (tx) => {
    const [commodity, clock] = await Promise.all([
      findCommodityBySlugTx(tx, input.slug),
      readMarketBenchmarksVersionClockTx(tx, input.asOf, input.now),
    ])
    if (commodity === null) {
      return null
    }
    const lookbackDays = Math.max(days - 1, PUBLIC_ACTIVE_WINDOW_DAYS)
    const minObservedDate = shiftIsoDate(clock.effectiveAsOf, -lookbackDays)
    const acceptedRows = await listPublicAcceptedCommodityHistoryTx(tx, {
      areaCode: area,
      commodityId: commodity.id,
      minObservedDate,
      effectiveAsOf: clock.effectiveAsOf,
    })
    const data = resolveCommodityBenchmarkDetail({
      commodity,
      acceptedRows,
      area,
      asOfDate: clock.effectiveAsOf,
      nextTransitionAt: clock.nextTransitionAt,
      days,
    })
    const digest = sha256Hex(
      `mb-detail-v1|${clock.benchVer}|${clock.commVer}|${clock.jakartaDate}|${clock.effectiveAsOf}|${input.slug}|${area}|${days}`
    )
    return {
      data,
      etag: `W/"${digest.slice(0, 24)}"`,
      nextTransitionAt: clock.nextTransitionAt,
    }
  })
}

export async function resolveProductMarketBenchmarksTx(
  tx: MarketBenchmarkSqlOrTx,
  input: {
    productIds: readonly string[]
    areaCode?: JabodetabekAreaCode
    effectiveAsOf: string
  }
): Promise<Map<string, PublicProductMarketBenchmark>> {
  if (input.productIds.length === 0) return new Map()
  const areaCode: JabodetabekAreaCode = input.areaCode ?? 'dki-jakarta'
  const links = await listCommodityProductLinksTx(tx, input.productIds)
  if (links.length === 0) return new Map()

  const commodityIds = [...new Set(links.map((l) => l.commodityId))]
  const acceptedRows = await listPublicAcceptedBenchmarksTx(tx, {
    areaCode,
    effectiveAsOf: input.effectiveAsOf,
    commodityIds,
    retailOnly: true,
  })
  return resolveProductBenchmarksFromRows({
    links,
    acceptedRows,
    areaCode,
    asOfDate: input.effectiveAsOf,
  })
}
