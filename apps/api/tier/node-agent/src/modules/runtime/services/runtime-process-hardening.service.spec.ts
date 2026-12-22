import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainGatewayShape,
    type RuntimeProcess,
    type RuntimeProcessPolicy,
} from './runtime-domain-gateway.service'
import {
    RuntimeProcessesInvalidArgumentError,
    RuntimeProcessesService,
} from './runtime-processes.service'

const PROCESS_ID = '00000000-0000-4000-8000-000000000401'

const CALL: RuntimeDomainCall = {
    workload: {
        workloadId: 'api:production',
        serviceId: 'api',
        deploymentId: 'dep-1',
        projectId: 'proj-1',
        environment: 'production',
        organizationId: '00000000-0000-4000-8000-000000000001',
        environmentId: '00000000-0000-4000-8000-000000000002',
        node: 'node-a',
        scopes: ['processes.read', 'processes.write'],
        expiresAt: 4_102_444_800_000,
    },
    requestId: 'req-1',
    traceparent: null,
}

const PROCESS = { id: PROCESS_ID } as unknown as RuntimeProcess
const POLICY = {
    maxChildren: 8,
    revision: 1,
} as unknown as RuntimeProcessPolicy

function run<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: RuntimeDomainGatewayShape
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(RuntimeDomainGateway, gateway as never),
            Effect.provideService(NodeState, {} as never)
        )
    )
}

function runFailure<A, E>(
    effect: Effect.Effect<A, E, RuntimeDomainGateway | NodeState>,
    gateway: RuntimeDomainGatewayShape
): Promise<E> {
    return Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(RuntimeDomainGateway, gateway as never),
            Effect.provideService(NodeState, {} as never)
        )
    )
}

describe('RuntimeProcessesService H02 methods', () => {
    const service = new RuntimeProcessesService.live()

    it('delegates policy get/update, start and signal with validation', async () => {
        const getProcessPolicy = vi.fn(() => Effect.succeed(POLICY))
        const updateProcessPolicy = vi.fn(() => Effect.succeed(POLICY))
        const startProcess = vi.fn(() => Effect.succeed(PROCESS))
        const signalProcess = vi.fn(() => Effect.succeed(PROCESS))
        const gateway = {
            getProcessPolicy,
            updateProcessPolicy,
            startProcess,
            signalProcess,
        } as unknown as RuntimeDomainGatewayShape

        await expect(run(service.policyGet(CALL), gateway)).resolves.toBe(
            POLICY
        )
        expect(getProcessPolicy).toHaveBeenCalledWith(CALL)

        const invalidPolicy = await runFailure(
            service.policyUpdate(CALL, {}),
            gateway
        )
        expect(invalidPolicy).toBeInstanceOf(
            RuntimeProcessesInvalidArgumentError
        )
        expect(
            (invalidPolicy as RuntimeProcessesInvalidArgumentError).reason
        ).toBe('invalid_policy_input')
        expect(updateProcessPolicy).not.toHaveBeenCalled()
        const invalidExtra = await runFailure(
            service.policyUpdate(CALL, { extra: true }),
            gateway
        )
        expect(
            (invalidExtra as RuntimeProcessesInvalidArgumentError).reason
        ).toBe('invalid_policy_input')

        await expect(
            run(service.policyUpdate(CALL, { maxChildren: 4 }), gateway)
        ).resolves.toBe(POLICY)
        expect(updateProcessPolicy).toHaveBeenCalledWith(CALL, {
            maxChildren: 4,
        })

        await expect(
            run(service.start(CALL, PROCESS_ID), gateway)
        ).resolves.toBe(PROCESS)
        expect(startProcess).toHaveBeenCalledWith(CALL, PROCESS_ID)
        const invalidStart = await runFailure(
            service.start(CALL, 'bad'),
            gateway
        )
        expect(
            (invalidStart as RuntimeProcessesInvalidArgumentError).reason
        ).toBe('invalid_process_id')

        await expect(
            run(
                service.signal(CALL, PROCESS_ID, { signal: 'SIGTERM' }),
                gateway
            )
        ).resolves.toBe(PROCESS)
        expect(signalProcess).toHaveBeenCalledWith(CALL, PROCESS_ID, {
            signal: 'SIGTERM',
        })
        const invalidSignalId = await runFailure(
            service.signal(CALL, 'bad', { signal: 'SIGTERM' }),
            gateway
        )
        expect(
            (invalidSignalId as RuntimeProcessesInvalidArgumentError).reason
        ).toBe('invalid_process_id')
        const invalidSignal = await runFailure(
            service.signal(CALL, PROCESS_ID, { signal: 'SIGBOGUS' }),
            gateway
        )
        expect(
            (invalidSignal as RuntimeProcessesInvalidArgumentError).reason
        ).toBe('invalid_signal')
        expect(signalProcess).toHaveBeenCalledTimes(1)
    })
})
