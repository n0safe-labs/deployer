import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { verifySystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'

import { SystemActorClients } from '@/core/ports/system-actor-clients.port'

import { DriftReconciliationRefusedError } from './drift-reconciliation.errors'
import {
    DriftActualStatePort,
    DriftReconcileTriggerPort,
    type DriftReconcileTriggerInput,
} from './drift-reconciliation.ports'

const SERVICE = '11111111-1111-4111-8111-111111111111'
const DEPLOYMENT = '22222222-2222-4222-8222-222222222222'
const PROJECT = '33333333-3333-4333-8333-333333333333'
const SECRET = 'a-platform-secret-long-enough-for-tests'

async function failureOf(effect: Effect.Effect<unknown, unknown, never>) {
    try {
        await Effect.runPromise(effect)
    } catch (error) {
        return error
    }
    throw new Error('expected effect to fail')
}

describe('LiveDriftActualStatePort', () => {
    const input = {
        organizationId: 'org-a',
        environment: 'production',
        serviceIds: [SERVICE],
    }

    it('maps labeled running containers and Swarm services into observations', async () => {
        const listContainers = vi.fn(() =>
            Effect.succeed([
                {
                    Image: 'sha256:container-fallback',
                    Labels: {
                        'deployer.managed': 'true',
                        'deployer.managed_reason': 'deployment_execution',
                        'deployer.deployment_id': DEPLOYMENT,
                        'deployer.service_id': SERVICE,
                        'deployer.environment': 'production',
                        'deployer.project_id': PROJECT,
                        'deployer.image_ref': 'ghcr.io/acme/api:v2',
                    },
                },
                {
                    Labels: {
                        'deployer.managed': 'true',
                        'deployer.managed_reason': 'runtime_app_child',
                        'deployer.service_id': SERVICE,
                    },
                },
            ])
        )
        const listServices = vi.fn(() =>
            Effect.succeed([
                {
                    Spec: {
                        Labels: {
                            'deployer.managed': 'true',
                            'deployer.managed_reason': 'deployment_execution',
                            'deployer.service_id': SERVICE,
                            'deployer.environment': 'production',
                        },
                        TaskTemplate: {
                            ContainerSpec: {
                                Image: 'ghcr.io/acme/api:v2',
                                Labels: {
                                    'deployer.deployment_id': DEPLOYMENT,
                                    'deployer.project_id': PROJECT,
                                },
                            },
                        },
                    },
                },
            ])
        )
        const engine = {
            containers: { list: listContainers },
            swarmServices: { list: listServices },
        }
        const result = await Effect.runPromise(
            new DriftActualStatePort.live()
                .readActualState(input)
                .pipe(Effect.provideService(DockerEngine, engine as never))
        )
        expect(listContainers).toHaveBeenCalledWith({
            all: false,
            filters: {
                label: [
                    'deployer.managed=true',
                    'deployer.managed_reason=deployment_execution',
                ],
            },
        })
        expect(result.containerCount).toBe(2)
        expect(result.swarmServiceCount).toBe(1)
        expect(result.observations).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    serviceId: SERVICE,
                    environment: 'production',
                    deploymentId: DEPLOYMENT,
                    imageRef: 'ghcr.io/acme/api:v2',
                    projectId: PROJECT,
                    source: 'container',
                }),
                expect.objectContaining({
                    serviceId: SERVICE,
                    environment: 'production',
                    deploymentId: DEPLOYMENT,
                    imageRef: 'ghcr.io/acme/api:v2',
                    projectId: PROJECT,
                    source: 'swarm_service',
                }),
            ])
        )
        expect(result.observations).toHaveLength(2)
    })

    it('refuses typed when the Docker engine is absent instead of returning empty state', async () => {
        const error = await failureOf(
            new DriftActualStatePort.live().readActualState(input)
        )
        expect(error).toBeInstanceOf(DriftReconciliationRefusedError)
        expect(error).toMatchObject({
            code: 'docker_actual_state_unavailable',
            dependency: 'docker-engine',
            manualPath: expect.stringContaining('I05-integration.md') as string,
        })
    })

    it('refuses typed when container or swarm listing throws', async () => {
        const engine = {
            containers: {
                list: () => Effect.fail(new Error('docker socket refused')),
            },
            swarmServices: { list: () => Effect.succeed([]) },
        }
        const error = await failureOf(
            new DriftActualStatePort.live()
                .readActualState(input)
                .pipe(Effect.provideService(DockerEngine, engine as never))
        )
        expect(error).toBeInstanceOf(DriftReconciliationRefusedError)
        expect(error).toMatchObject({
            code: 'docker_actual_state_unavailable',
            dependency: 'docker-engine',
            reason: expect.stringContaining('docker socket refused') as string,
        })

        const swarmFailure = {
            containers: { list: () => Effect.succeed([]) },
            swarmServices: {
                list: () => Effect.fail(new Error('not a swarm manager')),
            },
        }
        const swarmError = await failureOf(
            new DriftActualStatePort.live()
                .readActualState(input)
                .pipe(
                    Effect.provideService(DockerEngine, swarmFailure as never)
                )
        )
        expect(swarmError).toBeInstanceOf(DriftReconciliationRefusedError)
        expect(swarmError).toMatchObject({
            code: 'docker_actual_state_unavailable',
            dependency: 'docker-engine',
            reason: expect.stringContaining('not a swarm manager') as string,
        })
    })
})

