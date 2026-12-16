import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    UnixRateLimitDecision,
    UnixRateLimitInput,
    UnixRateLimitReleaseInput,
} from '@deployer/effect-unix'
import type { WorkloadPrincipal } from '@deployer/effect-unix'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    RuntimeDomainUnavailableError,
    type RuntimeDomainGatewayShape,
} from './runtime-domain-gateway.service'
import {
    RuntimeUsageMeter,
    meterRuntimeQuota,
    workloadPrincipalFromRateInput,
} from './runtime-usage-meter.service'

const NOW = 1_700_000_040_000
const BUCKET_START = new Date(Math.floor(NOW / 60_000) * 60_000).toISOString()

const workload: WorkloadPrincipal = {
    workloadId: 'api:production',
    serviceId: 'api',
    deploymentId: 'dep-1',
    projectId: 'proj-1',
    environment: 'production',
    organizationId: '00000000-0000-4000-8000-000000000001',
    environmentId: '00000000-0000-4000-8000-000000000002',
    node: 'node-a',
    scopes: ['logs.read'],
    expiresAt: 4_102_444_800_000,
}

const nodeState = {
    state: () => Effect.succeed({ config: null }),
} as never

const fakeGateway = (
    recordUsage: RuntimeDomainGatewayShape['recordUsage']
): RuntimeDomainGatewayShape =>
    ({
        recordUsage,
    }) as unknown as RuntimeDomainGatewayShape

function runFlush<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: RuntimeDomainGatewayShape
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeDomainGateway, gateway),
            Effect.provideService(NodeState, nodeState)
        )
    )
}

