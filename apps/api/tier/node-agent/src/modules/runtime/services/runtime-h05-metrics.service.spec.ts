import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RuntimeMetricEmitInput,
    RuntimeMetricEmitResult,
    RuntimeMetricStreamEvent,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeH05MetricsDomainPort,
    type RuntimeH05MetricsDomainPortShape,
} from './runtime-h05-metrics.domain-port'
import {
    RuntimeH05MetricsInvalidArgumentError,
    RuntimeH05MetricsPayloadTooLargeError,
    RuntimeH05MetricsService,
} from './runtime-h05-metrics.service'

const GENERATED_AT = '2026-01-01T00:00:00.000Z'
const CALL = {
    workload: {
        workloadId: 'api:production',
        serviceId: 'api',
        deploymentId: 'dep-1',
        projectId: 'proj-1',
        environment: 'production',
        organizationId: '00000000-0000-4000-8000-000000000001',
        environmentId: '00000000-0000-4000-8000-000000000002',
        node: 'node-a',
        scopes: ['metrics.write'],
        expiresAt: 4_102_444_800_000,
    },
    requestId: 'req-1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    idempotencyKey: 'idem-1',
}

const EMIT_RESULT: RuntimeMetricEmitResult = {
    accepted: 1,
    duplicates: 0,
    receivedAt: GENERATED_AT,
}

const SCRAPE_VIEW = {
    configured: false,
    enabled: false,
    path: '/metrics',
    port: 0,
    scheme: 'http' as const,
    intervalSeconds: 0,
    timeoutMs: 0,
    labels: {},
    authSecretConfigured: false,
    authSecretRefMasked: null,
    version: 0,
    updatedAt: null,
    source: 'none' as const,
    applied: false,
    provider: {
        available: false,
        status: 'unavailable' as const,
        dependency: 'metrics-scraper',
        reason: 'scrape_provider_unavailable',
    },
}

function fakePort(overrides: Partial<RuntimeH05MetricsDomainPortShape> = {}) {
    const emit = vi.fn(() => Effect.succeed(EMIT_RESULT))
    const stream = vi.fn(() =>
        Effect.succeed(
            (async function* (): AsyncGenerator<RuntimeMetricStreamEvent> {
                await Promise.resolve()
                yield {
                    type: 'end',
                    cursor: '',
                    reason: 'follow_disabled',
                    at: GENERATED_AT,
                }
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
        emit,
        stream,
        getScrapeConfig,
        setScrapeConfig,
        deleteScrapeConfig,
    }
}

const service = new RuntimeH05MetricsService.live()

function run<A, E>(
    effect: Effect.Effect<A, E, RuntimeH05MetricsDomainPort | NodeState>,
    port: RuntimeH05MetricsDomainPortShape
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provide(
                Context.make(RuntimeH05MetricsDomainPort, port).pipe(
                    Context.add(NodeState, {} as never)
                )
            )
        )
    )
}

function runFailure<A, E>(
    effect: Effect.Effect<A, E, RuntimeH05MetricsDomainPort | NodeState>,
    port: RuntimeH05MetricsDomainPortShape
): Promise<E> {
    return run(Effect.flip(effect), port)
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

describe('RuntimeH05MetricsService', () => {
    it('validates emit payloads and payload size before calling the port', async () => {
        const { port, emit } = fakePort()
        const result = await run(service.emit(CALL, emitBody), port)
        expect(result).toEqual(EMIT_RESULT)
        expect(emit).toHaveBeenCalledWith(CALL, emitBody)

        const invalid = await runFailure(
            service.emit(CALL, { points: [] }),
            port
        )
        expect(invalid).toBeInstanceOf(RuntimeH05MetricsInvalidArgumentError)
        expect((invalid as RuntimeH05MetricsInvalidArgumentError).reason).toBe(
            'invalid_emit_payload'
        )

        const tooLarge = await runFailure(
            service.emit(CALL, {
                points: [
                    {
                        name: 'cpu',
                        kind: 'gauge',
                        value: 1,
                        labels: { big: 'x'.repeat(300_000) },
                    },
                ],
            }),
            port
        )
        expect(tooLarge).toBeInstanceOf(RuntimeH05MetricsPayloadTooLargeError)
        expect(emit).toHaveBeenCalledTimes(1)
    })

    it('validates stream queries and scrape config input', async () => {
        const { port, stream, setScrapeConfig } = fakePort()
        const iterable = await run(
            service.stream(CALL, { follow: false, tail: 1 }),
            port
        )
        const events: RuntimeMetricStreamEvent[] = []
        for await (const event of iterable) events.push(event)
        expect(events).toHaveLength(1)
        expect(stream).toHaveBeenCalledWith(
            CALL,
            expect.objectContaining({
                follow: false,
                tail: 1,
                mode: 'raw',
            })
        )

        const invalidStream = await runFailure(
            service.stream(CALL, { tail: 501 }),
            port
        )
        expect(invalidStream).toBeInstanceOf(
            RuntimeH05MetricsInvalidArgumentError
        )

        const invalidScrape = await runFailure(
            service.setScrapeConfig(CALL, {
                enabled: true,
                path: 'metrics',
                port: 9090,
                scheme: 'http',
                intervalSeconds: 15,
                timeoutMs: 5000,
            }),
            port
        )
        expect(invalidScrape).toBeInstanceOf(
            RuntimeH05MetricsInvalidArgumentError
        )
        expect(setScrapeConfig).not.toHaveBeenCalled()
    })

    it('delegates scrape config get/set/delete to the port', async () => {
        const { port, getScrapeConfig, setScrapeConfig, deleteScrapeConfig } =
            fakePort()
        const got = await run(service.getScrapeConfig(CALL), port)
        expect(got).toEqual(SCRAPE_VIEW)
        const set = await run(
            service.setScrapeConfig(CALL, {
                enabled: true,
                path: '/metrics',
                port: 9090,
                scheme: 'http',
                intervalSeconds: 15,
                timeoutMs: 5000,
            }),
            port
        )
        expect(set).toEqual(SCRAPE_VIEW)
        const deleted = await run(service.deleteScrapeConfig(CALL), port)
        expect(deleted).toEqual({ deleted: true })
        expect(getScrapeConfig).toHaveBeenCalledWith(CALL)
        expect(setScrapeConfig).toHaveBeenCalledTimes(1)
        expect(deleteScrapeConfig).toHaveBeenCalledWith(CALL)
    })
})
