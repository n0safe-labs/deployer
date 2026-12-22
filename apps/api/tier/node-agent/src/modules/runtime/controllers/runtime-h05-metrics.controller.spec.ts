import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'
import type {
    RuntimeMetricEmitInput,
    RuntimeMetricEmitResult,
    RuntimeMetricScrapeConfig,
    RuntimeMetricStreamEvent,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'
import {
    RuntimeDomainConflictError,
    RuntimeDomainResourceExhaustedError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
} from '../services/runtime-domain-gateway.service'
import {
    RuntimeH05MetricsDomainPort,
    type RuntimeH05MetricsDomainPortShape,
} from '../services/runtime-h05-metrics.domain-port'
import { RuntimeH05MetricsService } from '../services/runtime-h05-metrics.service'
import {
    RuntimeIdempotencyConflictError,
    RuntimeIdempotencyService,
    type RuntimeIdempotencyInput,
    type RuntimeIdempotencyServiceShape,
} from '../services/runtime-idempotency.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeH05MetricsController } from './runtime-h05-metrics.controller'

const GENERATED_AT = '2026-01-01T00:00:00.000Z'

const ALL_SCOPES = ['identity', 'metrics.read', 'metrics.write']

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: [...ALL_SCOPES],
    expiresAt: 4_102_444_800_000,
}

const EMIT_RESULT: RuntimeMetricEmitResult = {
    accepted: 1,
    duplicates: 0,
    rejected: 0,
    firstAt: GENERATED_AT,
    lastAt: GENERATED_AT,
    receivedAt: GENERATED_AT,
    sampleIds: ['1'],
}

const SCRAPE_VIEW: RuntimeMetricScrapeConfig = {
    configured: true,
    enabled: true,
    path: '/metrics',
    port: 9090,
    scheme: 'http',
    intervalSeconds: 15,
    timeoutMs: 5000,
    labels: {},
    authSecretConfigured: true,
    authSecretRefMasked: '****1234',
    version: 1,
    updatedAt: GENERATED_AT,
    source: 'runtime-app',
    applied: false,
    provider: {
        available: false,
        status: 'refused',
        dependency: 'metrics-scraper',
        manualPath: 'Operator -> Runtime -> Metrics -> Scrape configuration',
        reason: 'scrape_provider_unavailable',
    },
}

const STREAM_EVENTS: RuntimeMetricStreamEvent[] = [
    {
        type: 'sample',
        sample: {
            metric: 'cpu',
            kind: 'gauge',
            value: 1,
            labels: {},
            at: GENERATED_AT,
            cursor: 'msm_abc',
        },
        cursor: 'msm_abc',
    },
    {
        type: 'end',
        cursor: 'msm_abc',
        reason: 'follow_disabled',
        at: GENERATED_AT,
    },
]

function fakeRuntime(features: readonly string[]): RuntimeServiceShape {
    return {
        info: () =>
            Effect.succeed({
                protocolVersion: 1,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: features as never,
            }),
    } as unknown as RuntimeServiceShape
}

type PortFake = {
    readonly port: RuntimeH05MetricsDomainPortShape
    readonly emit: ReturnType<typeof vi.fn>
    readonly stream: ReturnType<typeof vi.fn>
    readonly getScrapeConfig: ReturnType<typeof vi.fn>
    readonly setScrapeConfig: ReturnType<typeof vi.fn>
    readonly deleteScrapeConfig: ReturnType<typeof vi.fn>
}

