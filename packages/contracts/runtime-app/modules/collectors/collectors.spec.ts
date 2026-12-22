import { oc } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { ZodToJsonSchemaConverter } from '@orpc/zod'
import { describe, expect, it } from 'vitest'

import {
    COLLECTORS_H05_FEATURE_SCOPES,
    COLLECTORS_H05_PROCEDURE_REGISTRY_ADDITIONS,
    domainAppMetricsCollectorsContract,
    runtimeMetricCollectorRunResultSchema,
    runtimeMetricCollectorSchema,
    runtimeMetricsCollectorRunContract,
    runtimeMetricCollectorRunInputSchema,
    runtimeMetricsCollectorsContract,
    runtimeMetricsCollectorsListContract,
    runtimeMetricCollectorsSchema,
} from './index'

const NOW = '2026-01-01T00:00:00.000Z'
const UUID = '00000000-0000-4000-8000-000000000001'

const COLLECTOR = {
    id: 'kubernetes-logs' as const,
    provider: 'kubernetes' as const,
    kind: 'logs' as const,
    enabled: true,
    availability: 'refused' as const,
    dependency: 'kubernetes-cluster',
    manualPath: 'Runtime -> Runners -> Kubernetes',
    refusalReason: 'collector_dependency_missing',
    lastRun: {
        status: 'refused' as const,
        startedAt: NOW,
        finishedAt: NOW,
        counts: { logs: 0, skipped: 0, failed: 0 },
        error: null,
        refusalReason: 'collector_dependency_missing',
        dependency: 'kubernetes-cluster',
    },
    state: {
        cursor: { sinceTime: NOW },
        leaseOwner: null,
        leaseExpiresAt: null,
        lastSuccessAt: null,
        lastError: null,
    },
}

const generator = new OpenAPIGenerator({
    converters: [new ZodToJsonSchemaConverter()],
})
const openApiBase = {
    base: { info: { title: 'Deployer runtime', version: '1' } },
}

describe('H05 collectors contracts', () => {
    it('declares the two registry additions with metrics scopes and mutation flag', () => {
        expect(COLLECTORS_H05_PROCEDURE_REGISTRY_ADDITIONS).toEqual([
            {
                id: 'metrics.collectors.list',
                method: 'GET',
                path: '/v1/metrics/collectors',
                action: 'metrics.collectors.list',
                feature: 'metrics',
                scope: 'metrics.read',
                servedBy: 'runtime',
            },
            {
                id: 'metrics.collectors.run',
                method: 'POST',
                path: '/v1/metrics/collectors/{collectorId}/run',
                action: 'metrics.collectors.run',
                feature: 'metrics',
                scope: 'metrics.write',
                servedBy: 'runtime',
                mutation: true,
            },
        ])
        expect(COLLECTORS_H05_FEATURE_SCOPES).toEqual({
            metrics: ['metrics.read', 'metrics.write'],
        })
    })

    it('validates collector views, run input and run results', () => {
        expect(runtimeMetricCollectorSchema.safeParse(COLLECTOR).success).toBe(
            true
        )
        expect(
            runtimeMetricCollectorSchema.safeParse({
                ...COLLECTOR,
                availability: 'healthy',
            }).success
        ).toBe(false)
        expect(
            runtimeMetricCollectorsSchema.safeParse({
                collectors: [COLLECTOR],
                generatedAt: NOW,
            }).success
        ).toBe(true)
        expect(runtimeMetricCollectorRunInputSchema.parse({})).toEqual({})
        expect(runtimeMetricCollectorRunInputSchema.parse({ at: NOW })).toEqual(
            { at: NOW }
        )
        expect(
            runtimeMetricCollectorRunInputSchema.safeParse({
                at: 'not-a-date',
            }).success
        ).toBe(false)
        expect(
            runtimeMetricCollectorRunResultSchema.safeParse({
                run: { ...COLLECTOR.lastRun, id: UUID },
                collector: COLLECTOR,
            }).success
        ).toBe(true)
        expect(runtimeMetricsCollectorRunContract).toBeDefined()
    })

    it('publishes runtime and domain app paths in OpenAPI', async () => {
        const runtimeOpenApi = (await generator.generate(
            oc.router({ metricsCollectors: runtimeMetricsCollectorsContract }),
            openApiBase
        )) as unknown as Record<string, any>
        expect(
            runtimeOpenApi.paths?.['/v1/metrics/collectors']?.get
        ).toBeDefined()
        expect(
            runtimeOpenApi.paths?.['/v1/metrics/collectors/{collectorId}/run']
                ?.post
        ).toBeDefined()

        const domainOpenApi = (await generator.generate(
            oc.router({
                metricsCollectors: domainAppMetricsCollectorsContract,
            }),
            openApiBase
        )) as unknown as Record<string, any>
        expect(
            domainOpenApi.paths?.['/app/v1/runtime/metrics/collectors']?.get
        ).toBeDefined()
        expect(
            domainOpenApi.paths?.[
                '/app/v1/runtime/metrics/collectors/{collectorId}/run'
            ]?.post
        ).toBeDefined()
        expect(runtimeMetricsCollectorsListContract).toBeDefined()
    })
})
