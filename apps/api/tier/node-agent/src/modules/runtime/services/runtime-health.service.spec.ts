import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import {
    RUNTIME_HEALTH_MAX_COMPONENTS,
    RUNTIME_HEALTH_MAX_DEPENDENCIES,
    RUNTIME_HEALTH_MAX_DETAILS_BYTES,
    RUNTIME_HEALTH_REPORT_MAX_BYTES,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainCursorExpiredError,
    RuntimeDomainGateway,
    RuntimeDomainInvalidCursorError,
    RuntimeDomainNotFoundError,
    RuntimeDomainPreconditionError,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainGatewayShape,
    type RuntimeHealthHistoryPage,
    type RuntimeHealthReport,
} from './runtime-domain-gateway.service'
import {
    RuntimeHealthInvalidArgumentError,
    RuntimeHealthPayloadTooLargeError,
    RuntimeHealthService,
    RuntimeHealthUnsupportedRunnerError,
} from './runtime-health.service'

const NOW = '2026-01-01T00:00:00.000Z'

const workload: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['health.read', 'health.report'],
    expiresAt: 4_102_444_800_000,
}

const call: RuntimeDomainCall = {
    workload,
    requestId: 'req-1',
    traceparent: null,
}

const reportInput = {
    runner: 'node-agent',
    components: [
        {
            name: 'api',
            liveness: 'alive' as const,
            readiness: 'ready' as const,
            dependencies: [{ name: 'db', status: 'healthy' as const }],
        },
    ],
}

const report: RuntimeHealthReport = {
    id: 'hrec_1',
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    environmentId: workload.environmentId ?? null,
    runner: 'node-agent',
    liveness: 'alive',
    readiness: 'ready',
    transition: 'first',
    previousReadiness: null,
    components: reportInput.components,
    dependencies: [{ name: 'db', status: 'healthy' }],
    details: null,
    reportedAt: NOW,
    receivedAt: NOW,
}

const historyPage: RuntimeHealthHistoryPage = {
    serviceId: 'api',
    deploymentId: 'dep-1',
    environment: 'production',
    state: 'ready',
    source: 'report',
    latestReport: report,
    latestProbe: {
        status: 'unknown',
        checkedAt: null,
        source: 'none',
    },
    reports: [report],
    nextCursor: null,
    truncated: false,
    generatedAt: NOW,
}

const nodeState = {
    state: () => Effect.succeed({ config: null }),
} as never

async function runHealth<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: Partial<RuntimeDomainGatewayShape>
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                RuntimeDomainGateway,
                gateway as RuntimeDomainGatewayShape
            ),
            Effect.provideService(NodeState, nodeState)
        )
    )
}

async function failHealth<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: Partial<RuntimeDomainGatewayShape>
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(
                RuntimeDomainGateway,
                gateway as RuntimeDomainGatewayShape
            ),
            Effect.provideService(NodeState, nodeState)
        ) as Effect.Effect<E>
    )
}

const service = new RuntimeHealthService.live()

