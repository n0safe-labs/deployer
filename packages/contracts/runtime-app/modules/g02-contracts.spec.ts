import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    healthDomainAppContract,
    runtimeDomainAppContract,
    runtimeHealthContract,
    runtimeLogEmitInputSchema,
    runtimeLogEmitResultSchema,
    runtimeLogHistoryPageSchema,
    runtimeLogHistoryQuerySchema,
    runtimeLogHistoryStreamQuerySchema,
    runtimeLogsContract,
    runtimeMetricsCatalogSchema,
    runtimeMetricsContract,
    runtimeMetricsScrapeSchema,
    runtimeMetricsSeriesQuerySchema,
    runtimeMetricsSeriesSchema,
    runtimeUsageContract,
    runtimeUsageGetContract,
    runtimeUsageQuerySchema,
    runtimeUsageReadSchema,
    runtimeUsageRecordInputSchema,
    runtimeUsageRecordSampleSchema,
    runtimeUsageSchema,
    RUNTIME_HEALTH_HISTORY_LIMIT_DEFAULT,
    RUNTIME_HEALTH_HISTORY_LIMIT_MAX,
    RUNTIME_HEALTH_MAX_COMPONENTS,
    RUNTIME_HEALTH_MAX_DEPENDENCIES,
    RUNTIME_HEALTH_MAX_DETAILS_BYTES,
    RUNTIME_HEALTH_REPORT_MAX_BYTES,
    RUNTIME_HEALTH_SUPPORTED_RUNNERS,
    RUNTIME_LOG_EMIT_MAX_BYTES,
    RUNTIME_LOG_EMIT_MAX_LINES,
    RUNTIME_LOG_FIELDS_MAX_BYTES,
    RUNTIME_LOG_MESSAGE_MAX_BYTES,
    RUNTIME_USAGE_BUCKET_SECONDS,
    RUNTIME_USAGE_QUOTA_DEFAULTS,
    runtimeHealthHistoryPageSchema,
    runtimeHealthHistoryQuerySchema,
    runtimeHealthReportInputSchema,
    runtimeHealthReportSchema,
    runtimeMetricCatalogEntrySchema,
    runtimeMetricPointSchema,
    runtimeMetricRangeSchema,
    runtimeMetricsScrapeDescriptorSchema,
    runtimeUsageBucketSchema,
    runtimeUsageQuotaSchema,
    runtimeUsageRecordResultSchema,
} from '../index'

const generator = new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
})
const openApiBase = {
    base: { info: { title: 'Deployer runtime', version: '1' } },
}

const runtimeOpenApi = (await generator.generate(
    oc.router({
        logs: runtimeLogsContract,
        metrics: runtimeMetricsContract,
        usage: runtimeUsageContract,
        health: runtimeHealthContract,
    }),
    openApiBase
)) as unknown as Record<string, any>

const domainRuntimeOpenApi = (await generator.generate(
    oc.router({ runtime: runtimeDomainAppContract }),
    openApiBase
)) as unknown as Record<string, any>

const domainHealthOpenApi = (await generator.generate(
    oc.router({ health: healthDomainAppContract }),
    openApiBase
)) as unknown as Record<string, any>

const NOW = '2026-01-01T00:00:00.000Z'

