import { Cause, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'

import { DeploymentEventTriggerService } from './deployment-event-trigger.service'
import {
    DeploymentTriggerRegistry,
    type TriggerSourceServices,
} from '../deployment-trigger-registry/deployment-trigger-registry.service'
import {
    SystemDeploymentsPort,
    TriggerServiceLinkPort,
} from '../deployment-trigger.ports'
import {
    DeploymentTriggerEventStore,
    type DeploymentTriggerEventInput,
    type DeploymentTriggerEventStoreRequirements,
} from '../trigger-event/trigger-event.store'

const event = { provider: 'github', eventName: 'push', payload: {} }

/** Run as the system component the claim named, rejecting with the ORIGINAL failure. */
async function run<A, E>(
    effect: Effect.Effect<
        A,
        E,
        | CurrentActor
        | DeploymentTriggerRegistry
        | TriggerSourceServices
        | SystemDeploymentsPort
        | DeploymentTriggerEventStore
        | DeploymentTriggerEventStoreRequirements
    >,
    ports: {
        registry: unknown
        deploymentService: unknown
        triggerEvents: unknown
    }
): Promise<A> {
    const exit = await Effect.runPromiseExit(
        effect.pipe(
            Effect.provideService(CurrentActor, Actor.system('github-push')),
            Effect.provideService(
                DeploymentTriggerRegistry,
                ports.registry as never
            ),
            Effect.provideService(TriggerServiceLinkPort, {} as never),
            Effect.provideService(
                SystemDeploymentsPort,
                ports.deploymentService as never
            ),
            Effect.provideService(
                DeploymentTriggerEventStore,
                ports.triggerEvents as never
            ),
            Effect.provideService(RuntimeDb, {} as never),
            Effect.provideService(RuntimeDatabasePort, {} as never)
        )
    )
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

describe('DeploymentEventTriggerService', () => {
    const registry = { toTriggerInput: vi.fn() }
    const deploymentService = { triggerDeploymentAsSystem: vi.fn() }
    const triggerEvents: {
        record: ReturnType<typeof vi.fn>
        recentForService: ReturnType<typeof vi.fn>
    } = { record: vi.fn(), recentForService: vi.fn() }
    const recorded = (): DeploymentTriggerEventInput[][] =>
        triggerEvents.record.mock.calls.map(
            (call) => call[0] as DeploymentTriggerEventInput[]
        )
    const service = new DeploymentEventTriggerService.live()
    const runWith = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | CurrentActor
            | DeploymentTriggerRegistry
            | TriggerSourceServices
            | SystemDeploymentsPort
            | DeploymentTriggerEventStore
            | DeploymentTriggerEventStoreRequirements
        >
    ) => run(effect, { registry, deploymentService, triggerEvents })

    beforeEach(() => {
        vi.clearAllMocks()
        triggerEvents.record.mockReturnValue(Effect.void)
    })

    it('queues the deployment the matched source produced, as the system', async () => {
        const input = { serviceId: 'svc-1', environment: 'production' }
        registry.toTriggerInput.mockReturnValue(
            Effect.succeed({ sourceId: 'github-push', inputs: [input] })
        )
        deploymentService.triggerDeploymentAsSystem.mockReturnValue(
            Effect.succeed({ id: 'dep-1' })
        )

        const result = await runWith(service.trigger(event, 'd-1'))

        expect(
            deploymentService.triggerDeploymentAsSystem
        ).toHaveBeenCalledWith(input, 'github-push')
        expect(result).toEqual({
            dispatched: true,
            sourceId: 'github-push',
            deploymentId: 'dep-1',
            reason: null,
        })
        expect(recorded()).toEqual([
            [
                {
                    provider: 'github',
                    eventName: 'push',
                    deliveryId: 'd-1',
                    ref: null,
                    sourceId: 'github-push',
                    serviceId: 'svc-1',
                    decision: 'deployed',
                    deploymentId: 'dep-1',
                },
            ],
        ])
    })

    it('queues one deployment per input, so a monorepo push deploys every linked service', async () => {
        const inputs = [
            { serviceId: 'svc-a', environment: 'production' },
            { serviceId: 'svc-b', environment: 'production' },
        ]
        registry.toTriggerInput.mockReturnValue(
            Effect.succeed({ sourceId: 'github-push', inputs })
        )
        deploymentService.triggerDeploymentAsSystem
            .mockReturnValueOnce(Effect.succeed({ id: 'dep-a' }))
            .mockReturnValueOnce(Effect.succeed({ id: 'dep-b' }))

        const result = await runWith(service.trigger(event, 'd-1'))

        expect(
            deploymentService.triggerDeploymentAsSystem
        ).toHaveBeenCalledTimes(2)
        expect(
            deploymentService.triggerDeploymentAsSystem
        ).toHaveBeenNthCalledWith(2, inputs[1], 'github-push')
        expect(result).toMatchObject({
            dispatched: true,
            sourceId: 'github-push',
            deploymentId: 'dep-a',
        })
        expect(
            recorded().map((rows) => [
                rows[0]?.serviceId,
                rows[0]?.deploymentId,
            ])
        ).toEqual([
            ['svc-a', 'dep-a'],
            ['svc-b', 'dep-b'],
        ])
    })

    it('reports no source as a normal outcome, not an error', async () => {
        registry.toTriggerInput.mockReturnValue(Effect.succeed(null))

        const result = await runWith(service.trigger(event, 'd-1'))

        expect(result).toMatchObject({
            dispatched: false,
            sourceId: null,
            reason: 'no_trigger_source:github/push',
        })
        expect(
            deploymentService.triggerDeploymentAsSystem
        ).not.toHaveBeenCalled()
        expect(recorded()).toEqual([
            [
                {
                    provider: 'github',
                    eventName: 'push',
                    deliveryId: 'd-1',
                    ref: null,
                    sourceId: null,
                    serviceId: null,
                    decision: 'skipped',
                    reason: 'no_trigger_source:github/push',
                },
            ],
        ])
    })

    it('reports a matched source that declined to produce input', async () => {
        registry.toTriggerInput.mockReturnValue(
            Effect.succeed({ sourceId: 'github-push', inputs: [] })
        )

        const result = await runWith(service.trigger(event, 'd-1'))

        expect(result).toMatchObject({
            dispatched: false,
            sourceId: 'github-push',
            reason: 'not_deployable:github-push',
        })
        expect(
            deploymentService.triggerDeploymentAsSystem
        ).not.toHaveBeenCalled()
        expect(recorded()).toEqual([
            [
                {
                    provider: 'github',
                    eventName: 'push',
                    deliveryId: 'd-1',
                    ref: null,
                    sourceId: 'github-push',
                    serviceId: null,
                    decision: 'skipped',
                    reason: 'not_deployable:github-push',
                },
            ],
        ])
    })

    it('lets a deployment failure propagate, unchanged', async () => {
        registry.toTriggerInput.mockReturnValue(
            Effect.succeed({
                sourceId: 'api',
                inputs: [{ serviceId: 'svc-1' }],
            })
        )
        deploymentService.triggerDeploymentAsSystem.mockReturnValue(
            Effect.fail(new Error('boom'))
        )

        await expect(runWith(service.trigger(event, null))).rejects.toThrow(
            'boom'
        )
        expect(recorded()).toEqual([
            [
                {
                    provider: 'github',
                    eventName: 'push',
                    deliveryId: null,
                    ref: null,
                    sourceId: 'api',
                    serviceId: 'svc-1',
                    decision: 'failed',
                    reason: 'boom',
                },
            ],
        ])
    })
})
