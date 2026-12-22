import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import { RunnerEnvPort } from '../../../runners/runners.ports'

import {
    applyDeploymentRuntimeDoor,
    buildDeploymentRuntimeDoorSelector,
    buildDeploymentRuntimeDoorSpec,
    deleteDeploymentRuntimeDoor,
    resolveDeploymentRuntimeDoorTarget,
} from './deployment-runtime-door.lifecycle'
import { RuntimeDoorProvisioningService } from './runtime-door-provisioning.service'

import type {
    DeploymentProvisioningResult,
    RuntimeDoorProvisioningResult,
} from './runtime-door-provisioning.service'
import type { RuntimeWorkloadNetworkSettings } from '../../../runners/runtime-runner.interface'

function provisioningOk(
    overrides: Partial<DeploymentProvisioningResult> = {}
): DeploymentProvisioningResult {
    return {
        ok: true,
        status: 'succeeded',
        operation: null,
        resources: [],
        refusalCode: null,
        dependency: null,
        manualPath: null,
        reason: null,
        idempotentReplay: false,
        persisted: true,
        ...overrides,
    }
}

function doorOk(
    overrides: Partial<RuntimeDoorProvisioningResult> = {}
): RuntimeDoorProvisioningResult {
    return {
        ok: true,
        status: 'succeeded',
        resources: [],
        refusalCode: null,
        dependency: null,
        manualPath: null,
        reason: null,
        ...overrides,
    }
}

function setup(options?: {
    enabled?: boolean
    provision?: RuntimeDoorProvisioningResult
    apply?: DeploymentProvisioningResult
    reconcile?: DeploymentProvisioningResult
    reconcileDoor?: RuntimeDoorProvisioningResult
    deleteResult?: DeploymentProvisioningResult
}) {
    const provisionResult = options?.provision ?? doorOk()
    const applyResult = options?.apply ?? provisioningOk()
    const reconcileResult = options?.reconcile ?? provisioningOk()
    const reconcileDoorResult = options?.reconcileDoor ?? doorOk()
    const deleteResult = options?.deleteResult ?? provisioningOk()
    const service = {
        provisionRuntimeDoor: vi.fn(() => Effect.succeed(provisionResult)),
        reconcileRuntimeDoor: vi.fn(() => Effect.succeed(reconcileDoorResult)),
        applyDeployment: vi.fn(() => Effect.succeed(applyResult)),
        reconcileDeployment: vi.fn(() => Effect.succeed(reconcileResult)),
        deleteDeployment: vi.fn(() => Effect.succeed(deleteResult)),
        getDeploymentResources: vi.fn(() => Effect.succeed([])),
    }
    const env = {
        get: vi.fn((key: string) =>
            key === 'NODE_AGENT_RUNTIME_ENABLED'
                ? options?.enabled === false
                    ? 'false'
                    : 'true'
                : ''
        ),
    }
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    RuntimeDoorProvisioningService,
                    service as never
                ),
                Effect.provideService(RunnerEnvPort, env as never)
            ) as Effect.Effect<A, E>
        )
    return { service, env, run }
}

const network: RuntimeWorkloadNetworkSettings = {
    egress: {
        mode: 'static',
        interfaceName: 'wg0',
        subnet: null,
        staticDestinations: ['10.0.0.0/24'],
        dnsResolvers: ['10.0.0.2'],
    },
    range: null,
    dnsSuffix: null,
}