describe('G02 emit and history schemas', () => {
    it('freezes the log emit limits', () => {
        expect(RUNTIME_LOG_EMIT_MAX_LINES).toBe(1000)
        expect(RUNTIME_LOG_EMIT_MAX_BYTES).toBe(256 * 1024)
        expect(RUNTIME_LOG_MESSAGE_MAX_BYTES).toBe(16 * 1024)
        expect(RUNTIME_LOG_FIELDS_MAX_BYTES).toBe(16 * 1024)
    })

    it('defaults emit line stream to stdout and rejects empty/oversized batches', () => {
        expect(
            runtimeLogEmitInputSchema.parse({
                lines: [{ level: 'info', message: 'hello' }],
            })
        ).toEqual({
            lines: [{ level: 'info', stream: 'stdout', message: 'hello' }],
        })
        expect(runtimeLogEmitInputSchema.safeParse({ lines: [] }).success).toBe(
            false
        )
        expect(
            runtimeLogEmitInputSchema.safeParse({
                lines: Array.from(
                    { length: RUNTIME_LOG_EMIT_MAX_LINES + 1 },
                    () => ({ level: 'info', message: 'hi' })
                ),
            }).success
        ).toBe(false)
        expect(
            runtimeLogEmitInputSchema.safeParse({
                lines: [{ level: 'trace', message: 'hi' }],
            }).success
        ).toBe(false)
        expect(
            runtimeLogEmitInputSchema.safeParse({
                lines: [{ level: 'info', message: '' }],
            }).success
        ).toBe(false)
        expect(
            runtimeLogEmitInputSchema.safeParse({
                lines: [{ level: 'info', message: 'hi' }],
                traceparent:
                    '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
            }).success
        ).toBe(true)
        expect(
            runtimeLogEmitInputSchema.safeParse({
                lines: [
                    {
                        level: 'info',
                        message: 'hi',
                        traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
                        spanId: '00f067aa0ba902b7',
                    },
                ],
            }).success
        ).toBe(true)
        expect(
            runtimeLogEmitInputSchema.safeParse({
                lines: [
                    {
                        level: 'info',
                        message: 'hi',
                        traceId: 'not-hex',
                    },
                ],
            }).success
        ).toBe(false)
    })

    it('accepts emit results with nullable ids', () => {
        expect(
            runtimeLogEmitResultSchema.parse({
                accepted: 0,
                duplicates: 0,
                firstId: null,
                lastId: null,
                receivedAt: NOW,
            })
        ).toMatchObject({ accepted: 0, firstId: null })
    })

    it('defaults log history queries and stream tails', () => {
        expect(runtimeLogHistoryQuerySchema.parse({})).toEqual({ limit: 100 })
        expect(runtimeLogHistoryStreamQuerySchema.parse({})).toEqual({
            tail: 100,
        })
        expect(
            runtimeLogHistoryQuerySchema.parse({
                since: NOW,
                text: '  boom  ',
            })
        ).toMatchObject({ since: new Date(NOW), text: 'boom' })
        expect(
            runtimeLogHistoryPageSchema.safeParse({
                lines: [],
                nextCursor: null,
                truncated: false,
                retentionFrom: NOW,
                generatedAt: NOW,
            }).success
        ).toBe(true)
    })
})

describe('G02 metrics schemas and contracts', () => {
    it('defaults the metrics series query and validates ranges', () => {
        expect(runtimeMetricRangeSchema.options).toEqual([
            '1h',
            '6h',
            '24h',
            '7d',
            '30d',
        ])
        expect(
            runtimeMetricsSeriesQuerySchema.parse({ metric: 'cpu' })
        ).toEqual({ metric: 'cpu', range: '1h' })
        expect(
            runtimeMetricsSeriesQuerySchema.safeParse({
                metric: '',
            }).success
        ).toBe(false)
        expect(
            runtimeMetricsSeriesQuerySchema.safeParse({
                metric: 'cpu',
                range: '2h',
            }).success
        ).toBe(false)
    })

    it('accepts catalog, point, series and scrape shapes', () => {
        expect(
            runtimeMetricCatalogEntrySchema.safeParse({
                name: 'process_cpu_seconds_total',
                kind: 'counter',
                seriesCount: 2,
                oldestAt: null,
                newestAt: null,
            }).success
        ).toBe(true)
        expect(
            runtimeMetricsCatalogSchema.safeParse({
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                metrics: [],
                generatedAt: NOW,
            }).success
        ).toBe(true)
        expect(
            runtimeMetricPointSchema.safeParse({
                at: NOW,
                min: 1,
                max: 2,
                avg: 1.5,
                sum: 3,
                samples: 2,
            }).success
        ).toBe(true)
        expect(
            runtimeMetricsSeriesSchema.safeParse({
                metric: 'cpu',
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                from: NOW,
                to: NOW,
                stepSeconds: 60,
                aggregation: 'avg',
                source: 'raw',
                coverage: 'full',
                sampleCount: 0,
                points: [],
                retentionFrom: null,
                generatedAt: NOW,
            }).success
        ).toBe(true)
        expect(
            runtimeMetricsScrapeDescriptorSchema.safeParse({
                enabled: true,
                path: '/metrics',
                port: 9464,
                scheme: 'http',
                intervalSeconds: 15,
                labels: { job: 'api' },
            }).success
        ).toBe(true)
        expect(
            runtimeMetricsScrapeSchema.safeParse({
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                configured: true,
                descriptor: {
                    enabled: true,
                    path: '/metrics',
                    port: 9464,
                    scheme: 'http',
                    intervalSeconds: 15,
                    labels: {},
                },
                source: 'service',
                generatedAt: NOW,
            }).success
        ).toBe(true)
    })
})

