import { Context, Effect } from 'effect'

import {
    runtimeMetricsCatalogSchema,
    runtimeMetricsScrapeSchema,
    runtimeMetricsSeriesSchema,
    type runtimeMetricRangeSchema,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeMetricsCatalog,
    type RuntimeMetricsScrape,
    type RuntimeMetricsSeries,
    type RuntimeMetricsSeriesQuery,
} from './runtime-domain-gateway.service'

import type { z } from 'zod/v4'

type MetricRange = z.infer<typeof runtimeMetricRangeSchema>

const METRIC_RANGES: readonly string[] = ['1h', '6h', '24h', '7d', '30d']

export class RuntimeMetricsInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeMetricsInvalidArgumentError'
    }
}

export type RuntimeMetricsSeriesQueryInput = {
    readonly metric: string
    readonly range?: MetricRange
    readonly stepSeconds?: number
    readonly from?: Date | string
    readonly to?: Date | string
    readonly labels?: string
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateLabels(raw: string | undefined): void {
    if (raw === undefined) return
    const trimmed = raw.trim()
    if (trimmed === '') {
        throw new RuntimeMetricsInvalidArgumentError(
            'invalid_labels',
            'Metric labels must be a JSON object of string values'
        )
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(trimmed) as unknown
    } catch {
        throw new RuntimeMetricsInvalidArgumentError(
            'invalid_labels',
            'Metric labels must be a JSON object of string values'
        )
    }
    if (!isPlainRecord(parsed)) {
        throw new RuntimeMetricsInvalidArgumentError(
            'invalid_labels',
            'Metric labels must be a JSON object of string values'
        )
    }
    for (const value of Object.values(parsed)) {
        if (typeof value !== 'string') {
            throw new RuntimeMetricsInvalidArgumentError(
                'invalid_labels',
                'Metric labels must be a JSON object of string values'
            )
        }
    }
}

function parseQueryDate(value: Date | string | undefined): Date | undefined {
    if (value === undefined) return undefined
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) {
        throw new RuntimeMetricsInvalidArgumentError(
            'invalid_range',
            'Metric series time range is invalid'
        )
    }
    return date
}

function normalizeSeriesQuery(
    query: RuntimeMetricsSeriesQueryInput
): RuntimeMetricsSeriesQuery {
    const metric = typeof query.metric === 'string' ? query.metric.trim() : ''
    if (metric === '' || metric.length > 128) {
        throw new RuntimeMetricsInvalidArgumentError(
            'invalid_metric',
            'Metric name is required'
        )
    }
    const range = query.range ?? '1h'
    if (!METRIC_RANGES.includes(range)) {
        throw new RuntimeMetricsInvalidArgumentError(
            'invalid_range',
            'Metric series range is invalid'
        )
    }
    if (query.stepSeconds !== undefined) {
        if (
            !Number.isInteger(query.stepSeconds) ||
            query.stepSeconds < 10 ||
            query.stepSeconds > 86400
        ) {
            throw new RuntimeMetricsInvalidArgumentError(
                'invalid_range',
                'Metric series stepSeconds is out of range'
            )
        }
    }
    validateLabels(query.labels)
    const from = parseQueryDate(query.from)
    const to = parseQueryDate(query.to)
    if (from !== undefined && to !== undefined && from >= to) {
        throw new RuntimeMetricsInvalidArgumentError(
            'invalid_range',
            'Metric series time range is invalid'
        )
    }
    return {
        metric,
        range,
        ...(query.stepSeconds === undefined
            ? {}
            : { stepSeconds: query.stepSeconds }),
        ...(from === undefined ? {} : { from }),
        ...(to === undefined ? {} : { to }),
        ...(query.labels === undefined ? {} : { labels: query.labels }),
    }
}

export type RuntimeMetricsServiceShape = {
    readonly catalog: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeMetricsCatalog,
        RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly series: (
        call: RuntimeDomainCall,
        query: RuntimeMetricsSeriesQueryInput
    ) => Effect.Effect<
        RuntimeMetricsSeries,
        RuntimeDomainError | RuntimeMetricsInvalidArgumentError,
        RuntimeDomainGateway | NodeState
    >
    readonly scrape: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeMetricsScrape,
        RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeMetricsServiceImpl implements RuntimeMetricsServiceShape {
    catalog(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeMetricsServiceShape['catalog']> {
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            const result = yield* gateway.getMetricsCatalog(call)
            const parsed = runtimeMetricsCatalogSchema.safeParse(result)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'invalid_response'
                    )
                )
            }
            return parsed.data
        })
    }

    series(
        call: RuntimeDomainCall,
        query: RuntimeMetricsSeriesQueryInput
    ): ReturnType<RuntimeMetricsServiceShape['series']> {
        return Effect.gen(function* () {
            const normalized = yield* Effect.try({
                try: () => normalizeSeriesQuery(query),
                catch: (error) =>
                    error instanceof RuntimeMetricsInvalidArgumentError
                        ? error
                        : new RuntimeMetricsInvalidArgumentError(
                              'invalid_range',
                              'Metric series query is invalid'
                          ),
            })
            const gateway = yield* RuntimeDomainGateway
            const result = yield* gateway.getMetricsSeries(call, normalized)
            const parsed = runtimeMetricsSeriesSchema.safeParse(result)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'invalid_response'
                    )
                )
            }
            return parsed.data
        })
    }

    scrape(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeMetricsServiceShape['scrape']> {
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            const result = yield* gateway.getMetricsScrape(call)
            const parsed = runtimeMetricsScrapeSchema.safeParse(result)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'invalid_response'
                    )
                )
            }
            return parsed.data
        })
    }
}

export class RuntimeMetricsService extends Context.Service<
    RuntimeMetricsService,
    RuntimeMetricsServiceShape
>()('node-agent/RuntimeMetricsService') {
    static readonly live = RuntimeMetricsServiceImpl
}