describe('RuntimeHealthService report', () => {
    it('validates and delegates the normalized report to the health domain', async () => {
        const reportHealth = vi.fn(() => Effect.succeed(report))
        const result = await runHealth(service.report(call, reportInput), {
            reportHealth,
        })
        expect(result).toEqual(report)
        expect(reportHealth).toHaveBeenCalledWith(call, {
            runner: 'node-agent',
            components: [
                {
                    name: 'api',
                    liveness: 'alive',
                    readiness: 'ready',
                    dependencies: [{ name: 'db', status: 'healthy' }],
                },
            ],
        })
    })

    it('rejects unsupported runners with a typed precondition error', async () => {
        const reportHealth = vi.fn()
        const error = await failHealth(
            service.report(call, {
                ...reportInput,
                runner: 'bogus',
            }),
            { reportHealth }
        )
        expect(error).toBeInstanceOf(RuntimeHealthUnsupportedRunnerError)
        expect((error as RuntimeHealthUnsupportedRunnerError).reason).toBe(
            'unsupported_runner'
        )
        expect(reportHealth).not.toHaveBeenCalled()
    })

    it('rejects oversized reports, details, components and dependencies with 413', async () => {
        const reportHealth = vi.fn()
        await expect(
            failHealth(
                service.report(call, {
                    ...reportInput,
                    details: {
                        blob: 'a'.repeat(RUNTIME_HEALTH_REPORT_MAX_BYTES),
                    },
                }),
                { reportHealth }
            )
        ).resolves.toBeInstanceOf(RuntimeHealthPayloadTooLargeError)

        await expect(
            failHealth(
                service.report(call, {
                    ...reportInput,
                    details: {
                        blob: 'a'.repeat(RUNTIME_HEALTH_MAX_DETAILS_BYTES + 1),
                    },
                }),
                { reportHealth }
            )
        ).resolves.toBeInstanceOf(RuntimeHealthPayloadTooLargeError)

        await expect(
            failHealth(
                service.report(call, {
                    ...reportInput,
                    components: Array.from(
                        { length: RUNTIME_HEALTH_MAX_COMPONENTS + 1 },
                        () => ({
                            name: 'api',
                            liveness: 'alive' as const,
                            readiness: 'ready' as const,
                        })
                    ),
                }),
                { reportHealth }
            )
        ).resolves.toBeInstanceOf(RuntimeHealthPayloadTooLargeError)

        await expect(
            failHealth(
                service.report(call, {
                    ...reportInput,
                    components: [
                        {
                            name: 'api',
                            liveness: 'alive' as const,
                            readiness: 'ready' as const,
                            dependencies: Array.from(
                                {
                                    length: RUNTIME_HEALTH_MAX_DEPENDENCIES + 1,
                                },
                                () => ({
                                    name: 'db',
                                    status: 'healthy' as const,
                                })
                            ),
                        },
                    ],
                }),
                { reportHealth }
            )
        ).resolves.toBeInstanceOf(RuntimeHealthPayloadTooLargeError)
        expect(reportHealth).not.toHaveBeenCalled()
    })

    it('rejects invalid report shapes with a typed 400 error', async () => {
        const reportHealth = vi.fn()
        for (const input of [
            { ...reportInput, components: [] },
            {
                ...reportInput,
                components: [
                    {
                        name: '',
                        liveness: 'alive',
                        readiness: 'ready',
                    },
                ],
            },
            {
                ...reportInput,
                components: [
                    {
                        name: 'api',
                        liveness: 'alive',
                        readiness: 'ready',
                        dependencies: 'nope',
                    },
                ],
            },
            { ...reportInput, reportedAt: 'not-a-date' },
        ]) {
            const error = await failHealth(
                service.report(call, input as unknown as typeof reportInput),
                { reportHealth }
            )
            expect(error).toBeInstanceOf(RuntimeHealthInvalidArgumentError)
        }
    })

    it('maps invalid report responses to unavailable', async () => {
        const error = await failHealth(service.report(call, reportInput), {
            reportHealth: () => Effect.succeed({ id: 'bad' } as never),
        })
        expect(error).toBeInstanceOf(RuntimeDomainUnavailableError)
        expect((error as RuntimeDomainUnavailableError).reason).toBe(
            'invalid_response'
        )
    })
})

describe('RuntimeHealthService history', () => {
    it('defaults the query limit and returns the parsed history page', async () => {
        const getHealthHistory = vi.fn(() => Effect.succeed(historyPage))
        const result = await runHealth(service.history(call, {}), {
            getHealthHistory,
        })
        expect(result).toEqual(historyPage)
        expect(getHealthHistory).toHaveBeenCalledWith(call, {
            limit: 50,
        })
    })

    it('passes cursor/limit and propagates cursor/precondition/not-found errors', async () => {
        const getHealthHistory = vi.fn(() => Effect.succeed(historyPage))
        await runHealth(service.history(call, { limit: 10, cursor: 'cur_1' }), {
            getHealthHistory,
        })
        expect(getHealthHistory).toHaveBeenCalledWith(call, {
            limit: 10,
            cursor: 'cur_1',
        })

        for (const failure of [
            new RuntimeDomainInvalidCursorError('health'),
            new RuntimeDomainCursorExpiredError('health'),
            new RuntimeDomainPreconditionError('health', 'precondition'),
            new RuntimeDomainNotFoundError('health'),
        ]) {
            const error = await failHealth(service.history(call, {}), {
                getHealthHistory: () => Effect.fail(failure),
            })
            expect(error).toBe(failure)
        }
    })

    it('rejects invalid query limits and invalid responses', async () => {
        const invalid = await failHealth(
            service.history(call, { limit: 201 }),
            { getHealthHistory: () => Effect.succeed(historyPage) }
        )
        expect(invalid).toBeInstanceOf(RuntimeHealthInvalidArgumentError)
        const unavailable = await failHealth(service.history(call, {}), {
            getHealthHistory: () => Effect.succeed({ state: 'ready' } as never),
        })
        expect(unavailable).toBeInstanceOf(RuntimeDomainUnavailableError)
    })
})