describe('G02 usage schemas and contracts', () => {
    it('freezes quota defaults and bucket size', () => {
        expect(RUNTIME_USAGE_QUOTA_DEFAULTS).toEqual({
            source: 'runtime_defaults',
            requestWindowMs: 60_000,
            requestMax: 120,
            mutationWindowMs: 60_000,
            mutationMax: 30,
            maxConcurrency: 8,
            maxStreams: 2,
        })
        expect(RUNTIME_USAGE_BUCKET_SECONDS).toBe(60)
    })

    it('accepts nullable totals and merges quota into the usage read', () => {
        const bucket = {
            bucketStart: NOW,
            requests: 1,
            mutations: 0,
            streamOpens: 0,
            rateLimitRefusals: 0,
            bytesIn: 10,
            bytesOut: 20,
            sampleCount: 1,
        }
        expect(runtimeUsageBucketSchema.safeParse(bucket).success).toBe(true)
        expect(runtimeUsageQuerySchema.parse({})).toEqual({ range: '24h' })
        const read = {
            range: '24h',
            bucketSeconds: 60,
            series: [bucket],
            totals: null,
            sampleCount: 1,
            generatedAt: NOW,
        }
        expect(runtimeUsageReadSchema.safeParse(read).success).toBe(true)
        expect(
            runtimeUsageReadSchema.safeParse({
                ...read,
                bucketSeconds: 30,
            }).success
        ).toBe(false)
        expect(
            runtimeUsageSchema.safeParse({
                ...read,
                totals: {
                    requests: 1,
                    mutations: 0,
                    streamOpens: 0,
                    rateLimitRefusals: 0,
                    bytesIn: 10,
                    bytesOut: 20,
                    sampleCount: 1,
                },
                quota: {
                    ...RUNTIME_USAGE_QUOTA_DEFAULTS,
                    used: { requests: 1, mutations: null },
                    remaining: { requests: 119, mutations: null },
                },
            }).success
        ).toBe(true)
        expect(
            runtimeUsageQuotaSchema.safeParse({
                ...RUNTIME_USAGE_QUOTA_DEFAULTS,
                used: { requests: 0, mutations: 0 },
                remaining: { requests: 120, mutations: 30 },
            }).success
        ).toBe(true)
        expect(
            runtimeUsageQuotaSchema.safeParse({
                source: 'runtime_policy',
                requestWindowMs: 120_000,
                requestMax: 10,
                mutationWindowMs: 60_000,
                mutationMax: 5,
                maxConcurrency: 3,
                maxStreams: 1,
                policyId: 'policy-1',
                scopeKind: 'workload',
                scopeRef: 'api:production',
                revision: 2,
                fetchedAt: NOW,
                leaseRetryAfterMs: 500,
                used: { requests: 2, mutations: 1 },
                remaining: { requests: 8, mutations: 4 },
            }).success
        ).toBe(true)
        expect(
            runtimeUsageQuotaSchema.safeParse({
                ...RUNTIME_USAGE_QUOTA_DEFAULTS,
                source: 'default_fallback',
                used: { requests: null, mutations: null },
                remaining: { requests: null, mutations: null },
            }).success
        ).toBe(false)
    })

    it('defaults sample procedure empty and requires at least one sample', () => {
        expect(
            runtimeUsageRecordSampleSchema.parse({
                sampleKey: 'sample-1',
                bucketStart: NOW,
                requests: 1,
                mutations: 0,
                streamOpens: 0,
                rateLimitRefusals: 0,
                bytesIn: 0,
                bytesOut: 0,
            })
        ).toMatchObject({ procedure: '' })
        expect(
            runtimeUsageRecordInputSchema.safeParse({ samples: [] }).success
        ).toBe(false)
        expect(
            runtimeUsageRecordResultSchema.safeParse({ recorded: 1 }).success
        ).toBe(true)
        expect(runtimeUsageGetContract).toBeDefined()
    })
})

