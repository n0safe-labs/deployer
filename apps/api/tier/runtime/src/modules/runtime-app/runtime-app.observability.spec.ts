import '@orpc/effect/extensions/effect'

import { getEventMeta } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    encodeRuntimeLogHistoryCursor,
    signWorkloadAssertion,
    type WorkloadAssertionClaims,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import type { RuntimeCapabilityPolicyRow } from '@deployer/schema/global/runtime/capability-policy'
import type { RuntimeLogRow } from '@deployer/schema/global/runtime/logs'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppController } from './runtime-app.controller'
import {
    aggregateUsageRows,
    decodeLogHistoryCursor,
    encodeLogHistoryCursor,
    matchesLogHistoryFilters,
    matchesLogHistoryScope,
    parseMetricLabels,
    prepareLogEmit,
    redactLogText,
    resolveLogScrapeDescriptor,
    resolveMetricSeriesWindow,
    seriesCoverage,
    type RuntimeLogEmitInput,
    type RuntimeLogHistoryLine,
    type RuntimeLogHistoryPage,
    type RuntimeMetricCatalogRow,
    type RuntimeMetricPointRow,
} from './runtime-app.observability'
import {
    RuntimeAppRepository,
    type RuntimeAppRepositoryShape,
    type RuntimeLogHistoryAfterParams,
    type RuntimeLogHistoryQueryParams,
    type RuntimeLogHistoryTailParams,
    type RuntimeMetricSeriesData,
    type RuntimeScrapeSettings,
} from './runtime-app.repository'
import {
    RuntimeAppService,
    type RuntimeMetricCatalog,
    type RuntimeMetricsScrapeResult,
    type RuntimeMetricsSeriesResult,
    type RuntimeUsageRead,
} from './runtime-app.service'

const SECRET = 'test-platform-secret'
const NOW = new Date('2026-01-05T00:00:00.000Z')
const TOKEN_NOW_SECONDS = Math.floor(Date.now() / 1000)
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

