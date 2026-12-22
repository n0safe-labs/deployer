import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { NodeState } from '../../node/services/node-state/node-state.service'
import {
    RuntimeDomainConflictError,
    RuntimeDomainInvalidArgumentError,
    RuntimeDomainPreconditionError,
    RuntimeDomainUnavailableError,
} from '../services/runtime-domain-gateway.service'
import {
    RuntimeH05CollectorsDomainPort,
    type RuntimeH05CollectorsDomainPortShape,
} from '../services/runtime-h05-collectors.domain-port'
import { RuntimeH05CollectorsService } from '../services/runtime-h05-collectors.service'
import {
    RuntimeIdempotencyService,
    type RuntimeIdempotencyInput,
    type RuntimeIdempotencyServiceShape,
} from '../services/runtime-idempotency.service'
import {
    RuntimeService,
    type RuntimeServiceShape,
} from '../services/runtime.service'

import { RuntimeH05CollectorsController } from './runtime-h05-collectors.controller'

const NOW = '2026-01-01T00:00:00.000Z'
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
        leaseOwner: null,
        leaseExpiresAt: null,
        lastSuccessAt: null,
        lastError: null,
    },
}
const LIST = { collectors: [COLLECTOR], generatedAt: NOW }
const RUN_RESULT = {
    run: {
        id: '00000000-0000-4000-8000-000000000001',
        status: 'succeeded' as const,
        startedAt: NOW,
        finishedAt: NOW,
        counts: { logs: 1, skipped: 0, failed: 0 },
        error: null,
        refusalReason: null,
        dependency: null,
    },
    collector: { ...COLLECTOR, availability: 'available' as const },
}

const PRINCIPAL: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['metrics.read', 'metrics.write'] as never,
    expiresAt: 4_102_444_800_000,
}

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

function fakePort(
    overrides: Partial<RuntimeH05CollectorsDomainPortShape> = {}
) {
    const list = vi.fn(() => Effect.succeed(LIST))
    const run = vi.fn(() => Effect.succeed(RUN_RESULT))
    const port = {
        list,
        run,
        ...overrides,
    }
    return { port, list, run }
}