describe('deployment runtime-door target resolution', () => {
    it('resolves kubernetes and nomad runner options and keeps other runners untouched', () => {
        expect(
            resolveDeploymentRuntimeDoorTarget({
                runnerKind: 'kubernetes',
                runtimeRunnerOptions: {
                    runner: 'kubernetes',
                    kubernetes: {
                        clusterId: 'cluster-1',
                        namespace: 'team-a',
                    },
                },
            })
        ).toEqual({
            provider: 'kubernetes',
            clusterId: 'cluster-1',
            namespace: 'team-a',
        })
        expect(
            resolveDeploymentRuntimeDoorTarget({
                runnerKind: 'nomad',
                runtimeRunnerOptions: {
                    runner: 'nomad',
                    nomad: {
                        nomadNamespace: 'batch',
                        datacenter: 'dc2',
                    },
                },
            })
        ).toEqual({
            provider: 'nomad',
            namespace: 'batch',
            datacenter: 'dc2',
        })
        for (const runnerKind of [
            'docker',
            'swarm',
            'docker_compose',
            'nixpacks',
            'static',
        ]) {
            expect(
                resolveDeploymentRuntimeDoorTarget({ runnerKind })
            ).toBeNull()
        }
    })

    it('resolves the persisted release manifest placement for reconcile/delete', () => {
        expect(
            resolveDeploymentRuntimeDoorTarget({
                releaseManifest: {
                    plan: {
                        runner: 'kubernetes',
                        runtimeRunnerOptions: {
                            runner: 'kubernetes',
                            kubernetes: {
                                clusterId:
                                    '22222222-2222-4222-8222-222222222222',
                                namespace: 'team-b',
                            },
                        },
                    },
                },
            })
        ).toEqual({
            provider: 'kubernetes',
            clusterId: '22222222-2222-4222-8222-222222222222',
            namespace: 'team-b',
        })
        expect(
            resolveDeploymentRuntimeDoorTarget({
                releaseManifest: {
                    plan: {
                        runner: 'nomad',
                        runtimeRunnerOptions: {
                            runner: 'nomad',
                            nomad: { datacenter: 'dc9' },
                        },
                    },
                },
            })
        ).toEqual({
            provider: 'nomad',
            namespace: undefined,
            datacenter: 'dc9',
        })
        expect(
            resolveDeploymentRuntimeDoorTarget({
                releaseManifest: {
                    plan: { runner: 'docker', runtimeRunnerOptions: null },
                },
            })
        ).toBeNull()
    })
})