const baseInput: WorkloadAssertionInput = {
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '00000000-0000-4000-8000-000000000101',
    deploymentId: '00000000-0000-4000-8000-000000000102',
    node: 'node_a',
    projectId: '00000000-0000-4000-8000-000000000103',
    organizationId: '00000000-0000-4000-8000-000000000104',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000105',
    scopes: [
        'identity',
        'logs.read',
        'logs.write',
        'metrics.read',
        'usage.read',
    ],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

const otherOrg = '00000000-0000-4000-8000-000000000201'
const otherDeployment = '00000000-0000-4000-8000-000000000202'
const otherEnvironment = 'staging'

let idCounter = 0

function nextId(): string {
    idCounter += 1
    return `00000000-0000-4000-8000-${String(idCounter).padStart(12, '0')}`
}

function row(overrides: Partial<RuntimeLogRow> = {}): RuntimeLogRow {
    return {
        id: nextId(),
        fingerprint: `fp_${String(idCounter)}`,
        containerId: '',
        containerName: '',
        nodeId: 'node_a',
        serviceId: baseInput.serviceId,
        projectId: baseInput.projectId,
        deploymentId: baseInput.deploymentId,
        environment: baseInput.environment,
        stream: 'stdout',
        level: 'info',
        message: 'line',
        fields: null,
        traceparent: null,
        traceId: null,
        spanId: null,
        organizationId: baseInput.organizationId,
        source: 'emit',
        occurredAt: new Date(NOW.getTime() - 60_000),
        receivedAt: new Date(NOW.getTime() - 60_000),
        ...overrides,
    }
}

const baseClaims: WorkloadAssertionClaims = {
    v: 1 as const,
    kind: 'workload-delegation' as const,
    aud: 'runtime' as const,
    sub: baseInput.sub,
    serviceId: baseInput.serviceId,
    deploymentId: baseInput.deploymentId,
    node: baseInput.node,
    projectId: baseInput.projectId,
    organizationId: baseInput.organizationId,
    environment: baseInput.environment,
    environmentId: baseInput.environmentId,
    scopes: baseInput.scopes,
    act: 'node-agent' as const,
    jti: baseInput.jti,
    requestId: baseInput.requestId,
    traceparent: baseInput.traceparent,
    iat: TOKEN_NOW_SECONDS,
    exp: TOKEN_NOW_SECONDS + 60,
}

type MetricDataset = {
    readonly organizationId: string
    readonly serviceId: string
    readonly metric: string
    readonly labels: Record<string, string>
    readonly raw: RuntimeMetricPointRow[]
    readonly rollup: RuntimeMetricPointRow[]
    readonly retentionFrom: Date | null
}

type StoredUsage = {
    readonly organizationId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly bucketStart: Date
    readonly procedure: string
    readonly requests: number
    readonly mutations: number
    readonly streamOpens: number
    readonly rateLimitRefusals: number
    readonly bytesIn: number
    readonly bytesOut: number
}

type FakeState = {
    logs: RuntimeLogRow[]
    logListener: (() => void) | null
    closeListeners: number
    failEmit: boolean
    failHistory: boolean
    failListen: boolean
    failMetric: boolean
    failScrape: boolean
    failUsageRecord: boolean
    failUsageRead: boolean
    retentionPolicy: {
        enabled: boolean
        retentionDays: number
        maxRows: number | null
    } | null
    scrapeSettings: RuntimeScrapeSettings | null
    scrapeOrganizationId: string | null
    metricDatasets: MetricDataset[]
    usage: Map<string, StoredUsage>
}

function createRepo(overrides: Partial<FakeState> = {}) {
    const state: FakeState = {
        logs: [],
        logListener: null,
        closeListeners: 0,
        failEmit: false,
        failHistory: false,
        failListen: false,
        failMetric: false,
        failScrape: false,
        failUsageRecord: false,
        failUsageRead: false,
        retentionPolicy: null,
        scrapeSettings: null,
        scrapeOrganizationId: baseInput.organizationId,
        metricDatasets: [],
        usage: new Map(),
        ...overrides,
    }

    const afterKeyset = (
        candidate: RuntimeLogRow,
        cursor: { atMs: number; id: string }
    ): boolean => {
        const at = candidate.occurredAt.getTime()
        if (at !== cursor.atMs) return at > cursor.atMs
        return candidate.id > cursor.id
    }

    const filtered = (
        claims: typeof baseClaims,
        params: {
            readonly since?: Date | undefined
            readonly until?: Date | undefined
            readonly filters: Parameters<typeof matchesLogHistoryFilters>[1]
            readonly retentionFrom: Date
        }
    ): RuntimeLogRow[] =>
        state.logs.filter((candidate) => {
            if (!matchesLogHistoryScope(candidate, claims)) return false
            if (!matchesLogHistoryFilters(candidate, params.filters)) {
                return false
            }
            if (
                candidate.occurredAt.getTime() < params.retentionFrom.getTime()
            ) {
                return false
            }
            if (
                params.since !== undefined &&
                candidate.occurredAt.getTime() < params.since.getTime()
            ) {
                return false
            }
            if (
                params.until !== undefined &&
                candidate.occurredAt.getTime() > params.until.getTime()
            ) {
                return false
            }
            return true
        })

    const sortAsc = (rows: RuntimeLogRow[]): RuntimeLogRow[] =>
        [...rows].sort((left, right) => {
            const diff = left.occurredAt.getTime() - right.occurredAt.getTime()
            return diff !== 0 ? diff : left.id.localeCompare(right.id)
        })

    const repo: RuntimeAppRepositoryShape = {
        deployment: async () => {
            await Promise.resolve();
            return null
        },
        nonSecretEnvironmentValues: async () => {
            await Promise.resolve();
            return []
        },
        flagsForWorkload: async () => {
            await Promise.resolve();
            return []
        },
        flagsForKey: async () => {
            await Promise.resolve();
            return []
        },
        policiesForWorkload: async () => {
            await Promise.resolve();
            return [] as RuntimeCapabilityPolicyRow[]
        },
        listenRuntimeAppChanges: async () => {
            await Promise.resolve();
            return async () => {
                await Promise.resolve();
                return undefined
            }
        },
        watchHead: async () => {
            await Promise.resolve();
            return null
        },
        latestWatchEvent: async () => {
            await Promise.resolve();
            return null
        },
        latestWatchEventAfter: async () => {
            await Promise.resolve();
            return null
        },
        listWatchEventsAfter: async () => {
            await Promise.resolve();
            return []
        },
        oldestWatchEventSequence: async () => {
            await Promise.resolve();
            return null
        },
        commitWatchSnapshot: async () => {
            await Promise.resolve();
            throw new Error('watch persistence unused in observability spec')
        },
        createWatchCursor: async () => {
            await Promise.resolve();
            throw new Error('watch persistence unused in observability spec')
        },
        getWatchCursor: async () => {
            await Promise.resolve();
            return null
        },
        pruneWatch: async () => {
            await Promise.resolve();
            return { eventsDeleted: 0, cursorsDeleted: 0 }
        },
        prune: async () => {
            await Promise.resolve();
            return { eventsDeleted: 0, cursorsDeleted: 0 }
        },
        emitLogs: async (claims, records) => {
            await Promise.resolve();
            if (state.failEmit) throw new Error('database unavailable')
            const inserted: { id: string; fingerprint: string }[] = []
            for (const record of records) {
                if (
                    state.logs.some(
                        (candidate) =>
                            candidate.fingerprint === record.fingerprint
                    )
                ) {
                    continue
                }
                const id = nextId()
                state.logs.push({
                    id,
                    fingerprint: record.fingerprint,
                    containerId: record.containerId,
                    containerName: record.containerName,
                    nodeId: record.nodeId,
                    serviceId: record.serviceId,
                    projectId: record.projectId,
                    deploymentId: record.deploymentId,
                    environment: record.environment,
                    stream: record.stream,
                    level: record.level,
                    message: record.message,
                    fields: record.fields,
                    traceparent: record.traceparent,
                    traceId: record.traceId,
                    spanId: record.spanId,
                    organizationId: claims.organizationId,
                    source: record.source,
                    occurredAt: record.occurredAt,
                    receivedAt: record.receivedAt,
                })
                inserted.push({ id, fingerprint: record.fingerprint })
            }
            return inserted
        },
        readLogRetentionPolicy: async () => {
            await Promise.resolve();
            return state.retentionPolicy
        },
        logHistoryPage: async (
            claims,
            params: RuntimeLogHistoryQueryParams
        ) => {
            await Promise.resolve();
            if (state.failHistory) throw new Error('database unavailable')
            let rows = filtered(claims, params)
            if (params.cursor !== undefined && params.cursor !== null) {
                rows = rows.filter((candidate) =>
                    afterKeyset(candidate, params.cursor!)
                )
            }
            const ordered = sortAsc(rows)
            const truncated = ordered.length > params.limit
            return {
                rows: truncated ? ordered.slice(0, params.limit) : ordered,
                truncated,
            }
        },
        logHistoryTail: async (claims, params: RuntimeLogHistoryTailParams) => {
            await Promise.resolve();
            if (state.failHistory) throw new Error('database unavailable')
            let rows = filtered(claims, params)
            if (params.after !== undefined && params.after !== null) {
                rows = rows.filter((candidate) =>
                    afterKeyset(candidate, params.after!)
                )
            }
            const descending = [...rows].sort((left, right) => {
                const diff =
                    right.occurredAt.getTime() - left.occurredAt.getTime()
                return diff !== 0 ? diff : right.id.localeCompare(left.id)
            })
            return descending.slice(0, params.limit).reverse()
        },
        logHistoryAfter: async (
            claims,
            params: RuntimeLogHistoryAfterParams
        ) => {
            await Promise.resolve();
            if (state.failHistory) throw new Error('database unavailable')
            const rows = filtered(claims, params).filter((candidate) =>
                afterKeyset(candidate, params.cursor)
            )
            return sortAsc(rows).slice(0, params.limit)
        },
        listenLogChanges: async (onChange) => {
            await Promise.resolve();
            if (state.failListen) throw new Error('listener unavailable')
            state.logListener = onChange
            return async () => {
                await Promise.resolve();
                state.closeListeners += 1
                state.logListener = null
            }
        },
        scrapeSettings: async (claims) => {
            await Promise.resolve();
            if (state.failScrape) throw new Error('database unavailable')
            if (
                state.scrapeOrganizationId !== null &&
                claims.organizationId !== state.scrapeOrganizationId
            ) {
                return null
            }
            if (
                state.scrapeSettings !== null &&
                (state.scrapeSettings.serviceId !== claims.serviceId ||
                    state.scrapeSettings.environment !== claims.environment)
            ) {
                return null
            }
            return state.scrapeSettings
        },
        metricCatalog: async (claims) => {
            await Promise.resolve();
            if (state.failMetric) throw new Error('database unavailable')
            const rows: RuntimeMetricCatalogRow[] = []
            for (const dataset of state.metricDatasets) {
                if (
                    dataset.organizationId !== claims.organizationId ||
                    dataset.serviceId !== claims.serviceId
                ) {
                    continue
                }
                const times = [...dataset.raw, ...dataset.rollup].map(
                    (point) => point.at
                )
                const existing = rows.find(
                    (entry) => entry.name === dataset.metric
                )
                const oldest =
                    times.length === 0
                        ? null
                        : new Date(Math.min(...times.map((t) => t.getTime())))
                const newest =
                    times.length === 0
                        ? null
                        : new Date(Math.max(...times.map((t) => t.getTime())))
                if (existing === undefined) {
                    rows.push({
                        name: dataset.metric,
                        kind: 'gauge',
                        seriesCount: 1,
                        oldestAt: oldest,
                        newestAt: newest,
                    })
                }
            }
            return rows.sort((left, right) =>
                left.name.localeCompare(right.name)
            )
        },
        metricSeriesData: async (
            claims,
            params
        ): Promise<RuntimeMetricSeriesData> => {
            await Promise.resolve();
            if (state.failMetric) throw new Error('database unavailable')
            const dataset = state.metricDatasets.find(
                (entry) =>
                    entry.organizationId === claims.organizationId &&
                    entry.serviceId === claims.serviceId &&
                    entry.metric === params.metric &&
                    Object.entries(params.labels).every(
                        ([key, value]) => entry.labels[key] === value
                    )
            )
            if (dataset === undefined) {
                return { source: 'none', points: [], retentionFrom: null }
            }
            const inWindow = (point: RuntimeMetricPointRow) =>
                point.at.getTime() >= params.from.getTime() &&
                point.at.getTime() <= params.to.getTime()
            const raw = dataset.raw.filter(inWindow)
            if (raw.length > 0) {
                return {
                    source: 'raw',
                    points: raw,
                    retentionFrom: dataset.retentionFrom,
                }
            }
            const rollup = dataset.rollup.filter(inWindow)
            if (rollup.length > 0) {
                return {
                    source: 'rollup',
                    points: rollup,
                    retentionFrom: dataset.retentionFrom,
                }
            }
            return {
                source: 'none',
                points: [],
                retentionFrom: dataset.retentionFrom,
            }
        },
        recordUsageSamples: async (claims, samples) => {
            await Promise.resolve();
            if (state.failUsageRecord) throw new Error('database unavailable')
            for (const sample of samples) {
                state.usage.set(sample.sampleKey, {
                    organizationId: claims.organizationId,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    environment: claims.environment,
                    bucketStart: sample.bucketStart,
                    procedure: sample.procedure,
                    requests: sample.requests,
                    mutations: sample.mutations,
                    streamOpens: sample.streamOpens,
                    rateLimitRefusals: sample.rateLimitRefusals,
                    bytesIn: sample.bytesIn,
                    bytesOut: sample.bytesOut,
                })
            }
            return samples.length
        },
        usageSeries: async (claims, from) => {
            await Promise.resolve();
            if (state.failUsageRead) throw new Error('database unavailable')
            return [...state.usage.values()]
                .filter(
                    (entry) =>
                        entry.organizationId === claims.organizationId &&
                        entry.serviceId === claims.serviceId &&
                        entry.deploymentId === claims.deploymentId &&
                        entry.environment === claims.environment &&
                        entry.bucketStart.getTime() >= from.getTime()
                )
                .sort(
                    (left, right) =>
                        left.bucketStart.getTime() - right.bucketStart.getTime()
                )
        },
    }

    return { repo, state }
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        TOKEN_NOW_SECONDS
    )
}