function fakeIdempotency() {
    const calls: RuntimeIdempotencyInput[] = []
    const run = vi.fn(
        (
            input: RuntimeIdempotencyInput,
            execute: () => Effect.Effect<unknown, unknown, unknown>
        ) => {
            calls.push(input)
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
    return {
        calls,
        service: {
            run,
            prune: () => Effect.succeed(0),
        } as unknown as RuntimeIdempotencyServiceShape,
    }
}

function contextFor(options: {
    readonly port?: ReturnType<typeof fakePort>['port']
    readonly idempotency?: ReturnType<typeof fakeIdempotency>
    readonly features?: readonly string[]
    readonly scopes?: readonly string[]
    readonly headers?: Record<string, string>
}) {
    const port = options.port ?? fakePort().port
    const idempotency = options.idempotency ?? fakeIdempotency()
    const context = Context.make(
        RuntimeService,
        fakeRuntime(options.features ?? ['metrics'])
    )
        .pipe(
            Context.add(
                RuntimeH05CollectorsService,
                new RuntimeH05CollectorsService.live()
            )
        )
        .pipe(Context.add(RuntimeH05CollectorsDomainPort, port as never))
        .pipe(
            Context.add(RuntimeIdempotencyService, idempotency.service as never)
        )
        .pipe(Context.add(NodeState, {} as never))
    return {
        'effect/context': context,
        workload: {
            ...PRINCIPAL,
            scopes: (options.scopes ?? [
                'metrics.read',
                'metrics.write',
            ]) as never,
        },
        request: { headers: options.headers ?? {} },
        requestId: 'req-1',
    }
}

const controller = new RuntimeH05CollectorsController()

describe('RuntimeH05CollectorsController', () => {
    it('gates list on metrics.read scope and advertised metrics feature', async () => {
        const port = fakePort()
        const scopeDenied = await callProcedure(
            controller.list(),
            {},
            contextFor({ port: port.port, scopes: [] })
        ).catch((error: unknown) => error)
        expect(scopeDenied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        expect(port.list).not.toHaveBeenCalled()

        const featureDenied = await callProcedure(
            controller.list(),
            {},
            contextFor({ port: port.port, features: ['identity'] })
        ).catch((error: unknown) => error)
        expect(featureDenied).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: { statusCode: 412, details: { feature: 'metrics' } },
        })
        expect(port.list).not.toHaveBeenCalled()

        const result = await callProcedure(
            controller.list(),
            {},
            contextFor({ port: port.port })
        )
        expect(result).toEqual(LIST)
        expect(port.list).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' })
        )
    })

    it('requires metrics.write, proxies run through the fake port and uses idempotency', async () => {
        const port = fakePort()
        const idempotency = fakeIdempotency()
        const readOnly = await callProcedure(
            controller.run(),
            {
                params: { collectorId: 'kubernetes-logs' },
                body: {},
            },
            contextFor({
                port: port.port,
                idempotency,
                scopes: ['metrics.read'],
            })
        ).catch((error: unknown) => error)
        expect(readOnly).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403 },
        })
        expect(port.run).not.toHaveBeenCalled()
        expect(idempotency.calls).toHaveLength(0)

        const result = await callProcedure(
            controller.run(),
            {
                params: { collectorId: 'kubernetes-logs' },
                body: { at: NOW },
            },
            contextFor({
                port: port.port,
                idempotency,
                headers: { 'idempotency-key': 'collector-key-1' },
            })
        )
        expect(result).toEqual(RUN_RESULT)
        expect(port.run).toHaveBeenCalledWith(
            expect.objectContaining({ requestId: 'req-1' }),
            'kubernetes-logs',
            { at: NOW }
        )
        expect(idempotency.calls[0]).toMatchObject({
            procedure: 'metrics.collectors.run',
            key: 'collector-key-1',
            body: {
                collectorId: 'kubernetes-logs',
                body: { at: NOW },
            },
            requestId: 'req-1',
        })
    })

    it('maps collector refusals, lease conflicts and retryable upstream failures', async () => {
        const refusalPort = fakePort({
            run: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainPreconditionError(
                        'runtime',
                        'collector_dependency_missing',
                        {
                            dependency: 'kubernetes-cluster',
                            manualPath: 'Runtime -> Runners -> Kubernetes',
                        }
                    )
                )
            ),
        })
        const refusal = await callProcedure(
            controller.run(),
            {
                params: { collectorId: 'kubernetes-logs' },
                body: {},
            },
            contextFor({ port: refusalPort.port })
        ).catch((error: unknown) => error)
        expect(refusal).toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'collector_dependency_missing',
                details: {
                    dependency: 'kubernetes-cluster',
                    manualPath: 'Runtime -> Runners -> Kubernetes',
                },
            },
        })

        const conflictPort = fakePort({
            run: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainConflictError(
                        'runtime',
                        'collector_lease_conflict'
                    )
                )
            ),
        })
        const conflict = await callProcedure(
            controller.run(),
            {
                params: { collectorId: 'nomad-logs' },
                body: {},
            },
            contextFor({ port: conflictPort.port })
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'collector_lease_conflict' },
        })

        const upstreamPort = fakePort({
            run: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'collector_upstream_failed',
                        503,
                        {
                            dependency: 'nomad-api',
                            manualPath: 'Check Nomad',
                            retryable: true,
                        }
                    )
                )
            ),
        })
        const upstream = await callProcedure(
            controller.run(),
            {
                params: { collectorId: 'nomad-metrics' },
                body: {},
            },
            contextFor({ port: upstreamPort.port })
        ).catch((error: unknown) => error)
        expect(upstream).toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                reason: 'collector_upstream_failed',
                retryable: true,
                details: {
                    dependency: 'nomad-api',
                    manualPath: 'Check Nomad',
                    retryable: true,
                },
            },
        })

        const invalidPort = fakePort({
            run: vi.fn(() =>
                Effect.fail(
                    new RuntimeDomainInvalidArgumentError(
                        'runtime',
                        'invalid_collector_run'
                    )
                )
            ),
        })
        const invalid = await callProcedure(
            controller.run(),
            {
                params: { collectorId: 'metric-history' },
                body: {},
            },
            contextFor({ port: invalidPort.port })
        ).catch((error: unknown) => error)
        expect(invalid).toMatchObject({
            code: 'INVALID_ARGUMENT',
            data: { statusCode: 400, reason: 'invalid_collector_run' },
        })
    })
})
