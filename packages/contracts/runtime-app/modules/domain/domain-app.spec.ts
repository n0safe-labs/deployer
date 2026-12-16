import { describe, expect, it } from 'vitest'

import {
    RUNTIME_SCOPE_CATALOGUE,
    domainAppContextSchema,
    domainAppHealthHistoryContract,
    domainAppHealthReportContract,
    domainAppLogsEmitContract,
    domainAppLogsHistoryContract,
    domainAppLogsHistoryStreamContract,
    domainAppMetricsCatalogContract,
    domainAppMetricsScrapeContract,
    domainAppMetricsSeriesContract,
    domainAppPolicySchema,
    domainAppUsageGetContract,
    domainAppUsageRecordContract,
    healthDomainAppContract,
    healthDomainAppServiceContract,
    runtimeConfigSnapshotSchema,
    runtimeDiscoveryWaitQuerySchema,
    runtimeDomainAppConfigWatchContract,
    runtimeDomainAppContract,
    runtimeDomainAppFlagsWatchContract,
    runtimeFlagEvaluateInputSchema,
    runtimeFlagKeySchema,
    runtimeFlagValueSchema,
    runtimeHealthHistoryQuerySchema,
    runtimeHealthReportInputSchema,
    runtimeLogEmitInputSchema,
    runtimeUsageQuotaSchema,
} from '../../index'

describe('runtime config, flags, discovery wait and domain app schemas', () => {
    it('accepts a config snapshot with string env and structured settings', () => {
        expect(
            runtimeConfigSnapshotSchema.safeParse({
                revision: 'rev_1',
                etag: 'etag_1',
                updatedAt: '2026-01-01T00:00:00.000Z',
                env: { NODE_ENV: 'production' },
                settings: { logLevel: 'info', nested: { enabled: true } },
                redactedKeys: ['DATABASE_URL'],
            }).success
        ).toBe(true)
    })

    it('validates flag keys, finite values and evaluate input', () => {
        expect(runtimeFlagKeySchema.safeParse('checkout.new').success).toBe(
            true
        )
        expect(runtimeFlagKeySchema.safeParse('Bad Key').success).toBe(false)
        expect(runtimeFlagValueSchema.safeParse(Infinity).success).toBe(false)
        expect(
            runtimeFlagEvaluateInputSchema.safeParse({
                key: 'checkout.new',
                fallback: false,
                subjectId: '  subject-1  ',
            })
        ).toMatchObject({ success: true, data: { subjectId: 'subject-1' } })
    })

    it('coerces discovery wait timeouts with bounds', () => {
        expect(
            runtimeDiscoveryWaitQuerySchema.parse({
                timeoutMs: '1000',
                pollIntervalMs: '100',
            })
        ).toEqual({ timeoutMs: 1000, pollIntervalMs: 100 })
        expect(
            runtimeDiscoveryWaitQuerySchema.safeParse({ timeoutMs: 0 }).success
        ).toBe(false)
        expect(
            runtimeDiscoveryWaitQuerySchema.safeParse({ pollIntervalMs: 49 })
                .success
        ).toBe(false)
    })

    it('validates domain app context and effective policy rows', () => {
        expect(
            domainAppContextSchema.safeParse({
                service: 'runtime',
                audience: 'runtime',
                organizationId: 'org_1',
                projectId: 'prj_1',
                environmentId: '00000000-0000-4000-8000-000000000002',
                environment: 'production',
                deploymentId: 'dep_1',
                serviceId: 'svc_1',
                workloadId: 'wl_1',
                scopes: ['identity', 'config.read'],
                requestId: 'req_1',
                traceparent: null,
            }).success
        ).toBe(true)
        expect(
            domainAppPolicySchema.safeParse({
                organizationId: 'org_1',
                scopeKind: 'deployment',
                scopeRef: 'dep_1',
                allowedFeatures: ['identity', 'config', 'flags'],
                deniedProcedures: ['logs.query'],
                allowedScopes: [...RUNTIME_SCOPE_CATALOGUE],
                revision: 1,
            }).success
        ).toBe(true)
        expect(
            domainAppPolicySchema.safeParse({
                organizationId: 'org_1',
                scopeKind: 'deployment',
                scopeRef: 'dep_1',
                allowedFeatures: [],
                deniedProcedures: [],
                allowedScopes: [],
                revision: 0,
            }).success
        ).toBe(false)
        expect(runtimeDomainAppConfigWatchContract).toBeDefined()
        expect(runtimeDomainAppFlagsWatchContract).toBeDefined()
        expect(Object.keys(runtimeDomainAppContract)).toEqual(
            expect.arrayContaining(['configWatch', 'flagsWatch'])
        )
        expect(Object.keys(runtimeDomainAppContract)).toEqual(
            expect.arrayContaining([
                'logsEmit',
                'logsHistory',
                'logsHistoryStream',
                'metricsCatalog',
                'metricsSeries',
                'metricsScrape',
                'usageRecord',
                'usageGet',
            ])
        )
        expect(Object.keys(healthDomainAppContract)).toEqual(
            expect.arrayContaining(['context', 'service', 'report', 'history'])
        )
        expect(domainAppLogsEmitContract).toBeDefined()
        expect(domainAppLogsHistoryContract).toBeDefined()
        expect(domainAppLogsHistoryStreamContract).toBeDefined()
        expect(domainAppMetricsCatalogContract).toBeDefined()
        expect(domainAppMetricsSeriesContract).toBeDefined()
        expect(domainAppMetricsScrapeContract).toBeDefined()
        expect(domainAppUsageRecordContract).toBeDefined()
        expect(domainAppUsageGetContract).toBeDefined()
        expect(domainAppHealthReportContract).toBeDefined()
        expect(domainAppHealthHistoryContract).toBeDefined()
        expect(healthDomainAppServiceContract).toBeDefined()
    })

    it('validates new G02 domain payload schemas', () => {
        expect(runtimeLogEmitInputSchema.safeParse({ lines: [] }).success).toBe(
            false
        )
        expect(
            runtimeLogEmitInputSchema.safeParse({
                lines: [{ level: 'info', message: 'hello' }],
            }).success
        ).toBe(true)
        expect(
            runtimeHealthReportInputSchema.safeParse({
                runner: 'node-agent',
                components: [
                    {
                        name: 'api',
                        liveness: 'alive',
                        readiness: 'ready',
                    },
                ],
            }).success
        ).toBe(true)
        expect(runtimeHealthHistoryQuerySchema.parse({})).toMatchObject({
            limit: 50,
        })
        expect(
            runtimeUsageQuotaSchema.safeParse({
                source: 'runtime_defaults',
                requestWindowMs: 60_000,
                requestMax: 120,
                mutationWindowMs: 60_000,
                mutationMax: 30,
                maxConcurrency: 8,
                maxStreams: 2,
                used: { requests: null, mutations: 2 },
                remaining: { requests: null, mutations: 28 },
            }).success
        ).toBe(true)
    })
})