function contextWith(options: {
    readonly token?: string
    readonly repo: RuntimeAppRepositoryShape
    readonly headers?: Record<string, string>
}) {
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    headers.set('x-request-id', 'req_1')
    headers.set('traceparent', TRACEPARENT)
    for (const [key, value] of Object.entries(options.headers ?? {})) {
        headers.set(key, value)
    }
    return {
        request: new Request(
            'http://svc-runtime.test/app/v1/runtime/logs/emit',
            {
                headers,
            }
        ),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(RuntimeAppRepository, options.repo),
                Context.add(
                    RuntimeAppService,
                    new RuntimeAppService.live({ now: () => NOW })
                )
            )
        ),
    }
}

const controller = new RuntimeAppController()

function emitInput(): RuntimeLogEmitInput {
    return {
        traceparent: TRACEPARENT,
        lines: [
            {
                level: 'warn',
                stream: 'stderr',
                message: 'auth failed password=super-secret-password-123456',
                fields: {
                    safe: 'kept',
                    password: 'super-secret-password-123456',
                    nested: { apiToken: 'nested-secret-value' },
                },
                at: new Date(NOW.getTime() - 120_000).toISOString(),
            },
            {
                level: 'info',
                message: 'plain line',
                traceId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                spanId: 'bbbbbbbbbbbbbbbb',
                at: new Date(NOW.getTime() - 60_000).toISOString(),
            },
        ],
    }
}