describe('RuntimeUsageMeter', () => {
    it('aggregates allowed/refused requests and bytes into a deterministic absolute sample', async () => {
        const meter = new RuntimeUsageMeter.live({ now: () => NOW })
        const recordUsage = vi.fn((_call: unknown, _input: unknown) =>
            Effect.succeed({ recorded: 1 })
        )
        const gateway = fakeGateway(recordUsage)

        await runFlush(
            Effect.gen(function* () {
                yield* meter.record({
                    workload,
                    procedure: 'logs.emit',
                    mutation: true,
                    stream: false,
                    bytesIn: 10,
                    bytesOut: 20,
                    requestId: 'req-1',
                })
                yield* meter.record({
                    workload,
                    procedure: 'logs.history',
                    mutation: false,
                    stream: true,
                    bytesIn: 3,
                    bytesOut: 4,
                    requestId: 'req-2',
                })
                yield* meter.recordRefusal(
                    { workload, requestId: 'req-3' },
                    'TOO_MANY_REQUESTS'
                )
                meter.recordBytesSync(workload, 5, 6, 'req-4')
            }),
            gateway
        )

        await runFlush(meter.flush(), gateway)
        expect(recordUsage).toHaveBeenCalledTimes(1)
        const [call, input] = recordUsage.mock.calls[0] as unknown as [
            { workload: WorkloadPrincipal; requestId: string },
            { samples: Record<string, unknown>[] },
        ]
        expect(call.workload.serviceId).toBe('api')
        expect(input.samples).toEqual([
            {
                sampleKey: `dep-1:node-a:${BUCKET_START}:all`,
                procedure: '',
                bucketStart: BUCKET_START,
                requests: 2,
                mutations: 1,
                streamOpens: 1,
                rateLimitRefusals: 1,
                bytesIn: 18,
                bytesOut: 30,
            },
        ])

        // Nothing new: another flush is a no-op.
        await runFlush(meter.flush(), gateway)
        expect(recordUsage).toHaveBeenCalledTimes(1)

        // A later increment resends absolute totals, not a delta.
        await runFlush(
            meter.record({
                workload,
                procedure: 'logs.emit',
                mutation: true,
                stream: false,
                requestId: 'req-5',
            }),
            gateway
        )
        await runFlush(meter.flush(), gateway)
        const secondInput = recordUsage.mock.calls[1]?.[1] as {
            samples: Record<string, unknown>[]
        }
        expect(secondInput.samples[0]).toMatchObject({
            requests: 3,
            mutations: 2,
            streamOpens: 1,
            rateLimitRefusals: 1,
            bytesIn: 18,
            bytesOut: 30,
        })
    })

    it('keeps pending counters when a flush fails and retries them next time', async () => {
        const meter = new RuntimeUsageMeter.live({ now: () => NOW })
        const recordUsage = vi
            .fn(
                (
                    _call: unknown,
                    _input: unknown
                ): Effect.Effect<
                    { recorded: number },
                    RuntimeDomainUnavailableError
                > => Effect.succeed({ recorded: 1 })
            )
            .mockReturnValueOnce(
                Effect.fail(
                    new RuntimeDomainUnavailableError('runtime', 'network')
                )
            )
            .mockReturnValueOnce(Effect.succeed({ recorded: 1 }))
        const gateway = fakeGateway(recordUsage)
        await runFlush(
            meter.record({
                workload,
                procedure: 'logs.emit',
                mutation: true,
                stream: false,
            }),
            gateway
        )
        const failure = await Effect.runPromise(
            Effect.flip(meter.flush()).pipe(
                Effect.provideService(RuntimeDomainGateway, gateway),
                Effect.provideService(NodeState, nodeState)
            )
        )
        expect(failure).toBeInstanceOf(RuntimeDomainUnavailableError)
        expect(failure.reason).toBe('usage_store_unavailable')

        await runFlush(meter.flush(), gateway)
        expect(recordUsage).toHaveBeenCalledTimes(2)
        const input = recordUsage.mock.calls[1]?.[1] as {
            samples: Record<string, unknown>[]
        }
        expect(input.samples[0]).toMatchObject({
            requests: 1,
            mutations: 1,
        })
    })

    it('flushes when 50 events accumulate or 30s pass, whichever comes first', async () => {
        let now = NOW
        const meter = new RuntimeUsageMeter.live({ now: () => now })
        const recordUsage = vi.fn((_call: unknown, _input: unknown) =>
            Effect.succeed({ recorded: 1 })
        )
        const gateway = fakeGateway(recordUsage)
        await runFlush(
            meter.record({
                workload,
                procedure: 'whoami',
                mutation: false,
                stream: false,
            }),
            gateway
        )
        await runFlush(meter.flushIfDue(), gateway)
        expect(recordUsage).not.toHaveBeenCalled()

        now += 30_000
        await runFlush(meter.flushIfDue(), gateway)
        expect(recordUsage).toHaveBeenCalledTimes(1)

        for (let index = 0; index < 50; index += 1) {
            await runFlush(
                meter.record({
                    workload,
                    procedure: 'whoami',
                    mutation: false,
                    stream: false,
                }),
                gateway
            )
        }
        await runFlush(meter.flushIfDue(), gateway)
        expect(recordUsage).toHaveBeenCalledTimes(2)
    })

    it('merges full identity/trace into minimal quota buckets before flushing', async () => {
        const meter = new RuntimeUsageMeter.live({ now: () => NOW })
        const recordUsage = vi.fn((_call: unknown, _input: unknown) =>
            Effect.succeed({ recorded: 1 })
        )
        const gateway = fakeGateway(recordUsage)
        const minimal = workloadPrincipalFromRateInput({
            workloadId: workload.workloadId,
            deploymentId: workload.deploymentId,
            serviceId: workload.serviceId,
            projectId: workload.projectId,
            environment: workload.environment,
            node: workload.node,
            method: 'GET',
            pathname: '/api/v1/usage',
            procedure: '/v1/usage',
            mutation: false,
            stream: false,
            requestId: 'req-rate',
        })
        await runFlush(
            Effect.gen(function* () {
                yield* meter.record({
                    workload: minimal,
                    procedure: '/v1/usage',
                    mutation: false,
                    stream: false,
                    requestId: 'req-rate',
                })
                meter.recordBytesSync(
                    workload,
                    0,
                    42,
                    'req-usage',
                    '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
                )
            }),
            gateway
        )
        await runFlush(meter.flush(), gateway)
        const [call] = recordUsage.mock.calls[0] as unknown as [
            {
                workload: WorkloadPrincipal
                requestId: string
                traceparent?: string
            },
        ]
        expect(call.workload).toMatchObject({
            organizationId: workload.organizationId,
            environmentId: workload.environmentId,
        })
        expect(call.requestId).toBe('req-usage')
        expect(call.traceparent).toBe(
            '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
        )
    })
})