function fakePort(
    overrides: Partial<RuntimeH05MetricsDomainPortShape> = {}
): PortFake {
    const emit = vi.fn(() => Effect.succeed(EMIT_RESULT))
    const stream = vi.fn(() =>
        Effect.succeed(
            (async function* (): AsyncGenerator<RuntimeMetricStreamEvent> {
                await Promise.resolve()
                for (const event of STREAM_EVENTS) yield event
            })()
        )
    )
    const getScrapeConfig = vi.fn(() => Effect.succeed(SCRAPE_VIEW))
    const setScrapeConfig = vi.fn(() => Effect.succeed(SCRAPE_VIEW))
    const deleteScrapeConfig = vi.fn(() => Effect.succeed({ deleted: true }))
    const port: RuntimeH05MetricsDomainPortShape = {
        emit: overrides.emit ?? emit,
        stream: overrides.stream ?? stream,
        getScrapeConfig: overrides.getScrapeConfig ?? getScrapeConfig,
        setScrapeConfig: overrides.setScrapeConfig ?? setScrapeConfig,
        deleteScrapeConfig: overrides.deleteScrapeConfig ?? deleteScrapeConfig,
    }
    return {
        port,
        emit: emit as ReturnType<typeof vi.fn>,
        stream: stream as ReturnType<typeof vi.fn>,
        getScrapeConfig: getScrapeConfig as ReturnType<typeof vi.fn>,
        setScrapeConfig: setScrapeConfig as ReturnType<typeof vi.fn>,
        deleteScrapeConfig: deleteScrapeConfig as ReturnType<typeof vi.fn>,
    }
}

type IdempotencyFake = {
    readonly service: RuntimeIdempotencyServiceShape
    readonly calls: RuntimeIdempotencyInput[]
    readonly run: ReturnType<typeof vi.fn>
}

function fakeIdempotency(
    override?: (
        input: RuntimeIdempotencyInput,
        execute: () => Effect.Effect<unknown, unknown, unknown>
    ) => Effect.Effect<unknown, unknown, unknown>
): IdempotencyFake {
    const calls: RuntimeIdempotencyInput[] = []
    const run = vi.fn(
        (
            input: RuntimeIdempotencyInput,
            execute: () => Effect.Effect<unknown, unknown, unknown>
        ) => {
            calls.push(input)
            if (override !== undefined) return override(input, execute)
            return execute().pipe(
                Effect.map((value) => ({
                    value,
                    status: 200,
                    replayed: false,
                    originalRequestId: input.requestId,
                }))
            )
        }
    )
    const service = {
        run,
        prune: () => Effect.succeed(0),
    } as unknown as RuntimeIdempotencyServiceShape
    return { service, calls, run }
}

function contextFor(options: {
    readonly port?: PortFake
    readonly idempotency?: IdempotencyFake
    readonly features?: readonly string[]
    readonly scopes?: readonly string[]
    readonly headers?: Record<string, string>
}) {
    const port = options.port ?? fakePort()
    const idempotency = options.idempotency ?? fakeIdempotency()
    const context = Context.make(
        RuntimeService,
        fakeRuntime(options.features ?? ['metrics'])
    )
        .pipe(
            Context.add(RuntimeIdempotencyService, idempotency.service as never)
        )
        .pipe(Context.add(RuntimeH05MetricsDomainPort, port.port as never))
        .pipe(
            Context.add(
                RuntimeH05MetricsService,
                new RuntimeH05MetricsService.live()
            )
        )
        .pipe(Context.add(NodeState, {} as never))
    return {
        'effect/context': context,
        workload: {
            ...PRINCIPAL,
            scopes: options.scopes ?? [...ALL_SCOPES],
        },
        request: { headers: options.headers ?? {} },
        ...(options.headers?.traceparent === undefined
            ? {}
            : { traceparent: options.headers.traceparent }),
        requestId: 'req-1',
    }
}

const controller = new RuntimeH05MetricsController()

async function collect(
    iterable: AsyncIterable<RuntimeMetricStreamEvent>
): Promise<RuntimeMetricStreamEvent[]> {
    const events: RuntimeMetricStreamEvent[] = []
    for await (const event of iterable) events.push(event)
    return events
}

const emitBody: RuntimeMetricEmitInput = {
    points: [
        {
            name: 'cpu',
            kind: 'gauge',
            value: 1,
            labels: {},
            at: GENERATED_AT,
        },
    ],
}