describe('runtime app observability pure logic', () => {
    it('decodes cursors and scopes history rows strictly', () => {
        const encoded = encodeLogHistoryCursor({
            at: NOW.toISOString(),
            atMs: NOW.getTime(),
            id: 'abc',
        })
        expect(decodeLogHistoryCursor(encoded)).toEqual({
            at: NOW.toISOString(),
            atMs: NOW.getTime(),
            id: 'abc',
        })
        expect(decodeLogHistoryCursor('bogus')).toBeNull()
        expect(decodeLogHistoryCursor('hist_%%%')).toBeNull()

        const own = row({
            organizationId: null,
            source: 'container',
            containerId: 'c1',
            containerName: 'c1',
        })
        expect(matchesLogHistoryScope(own, baseClaims)).toBe(true)
        expect(
            matchesLogHistoryScope(
                row({ organizationId: otherOrg }),
                baseClaims
            )
        ).toBe(false)
        expect(
            matchesLogHistoryScope(
                row({ deploymentId: otherDeployment }),
                baseClaims
            )
        ).toBe(false)
        expect(
            matchesLogHistoryScope(
                row({ environment: otherEnvironment }),
                baseClaims
            )
        ).toBe(false)
        expect(
            matchesLogHistoryScope(
                row({ serviceId: '00000000-0000-4000-8000-000000000999' }),
                baseClaims
            )
        ).toBe(false)
    })

    it('matches history filters and parses JSON filters/labels', () => {
        const candidate = row({
            message: 'Payment FAILED for user',
            fields: { user: { id: 'u1', role: 'admin' }, ok: true },
        })
        expect(
            matchesLogHistoryFilters(candidate, {
                text: 'failed',
                fields: { user: { id: 'u1' } },
            })
        ).toBe(true)
        expect(
            matchesLogHistoryFilters(candidate, {
                fields: { user: { id: 'u2' } },
            })
        ).toBe(false)
        expect(
            matchesLogHistoryFilters(candidate, {
                level: 'error',
                fields: null,
            })
        ).toBe(false)
    })

    it('resolves metric windows, labels and coverage without inventing data', () => {
        expect(parseMetricLabels(undefined)).toEqual({ ok: true, labels: {} })
        expect(parseMetricLabels('{"container":"web"}')).toEqual({
            ok: true,
            labels: { container: 'web' },
        })
        expect(parseMetricLabels('[]')).toEqual({ ok: false })
        expect(parseMetricLabels('{"a":1}')).toEqual({ ok: false })
        expect(parseMetricLabels('')).toEqual({ ok: false })

        const now = NOW
        const resolved = resolveMetricSeriesWindow({ range: '1h' }, now)
        expect(resolved.ok).toBe(true)
        if (!resolved.ok) return
        expect(resolved.window.stepSeconds).toBe(60)
        expect(resolved.window.to.getTime()).toBe(now.getTime())
        expect(resolved.window.from.getTime()).toBe(
            now.getTime() - 60 * 60 * 1000
        )
        expect(
            resolveMetricSeriesWindow({ range: '1h', from: now, to: now }, now)
        ).toEqual({ ok: false, reason: 'invalid_range' })
        expect(resolveMetricSeriesWindow({ range: '24h' }, now)).toMatchObject({
            ok: true,
            window: { stepSeconds: 900 },
        })

        const points = [
            { at: new Date(now.getTime() - 3600_000).toISOString() },
            { at: new Date(now.getTime() - 3000_000).toISOString() },
            { at: new Date(now.getTime() - 2400_000).toISOString() },
        ]
        expect(
            seriesCoverage(
                points.map((point) => ({
                    ...point,
                    min: 1,
                    max: 1,
                    avg: 1,
                    sum: 1,
                    samples: 1,
                })),
                resolved.window
            )
        ).toBe('partial')
        expect(seriesCoverage([], resolved.window)).toBe('none')
    })

    it('redacts emit lines and enforces payload bounds', () => {
        const records = prepareLogEmit({
            claims: baseClaims,
            input: emitInput(),
            now: NOW,
        })
        expect(records).toHaveLength(2)
        expect(records[0]?.message).toContain('[REDACTED')
        expect(records[0]?.message).not.toContain(
            'super-secret-password-123456'
        )
        expect(records[0]?.fields).toEqual({ safe: 'kept', nested: {} })
        expect(records[0]?.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736')
        expect(records[0]?.spanId).toBe('00f067aa0ba902b7')
        expect(records[1]?.traceId).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
        expect(redactLogText('password=hunter2')).not.toContain('hunter2')
        expect(redactLogText('Authorization: Bearer tok-123')).not.toContain(
            'tok-123'
        )

        expect(() =>
            prepareLogEmit({
                claims: baseClaims,
                input: {
                    lines: [
                        {
                            level: 'info',
                            message: 'x'.repeat(17 * 1024),
                        },
                    ],
                },
                now: NOW,
            })
        ).toThrowError(/UTF-8 bytes/)
    })

    it('resolves scrape descriptors and aggregates usage rows', () => {
        const resolved = resolveLogScrapeDescriptor(
            {
                'observability.metrics.enabled': true,
                'observability.metrics.port': 9100,
                'observability.metrics.path': '/metrics',
                'observability.metrics.intervalSeconds': 30,
            },
            {
                serviceId: baseInput.serviceId,
                projectId: baseInput.projectId,
                serviceName: 'api',
                environment: baseInput.environment,
            }
        )
        expect(resolved.ok).toBe(true)
        if (resolved.ok) {
            expect(resolved.descriptor.enabled).toBe(true)
            expect(resolved.descriptor.port).toBe(9100)
            expect(resolved.descriptor.labels.service_id).toBe(
                baseInput.serviceId
            )
            expect(resolved.source).toBe('service')
        }
        expect(
            resolveLogScrapeDescriptor(
                {},
                {
                    serviceId: baseInput.serviceId,
                    projectId: baseInput.projectId,
                    serviceName: 'api',
                    environment: baseInput.environment,
                }
            )
        ).toEqual({
            ok: false,
            reason: 'observability.metrics.enabled is not enabled',
        })

        const empty = aggregateUsageRows([], NOW)
        expect(empty).toEqual({ series: [], totals: null, sampleCount: 0 })
        const aggregated = aggregateUsageRows(
            [
                {
                    bucketStart: new Date(NOW.getTime() - 60_000),
                    procedure: '',
                    requests: 3,
                    mutations: 1,
                    streamOpens: 0,
                    rateLimitRefusals: 0,
                    bytesIn: 10,
                    bytesOut: 20,
                },
                {
                    bucketStart: new Date(NOW.getTime() - 60_000),
                    procedure: 'logs.emit',
                    requests: 2,
                    mutations: 2,
                    streamOpens: 1,
                    rateLimitRefusals: 1,
                    bytesIn: 5,
                    bytesOut: 7,
                },
            ],
            new Date(NOW.getTime() - 3600_000)
        )
        expect(aggregated.series).toEqual([
            {
                bucketStart: new Date(NOW.getTime() - 60_000).toISOString(),
                requests: 5,
                mutations: 3,
                streamOpens: 1,
                rateLimitRefusals: 1,
                bytesIn: 15,
                bytesOut: 27,
                sampleCount: 2,
            },
        ])
        expect(aggregated.totals).toMatchObject({
            requests: 5,
            mutations: 3,
            sampleCount: 2,
        })
    })
})

describe('runtime app logs domain routes', () => {
    it('emits redacted, deduplicated lines and maps payload/store errors', async () => {
        const { repo, state } = createRepo()
        const ctx = contextWith({ token: token(), repo })
        const result = await callProcedure<{
            accepted: number
            duplicates: number
            firstId: string | null
            lastId: string | null
            receivedAt: string
        }>(controller.logsEmit(), emitInput(), ctx)
        expect(result).toMatchObject({
            accepted: 2,
            duplicates: 0,
            receivedAt: NOW.toISOString(),
        })
        expect(result.firstId).not.toBeNull()
        expect(result.lastId).not.toBeNull()
        expect(result.firstId).not.toBe(result.lastId)
        expect(JSON.stringify(state.logs)).not.toContain(
            'super-secret-password-123456'
        )
        expect(JSON.stringify(state.logs)).not.toContain('nested-secret-value')
        expect(state.logs[0]).toMatchObject({
            organizationId: baseInput.organizationId,
            projectId: baseInput.projectId,
            serviceId: baseInput.serviceId,
            deploymentId: baseInput.deploymentId,
            environment: baseInput.environment,
            nodeId: baseInput.node,
            containerId: '',
            containerName: '',
            source: 'emit',
            traceparent: TRACEPARENT,
            traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
            spanId: '00f067aa0ba902b7',
            stream: 'stderr',
            level: 'warn',
        })

        const replay = await callProcedure<{
            accepted: number
            duplicates: number
            firstId: string | null
            lastId: string | null
        }>(controller.logsEmit(), emitInput(), ctx)
        expect(replay).toMatchObject({
            accepted: 0,
            duplicates: 2,
            firstId: null,
            lastId: null,
        })

        await expect(
            callProcedure(
                controller.logsEmit(),
                emitInput(),
                contextWith({
                    token: token({ scopes: ['identity'] }),
                    repo,
                })
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { details: { reason: 'scope_missing' } },
        })

        const tooBig = emitInput()
        const oversized = {
            lines: Array.from({ length: 20 }, () => ({
                level: 'info' as const,
                message: 'x'.repeat(15_000),
            })),
        }
        expect(tooBig).toBeDefined()
        await expect(
            callProcedure(controller.logsEmit(), oversized, ctx)
        ).rejects.toMatchObject({
            code: 'PAYLOAD_TOO_LARGE',
            data: {
                statusCode: 413,
                code: 'RESOURCE_EXHAUSTED',
                reason: 'payload_too_large',
                details: { reason: 'payload_too_large' },
            },
        })

        state.failEmit = true
        await expect(
            callProcedure(controller.logsEmit(), emitInput(), ctx)
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                reason: 'runtime_store_unavailable',
                details: { reason: 'runtime_store_unavailable' },
            },
        })
    })

    it('pages persisted history forward with filters, scope and cursor expiry', async () => {
        const ownOld = row({
            occurredAt: new Date(NOW.getTime() - 120_000),
            receivedAt: new Date(NOW.getTime() - 119_000),
            message: 'first line',
            fields: { user: { id: 'u1' } },
            traceparent: TRACEPARENT,
            traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
        })
        const ownNew = row({
            occurredAt: new Date(NOW.getTime() - 60_000),
            receivedAt: new Date(NOW.getTime() - 59_000),
            message: 'second line failed',
            level: 'error',
            stream: 'stderr',
            source: 'container',
            containerId: 'container_1',
            containerName: 'app-1',
            organizationId: null,
        })
        const ownNewest = row({
            occurredAt: new Date(NOW.getTime() - 30_000),
            message: 'third line',
        })
        const foreignOrg = row({
            organizationId: otherOrg,
            occurredAt: new Date(NOW.getTime() - 50_000),
            message: 'foreign org',
        })
        const foreignDeployment = row({
            deploymentId: otherDeployment,
            occurredAt: new Date(NOW.getTime() - 40_000),
            message: 'foreign deployment',
        })
        const foreignEnvironment = row({
            environment: otherEnvironment,
            occurredAt: new Date(NOW.getTime() - 35_000),
            message: 'foreign environment',
        })
        const expired = row({
            occurredAt: new Date(NOW.getTime() - 8 * 24 * 60 * 60 * 1000),
            message: 'expired',
        })
        const { repo } = createRepo({
            logs: [
                ownNewest,
                ownNew,
                ownOld,
                foreignOrg,
                foreignDeployment,
                foreignEnvironment,
                expired,
            ],
        })
        const ctx = contextWith({ token: token(), repo })
        const first = await callProcedure<RuntimeLogHistoryPage>(
            controller.logsHistory(),
            { query: { limit: 2 } },
            ctx
        )
        expect(first.truncated).toBe(true)
        expect(first.lines.map((line) => line.message)).toEqual([
            'first line',
            'second line failed',
        ])
        expect(first.lines[0]?.fields).toEqual({ user: { id: 'u1' } })
        expect(first.lines[0]?.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736')
        expect(first.lines[1]).toMatchObject({
            source: 'container',
            containerId: 'container_1',
            containerName: 'app-1',
            serviceId: baseInput.serviceId,
            deploymentId: baseInput.deploymentId,
            environment: baseInput.environment,
        })
        expect(first.nextCursor).not.toBeNull()

        const second = await callProcedure<RuntimeLogHistoryPage>(
            controller.logsHistory(),
            { query: { limit: 2, cursor: first.nextCursor ?? undefined } },
            ctx
        )
        expect(second.lines.map((line) => line.message)).toEqual(['third line'])
        expect(second.truncated).toBe(false)
        expect(second.nextCursor).toBeNull()
        expect(JSON.stringify([first, second])).not.toContain('foreign')

        const filtered = await callProcedure<RuntimeLogHistoryPage>(
            controller.logsHistory(),
            { query: { level: 'error', text: 'FAILED' } },
            ctx
        )
        expect(filtered.lines.map((line) => line.message)).toEqual([
            'second line failed',
        ])
        const fieldsFiltered = await callProcedure<RuntimeLogHistoryPage>(
            controller.logsHistory(),
            { query: { fields: '{"user":{"id":"u1"}}' } },
            ctx
        )
        expect(fieldsFiltered.lines.map((line) => line.message)).toEqual([
            'first line',
        ])

        await expect(
            callProcedure(
                controller.logsHistory(),
                { query: { fields: 'not-json' } },
                ctx
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                reason: 'invalid_fields',
                details: { reason: 'invalid_fields' },
            },
        })

        await expect(
            callProcedure(
                controller.logsHistory(),
                { query: { cursor: 'bogus' } },
                ctx
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                reason: 'invalid_cursor',
                details: { reason: 'invalid_cursor' },
            },
        })

        const oldCursor = encodeRuntimeLogHistoryCursor({
            at: new Date(NOW.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString(),
            id: '00000000-0000-4000-8000-000000000111',
        })
        await expect(
            callProcedure(
                controller.logsHistory(),
                { query: { cursor: oldCursor } },
                ctx
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'cursor_expired',
                details: { reason: 'cursor_expired' },
            },
        })

        await expect(
            callProcedure(
                controller.logsHistory(),
                { query: {} },
                contextWith({
                    token: token({ scopes: ['identity'] }),
                    repo,
                })
            )
        ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    })

    it('honors a stored retention policy and maps history store failures', async () => {
        const old = row({
            occurredAt: new Date(NOW.getTime() - 20 * 24 * 60 * 60 * 1000),
            message: 'kept by policy',
        })
        const { repo, state } = createRepo({
            logs: [old],
            retentionPolicy: {
                enabled: true,
                retentionDays: 30,
                maxRows: 100_000,
            },
        })
        const page = await callProcedure<RuntimeLogHistoryPage>(
            controller.logsHistory(),
            { query: {} },
            contextWith({ token: token(), repo })
        )
        expect(page.lines.map((line) => line.message)).toEqual([
            'kept by policy',
        ])
        expect(page.retentionFrom).toBe(
            new Date(NOW.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
        )
        state.retentionPolicy = {
            enabled: false,
            retentionDays: 30,
            maxRows: 100_000,
        }
        const disabled = await callProcedure<RuntimeLogHistoryPage>(
            controller.logsHistory(),
            { query: {} },
            contextWith({ token: token(), repo })
        )
        expect(disabled.retentionFrom).toBe(new Date(0).toISOString())

        state.failHistory = true
        await expect(
            callProcedure(
                controller.logsHistory(),
                { query: {} },
                contextWith({ token: token(), repo })
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: { statusCode: 503, reason: 'runtime_store_unavailable' },
        })
    })

    it('replays history and hands off to event-driven live lines', async () => {
        const first = row({
            occurredAt: new Date(NOW.getTime() - 120_000),
            message: 'first',
        })
        const second = row({
            occurredAt: new Date(NOW.getTime() - 60_000),
            message: 'second',
        })
        const { repo, state } = createRepo({ logs: [first, second] })
        const ctx = contextWith({ token: token(), repo })
        const stream = await callProcedure<
            AsyncIterable<RuntimeLogHistoryLine>
        >(controller.logsHistoryStream(), { query: { tail: 2 } }, ctx)
        const iterator = stream[Symbol.asyncIterator]()
        const replayFirst = await iterator.next()
        expect(replayFirst.done).toBe(false)
        expect(replayFirst.value.message).toBe('first')
        expect(getEventMeta(replayFirst.value)?.id).toBeDefined()
        const replaySecond = await iterator.next()
        expect(replaySecond.value.message).toBe('second')
        const cursorSecond = getEventMeta(replaySecond.value)?.id

        const live = row({
            occurredAt: new Date(NOW.getTime() - 10_000),
            receivedAt: new Date(NOW.getTime() - 5_000),
            message: 'live line',
            source: 'container',
        })
        state.logs.push(live)
        state.logListener?.()
        const liveStep = await iterator.next()
        expect(liveStep.done).toBe(false)
        expect(liveStep.value).toMatchObject({
            message: 'live line',
            source: 'container',
        })
        expect(getEventMeta(liveStep.value)?.id).not.toBe(cursorSecond)

        await iterator.return?.()
        expect(state.closeListeners).toBe(1)

        const resumed = await callProcedure<
            AsyncIterable<RuntimeLogHistoryLine>
        >(
            controller.logsHistoryStream(),
            { query: { tail: 2, after: getEventMeta(replayFirst.value)?.id } },
            ctx
        )
        const resumedIterator = resumed[Symbol.asyncIterator]()
        const resumedStep = await resumedIterator.next()
        expect(resumedStep.value).toMatchObject({ message: 'second' })
        await resumedIterator.return?.()

        const headerResumed = await callProcedure<
            AsyncIterable<RuntimeLogHistoryLine>
        >(
            controller.logsHistoryStream(),
            { query: { tail: 2 } },
            contextWith({
                token: token(),
                repo,
                headers: {
                    'last-event-id': getEventMeta(replayFirst.value)?.id ?? '',
                },
            })
        )
        const headerIterator = headerResumed[Symbol.asyncIterator]()
        const headerStep = await headerIterator.next()
        expect(headerStep.value).toMatchObject({ message: 'second' })
        await headerIterator.return?.()

        await expect(
            callProcedure(
                controller.logsHistoryStream(),
                { query: { after: 'bogus' } },
                ctx
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: { statusCode: 400, reason: 'invalid_cursor' },
        })

        const expiredCursor = encodeRuntimeLogHistoryCursor({
            at: new Date(NOW.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString(),
            id: 'row',
        })
        await expect(
            callProcedure(
                controller.logsHistoryStream(),
                { query: { after: expiredCursor } },
                ctx
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, reason: 'cursor_expired' },
        })

        state.failListen = true
        await expect(
            callProcedure(controller.logsHistoryStream(), { query: {} }, ctx)
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: { statusCode: 503, reason: 'runtime_store_unavailable' },
        })
        state.failListen = false

        const zero = await callProcedure<AsyncIterable<RuntimeLogHistoryLine>>(
            controller.logsHistoryStream(),
            { query: { tail: 0 } },
            ctx
        )
        const zeroIterator = zero[Symbol.asyncIterator]()
        const freshLive = row({
            occurredAt: new Date(NOW.getTime() - 1_000),
            message: 'fresh live',
        })
        state.logs.push(freshLive)
        state.logListener?.()
        const zeroStep = await zeroIterator.next()
        expect(zeroStep.value).toMatchObject({ message: 'fresh live' })
        await zeroIterator.return?.()
        expect(state.closeListeners).toBeGreaterThanOrEqual(2)
    })
})