describe('LiveDriftReconcileTriggerPort', () => {
    const input: DriftReconcileTriggerInput = {
        organizationId: 'org-a',
        environment: 'production',
        environmentId: '44444444-4444-4444-8444-444444444444',
        serviceId: SERVICE,
        expectedDeploymentId: DEPLOYMENT,
        expectedImageRef: 'ghcr.io/acme/api:v2',
        deliveryId: 'drift-report-1',
    }
    const secretService = {
        get: () => Effect.succeed(SECRET),
        accepted: () => Effect.succeed([SECRET]),
    }

    it('calls runtime triggerAsSystem with a signed system-actor claim', async () => {
        const triggerAsSystem = vi.fn(async () => ({
            deploymentId: '55555555-5555-4555-8555-555555555555',
            status: 'queued',
            message: 'Deployment queued',
        }))
        const systemActorClientFor = vi.fn(() => ({ triggerAsSystem }))
        const result = await Effect.runPromise(
            new DriftReconcileTriggerPort.live().trigger(input).pipe(
                Effect.provideService(SystemActorClients, {
                    systemActorClientFor,
                } as never),
                Effect.provideService(PlatformSecret, secretService)
            )
        )
        expect(result).toEqual({
            deploymentId: '55555555-5555-4555-8555-555555555555',
            status: 'queued',
        })
        expect(triggerAsSystem).toHaveBeenCalledWith({
            serviceId: SERVICE,
            environment: 'production',
            environmentId: '44444444-4444-4444-8444-444444444444',
        })
        const [serviceName, contract, token] = systemActorClientFor.mock
            .calls[0] as unknown as [string, unknown, string]
        expect(serviceName).toBe('runtime')
        expect(contract).toBeDefined()
        expect(verifySystemActorClaim(token, SECRET, 'runtime')).toMatchObject({
            source: 'fleet-drift-reconcile',
            deliveryId: 'drift-report-1',
            aud: 'runtime',
        })
    })

    it('refuses typed runtime_trigger_unavailable when clients or secret are absent', async () => {
        const missingClients = await failureOf(
            new DriftReconcileTriggerPort.live().trigger(input)
        )
        expect(missingClients).toBeInstanceOf(DriftReconciliationRefusedError)
        expect(missingClients).toMatchObject({
            code: 'runtime_trigger_unavailable',
            dependency: 'runtime-deployment-trigger',
            manualPath: expect.stringContaining('I05-integration.md') as string,
        })

        const missingSecret = await failureOf(
            new DriftReconcileTriggerPort.live().trigger(input).pipe(
                Effect.provideService(SystemActorClients, {
                    systemActorClientFor: vi.fn(),
                } as never)
            )
        )
        expect(missingSecret).toBeInstanceOf(DriftReconciliationRefusedError)
        expect(missingSecret).toMatchObject({
            code: 'runtime_trigger_unavailable',
            dependency: 'runtime-deployment-trigger',
        })
    })

    it('refuses typed runtime_trigger_failed when runtime rejects the call', async () => {
        const error = await failureOf(
            new DriftReconcileTriggerPort.live().trigger(input).pipe(
                Effect.provideService(SystemActorClients, {
                    systemActorClientFor: () => ({
                        triggerAsSystem: async () => {
                            throw new Error('runtime 503 unavailable')
                        },
                    }),
                } as never),
                Effect.provideService(PlatformSecret, secretService)
            )
        )
        expect(error).toBeInstanceOf(DriftReconciliationRefusedError)
        expect(error).toMatchObject({
            code: 'runtime_trigger_failed',
            dependency: 'runtime-deployment-trigger',
            reason: expect.stringContaining(
                'runtime 503 unavailable'
            ) as string,
        })
    })
})
