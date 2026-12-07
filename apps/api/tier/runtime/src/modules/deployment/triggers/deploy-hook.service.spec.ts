import { Cause, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    generateDeployHookToken,
    hashDeployHookToken,
} from '@deployer/shared/core/modules/secrets/deploy-hook-token'

import { RuntimeForbidden, RuntimeNotFound } from '../../../core/runtime.errors'

import { DeployHookTriggerSource } from './deploy-hook-trigger.source'
import { DeployHookService, type DeployHookResult } from './deploy-hook.service'
import {
    DeploymentTriggerRegistry,
    type TriggerSourceServices,
} from './deployment-trigger-registry.service'
import {
    DeployHookLookupPort,
    SystemDeploymentsPort,
    TriggerServiceLinkPort,
} from './deployment-trigger.ports'

type Ports = {
    lookup: { findServiceDeployHook: ReturnType<typeof vi.fn> }
    registry: { requireInput: ReturnType<typeof vi.fn> }
    deployments: { triggerDeploymentAsSystem: ReturnType<typeof vi.fn> }
}

/** Run the dispatch with fake ports, rejecting with the ORIGINAL failure. */
async function run(
    effect: Effect.Effect<
        DeployHookResult,
        unknown,
        | DeployHookLookupPort
        | DeploymentTriggerRegistry
        | TriggerSourceServices
        | SystemDeploymentsPort
    >,
    ports: Ports
): Promise<DeployHookResult> {
    const exit = await Effect.runPromiseExit(
        effect.pipe(
            Effect.provideService(DeployHookLookupPort, ports.lookup as never),
            Effect.provideService(
                DeploymentTriggerRegistry,
                ports.registry as never
            ),
            Effect.provideService(TriggerServiceLinkPort, {} as never),
            Effect.provideService(
                SystemDeploymentsPort,
                ports.deployments as never
            )
        )
    )
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

// The registry's own source requirement; a hook source reads nothing from it.

describe('DeployHookService', () => {
    const token = generateDeployHookToken()
    const serviceId = '00000000-0000-4000-8000-00000000000a'

    const ports: Ports = {
        lookup: { findServiceDeployHook: vi.fn() },
        registry: { requireInput: vi.fn() },
        deployments: { triggerDeploymentAsSystem: vi.fn() },
    }

    const service = new DeployHookService.live()
    const call = (overrides: Partial<{ token: string | null; tag: string }>) =>
        service.dispatch({
            serviceId,
            token: 'token' in overrides ? (overrides.token ?? null) : token,
            ...(overrides.tag === undefined ? {} : { tag: overrides.tag }),
            clientKey: '203.0.113.7',
        })

    const rows = (hash: string | null) => ({
        id: serviceId,
        projectId: 'project-1',
        isActive: true,
        deployHookTokenHash: hash,
    })

    beforeEach(() => {
        vi.clearAllMocks()
        ports.lookup.findServiceDeployHook.mockResolvedValue(
            rows(hashDeployHookToken(token))
        )
        ports.registry.requireInput.mockReturnValue(
            Effect.succeed({
                serviceId,
                environment: 'production',
                source: { sourceType: 'custom' },
            })
        )
        ports.deployments.triggerDeploymentAsSystem.mockReturnValue(
            Effect.succeed({ id: 'dep-1', status: 'queued' })
        )
    })

    it('queues a deployment for the right token, as the system actor', async () => {
        const result = await run(call({ tag: 'commit-abc' }), ports)

        expect(result).toEqual({
            outcome: 'queued',
            deploymentId: 'dep-1',
            deploymentStatus: 'queued',
        })
        expect(ports.registry.requireInput).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'deploy-hook',
                eventName: 'deploy',
                serviceId,
                payload: { serviceId, tag: 'commit-abc' },
            })
        )
        expect(
            ports.deployments.triggerDeploymentAsSystem
        ).toHaveBeenCalledWith(expect.anything(), 'system:deploy-hook')
    })

    it('refuses a wrong token without asking the trigger registry', async () => {
        await expect(
            run(call({ token: generateDeployHookToken() }), ports)
        ).rejects.toBeInstanceOf(RuntimeForbidden)
        expect(ports.registry.requireInput).not.toHaveBeenCalled()
        expect(
            ports.deployments.triggerDeploymentAsSystem
        ).not.toHaveBeenCalled()
    })

    it('refuses a REVOKED token: no stored hash means no token matches', async () => {
        ports.lookup.findServiceDeployHook.mockResolvedValue(rows(null))

        await expect(run(call({}), ports)).rejects.toBeInstanceOf(
            RuntimeForbidden
        )
        expect(
            ports.deployments.triggerDeploymentAsSystem
        ).not.toHaveBeenCalled()
    })

    it('refuses a call with no token at all', async () => {
        await expect(run(call({ token: null }), ports)).rejects.toBeInstanceOf(
            RuntimeForbidden
        )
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

    it('claims a deploy-hook event and translates it, tag included', async () => {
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
                payload: { serviceId: 'svc-1', tag: 'run-42' },
                serviceId: 'svc-1',
            })
        )

        expect(inputs).toEqual([
            {
                serviceId: 'svc-1',
                environment: 'production',
                source: {
                    sourceType: 'custom',
                    customData: { deployHook: true, tag: 'run-42' },
                },
            },
        ])
    })
})