describe('deployment runtime-door apply bridge', () => {
    const baseInput = {
        target: {
            provider: 'kubernetes' as const,
            clusterId: 'cluster-a',
            namespace: 'team-a',
        },
        organizationId: 'org-1',
        projectId: 'project-1',
        serviceId: 'service-1',
        deploymentId: 'deployment-1',
        environment: 'production',
        actorId: 'user-1',
        image: 'ghcr.io/acme/web:1',
        replicas: 2,
        servicePort: 3000,
        network,
    }

    it('provisions the door, applies policy-only resources with runner selector, and reconciles', async () => {
        const h = setup()
        const outcome = await h.run(applyDeploymentRuntimeDoor(baseInput))
        expect(outcome.runtimeTransportEnabled).toBe(true)
        expect(h.service.provisionRuntimeDoor).toHaveBeenCalledWith({
            provider: 'kubernetes',
            clusterId: 'cluster-a',
            namespace: 'team-a',
        })
        expect(h.service.applyDeployment).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                idempotencyKey: 'deployment-runtime-door:deployment-1:apply',
                includeWorkload: false,
                selectorLabels: {
                    'app.kubernetes.io/name': 'deployer-service-1-production',
                    'app.kubernetes.io/instance':
                        'deployer-service-1-production',
                },
                scope: {
                    organizationId: 'org-1',
                    projectId: 'project-1',
                    serviceId: 'service-1',
                    deploymentId: 'deployment-1',
                    environment: 'production',
                    workloadId: 'service-1:production',
                },
                principal: {
                    actorId: 'user-1',
                    organizationId: 'org-1',
                    projectId: 'project-1',
                    serviceId: 'service-1',
                    deploymentId: 'deployment-1',
                },
            })
        )
        const appliedDeployment = (
            h.service.applyDeployment.mock.calls[0] as unknown[]
        )[0] as {
            deployment: {
                replicas: number
                ports: unknown[]
                networkPolicy: unknown
                podDisruptionBudget: unknown
            }
        }
        expect(appliedDeployment.deployment).toMatchObject({
            image: 'ghcr.io/acme/web:1',
            replicas: 2,
            ports: [{ containerPort: 3000, protocol: 'TCP' }],
            podDisruptionBudget: true,
            networkPolicy: {
                egress: {
                    mode: 'static',
                    staticDestinations: ['10.0.0.0/24'],
                    dnsResolvers: ['10.0.0.2'],
                },
            },
        })
        expect(h.service.reconcileDeployment).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'team-a',
                idempotencyKey:
                    'deployment-runtime-door:deployment-1:reconcile',
            })
        )
        expect(h.service.reconcileRuntimeDoor).toHaveBeenCalledWith({
            provider: 'kubernetes',
            clusterId: 'cluster-a',
            namespace: 'team-a',
        })

        await h.run(applyDeploymentRuntimeDoor(baseInput))
        const keys = (h.service.applyDeployment.mock.calls as unknown[][]).map(
            (call) => (call[0] as { idempotencyKey: string }).idempotencyKey
        )
        expect(keys).toEqual([
            'deployment-runtime-door:deployment-1:apply',
            'deployment-runtime-door:deployment-1:apply',
        ])
    })

    it('skips runtime-door provisioning when runtime transport is disabled but still applies policies', async () => {
        const h = setup({ enabled: false })
        const outcome = await h.run(applyDeploymentRuntimeDoor(baseInput))
        expect(outcome.runtimeTransportEnabled).toBe(false)
        expect(h.service.provisionRuntimeDoor).not.toHaveBeenCalled()
        expect(h.service.reconcileRuntimeDoor).not.toHaveBeenCalled()
        expect(h.service.applyDeployment).toHaveBeenCalledTimes(1)
        expect(h.service.reconcileDeployment).toHaveBeenCalledTimes(1)
    })

    it('fails loudly when applyDeployment is refused and does not reconcile', async () => {
        const h = setup({
            apply: provisioningOk({
                ok: false,
                status: 'refused',
                refusalCode: 'ownership_conflict',
                dependency: 'kubernetes-namespace',
                manualPath: 'manual: resolve ownership',
                reason: 'foreign deployment owns this policy',
            }),
        })
        const error = await h
            .run(applyDeploymentRuntimeDoor(baseInput))
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as Error).message).toContain('ownership_conflict')
        expect((error as Error).message).toContain('manual: resolve ownership')
        expect(h.service.reconcileDeployment).not.toHaveBeenCalled()
    })

    it('fails loudly when runtime door provisioning is refused for Kubernetes', async () => {
        const h = setup({
            provision: doorOk({
                ok: false,
                status: 'refused',
                refusalCode: 'dependency_missing',
                dependency: 'kubernetes-runtime-door-host-path',
                manualPath: 'manual: set host path',
                reason: 'host path missing',
            }),
        })
        const error = await h
            .run(applyDeploymentRuntimeDoor(baseInput))
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as Error).message).toContain('dependency_missing')
        expect(h.service.applyDeployment).not.toHaveBeenCalled()
    })

    it('records the expected Nomad host-volume refusal without faking provisioning', async () => {
        const h = setup({
            provision: doorOk({
                ok: false,
                status: 'refused',
                refusalCode: 'nomad_host_volume_unavailable',
                dependency: 'NOMAD_RUNTIME_HOST_VOLUME',
                manualPath: 'manual: register host volume',
                reason: 'Nomad cannot create host volumes',
            }),
            reconcileDoor: doorOk({
                ok: false,
                status: 'refused',
                refusalCode: 'nomad_host_volume_unavailable',
                dependency: 'NOMAD_RUNTIME_HOST_VOLUME',
                manualPath: 'manual: register host volume',
                reason: 'Nomad cannot create host volumes',
            }),
        })
        const outcome = await h.run(
            applyDeploymentRuntimeDoor({
                ...baseInput,
                target: {
                    provider: 'nomad',
                    namespace: 'batch',
                    datacenter: 'dc1',
                },
            })
        )
        expect(outcome.runtimeDoorProvision).toMatchObject({
            ok: false,
            status: 'refused',
            refusalCode: 'nomad_host_volume_unavailable',
            dependency: 'NOMAD_RUNTIME_HOST_VOLUME',
        })
        expect(outcome.runtimeDoorReconcile).toMatchObject({
            ok: false,
            refusalCode: 'nomad_host_volume_unavailable',
        })
        expect(h.service.applyDeployment).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'nomad',
                namespace: 'batch',
                datacenter: 'dc1',
                includeWorkload: false,
            })
        )
        expect(h.service.provisionRuntimeDoor).toHaveBeenCalledWith({
            provider: 'nomad',
            namespace: 'batch',
        })
    })
})