describe('runtime app metrics domain routes', () => {
    const metricsNow = NOW.getTime()
    function dataset(overrides: Partial<MetricDataset> = {}): MetricDataset {
        return {
            organizationId: baseInput.organizationId,
            serviceId: baseInput.serviceId,
            metric: 'container.cpu',
            labels: { container: 'web' },
            raw: [
                {
                    at: new Date(metricsNow - 10 * 60_000),
                    min: 1,
                    max: 3,
                    avg: 2,
                    sum: 8,
                    samples: 4,
                },
            ],
            rollup: [],
            retentionFrom: new Date(metricsNow - 24 * 60 * 60 * 1000),
            ...overrides,
        }
    }

    it('lists only own-service metrics and queries raw series with labels', async () => {
        const { repo, state } = createRepo({
            metricDatasets: [
                dataset(),
                dataset({
                    metric: 'container.memory',
                    labels: { container: 'web' },
                    raw: [],
                    rollup: [
                        {
                            at: new Date(metricsNow - 5 * 60_000),
                            min: 10,
                            max: 20,
                            avg: 15,
                            sum: 30,
                            samples: 2,
                        },
                    ],
                }),
                dataset({
                    organizationId: otherOrg,
                    metric: 'foreign.metric',
                }),
                dataset({
                    serviceId: '00000000-0000-4000-8000-000000000999',
                    metric: 'other-service.metric',
                }),
            ],
        })
        const ctx = contextWith({ token: token(), repo })
        const catalog = await callProcedure<RuntimeMetricCatalog>(
            controller.metricsCatalog(),
            {},
            ctx
        )
        expect(catalog).toMatchObject({
            serviceId: baseInput.serviceId,
            deploymentId: baseInput.deploymentId,
            environment: baseInput.environment,
            generatedAt: NOW.toISOString(),
        })
        expect(catalog.metrics.map((entry) => entry.name)).toEqual([
            'container.cpu',
            'container.memory',
        ])
        expect(catalog.metrics[0]).toMatchObject({
            kind: 'gauge',
            seriesCount: 1,
        })
        expect(catalog.metrics[0]?.oldestAt).toBe(
            new Date(metricsNow - 10 * 60_000).toISOString()
        )

        const series = await callProcedure<RuntimeMetricsSeriesResult>(
            controller.metricsSeries(),
            {
                query: {
                    metric: 'container.cpu',
                    range: '1h',
                    stepSeconds: 60,
                    labels: '{"container":"web"}',
                },
            },
            ctx
        )
        expect(series).toMatchObject({
            metric: 'container.cpu',
            aggregation: 'avg',
            source: 'raw',
            coverage: 'partial',
            stepSeconds: 60,
            sampleCount: 4,
            from: new Date(metricsNow - 60 * 60_000).toISOString(),
            to: NOW.toISOString(),
            retentionFrom: new Date(
                metricsNow - 24 * 60 * 60 * 1000
            ).toISOString(),
            generatedAt: NOW.toISOString(),
        })
        expect(series.points).toEqual([
            {
                at: new Date(metricsNow - 10 * 60_000).toISOString(),
                min: 1,
                max: 3,
                avg: 2,
                sum: 8,
                samples: 4,
            },
        ])

        const rollup = await callProcedure<RuntimeMetricsSeriesResult>(
            controller.metricsSeries(),
            {
                query: {
                    metric: 'container.memory',
                    range: '1h',
                    stepSeconds: 60,
                },
            },
            ctx
        )
        expect(rollup).toMatchObject({
            source: 'rollup',
            sampleCount: 2,
        })
        expect(rollup.points).toHaveLength(1)

        const noMatch = await callProcedure<RuntimeMetricsSeriesResult>(
            controller.metricsSeries(),
            {
                query: {
                    metric: 'container.cpu',
                    labels: '{"container":"api"}',
                },
            },
            ctx
        )
        expect(noMatch).toMatchObject({
            source: 'none',
            coverage: 'none',
            sampleCount: 0,
            points: [],
        })

        state.failMetric = true
        await expect(
            callProcedure(controller.metricsCatalog(), {}, ctx)
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: { statusCode: 503, reason: 'runtime_store_unavailable' },
        })
    })

    it('returns empty series for an empty window, rejects unknown metrics and invalid queries', async () => {
        const { repo } = createRepo({
            metricDatasets: [
                dataset({
                    raw: [
                        {
                            at: new Date(metricsNow - 3 * 3600_000),
                            min: 1,
                            max: 1,
                            avg: 1,
                            sum: 1,
                            samples: 1,
                        },
                    ],
                }),
            ],
        })
        const ctx = contextWith({ token: token(), repo })
        const emptyRange = await callProcedure<RuntimeMetricsSeriesResult>(
            controller.metricsSeries(),
            {
                query: {
                    metric: 'container.cpu',
                    range: '1h',
                    from: new Date(metricsNow - 3600_000),
                    to: new Date(metricsNow - 1800_000),
                },
            },
            ctx
        )
        expect(emptyRange).toMatchObject({
            source: 'none',
            coverage: 'none',
            sampleCount: 0,
            points: [],
            retentionFrom: new Date(
                metricsNow - 24 * 60 * 60 * 1000
            ).toISOString(),
        })

        await expect(
            callProcedure(
                controller.metricsSeries(),
                { query: { metric: 'missing.metric' } },
                ctx
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                reason: 'unknown_metric',
                details: { reason: 'unknown_metric' },
            },
        })

        await expect(
            callProcedure(
                controller.metricsSeries(),
                {
                    query: {
                        metric: 'container.cpu',
                        labels: '{"bad":1}',
                    },
                },
                ctx
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: {
                statusCode: 400,
                reason: 'invalid_labels',
                details: { reason: 'invalid_labels' },
            },
        })

        await expect(
            callProcedure(
                controller.metricsSeries(),
                {
                    query: {
                        metric: 'container.cpu',
                        from: new Date(metricsNow),
                        to: new Date(metricsNow - 1),
                    },
                },
                ctx
            )
        ).rejects.toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: { statusCode: 400, reason: 'invalid_range' },
        })

        await expect(
            callProcedure(controller.metricsCatalog(), {}, ctx)
        ).resolves.toMatchObject({ metrics: [{ name: 'container.cpu' }] })
        await expect(
            callProcedure(
                controller.metricsCatalog(),
                {},
                contextWith({
                    token: token({ scopes: ['identity'] }),
                    repo,
                })
            )
        ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })

        const otherRepo = createRepo({
            metricDatasets: [dataset()],
        })
        const otherCtx = contextWith({
            token: token({
                organizationId: otherOrg,
                serviceId: '00000000-0000-4000-8000-000000000301',
                deploymentId: '00000000-0000-4000-8000-000000000302',
                projectId: '00000000-0000-4000-8000-000000000303',
                environmentId: '00000000-0000-4000-8000-000000000304',
            }),
            repo: otherRepo.repo,
        })
        await expect(
            callProcedure(controller.metricsCatalog(), {}, otherCtx)
        ).resolves.toMatchObject({ metrics: [] })
        await expect(
            callProcedure(
                controller.metricsSeries(),
                { query: { metric: 'container.cpu' } },
                otherCtx
            )
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    })

    it('exposes the own-service scrape descriptor and 412 reasons', async () => {
        const settings: RuntimeScrapeSettings = {
            serviceId: baseInput.serviceId,
            projectId: baseInput.projectId,
            serviceName: 'api',
            environment: baseInput.environment,
            source: 'service',
            settings: {
                'observability.metrics.enabled': true,
                'observability.metrics.path': '/metrics',
                'observability.metrics.port': 9100,
                'observability.metrics.intervalSeconds': 30,
                'observability.metrics.scheme': 'https',
            },
        }
        const { repo, state } = createRepo({ scrapeSettings: settings })
        const ctx = contextWith({ token: token(), repo })
        const scrape = await callProcedure<RuntimeMetricsScrapeResult>(
            controller.metricsScrape(),
            {},
            ctx
        )
        expect(scrape).toMatchObject({
            serviceId: baseInput.serviceId,
            deploymentId: baseInput.deploymentId,
            environment: baseInput.environment,
            configured: true,
            source: 'service',
            generatedAt: NOW.toISOString(),
            descriptor: {
                enabled: true,
                path: '/metrics',
                port: 9100,
                scheme: 'https',
                intervalSeconds: 30,
                labels: {
                    service: 'api',
                    service_id: baseInput.serviceId,
                    project_id: baseInput.projectId,
                    environment: baseInput.environment,
                },
            },
        })

        state.scrapeSettings = {
            ...settings,
            settings: { 'observability.metrics.path': '/metrics' },
        }
        await expect(
            callProcedure(controller.metricsScrape(), {}, ctx)
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'scrape_unconfigured',
                details: {
                    reason: 'scrape_unconfigured',
                    descriptorReason:
                        'observability.metrics.enabled is not enabled',
                },
            },
        })

        state.scrapeSettings = {
            ...settings,
            settings: {
                'observability.metrics.enabled': true,
                'observability.metrics.path': '/metrics',
            },
        }
        await expect(
            callProcedure(controller.metricsScrape(), {}, ctx)
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'scrape_unconfigured',
                details: {
                    descriptorReason: expect.stringContaining(
                        'observability.metrics.port'
                    ),
                },
            },
        })

        state.scrapeSettings = {
            ...settings,
            settings: {
                'observability.metrics.enabled': true,
                'observability.metrics.port': 9100,
                'observability.metrics.path': 'metrics',
            },
        }
        await expect(
            callProcedure(controller.metricsScrape(), {}, ctx)
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'scrape_unconfigured',
                details: {
                    descriptorReason: expect.stringContaining(
                        'must start with "/"'
                    ),
                },
            },
        })

        state.scrapeSettings = null
        await expect(
            callProcedure(controller.metricsScrape(), {}, ctx)
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'scrape_unconfigured',
                details: { reason: 'scrape_unconfigured' },
            },
        })
        state.scrapeSettings = settings
        state.scrapeOrganizationId = otherOrg
        await expect(
            callProcedure(controller.metricsScrape(), {}, ctx)
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, reason: 'scrape_unconfigured' },
        })
    })
})

