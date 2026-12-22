import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type RuntimeMetricStreamEvent,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import type { ServiceMetricSampleRow } from '@deployer/schema/global/runtime/metric-sample'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeAppH05MetricsController } from './runtime-app.h05-metrics.controller'
import {
    RuntimeH05MetricsRepository,
    type RuntimeH05MetricsRepositoryShape,
} from './runtime-app.h05-metrics.repository'
import { RuntimeH05MetricsService } from './runtime-app.h05-metrics.service'

const SECRET = 'test-platform-secret-h05'
const NOW = new Date()
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000)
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
    scopes: ['metrics.read'],
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

const row = (
    overrides: Partial<ServiceMetricSampleRow> = {}
): ServiceMetricSampleRow => ({
    id: 1,
    organizationId: baseInput.organizationId,
    projectId: baseInput.projectId,
    serviceId: baseInput.serviceId,
    environment: baseInput.environment,
    seriesKey: 'series-1',
    source: 'service',
    metric: 'cpu',
    kind: 'gauge',
    value: 12,
    labels: { host: 'a' },
    observedAt: new Date(NOW.getTime() - 5000),
    expiresAt: new Date(NOW.getTime() + 1000),
    receivedAt: NOW,
    ...overrides,
})

function fakeRepository(
    options: { readonly rows?: ServiceMetricSampleRow[] } = {}
) {
    const rows = options.rows ?? [row()]
    const scrape = {
        id: '00000000-0000-4000-8000-000000000777',
        organizationId: baseInput.organizationId,
        projectId: baseInput.projectId,
        environmentId: baseInput.environmentId,
        environment: baseInput.environment,
        serviceId: baseInput.serviceId,
        deploymentId: baseInput.deploymentId,
        enabled: true,
        path: '/metrics',
        port: 9090,
        scheme: 'http',
        intervalSeconds: 15,
        timeoutMs: 5000,
        labels: { env: 'prod' },
        authSecretRef: 'secret-ref://metrics-token-1234',
        version: 2,
        createdAt: NOW,
        updatedAt: NOW,
    }
    const repository: RuntimeH05MetricsRepositoryShape = {
        insertMetricSamples: () =>
            Promise.resolve({ accepted: 0, sampleIds: [] }),
        findEmitRequest: () => Promise.resolve(null),
        insertEmitRequest: () => Promise.resolve(null),
        countEmitRequestsSince: () => Promise.resolve(0),
        sumEmitPointsSince: () => Promise.resolve(0),
        streamMetricSamples: (claims, params) => {
            const filtered = rows
                .filter(
                    (candidate) =>
                        candidate.organizationId === claims.organizationId &&
                        candidate.serviceId === claims.serviceId &&
                        candidate.projectId === claims.projectId &&
                        candidate.environment === claims.environment &&
                        (params.metric === undefined ||
                            candidate.metric === params.metric)
                )
                .sort(
                    (left, right) =>
                        left.observedAt.getTime() -
                            right.observedAt.getTime() ||
                        left.id - right.id
                )
            return Promise.resolve(
                params.order === 'tail'
                    ? filtered.slice(-params.limit)
                    : filtered.slice(0, params.limit)
            )
        },
        listenMetricSamplesChanges: () =>
            Promise.resolve(() => Promise.resolve()),
        getScrapeConfig: (claims) =>
            Promise.resolve(
                claims.organizationId === scrape.organizationId &&
                    claims.serviceId === scrape.serviceId
                    ? scrape
                    : null
            ),
        insertScrapeConfig: () => Promise.resolve(scrape),
        updateScrapeConfig: () => Promise.resolve(scrape),
        deleteScrapeConfig: () => Promise.resolve(true),
        recordAudit: () => Promise.resolve(),
    }
    return repository
}

function contextWith(
    options: {
        readonly repository?: RuntimeH05MetricsRepositoryShape
        readonly token?: string
    } = {}
) {
    const headers = new Headers()
    headers.set(WORKLOAD_ASSERTION_HEADER, options.token ?? token())
    return {
        request: new Request('http://runtime.test/app/v1/runtime/metrics', {
            headers,
        }),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(
                    RuntimeH05MetricsRepository,
                    options.repository ?? fakeRepository()
                ),
                Context.add(
                    RuntimeH05MetricsService,
                    new RuntimeH05MetricsService.live({
                        now: () => NOW,
                        env: {},
                    })
                )
            )
        ),
    }
}

const controller = new RuntimeAppH05MetricsController()

async function collect(
    iterable: AsyncIterable<RuntimeMetricStreamEvent>
): Promise<RuntimeMetricStreamEvent[]> {
    const events: RuntimeMetricStreamEvent[] = []
    for await (const event of iterable) events.push(event)
    return events
}

describe('RuntimeAppH05MetricsController', () => {
    it('requires metrics.read and only streams the token tenant samples', async () => {
        const other = row({
            id: 2,
            organizationId: '00000000-0000-4000-8000-000000000999',
            seriesKey: 'series-other',
            value: 999,
        })
        const repository = fakeRepository({ rows: [row(), other] })
        const output = await callProcedure<
            AsyncIterable<RuntimeMetricStreamEvent>
        >(
            controller.stream(),
            { query: { follow: false, tail: 10 } },
            contextWith({ repository })
        )
        const events = await collect(output)
        const samples = events.filter((event) => event.type === 'sample')
        expect(samples).toHaveLength(1)
        expect(
            samples[0]?.type === 'sample' ? samples[0].sample.value : null
        ).toBe(12)
        expect(events[events.length - 1]).toMatchObject({
            type: 'end',
            reason: 'follow_disabled',
        })
    })

    it('rejects missing read scope and mutation writes without metrics.write', async () => {
        const noScope = await callProcedure(
            controller.stream(),
            { query: { follow: false, tail: 1 } },
            contextWith({ token: token({ scopes: [] }) })
        ).catch((error: unknown) => error)
        expect(noScope).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })

        const emitDenied = await callProcedure(
            controller.emit(),
            { points: [{ name: 'cpu', kind: 'gauge', value: 1 }] },
            contextWith()
        ).catch((error: unknown) => error)
        expect(emitDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })

        const setDenied = await callProcedure(
            controller.scrapeConfigSet(),
            {
                enabled: true,
                path: '/metrics',
                port: 9090,
                scheme: 'http',
                intervalSeconds: 15,
                timeoutMs: 5000,
            },
            contextWith()
        ).catch((error: unknown) => error)
        expect(setDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
    })

    it('returns masked scrape config for read scope and rejects missing assertions', async () => {
        const view = await callProcedure<{
            configured: boolean
            authSecretRefMasked: string | null
            authSecretConfigured: boolean
            version: number
            source: string
        }>(controller.scrapeConfigGet(), {}, contextWith())
        expect(view).toMatchObject({
            configured: true,
            authSecretConfigured: true,
            authSecretRefMasked: '****1234',
            version: 2,
            source: 'runtime-app',
        })
        expect(JSON.stringify(view)).not.toContain('secret-ref://')

        const missing = await callProcedure(
            controller.scrapeConfigGet(),
            {},
            contextWith({ token: '' })
        ).catch((error: unknown) => error)
        expect(missing).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401 },
        })
    })
})