const scrapeBody = {
    enabled: true,
    path: '/metrics',
    port: 9090,
    scheme: 'http' as const,
    intervalSeconds: 15,
    timeoutMs: 5000,
}

describe('RuntimeH05MetricsController', () => {
    it('gates on scope first and then advertised metrics feature', async () => {
        const port = fakePort()
        const featureDenied = await callProcedure(
            controller.scrapeConfigGet(),
            {},
            contextFor({ port, features: ['identity'] })
        ).catch((error: unknown) => error)
        expect(featureDenied).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, details: { feature: 'metrics' } },
        })
        expect(port.getScrapeConfig).not.toHaveBeenCalled()

        const scopeDenied = await callProcedure(
            controller.emit(),
            emitBody,
            contextFor({
                port,
                scopes: ['identity', 'metrics.read'],
            })
        ).catch((error: unknown) => error)
        expect(scopeDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        expect(port.emit).not.toHaveBeenCalled()

        const streamDenied = await callProcedure(
            controller.stream(),
            { query: { follow: false, tail: 1 } },
            contextFor({ port, scopes: ['metrics.write'] })
        ).catch((error: unknown) => error)
        expect(streamDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        expect(port.stream).not.toHaveBeenCalled()
    })

    it('emits with idempotency wrapper, domain call envelope and usage metering', async () => {
        const port = fakePort()
        const idempotency = fakeIdempotency()
        const result = await callProcedure(
            controller.emit(),
            emitBody,
            contextFor({
                port,
                idempotency,
                headers: {
                    'idempotency-key': 'emit-key-1',
                    traceparent:
                        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
                },
            })
        )
        expect(result).toEqual(EMIT_RESULT)
        expect(idempotency.calls).toHaveLength(1)
        expect(idempotency.calls[0]).toMatchObject({
            procedure: 'metrics.emit',
            key: 'emit-key-1',
            body: emitBody,
            requestId: 'req-1',
            workload: {
                workloadId: 'api:production',
                deploymentId: 'dep-1',
            },
        })
        expect(port.emit).toHaveBeenCalledTimes(1)
        const call = port.emit.mock.calls[0]?.[0] as RuntimeDomainCall
        expect(call).toMatchObject({
            requestId: 'req-1',
            idempotencyKey: 'emit-key-1',
            traceparent:
                '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
        })
        expect(call.workload).toMatchObject({
            workloadId: 'api:production',
            serviceId: 'api',
        })
        expect(port.emit.mock.calls[0]?.[1]).toEqual(emitBody)
    })

    it('replays idempotency results without re-invoking the domain port', async () => {
        const port = fakePort()
        const cache = new Map<string, unknown>()
        const idempotency = fakeIdempotency((input, execute) => {
            const cached = cache.get(input.key ?? '')
            if (cached !== undefined) {
                return Effect.succeed({
                    value: cached,
                    status: 200,
                    replayed: true,
                    originalRequestId: input.requestId,
                })
            }
            return execute().pipe(
                Effect.map((value) => {
                    cache.set(input.key ?? '', value)
                    return {
                        value,
                        status: 200,
                        replayed: false,
                        originalRequestId: input.requestId,
                    }
                })
            )
        })
        const ctx = contextFor({
            port,
            idempotency,
            headers: { 'idempotency-key': 'emit-replay' },
        })
        const first = await callProcedure(controller.emit(), emitBody, ctx)
        const second = await callProcedure(controller.emit(), emitBody, ctx)
        expect(first).toEqual(EMIT_RESULT)
        expect(second).toEqual(EMIT_RESULT)
        expect(port.emit).toHaveBeenCalledTimes(1)
        expect(idempotency.calls).toHaveLength(2)
    })

    it('serves stream and scrape-config routes through the fake domain port', async () => {
        const port = fakePort()
        const output = await callProcedure<
            AsyncIterable<RuntimeMetricStreamEvent>
        >(
            controller.stream(),
            { query: { follow: false, tail: 1 } },
            contextFor({ port })
        )
        expect(await collect(output)).toEqual(STREAM_EVENTS)
        expect(port.stream).toHaveBeenCalledTimes(1)
        expect(port.stream.mock.calls[0]?.[1]).toMatchObject({
            follow: false,
            tail: 1,
            mode: 'raw',
        })

        const view = await callProcedure(
            controller.scrapeConfigGet(),
            {},
            contextFor({ port })
        )
        expect(view).toEqual(SCRAPE_VIEW)
        expect(port.getScrapeConfig).toHaveBeenCalledTimes(1)

        const idempotency = fakeIdempotency()
        const setResult = await callProcedure(
            controller.scrapeConfigSet(),
            scrapeBody,
            contextFor({
                port,
                idempotency,
                headers: { 'idempotency-key': 'scrape-key-1' },
            })
        )
        expect(setResult).toEqual(SCRAPE_VIEW)
        expect(port.setScrapeConfig).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: 'req-1',
                idempotencyKey: 'scrape-key-1',
            }),
            scrapeBody
        )
        expect(idempotency.calls[0]).toMatchObject({
            procedure: 'metrics.scrapeConfig.set',
            key: 'scrape-key-1',
            body: scrapeBody,
        })

        const deleteIdem = fakeIdempotency()
        const deleted = await callProcedure(
            controller.scrapeConfigDelete(),
            {},
            contextFor({ port, idempotency: deleteIdem })
        )
        expect(deleted).toEqual({ deleted: true })
        expect(port.deleteScrapeConfig).toHaveBeenCalledTimes(1)
        expect(deleteIdem.calls[0]).toMatchObject({
            procedure: 'metrics.scrapeConfig.delete',
            body: {},
        })
    })

    it('maps domain and idempotency failures to typed contract errors', async () => {
        const conflictPort = fakePort({
            setScrapeConfig: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainConflictError(
                        'runtime',
                        'scrape_config_version_conflict',
                        { currentVersion: 1 }
                    )
                )
            ),
        })
        const conflict = await callProcedure(
            controller.scrapeConfigSet(),
            scrapeBody,
            contextFor({ port: conflictPort })
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: {
                statusCode: 409,
                reason: 'scrape_config_version_conflict',
                details: { currentVersion: 1 },
            },
        })

        const limitedPort = fakePort({
            emit: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainResourceExhaustedError(
                        'runtime',
                        'metrics_emit_rate_limited',
                        60_000
                    )
                )
            ),
        })
        const limited = await callProcedure(
            controller.emit(),
            emitBody,
            contextFor({ port: limitedPort })
        ).catch((error: unknown) => error)
        expect(limited).toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            data: {
                statusCode: 429,
                reason: 'metrics_emit_rate_limited',
                retryable: true,
            },
        })

        const unavailablePort = fakePort({
            stream: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'runtime_store_unavailable',
                        503,
                        { dependency: 'platform-database' }
                    )
                )
            ),
        })
        const unavailable = await callProcedure(
            controller.stream(),
            { query: { follow: false } },
            contextFor({ port: unavailablePort })
        ).catch((error: unknown) => error)
        expect(unavailable).toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                reason: 'runtime_store_unavailable',
                details: { dependency: 'platform-database' },
            },
        })

        const idempotencyConflict = await callProcedure(
            controller.emit(),
            emitBody,
            contextFor({
                idempotency: fakeIdempotency(() =>
                    Effect.fail(
                        new RuntimeIdempotencyConflictError(
                            'idempotency_conflict'
                        )
                    )
                ),
                headers: { 'idempotency-key': 'conflict-key' },
            })
        ).catch((error: unknown) => error)
        expect(idempotencyConflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'idempotency_conflict' },
        })
    })
})