describe('runtime app usage domain routes', () => {
    it('records idempotent absolute samples, scopes reads and reports no data honestly', async () => {
        const { repo, state } = createRepo()
        const ctx = contextWith({ token: token(), repo })
        const bucket = new Date(NOW.getTime() - 10 * 60_000)
        const first = await callProcedure<{ recorded: number }>(
            controller.usageRecord(),
            {
                samples: [
                    {
                        sampleKey: 's1',
                        bucketStart: bucket.toISOString(),
                        requests: 5,
                        mutations: 1,
                        streamOpens: 0,
                        rateLimitRefusals: 0,
                        bytesIn: 100,
                        bytesOut: 200,
                    },
                    {
                        sampleKey: 's2',
                        procedure: 'logs.emit',
                        bucketStart: bucket.toISOString(),
                        requests: 2,
                        mutations: 2,
                        streamOpens: 1,
                        rateLimitRefusals: 1,
                        bytesIn: 50,
                        bytesOut: 75,
                    },
                ],
            },
            ctx
        )
        expect(first).toEqual({ recorded: 2 })
        expect(state.usage.size).toBe(2)
        expect([...state.usage.keys()][0]).toContain(
            `${baseInput.organizationId}:${baseInput.serviceId}:${baseInput.deploymentId}:${baseInput.environment}:`
        )

        const replaced = await callProcedure<{ recorded: number }>(
            controller.usageRecord(),
            {
                samples: [
                    {
                        sampleKey: 's1',
                        bucketStart: bucket.toISOString(),
                        requests: 8,
                        mutations: 1,
                        streamOpens: 0,
                        rateLimitRefusals: 0,
                        bytesIn: 100,
                        bytesOut: 200,
                    },
                ],
            },
            ctx
        )
        expect(replaced).toEqual({ recorded: 1 })
        expect(state.usage.get([...state.usage.keys()][0]!)).toMatchObject({
            requests: 8,
        })

        const usage = await callProcedure<RuntimeUsageRead>(
            controller.usageGet(),
            { query: { range: '24h' } },
            ctx
        )
        expect(usage).toMatchObject({
            range: '24h',
            bucketSeconds: 60,
            sampleCount: 2,
            generatedAt: NOW.toISOString(),
        })
        expect(usage.series).toHaveLength(1)
        expect(usage.series[0]).toMatchObject({
            requests: 10,
            mutations: 3,
            streamOpens: 1,
            rateLimitRefusals: 1,
            bytesIn: 150,
            bytesOut: 275,
            sampleCount: 2,
        })
        expect(usage.totals).toMatchObject({
            requests: 10,
            mutations: 3,
            sampleCount: 2,
        })
        expect(usage).not.toHaveProperty('quota')

        const empty = createRepo()
        const emptyUsage = await callProcedure<RuntimeUsageRead>(
            controller.usageGet(),
            { query: { range: '1h' } },
            contextWith({ token: token(), repo: empty.repo })
        )
        expect(emptyUsage).toMatchObject({
            range: '1h',
            series: [],
            totals: null,
            sampleCount: 0,
        })

        const oldBucket = new Date(NOW.getTime() - 2 * 3600_000)
        await callProcedure(
            controller.usageRecord(),
            {
                samples: [
                    {
                        sampleKey: 'old',
                        bucketStart: oldBucket.toISOString(),
                        requests: 1,
                        mutations: 0,
                        streamOpens: 0,
                        rateLimitRefusals: 0,
                        bytesIn: 0,
                        bytesOut: 0,
                    },
                ],
            },
            ctx
        )
        const oneHour = await callProcedure<RuntimeUsageRead>(
            controller.usageGet(),
            { query: { range: '1h' } },
            ctx
        )
        expect(oneHour.series).toHaveLength(1)
        expect(oneHour.sampleCount).toBe(2)
        const day = await callProcedure<RuntimeUsageRead>(
            controller.usageGet(),
            { query: { range: '24h' } },
            ctx
        )
        expect(day.series).toHaveLength(2)

        const onlyOld = createRepo()
        await callProcedure(
            controller.usageRecord(),
            {
                samples: [
                    {
                        sampleKey: 'old-only',
                        bucketStart: oldBucket.toISOString(),
                        requests: 1,
                        mutations: 0,
                        streamOpens: 0,
                        rateLimitRefusals: 0,
                        bytesIn: 0,
                        bytesOut: 0,
                    },
                ],
            },
            contextWith({ token: token(), repo: onlyOld.repo })
        )
        const noRecent = await callProcedure<RuntimeUsageRead>(
            controller.usageGet(),
            { query: { range: '1h' } },
            contextWith({ token: token(), repo: onlyOld.repo })
        )
        expect(noRecent).toMatchObject({
            series: [],
            totals: null,
            sampleCount: 0,
        })

        // Cross-tenant isolation: B's sampleKey 's1' cannot overwrite A's row.
        const otherCtx = contextWith({
            token: token({
                organizationId: otherOrg,
                serviceId: '00000000-0000-4000-8000-000000000401',
                deploymentId: '00000000-0000-4000-8000-000000000402',
                projectId: '00000000-0000-4000-8000-000000000403',
                environmentId: '00000000-0000-4000-8000-000000000404',
            }),
            repo,
        })
        await callProcedure(
            controller.usageRecord(),
            {
                samples: [
                    {
                        sampleKey: 's1',
                        bucketStart: bucket.toISOString(),
                        requests: 99,
                        mutations: 0,
                        streamOpens: 0,
                        rateLimitRefusals: 0,
                        bytesIn: 0,
                        bytesOut: 0,
                    },
                ],
            },
            otherCtx
        )
        const otherUsage = await callProcedure<RuntimeUsageRead>(
            controller.usageGet(),
            { query: { range: '24h' } },
            otherCtx
        )
        expect(otherUsage.totals).toMatchObject({ requests: 99 })
        const stillOwn = await callProcedure<RuntimeUsageRead>(
            controller.usageGet(),
            { query: { range: '24h' } },
            ctx
        )
        expect(
            stillOwn.series.find(
                (entry) => entry.bucketStart === bucket.toISOString()
            )?.requests
        ).toBe(10)

        await expect(
            callProcedure(
                controller.usageRecord(),
                {
                    samples: [
                        {
                            sampleKey: 'denied',
                            bucketStart: bucket.toISOString(),
                            requests: 1,
                            mutations: 0,
                            streamOpens: 0,
                            rateLimitRefusals: 0,
                            bytesIn: 0,
                            bytesOut: 0,
                        },
                    ],
                },
                contextWith({
                    token: token({ scopes: ['identity'] }),
                    repo,
                })
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { details: { reason: 'scope_missing' } },
        })

        state.failUsageRecord = true
        await expect(
            callProcedure(
                controller.usageRecord(),
                {
                    samples: [
                        {
                            sampleKey: 'x',
                            bucketStart: bucket.toISOString(),
                            requests: 1,
                            mutations: 0,
                            streamOpens: 0,
                            rateLimitRefusals: 0,
                            bytesIn: 0,
                            bytesOut: 0,
                        },
                    ],
                },
                ctx
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: { statusCode: 503, reason: 'runtime_store_unavailable' },
        })
        state.failUsageRead = true
        await expect(
            callProcedure(
                controller.usageGet(),
                { query: { range: '24h' } },
                ctx
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: { statusCode: 503, reason: 'runtime_store_unavailable' },
        })
    })
})