describe('deployment runtime-door delete bridge', () => {
    const input = {
        target: {
            provider: 'kubernetes' as const,
            clusterId: 'cluster-a',
            namespace: 'team-a',
        },
        organizationId: 'org-1',
        projectId: 'project-1',
        serviceId: 'service-1',
        deploymentId: 'deployment-1',
        environment: 'production',
        actorId: 'user-1',
    }

    it('calls deleteDeployment with the persisted scope/provider and tolerates no resources', async () => {
        const h = setup()
        const result = await h.run(deleteDeploymentRuntimeDoor(input))
        expect(result.ok).toBe(true)
        expect(h.service.deleteDeployment).toHaveBeenCalledWith({
            principal: {
                actorId: 'user-1',
                organizationId: 'org-1',
                projectId: 'project-1',
                serviceId: 'service-1',
                deploymentId: 'deployment-1',
            },
            scope: {
                organizationId: 'org-1',
                projectId: 'project-1',
                serviceId: 'service-1',
                deploymentId: 'deployment-1',
                environment: 'production',
                workloadId: 'service-1:production',
            },
            provider: 'kubernetes',
            clusterId: 'cluster-a',
            namespace: 'team-a',
        })
        expect(
            (h.service.deleteDeployment.mock.calls[0] as unknown[])[0]
        ).not.toHaveProperty('idempotencyKey')
    })

    it('passes Nomad placement and surfaces typed delete refusals honestly', async () => {
        const okHarness = setup()
        await okHarness.run(
            deleteDeploymentRuntimeDoor({
                ...input,
                target: {
                    provider: 'nomad',
                    namespace: 'batch',
                    datacenter: 'dc2',
                },
            })
        )
        expect(okHarness.service.deleteDeployment).toHaveBeenCalledWith(
            expect.objectContaining({
                provider: 'nomad',
                namespace: 'batch',
                datacenter: 'dc2',
            })
        )

        const refusedHarness = setup({
            deleteResult: provisioningOk({
                ok: false,
                status: 'refused',
                refusalCode: 'ownership_conflict',
                dependency: null,
                manualPath: 'manual: cleanup',
                reason: 'foreign policy blocks delete',
            }),
        })
        const error = await refusedHarness
            .run(deleteDeploymentRuntimeDoor(input))
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeInvalid)
        expect((error as Error).message).toContain('ownership_conflict')
        expect((error as Error).message).toContain(
            'foreign policy blocks delete'
        )
    })
})

describe('deployment runtime-door helpers', () => {
    it('builds the runner pod selector', () => {
        expect(
            buildDeploymentRuntimeDoorSelector({
                serviceId: 'service-1',
                environment: 'production',
            })
        ).toEqual({
            'app.kubernetes.io/name': 'deployer-service-1-production',
            'app.kubernetes.io/instance': 'deployer-service-1-production',
        })
        expect(
            buildDeploymentRuntimeDoorSelector({
                serviceId: 'service-1',
                environment: 'production',
                deploymentName: 'custom-name',
            })
        ).toEqual({
            'app.kubernetes.io/name': 'custom-name',
            'app.kubernetes.io/instance': 'custom-name',
        })
    })

    it('builds a policy spec from deployment inputs and rejects a missing image', () => {
        expect(
            buildDeploymentRuntimeDoorSpec({
                image: 'ghcr.io/acme/web:1',
                replicas: 2,
                servicePort: 8080,
                network,
            })
        ).toEqual({
            image: 'ghcr.io/acme/web:1',
            replicas: 2,
            ports: [{ containerPort: 8080, protocol: 'TCP' }],
            service: false,
            placementJob: false,
            podDisruptionBudget: true,
            networkPolicy: {
                egress: {
                    mode: 'static',
                    staticDestinations: ['10.0.0.0/24'],
                    dnsResolvers: ['10.0.0.2'],
                },
            },
        })
        expect(() =>
            buildDeploymentRuntimeDoorSpec({
                image: '   ',
                replicas: 1,
            })
        ).toThrow(RuntimeInvalid)
    })
})