describe('meterRuntimeQuota', () => {
    const rateInput = (
        overrides: Partial<UnixRateLimitInput> = {}
    ): UnixRateLimitInput => ({
        workloadId: workload.workloadId,
        deploymentId: workload.deploymentId,
        serviceId: workload.serviceId,
        projectId: workload.projectId,
        environment: workload.environment,
        node: workload.node,
        method: 'POST',
        pathname: '/api/v1/logs/emit',
        procedure: '/v1/logs/emit',
        mutation: true,
        stream: false,
        requestId: 'req-1',
        ...overrides,
    })

    it('records allowed and refused decisions, returns decisions and keeps release bound', async () => {
        const meter = new RuntimeUsageMeter.live({
            now: () => NOW,
            flushThreshold: 1000,
        })
        const recordUsage = vi.fn((_call: unknown, _input: unknown) =>
            Effect.succeed({ recorded: 1 })
        )
        const gateway = fakeGateway(recordUsage)
        const release = vi.fn(
            (_input: UnixRateLimitReleaseInput) => Effect.void
        )
        const decisions: UnixRateLimitDecision[] = [
            { allowed: true, leaseId: 'lease-1' },
            { allowed: true, leaseId: 'lease-2' },
            {
                allowed: false,
                retryAfterMs: 1000,
                code: 'TOO_MANY_REQUESTS',
                message: 'slow down',
            },
        ]
        const quota = {
            check: vi.fn(() =>
                Effect.succeed(
                    decisions.shift() ?? {
                        allowed: true as const,
                        leaseId: 'lease-more',
                    }
                )
            ),
            release,
        }
        const wrapped = meterRuntimeQuota(quota, meter, {
            gateway,
            nodeState,
        })

        expect(await Effect.runPromise(wrapped.check(rateInput()))).toEqual({
            allowed: true,
            leaseId: 'lease-1',
        })
        expect(
            await Effect.runPromise(
                wrapped.check(
                    rateInput({
                        requestId: 'req-2',
                        mutation: false,
                        stream: true,
                    })
                )
            )
        ).toEqual({ allowed: true, leaseId: 'lease-2' })
        expect(
            await Effect.runPromise(
                wrapped.check(rateInput({ requestId: 'req-3' }))
            )
        ).toMatchObject({ allowed: false, code: 'TOO_MANY_REQUESTS' })

        const detachedRelease = wrapped.release
        await Effect.runPromise(
            detachedRelease({
                ...rateInput(),
                leaseId: 'lease-1',
            })
        )
        expect(release).toHaveBeenCalledWith(
            expect.objectContaining({ leaseId: 'lease-1' })
        )

        await runFlush(meter.flush(), gateway)
        const input = recordUsage.mock.calls[0]?.[1] as {
            samples: Record<string, unknown>[]
        }
        expect(input.samples[0]).toMatchObject({
            requests: 2,
            mutations: 1,
            streamOpens: 1,
            rateLimitRefusals: 1,
        })
    })

    it('forks a due background flush from the wrapped quota check without failing the check', async () => {
        const meter = new RuntimeUsageMeter.live({
            now: () => NOW,
            flushThreshold: 1,
        })
        const recordUsage = vi.fn((_call: unknown, _input: unknown) =>
            Effect.fail(new RuntimeDomainUnavailableError('runtime', 'down'))
        )
        const gateway = fakeGateway(recordUsage)
        const quota = {
            check: vi.fn(() =>
                Effect.succeed({
                    allowed: true as const,
                    leaseId: 'lease-1',
                })
            ),
            release: () => Effect.void,
        }
        const wrapped = meterRuntimeQuota(quota, meter, {
            gateway,
            nodeState,
        })
        await expect(
            Effect.runPromise(wrapped.check(rateInput()))
        ).resolves.toMatchObject({ allowed: true })
        expect(recordUsage).toHaveBeenCalledTimes(1)
    })
})