describe('G02 health schemas and contracts', () => {
    it('freezes health runners, limits and report size constants', () => {
        expect(RUNTIME_HEALTH_SUPPORTED_RUNNERS).toEqual([
            'node-agent',
            'process',
            'container',
        ])
        expect(RUNTIME_HEALTH_MAX_COMPONENTS).toBe(32)
        expect(RUNTIME_HEALTH_MAX_DEPENDENCIES).toBe(32)
        expect(RUNTIME_HEALTH_MAX_DETAILS_BYTES).toBe(16 * 1024)
        expect(RUNTIME_HEALTH_REPORT_MAX_BYTES).toBe(64 * 1024)
        expect(RUNTIME_HEALTH_HISTORY_LIMIT_MAX).toBe(200)
        expect(RUNTIME_HEALTH_HISTORY_LIMIT_DEFAULT).toBe(50)
    })

    it('validates health report input bounds and defaults history query', () => {
        expect(runtimeHealthHistoryQuerySchema.parse({})).toEqual({
            limit: RUNTIME_HEALTH_HISTORY_LIMIT_DEFAULT,
        })
        expect(
            runtimeHealthHistoryQuerySchema.safeParse({ limit: 201 }).success
        ).toBe(false)
        expect(
            runtimeHealthReportInputSchema.safeParse({
                runner: 'node-agent',
                components: [
                    {
                        name: 'api',
                        liveness: 'alive',
                        readiness: 'ready',
                        dependencies: [{ name: 'db', status: 'healthy' }],
                    },
                ],
            }).success
        ).toBe(true)
        expect(
            runtimeHealthReportInputSchema.safeParse({
                runner: 'node-agent',
                components: [],
            }).success
        ).toBe(false)
        expect(
            runtimeHealthReportInputSchema.safeParse({
                runner: 'node-agent',
                components: Array.from(
                    { length: RUNTIME_HEALTH_MAX_COMPONENTS + 1 },
                    () => ({
                        name: 'api',
                        liveness: 'alive',
                        readiness: 'ready',
                    })
                ),
            }).success
        ).toBe(false)
    })

    it('accepts report and history page contracts', () => {
        const report = {
            id: 'rep_1',
            serviceId: 'svc_1',
            deploymentId: 'dep_1',
            environment: 'production',
            environmentId: null,
            runner: 'node-agent',
            liveness: 'alive',
            readiness: 'ready',
            transition: 'first',
            previousReadiness: null,
            components: [
                { name: 'api', liveness: 'alive', readiness: 'ready' },
            ],
            dependencies: [],
            details: null,
            reportedAt: NOW,
            receivedAt: NOW,
        }
        expect(runtimeHealthReportSchema.safeParse(report).success).toBe(true)
        expect(
            runtimeHealthHistoryPageSchema.safeParse({
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                state: 'ready',
                source: 'report',
                latestReport: report,
                latestProbe: {
                    status: 'healthy',
                    checkedAt: NOW,
                    source: 'probe',
                },
                reports: [report],
                nextCursor: null,
                truncated: false,
                generatedAt: NOW,
            }).success
        ).toBe(true)
    })
})

describe('G02 OpenAPI paths', () => {
    it('exposes runtime logs, metrics, usage and health paths', () => {
        for (const path of [
            '/v1/logs/emit',
            '/v1/logs/history',
            '/v1/logs/history/stream',
            '/v1/metrics',
            '/v1/metrics/series',
            '/v1/metrics/scrape',
            '/v1/usage',
            '/v1/health',
            '/v1/health/report',
        ]) {
            expect(runtimeOpenApi.paths?.[path], path).toBeDefined()
        }
        expect(runtimeOpenApi.paths?.['/v1/logs/emit']?.post).toBeDefined()
        expect(runtimeOpenApi.paths?.['/v1/health/report']?.post).toBeDefined()
        const stream = runtimeOpenApi.paths?.['/v1/logs/history/stream']?.get
        expect(
            stream?.responses?.['200']?.content?.['text/event-stream']
        ).toBeDefined()
    })

    it('exposes the domain app runtime and health paths', () => {
        for (const path of [
            '/app/v1/runtime/logs/emit',
            '/app/v1/runtime/logs/history',
            '/app/v1/runtime/logs/history/stream',
            '/app/v1/runtime/metrics',
            '/app/v1/runtime/metrics/series',
            '/app/v1/runtime/metrics/scrape',
            '/app/v1/runtime/usage/record',
            '/app/v1/runtime/usage',
        ]) {
            expect(domainRuntimeOpenApi.paths?.[path], path).toBeDefined()
        }
        expect(
            domainRuntimeOpenApi.paths?.['/app/v1/runtime/logs/emit']?.post
        ).toBeDefined()
        expect(
            domainRuntimeOpenApi.paths?.['/app/v1/runtime/usage/record']?.post
        ).toBeDefined()
        expect(
            domainRuntimeOpenApi.paths?.['/app/v1/runtime/logs/history/stream']
                ?.get?.responses?.['200']?.content?.['text/event-stream']
        ).toBeDefined()
        for (const path of [
            '/app/v1/health/report',
            '/app/v1/health/history',
            '/app/v1/health/service',
        ]) {
            expect(domainHealthOpenApi.paths?.[path], path).toBeDefined()
        }
        expect(
            domainHealthOpenApi.paths?.['/app/v1/health/report']?.post
        ).toBeDefined()
    })
})
