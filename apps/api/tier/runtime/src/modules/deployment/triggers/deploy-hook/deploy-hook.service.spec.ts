import { Cause, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    generateDeployHookToken,
    hashDeployHookToken,
} from '@deployer/shared/core/modules/secrets/deploy-hook-token'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import {
    DeploymentRefused,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { SERVICE_DRAFT_REASON } from '../../rules/service-draft.guard'

import { DeployHookTriggerSource } from '../deploy-hook-trigger.source'
import { DeployHookService, type DeployHookResult } from './deploy-hook.service'
import { DeploymentEventTriggerService } from '../deployment-event-trigger/deployment-event-trigger.service'
import {
    DeploymentTriggerRegistry,
    type TriggerSourceServices,
} from '../deployment-trigger-registry/deployment-trigger-registry.service'
import {
    DeployHookLookupPort,
    SystemDeploymentsPort,
    TriggerServiceLinkPort,
} from '../deployment-trigger.ports'
import {
    DeploymentTriggerEventStore,
    type DeploymentTriggerEventStoreRequirements,
} from '../trigger-event/trigger-event.store'

type Ports = {
    lookup: { findServiceDeployHook: ReturnType<typeof vi.fn> }
    trigger: { dispatchAs: ReturnType<typeof vi.fn> }
}

/** Run the dispatch with fake ports, rejecting with the ORIGINAL failure. */
async function run(
    effect: Effect.Effect<
        DeployHookResult,
        unknown,
        | DeployHookLookupPort
        | DeploymentEventTriggerService
        | DeploymentTriggerRegistry
        | TriggerSourceServices
        | SystemDeploymentsPort
        | DeploymentTriggerEventStore
        | DeploymentTriggerEventStoreRequirements
    >,
    ports: Ports
): Promise<DeployHookResult> {
    const exit = await Effect.runPromiseExit(
        effect.pipe(
            Effect.provideService(DeployHookLookupPort, ports.lookup as never),
            Effect.provideService(
                DeploymentEventTriggerService,
                ports.trigger as never
            ),
            // The mocked dispatchAs never yields its own collaborators; the tags are
            // present only because the real method's requirement channel names them.
            Effect.provideService(DeploymentTriggerRegistry, {} as never),
            Effect.provideService(TriggerServiceLinkPort, {} as never),
            Effect.provideService(SystemDeploymentsPort, {} as never),
            Effect.provideService(DeploymentTriggerEventStore, {} as never),
            Effect.provideService(RuntimeDb, {} as never),
            Effect.provideService(RuntimeDatabasePort, {} as never)
        )
    )
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

describe('DeployHookService', () => {
    const token = generateDeployHookToken()
    const serviceId = '00000000-0000-4000-8000-00000000000a'

    const ports: Ports = {
        lookup: { findServiceDeployHook: vi.fn() },
        trigger: { dispatchAs: vi.fn() },
    }

    const service = new DeployHookService.live()
    const call = (overrides: Partial<{ token: string | null; tag: string }>) =>
        service.dispatch({
            serviceId,
            token: 'token' in overrides ? (overrides.token ?? null) : token,
            ...(overrides.tag === undefined ? {} : { tag: overrides.tag }),
            clientKey: '203.0.113.7',
        })

    const rows = (hash: string | null, state?: string) => ({
        id: serviceId,
        projectId: 'project-1',
        isActive: true,
        deployHookTokenHash: hash,
        ...(state === undefined ? {} : { state }),
    })

    beforeEach(() => {
        vi.clearAllMocks()
        ports.lookup.findServiceDeployHook.mockResolvedValue(
            rows(hashDeployHookToken(token))
        )
        ports.trigger.dispatchAs.mockReturnValue(
            Effect.succeed({
                result: {
                    dispatched: true,
                    sourceId: 'deploy-hook',
                    deploymentId: 'dep-1',
                    reason: null,
                },
                deployments: [{ id: 'dep-1', status: 'queued' }],
            })
        )
    })

    it('queues a deployment for the right token, as the system actor', async () => {
        const result = await run(call({ tag: 'commit-abc' }), ports)

        expect(result).toEqual({
            outcome: 'queued',
            deploymentId: 'dep-1',
            deploymentStatus: 'queued',
        })
        expect(ports.trigger.dispatchAs).toHaveBeenCalledWith(
            {
                provider: 'deploy-hook',
                eventName: 'deploy',
                payload: { serviceId, tag: 'commit-abc' },
            },
            'system:deploy-hook',
            'commit-abc'
        )
    })

    it('refuses a wrong token without dispatching', async () => {
        await expect(
            run(call({ token: generateDeployHookToken() }), ports)
        ).rejects.toBeInstanceOf(RuntimeForbidden)
        expect(ports.trigger.dispatchAs).not.toHaveBeenCalled()
        expect(ports.trigger.dispatchAs).not.toHaveBeenCalled()
    })

    it('refuses a REVOKED token: no stored hash means no token matches', async () => {
        ports.lookup.findServiceDeployHook.mockResolvedValue(rows(null))

        await expect(run(call({}), ports)).rejects.toBeInstanceOf(
            RuntimeForbidden
        )
        expect(ports.trigger.dispatchAs).not.toHaveBeenCalled()
    })

    it('refuses a call with no token at all', async () => {
        await expect(run(call({ token: null }), ports)).rejects.toBeInstanceOf(
            RuntimeForbidden
        )
    })

    it('refuses a draft service with typed service_draft and never dispatches', async () => {
        ports.lookup.findServiceDeployHook.mockResolvedValue(
            rows(hashDeployHookToken(token), 'draft')
        )

        const error = await run(call({}), ports).catch(
            (failure: unknown) => failure
        )

        expect(error).toBeInstanceOf(DeploymentRefused)
        expect((error as DeploymentRefused).code).toBe('service_draft')
        expect((error as DeploymentRefused).reason).toBe(SERVICE_DRAFT_REASON)
        expect(ports.trigger.dispatchAs).not.toHaveBeenCalled()
    })

    it('answers not-found for a service that does not exist', async () => {
        ports.lookup.findServiceDeployHook.mockResolvedValue(null)

        await expect(run(call({}), ports)).rejects.toBeInstanceOf(
            RuntimeNotFound
        )
    })

    it('rate-limits per service, and a refused call is not queued', async () => {
        const tight = new DeployHookService.live({ windowMs: 60_000, max: 1 })
        const once = tight.dispatch({ serviceId, token, clientKey: 'a' })

        expect((await run(once, ports)).outcome).toBe('queued')
        const second = await run(
            tight.dispatch({ serviceId, token, clientKey: 'b' }),
            ports
        )
        expect(second.outcome).toBe('rate_limited')
        // Budget spent before verification: a rate-limited call never reaches the row.
        expect(ports.lookup.findServiceDeployHook).toHaveBeenCalledTimes(1)
    })
})

describe('DeployHookTriggerSource', () => {
    const source = new DeployHookTriggerSource()

    it('claims a deploy-hook event and translates its explicit environment, tag included', async () => {
        expect(
            source.matches({
                provider: 'deploy-hook',
                eventName: 'deploy',
                payload: {},
            })
        ).toBe(true)
        expect(
            source.matches({
                provider: 'github',
                eventName: 'push',
                payload: {},
            })
        ).toBe(false)

        const inputs = await Effect.runPromise(
            source.toTriggerInput({
                provider: 'deploy-hook',
                eventName: 'deploy',
                payload: {
                    serviceId: 'svc-1',
                    tag: 'run-42',
                    environment: 'qa',
                },
                serviceId: 'svc-1',
            })
        )

        expect(inputs).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'qa',
                source: {
                    sourceType: 'custom',
                    customData: { deployHook: true, tag: 'run-42' },
                },
            },
        ])
    })

    it('rejects a deploy-hook event that names no environment instead of assuming production', async () => {
        const exit = await Effect.runPromiseExit(
            source.toTriggerInput({
                provider: 'deploy-hook',
                eventName: 'deploy',
                payload: { serviceId: 'svc-1', tag: 'run-42' },
                serviceId: 'svc-1',
            })
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = Cause.squash(exit.cause)
            expect(error).toBeInstanceOf(RuntimeInvalid)
            expect((error as RuntimeInvalid).message).toContain(
                'no environment'
            )
        }
    })
})
