import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { TimeoutError } from '@n0safe-labs/errors'

import { DockerNotFound, DockerEngine } from '@deployer/docker'
import { SwarmCluster } from '@deployer/swarm'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { RuntimeConflict, RuntimeInvalid } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'
import { WorkloadEgress } from '../egress/workload-egress.service'
import { RegistryCredentials } from '../registry-credentials.service'
import { RunnerEnvPort } from '../runners.ports'
import { provideTo, run } from '../testing'

import { computeTaskStateCheck } from './swarm-runner.helpers'
import { SwarmRuntimeRunner } from './swarm-runtime-runner.service'

import type { SwarmFleetAdmissionBundle } from '../../deployment/services/workload-token/deployment-fleet-admission.loader'
import type {
    RuntimeExecutionInput,
    RuntimeExecutionResult,
} from '../runtime-runner.interface'
import type Docker from 'dockerode'

const baseInput: RuntimeExecutionInput = {
    deployment: {
        deploymentId: 'deployment-1',
        serviceId: 'service-1',
        projectId: 'project-1',
        deploymentContainerName: null,
        deploymentContainerImage: null,
        healthCheckUrl: 'http://localhost:3000/health',
        cpuShares: 1,
        memoryLimitBytes: 512 * 1024 * 1024,
    },
    artifact: {
        containerImage: 'nginx:alpine',
        containerName: null,
        artifactDigest: null,
        artifactSizeBytes: null,
        buildLogsUrl: null,
    },
    healthGateConfig: { maxRetries: 3, retryIntervalMs: 100 },
    convergenceConfig: { traefikSyncMaxAttempts: 3, retryBaseDelayMs: 250 },
}

const serviceSummary = {
    ID: 'service-abc',
    Version: { Index: 7 },
    CreatedAt: '2026-09-03T00:00:00Z',
    UpdatedAt: '2026-09-03T00:00:00Z',
    Spec: {
        Name: 'deployer-service-1-<deployment>',
        Labels: {},
        TaskTemplate: {},
        Mode: {},
    },
    UpdateStatus: undefined,
}

const runningTask = {
    ID: 'task-1',
    Version: { Index: 1 },
    ServiceID: 'service-abc',
    NodeID: 'node-1',
    Slot: 1,
    DesiredState: 'running',
    Status: { State: 'running' },
}

describe('computeTaskStateCheck', () => {
    it('is ready when required tasks are running with no failures', () => {
        expect(computeTaskStateCheck([runningTask], 1).ready).toBe(true)
    })

    it('is not ready when tasks are still starting', () => {
        const check = computeTaskStateCheck(
            [{ ...runningTask, Status: { State: 'starting' } }],
            1
        )
        expect(check.ready).toBe(false)
        expect(check.runningCount).toBe(0)
    })

    it('counts failed/rejected tasks', () => {
        const check = computeTaskStateCheck(
            [{ ...runningTask, Status: { State: 'failed', Err: 'boom' } }],
            1
        )
        expect(check.failedCount).toBe(1)
        expect(check.ready).toBe(false)
    })
})

describe('SwarmRuntimeRunner', () => {
    let swarmServices: {
        inspect: ReturnType<typeof vi.fn>
        update: ReturnType<typeof vi.fn>
        create: ReturnType<typeof vi.fn>
        listTasks: ReturnType<typeof vi.fn>
        remove: ReturnType<typeof vi.fn>
        scale: ReturnType<typeof vi.fn>
        rollback: ReturnType<typeof vi.fn>
        list: ReturnType<typeof vi.fn>
    }
    let swarmSecrets: { list: ReturnType<typeof vi.fn> }
    let swarmConfigs: { list: ReturnType<typeof vi.fn> }
    let networks: {
        ensureOverlay: ReturnType<typeof vi.fn>
        ensureBridge: ReturnType<typeof vi.fn>
        applyEgressRules: ReturnType<typeof vi.fn>
        removeEgressRules: ReturnType<typeof vi.fn>
    }
    let containers: {
        isHealthy: ReturnType<typeof vi.fn>
        health: ReturnType<typeof vi.fn>
    }
    let repository: {
        findById: ReturnType<typeof vi.fn>
        mergeMetadata: ReturnType<typeof vi.fn>
        removeMetadataKey: ReturnType<typeof vi.fn>
    }
    let clusterService: {
        assertClusterReady: ReturnType<typeof vi.fn>
    }
    let egress: {
        plan: ReturnType<typeof vi.fn>
        enforce: ReturnType<typeof vi.fn>
    }
    let runnerEnv: Record<string, string | undefined>
    let service: ReturnType<
        typeof provideTo<InstanceType<typeof SwarmRuntimeRunner.live>>
    >
    /** What the fake `RegistryCredentials` answers; a test that asserts auth sets it. */
    let registryAuth: {
        username: string
        password: string
        serveraddress: string
    } | null = null
    let fleetAdmissionBundle: SwarmFleetAdmissionBundle | null = null

    beforeEach(() => {
        registryAuth = null
        fleetAdmissionBundle = null
        // The workload runtime door is on by default; these specs test the door-off baseline.
        runnerEnv = { NODE_AGENT_RUNTIME_ENABLED: 'false' }
        swarmServices = {
            inspect: vi.fn(() =>
                Effect.fail(
                    new DockerNotFound({
                        resource: "swarm service 'deployer-service-1-default'",
                    })
                )
            ),
            update: vi.fn(() => Effect.void),
            create: vi.fn(() => Effect.succeed(serviceSummary)),
            listTasks: vi.fn(() => Effect.succeed([runningTask])),
            remove: vi.fn(() => Effect.void),
            scale: vi.fn(() => Effect.void),
            rollback: vi.fn(() => Effect.void),
            // Stable naming makes every deploy an update of the same service, so the
            // runner lists services to reap the names it superseded.
            list: vi.fn(() => Effect.succeed([])),
        }
        swarmSecrets = { list: vi.fn(() => Effect.succeed([])) }
        swarmConfigs = { list: vi.fn(() => Effect.succeed([])) }
        networks = {
            ensureOverlay: vi.fn(() => Effect.void),
            ensureBridge: vi.fn(() => Effect.void),
            applyEgressRules: vi.fn(() => Effect.void),
            removeEgressRules: vi.fn(() => Effect.void),
        }
        containers = {
            isHealthy: vi.fn(() => Effect.succeed(true)),
            health: vi.fn(() =>
                Effect.succeed({
                    isHealthy: true,
                    status: 'running',
                    uptime: 1,
                    restartCount: 0,
                    lastStarted: null,
                    resources: {},
                })
            ),
        }
        repository = {
            findById: vi.fn(() =>
                Promise.resolve({ id: 'deployment-1', metadata: null })
            ),
            mergeMetadata: vi.fn(() => Promise.resolve(null)),
            removeMetadataKey: vi.fn(() => Promise.resolve(null)),
        }
        clusterService = {
            assertClusterReady: vi.fn(() => Effect.void),
        }
        egress = {
            plan: vi.fn(() =>
                Effect.succeed({
                    plan: { chain: 'DEPLOYER-EG-1234abcd' },
                    policy: {
                        version: 1,
                        mode: 'platform',
                        chain: 'DEPLOYER-EG-1234abcd',
                        chainKey: 'project-1:deployer-service-1-default',
                        serviceName: 'deployer-service-1-default',
                        boundaryId: 'project-1',
                        networkName: 'deployer-project-1',
                        boundaryNetworkName: 'deployer-project-1',
                        platformNetworkName: 'deployer-platform-overlay',
                        interfaceName: 'eth0',
                        boundarySubnet: null,
                        platformSubnet: '10.10.0.0/24',
                        staticDestinations: [],
                        dnsResolvers: ['1.1.1.1/32'],
                    },
                    labels: {
                        'deployer.egress.chain': 'DEPLOYER-EG-1234abcd',
                    },
                })
            ),
            enforce: vi.fn(() =>
                Effect.succeed({
                    chain: 'DEPLOYER-EG-1234abcd',
                    mode: 'platform',
                    state: 'enforced',
                    scope: 'boundary',
                    serviceName: 'deployer-service-1-default',
                    nodeId: 'node-1',
                    detail: 'verified',
                    selectors: [],
                    boundarySubnet: null,
                    platformSubnet: '10.10.0.0/24',
                    checkedAt: 1,
                })
            ),
        }
        service = provideTo(
            new SwarmRuntimeRunner.live({
                loadFleetAdmission: () =>
                    Effect.succeed(fleetAdmissionBundle) as Effect.Effect<
                        SwarmFleetAdmissionBundle | null,
                        unknown,
                        RuntimeDb | RuntimeDatabasePort
                    >,
            }),
            (effect) =>
                effect.pipe(
                    Effect.provideService(DockerEngine, {
                        swarmServices,
                        networks,
                        containers,
                        swarmSecrets,
                        swarmConfigs,
                    } as never),
                    Effect.provideService(
                        SwarmCluster,
                        clusterService as never
                    ),
                    Effect.provideService(
                        DeploymentRepositoryPort,
                        repository as never
                    ),
                    // The runner resolves the PLATFORM OVERLAY name through `EnvService`; only `DEPLOYER_PREFIX` is
                    // read, and "" is the default unprefixed install.
                    Effect.provideService(RunnerEnvPort, {
                        get: vi.fn(
                            (key: string) =>
                                runnerEnv[key] ??
                                (key === 'DEPLOYER_PREFIX' ? '' : undefined)
                        ),
                    } as never),
                    Effect.provideService(RegistryCredentials, {
                        list: () => Effect.succeed([]),
                        authForImage: () => Effect.succeed(registryAuth),
                    } as never),
                    // The credential service yields these when it runs; this fake does not read them.
                    Effect.provideService(RuntimeDb, {} as never),
                    Effect.provideService(RuntimeDatabasePort, {} as never),
                    Effect.provideService(WorkloadEgress, egress as never)
                )
        )
    })

    it('creates the service when it does not exist and waits for running tasks', async () => {
        const result = await run(
            Effect.provideService(
                service.executeRuntime(baseInput) as Effect.Effect<
                    RuntimeExecutionResult,
                    unknown,
                    DockerEngine
                >,
                DockerEngine,
                {} as never
            )
        )

        expect(clusterService.assertClusterReady).toHaveBeenCalled()
        expect(swarmServices.inspect).toHaveBeenCalledWith(
            'deployer-service-1-default'
        )
        expect(swarmServices.create).toHaveBeenCalledOnce()
        // Argument 0 only: the create call also carries optional registry auth.
        expect(swarmServices.create.mock.calls[0]?.[0]).toEqual(
            expect.objectContaining({
                Name: 'deployer-service-1-default',
                Labels: expect.objectContaining({
                    'deployer.managed': 'true',
                    'deployer.runtime_runner': 'swarm',
                }),
            })
        )
        expect(swarmServices.listTasks).toHaveBeenCalledWith('service-abc')
        expect(result.containerId).toBe('service-abc')
        expect(result.serviceId).toBe('service-abc')
        expect(result.serviceName).toBe('deployer-service-1-default')
        expect(result.taskIds).toEqual(['task-1'])
        expect(result.healthGate.passed).toBe(true)
        expect(result.routeVerification.applied).toBe(true)
        expect(result.managedRuntime?.managedBy).toBe('deployment_service')
    })

    it('installs the saved health config as the service healthcheck, endpoint port and labels (DEPLOY-059/069)', async () => {
        // A task that is Running but whose container is still starting: the gate
        // must wait for the configured healthcheck before calling it converged.
        swarmServices.listTasks.mockReturnValue(
            Effect.succeed([
                {
                    ...runningTask,
                    Status: {
                        State: 'running',
                        ContainerStatus: { ContainerID: 'container-1' },
                    },
                },
            ])
        )

        const result = await run(
            service.executeRuntime({
                ...baseInput,
                deployment: {
                    ...baseInput.deployment,
                    healthCheckUrl: null,
                    projectId: null,
                },
                healthCheck: {
                    path: '/healthz',
                    port: 8080,
                    intervalSeconds: 5,
                    timeoutSeconds: 4,
                    retries: 6,
                    method: 'GET',
                    scheme: 'http',
                    host: '127.0.0.1',
                    startPeriodSeconds: 0,
                    expectedStatus: null,
                    expectedText: null,
                    command: null,
                },
            })
        )

        const spec = swarmServices.create.mock.calls[0]?.[0] as {
            TaskTemplate: { ContainerSpec: { HealthCheck: unknown } }
            EndpointSpec: unknown
            Labels: Record<string, string>
        }
        expect(spec.TaskTemplate.ContainerSpec.HealthCheck).toEqual({
            Test: [
                'CMD-SHELL',
                'wget --no-verbose --tries=1 --spider "http://127.0.0.1:8080/healthz" || exit 1',
            ],
            Interval: 5_000_000_000,
            Timeout: 4_000_000_000,
            Retries: 6,
        })
        expect(spec.EndpointSpec).toEqual({
            Mode: 'vip',
            Ports: [{ TargetPort: 8080, Protocol: 'tcp' }],
        })
        expect(spec.Labels).toEqual(
            expect.objectContaining({
                'deployer.health_check_path': '/healthz',
                'deployer.health_check_interval_s': '5',
                'deployer.health_check_timeout_s': '4',
                'deployer.health_check_retries': '6',
                'deployer.service_port': '8080',
            })
        )
        expect(containers.isHealthy).toHaveBeenCalledWith('container-1')
        // The gate reports what it verified: task state, not a loopback URL.
        expect(result.healthGate).toEqual(
            expect.objectContaining({
                mode: 'swarm_task',
                healthCheckPath: '/healthz',
                healthCheckUrl: null,
            })
        )
    })

    it('never converges when the configured healthcheck says unhealthy (DEPLOY-059)', async () => {
        swarmServices.listTasks.mockReturnValue(
            Effect.succeed([
                {
                    ...runningTask,
                    Status: {
                        State: 'running',
                        ContainerStatus: { ContainerID: 'container-1' },
                    },
                },
            ])
        )
        containers.isHealthy.mockReturnValue(Effect.succeed(false))

        await expect(
            run(
                service.executeRuntime({
                    ...baseInput,
                    deployment: {
                        ...baseInput.deployment,
                        healthCheckUrl: null,
                    },
                    healthCheck: {
                        path: '/health',
                        port: 3000,
                        // Fractional seconds keep the poll budget (and the real
                        // Effect.sleep) short in this test.
                        intervalSeconds: 0.01,
                        timeoutSeconds: 0.01,
                        retries: 1,
                        method: 'GET',
                        scheme: 'http',
                        host: '127.0.0.1',
                        startPeriodSeconds: 0,
                        expectedStatus: null,
                        expectedText: null,
                        command: null,
                    },
                    healthGateConfig: { maxRetries: 2, retryIntervalMs: 1 },
                })
            )
        ).rejects.toBeInstanceOf(TimeoutError)
        expect(containers.isHealthy).toHaveBeenCalled()
        // The failed CREATE has nothing to roll back to.
        expect(swarmServices.rollback).not.toHaveBeenCalled()
    })

    it('produces the resolved replicas, limits/reservations and restart policy in the service spec (DEPLOY-060/061)', async () => {
        await run(
            service.executeRuntime({
                ...baseInput,
                deployment: { ...baseInput.deployment, replicas: 3 },
            })
        )
        // No resolved count: a service config that says nothing still runs one task.
        await run(service.executeRuntime(baseInput))

        const specs = swarmServices.create.mock.calls.map(
            (call) => call[0] as Docker.ServiceSpec
        )
        const resources = {
            Limits: {
                NanoCPUs: 1_000_000_000,
                MemoryBytes: 512 * 1024 * 1024,
            },
            Reservations: {
                NanoCPUs: 1_000_000_000,
                MemoryBytes: 512 * 1024 * 1024,
            },
        }
        expect(specs[0]).toMatchObject({
            Mode: { Replicated: { Replicas: 3 } },
            TaskTemplate: {
                Resources: resources,
                RestartPolicy: { Condition: 'any' },
            },
        })
        expect(specs[1]).toMatchObject({
            Mode: { Replicated: { Replicas: 1 } },
        })
    })

    it('uses the saved reservation and restart policy when the service declares them (PROJ-042)', async () => {
        await run(
            service.executeRuntime({
                ...baseInput,
                deployment: {
                    ...baseInput.deployment,
                    cpuShares: 2,
                    memoryLimitBytes: 1024 * 1024 * 1024,
                    cpuReservationShares: 0.5,
                    memoryReservationBytes: 256 * 1024 * 1024,
                    restartPolicy: 'on-failure',
                    restartMaxAttempts: 5,
                    stopGraceSeconds: 12,
                },
            })
        )

        const spec = swarmServices.create.mock
            .calls[0]?.[0] as Docker.ServiceSpec & {
            TaskTemplate?: Docker.TaskSpec & {
                StopGracePeriod?: number
            }
        }
        expect(spec.TaskTemplate?.Resources).toEqual({
            Limits: {
                NanoCPUs: 2_000_000_000,
                MemoryBytes: 1024 * 1024 * 1024,
            },
            Reservations: {
                NanoCPUs: 500_000_000,
                MemoryBytes: 256 * 1024 * 1024,
            },
        })
        expect(spec.TaskTemplate?.RestartPolicy).toEqual({
            Condition: 'on-failure',
            MaxAttempts: 5,
        })
        expect(spec.TaskTemplate?.StopGracePeriod).toBe(12_000_000_000)
    })

    it('fails loudly instead of running nginx when the build produced no image', async () => {
        // Regression (DEPLOY-001): the runner used to fall back to `nginx:alpine`,
        // so a deploy whose builder produced nothing started a stock nginx and
        // reported success.
        await expect(
            run(
                service.executeRuntime({
                    ...baseInput,
                    deployment: {
                        ...baseInput.deployment,
                        deploymentContainerImage: null,
                    },
                    artifact: { ...baseInput.artifact, containerImage: null },
                })
            )
        ).rejects.toThrow(/No container image was produced/)

        expect(swarmServices.create).not.toHaveBeenCalled()
        expect(swarmServices.update).not.toHaveBeenCalled()
    })

    it('refuses executor labels in a platform-reserved namespace', async () => {
        await expect(
            run(
                service.executeRuntime({
                    ...baseInput,
                    executorOptions: {
                        labels: {
                            'deployer.managed': 'false',
                            'traefik.enable': 'true',
                        },
                    },
                })
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeInvalid' })

        expect(swarmServices.create).not.toHaveBeenCalled()
        expect(swarmServices.update).not.toHaveBeenCalled()
    })

    it('refuses multi-region placement without cross-region failover (B05)', async () => {
        await expect(
            run(
                service.executeRuntime({
                    ...baseInput,
                    deployment: {
                        ...baseInput.deployment,
                        placement: {
                            constraints: [],
                            regions: ['eu-west', 'us-east'],
                        },
                    },
                })
            )
        ).rejects.toMatchObject({
            _tag: 'RuntimeInvalid',
            reason: 'Multi-region placement needs allowCrossRegionFailover, or pin one region.',
        })

        expect(swarmServices.create).not.toHaveBeenCalled()
        expect(swarmServices.update).not.toHaveBeenCalled()
    })

    it('updates the service in place when it already exists', async () => {
        swarmServices.inspect.mockReturnValue(Effect.succeed(serviceSummary))

        const result = await run(
            Effect.provideService(
                service.executeRuntime(baseInput) as Effect.Effect<
                    RuntimeExecutionResult,
                    unknown,
                    DockerEngine
                >,
                DockerEngine,
                {} as never
            )
        )

        const [updatedName, updatedVersion, updatedSpec, updatedRollback] =
            swarmServices.update.mock.calls[0] ?? []
        expect(updatedName).toBe('deployer-service-1-default')
        expect(updatedVersion).toBe(7)
        expect(updatedSpec).toEqual(
            expect.objectContaining({ Name: 'deployer-service-1-default' })
        )
        expect(updatedRollback).toBe(false)
        expect(swarmServices.create).not.toHaveBeenCalled()
        expect(result.containerId).toBe('service-abc')
        // One inspect for the version, none after the update: the id does not change.
        expect(swarmServices.inspect).toHaveBeenCalledTimes(1)
    })

    it('keeps ONE service name across deployments of the same service (DEPLOY-058)', async () => {
        await run(service.executeRuntime(baseInput))
        swarmServices.inspect.mockReturnValue(Effect.succeed(serviceSummary))
        await run(
            service.executeRuntime({
                ...baseInput,
                deployment: {
                    ...baseInput.deployment,
                    deploymentId: 'deployment-2',
                },
            })
        )

        // A redeploy must UPDATE the same service; a name embedding the deployment id
        // would create a second one and leave the first running.
        expect(swarmServices.create).toHaveBeenCalledOnce()
        expect(swarmServices.create.mock.calls[0]?.[0]).toEqual(
            expect.objectContaining({ Name: 'deployer-service-1-default' })
        )
        expect(swarmServices.update.mock.calls[0]?.[0]).toBe(
            'deployer-service-1-default'
        )
    })

    it('never lets two environments of one service share a name', async () => {
        await run(service.executeRuntime(baseInput))
        swarmServices.inspect.mockReturnValue(Effect.succeed(serviceSummary))
        await run(
            service.executeRuntime({
                ...baseInput,
                deployment: {
                    ...baseInput.deployment,
                    environment: 'production',
                },
            })
        )

        const names = [
            swarmServices.create.mock.calls[0]?.[0],
            swarmServices.update.mock.calls[0]?.[2],
        ].map((spec) => (spec as { Name?: string } | undefined)?.Name)
        expect(names).toEqual([
            'deployer-service-1-default',
            'deployer-service-1-production',
        ])
    })

    it('pulls by digest with the stored registry credential on a node that never built (DEPLOY-051)', async () => {
        registryAuth = {
            username: 'robot',
            password: 'secret',
            serveraddress: 'ghcr.io',
        }
        const digestReference = `ghcr.io/acme/deployer/service-1@sha256:${'a'.repeat(64)}`
        await run(
            service.executeRuntime({
                ...baseInput,
                artifact: {
                    ...baseInput.artifact,
                    containerImage: digestReference,
                    artifactDigest: `sha256:${'a'.repeat(64)}`,
                },
            })
        )

        const [spec, registryAuthOnCreate] =
            swarmServices.create.mock.calls[0] ?? []
        expect(
            (
                spec as {
                    TaskTemplate: { ContainerSpec: { Image: string } }
                }
            ).TaskTemplate.ContainerSpec.Image
        ).toBe(digestReference)
        expect(registryAuthOnCreate).toEqual(registryAuth)
    })

    it('rolls a failed UPDATE back and leaves the previous service serving', async () => {
        swarmServices.inspect.mockReturnValue(Effect.succeed(serviceSummary))
        swarmServices.listTasks.mockReturnValue(
            Effect.succeed([
                { ...runningTask, Status: { State: 'failed', Err: 'boom' } },
            ])
        )

        await expect(
            run(service.executeRuntime(baseInput))
        ).rejects.toBeInstanceOf(RuntimeConflict)

        // Swarm reverts to the last good spec; the runner must never REMOVE the
        // service it failed to update, or the previous version stops serving.
        expect(swarmServices.rollback).toHaveBeenCalledWith(
            'deployer-service-1-default'
        )
        expect(swarmServices.remove).not.toHaveBeenCalled()
    })

    it('reaps only superseded services of the same service AND environment', async () => {
        swarmServices.inspect.mockReturnValue(Effect.succeed(serviceSummary))
        swarmServices.list.mockReturnValue(
            Effect.succeed([
                {
                    ID: 'old',
                    Spec: {
                        Name: 'deployer-service-1-deployme',
                        Labels: {
                            'deployer.service_id': 'service-1',
                            'deployer.environment': '',
                        },
                    },
                },
                {
                    ID: 'other-env',
                    Spec: {
                        Name: 'deployer-service-1-production',
                        Labels: {
                            'deployer.service_id': 'service-1',
                            'deployer.environment': 'production',
                        },
                    },
                },
                {
                    ID: 'current',
                    Spec: {
                        Name: 'deployer-service-1-default',
                        Labels: {
                            'deployer.service_id': 'service-1',
                            'deployer.environment': '',
                        },
                    },
                },
            ])
        )

        await run(service.executeRuntime(baseInput))

        expect(swarmServices.remove).toHaveBeenCalledOnce()
        expect(swarmServices.remove).toHaveBeenCalledWith(
            'deployer-service-1-deployme'
        )
    })

    it('ensures the project overlay network when projectId is present', async () => {
        await run(service.executeRuntime(baseInput))

        expect(networks.ensureOverlay).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'deployer-project-1',
                driver: 'overlay',
                attachable: true,
            })
        )
    })

    it('throws RuntimeConflict when tasks fail during convergence', async () => {
        swarmServices.listTasks.mockReturnValue(
            Effect.succeed([
                {
                    ...runningTask,
                    Status: { State: 'rejected', Err: 'image pull failed' },
                },
            ])
        )

        await expect(
            run(service.executeRuntime(baseInput))
        ).rejects.toBeInstanceOf(RuntimeConflict)
        expect(swarmServices.create).toHaveBeenCalledOnce()
    })

    it('throws TimeoutError when tasks never reach running within budget', async () => {
        swarmServices.listTasks.mockReturnValue(
            Effect.succeed([{ ...runningTask, Status: { State: 'starting' } }])
        )

        await expect(
            run(service.executeRuntime(baseInput))
        ).rejects.toBeInstanceOf(TimeoutError)
    })

    it('fails an s3 binding without object-store metadata', async () => {
        // The old behaviour mounted a service-keyed volume for every non-volume
        // binding. That silently lost the object-store user's data; an unscoped
        // s3 binding must refuse the deploy instead.
        await expect(
            run(
                service.executeRuntime({
                    ...baseInput,
                    storageBinding: {
                        storageType: 's3',
                        autoRedeployOnUpdate: false,
                        updateStrategy: 'manual_update_button',
                        mountPath: '/workspace',
                        metadata: {},
                    },
                })
            )
        ).rejects.toBeInstanceOf(RuntimeInvalid)
        expect(swarmServices.create).not.toHaveBeenCalled()
    })

    it('delivers an object-store binding with no mount and the bucket env', async () => {
        await run(
            service.executeRuntime({
                ...baseInput,
                storageBinding: {
                    storageType: 's3',
                    autoRedeployOnUpdate: false,
                    updateStrategy: 'manual_update_button',
                    mountPath: '/workspace',
                    metadata: {
                        delivery: 'object-store',
                        bucketId: '11111111-1111-4111-8111-111111111111',
                        bucketName: 'tenant-bucket',
                        endpoint: 'https://objects.example.com',
                        region: 'eu-west-1',
                        prefix: 'app',
                        forcePathStyle: true,
                        credentialAccessKeyId: 'ACCESSKEY',
                    },
                },
            })
        )
        expect(swarmServices.create).toHaveBeenCalled()
        const spec = swarmServices.create.mock.calls.at(-1)?.[0]
        const serialized = JSON.stringify(spec)
        expect(serialized).not.toContain('deployer-storage-')
        expect(serialized).toContain('DEPLOYER_STORAGE_BUCKET=tenant-bucket')
        expect(serialized).toContain(
            '"deployer.storage.delivery":"object-store"'
        )
    })

    it('maps volume storage bindings to a named-volume mount', async () => {
        await run(
            service.executeRuntime({
                ...baseInput,
                storageBinding: {
                    storageType: 'volume',
                    autoRedeployOnUpdate: false,
                    updateStrategy: 'manual_update_button',
                    mountPath: '/data',
                    metadata: {},
                },
            })
        )

        expect(swarmServices.create.mock.calls[0]?.[0]).toEqual(
            expect.objectContaining({
                TaskTemplate: expect.objectContaining({
                    ContainerSpec: expect.objectContaining({
                        Mounts: [
                            {
                                Type: 'volume',
                                Source: 'deployer-storage-service-1',
                                Target: '/data',
                                ReadOnly: false,
                            },
                        ],
                    }),
                }),
            })
        )
    })

    it('keeps the same volume name across deployments of one service (CLUSTER-043)', async () => {
        const storageBinding = {
            storageType: 'volume' as const,
            autoRedeployOnUpdate: false,
            updateStrategy: 'manual_update_button' as const,
            mountPath: '/data',
            metadata: {},
        }

        await run(service.executeRuntime({ ...baseInput, storageBinding }))
        await run(
            service.executeRuntime({
                ...baseInput,
                deployment: {
                    ...baseInput.deployment,
                    deploymentId: 'deployment-2',
                },
                storageBinding,
            })
        )

        const sources = swarmServices.create.mock.calls.map(
            ([spec]) =>
                (
                    spec as {
                        TaskTemplate: {
                            ContainerSpec: { Mounts: { Source: string }[] }
                        }
                    }
                ).TaskTemplate.ContainerSpec.Mounts[0]?.Source
        )
        expect(sources).toEqual([
            'deployer-storage-service-1',
            'deployer-storage-service-1',
        ])
    })

    it('mounts referenced swarm secrets and configs at /run/secrets (CLUSTER-055)', async () => {
        swarmSecrets.list.mockReturnValue(
            Effect.succeed([
                {
                    ID: 'secret-1',
                    Version: { Index: 1 },
                    CreatedAt: '',
                    UpdatedAt: '',
                    Spec: { Name: 'db-password', Labels: {} },
                },
            ])
        )
        swarmConfigs.list.mockReturnValue(
            Effect.succeed([
                {
                    ID: 'config-1',
                    Version: { Index: 1 },
                    CreatedAt: '',
                    UpdatedAt: '',
                    Spec: { Name: 'app-conf', Labels: {} },
                },
            ])
        )

        await run(
            service.executeRuntime({
                ...baseInput,
                executorOptions: {
                    secretRefs: ['db-password'],
                    configRefs: ['app-conf'],
                },
            })
        )

        const spec = swarmServices.create.mock.calls[0]?.[0] as {
            TaskTemplate: {
                ContainerSpec: {
                    Secrets: unknown
                    Configs: unknown
                }
            }
        }
        expect(spec.TaskTemplate.ContainerSpec.Secrets).toEqual([
            { SecretName: 'db-password', File: { Name: 'db-password' } },
        ])
        expect(spec.TaskTemplate.ContainerSpec.Configs).toEqual([
            { ConfigName: 'app-conf', File: { Name: 'app-conf' } },
        ])
    })

    it('disables the workload runtime door only when explicitly false: no runtime volume and no runtime token/socket env', async () => {
        runnerEnv = { NODE_AGENT_RUNTIME_ENABLED: 'false' }
        await run(
            service.executeRuntime({
                ...baseInput,
                executorOptions: {
                    environmentVariables: {
                        NODE_ENV: 'production',
                        DEPLOYER_RUNTIME_TOKEN: 'minted-token',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                    },
                },
            })
        )

        const spec = swarmServices.create.mock.calls[0]?.[0] as {
            TaskTemplate: {
                ContainerSpec: {
                    Mounts: unknown[]
                    Env: string[]
                }
            }
        }
        expect(spec.TaskTemplate.ContainerSpec.Mounts).not.toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    Target: '/run/deployer-runtime',
                }),
            ])
        )
        expect(spec.TaskTemplate.ContainerSpec.Env).toContain(
            'NODE_ENV=production'
        )
        expect(spec.TaskTemplate.ContainerSpec.Env).not.toContain(
            'DEPLOYER_RUNTIME_TOKEN=minted-token'
        )
        expect(
            spec.TaskTemplate.ContainerSpec.Env.some((entry) =>
                entry.startsWith('DEPLOYER_RUNTIME_SOCKET=')
            )
        ).toBe(false)
    })

    it('mounts only the dedicated runtime volume and forwards the supplied runtime env when explicitly enabled', async () => {
        runnerEnv = {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
        }
        await run(
            service.executeRuntime({
                ...baseInput,
                executorOptions: {
                    environmentVariables: {
                        NODE_ENV: 'production',
                        DEPLOYER_RUNTIME_TOKEN: 'minted-token',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                    },
                },
            })
        )

        const spec = swarmServices.create.mock.calls[0]?.[0] as {
            TaskTemplate: {
                ContainerSpec: {
                    Mounts: unknown
                    Env: string[]
                }
            }
        }
        expect(spec.TaskTemplate.ContainerSpec.Mounts).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    Type: 'volume',
                    Source: 'deployer-node-runtime',
                    Target: '/run/deployer-runtime',
                }),
            ])
        )
        expect(spec.TaskTemplate.ContainerSpec.Env).toEqual(
            expect.arrayContaining([
                'NODE_ENV=production',
                'DEPLOYER_RUNTIME_TOKEN=minted-token',
                'DEPLOYER_RUNTIME_SOCKET=/run/deployer-runtime/runtime.sock',
            ])
        )
    })

    it('delivers the trusted token-directory mount beside the runtime volume and drops untrusted runtime mounts', async () => {
        runnerEnv = {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            DEPLOYER_RUNTIME_TOKEN_DIR: '/var/lib/deployer/runtime-tokens',
        }
        const tokenSource =
            '/var/lib/deployer/runtime-tokens/deployment-1/service-1'
        await run(
            service.executeRuntime({
                ...baseInput,
                deployment: {
                    ...baseInput.deployment,
                    mounts: [
                        {
                            type: 'bind',
                            source: tokenSource,
                            target: '/run/deployer-runtime-token',
                            readOnly: true,
                        },
                        {
                            type: 'bind',
                            source: '/srv/evil',
                            target: '/run/deployer-runtime-token',
                            readOnly: true,
                        },
                        {
                            type: 'bind',
                            source: '/srv/user',
                            target: '/run/deployer-runtime',
                            readOnly: true,
                        },
                    ],
                },
                executorOptions: {
                    environmentVariables: {
                        DEPLOYER_RUNTIME_TOKEN_FILE:
                            '/run/deployer-runtime-token/token',
                        DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS:
                            '/run/deployer-runtime-token/token.previous',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                    },
                },
            })
        )
        const spec = swarmServices.create.mock.calls[0]?.[0] as {
            TaskTemplate: {
                ContainerSpec: {
                    Mounts: {
                        Type: string
                        Source: string
                        Target: string
                        ReadOnly?: boolean
                    }[]
                    Env: string[]
                }
            }
        }
        const mounts = spec.TaskTemplate.ContainerSpec.Mounts
        expect(mounts).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    Type: 'volume',
                    Source: 'deployer-node-runtime',
                    Target: '/run/deployer-runtime',
                }),
                expect.objectContaining({
                    Type: 'bind',
                    Source: tokenSource,
                    Target: '/run/deployer-runtime-token',
                    ReadOnly: true,
                }),
            ])
        )
        expect(mounts.some((mount) => mount.Source === '/srv/evil')).toBe(false)
        expect(mounts.some((mount) => mount.Source === '/srv/user')).toBe(false)
        expect(spec.TaskTemplate.ContainerSpec.Env).toEqual(
            expect.arrayContaining([
                'DEPLOYER_RUNTIME_TOKEN_FILE=/run/deployer-runtime-token/token',
                'DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS=/run/deployer-runtime-token/token.previous',
            ])
        )
    })

    it.each([
        {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-node/agent.sock',
        },
        {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-agent-admin',
        },
        {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_SOCKET_GID: 'not-a-number',
        },
    ])(
        'refuses invalid enabled runtime provisioning with RuntimeInvalid',
        async (env) => {
            runnerEnv = env
            await expect(
                run(service.executeRuntime(baseInput))
            ).rejects.toBeInstanceOf(RuntimeInvalid)
            expect(swarmServices.create).not.toHaveBeenCalled()
        }
    )

    it('rejects a user mount on the docker socket before creating the service', async () => {
        await expect(
            run(
                service.executeRuntime({
                    ...baseInput,
                    deployment: {
                        ...baseInput.deployment,
                        mounts: [
                            {
                                type: 'bind',
                                source: '/var/run/docker.sock',
                                target: '/sock',
                            },
                        ],
                    },
                })
            )
        ).rejects.toThrow(/docker\.sock/)

        expect(swarmServices.create).not.toHaveBeenCalled()
    })

    it('passes a legitimate named volume through to the service mounts', async () => {
        await run(
            service.executeRuntime({
                ...baseInput,
                deployment: {
                    ...baseInput.deployment,
                    mounts: [
                        {
                            type: 'volume',
                            source: 'data',
                            target: '/data',
                        },
                    ],
                },
            })
        )

        const spec = swarmServices.create.mock.calls[0]?.[0] as {
            TaskTemplate: { ContainerSpec: { Mounts: unknown } }
        }
        expect(spec.TaskTemplate.ContainerSpec.Mounts).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    Type: 'volume',
                    Source: 'data',
                    Target: '/data',
                }),
            ])
        )
    })

    it('refuses a missing swarm secret before creating the service', async () => {
        swarmSecrets.list.mockReturnValue(Effect.succeed([]))

        await expect(
            run(
                service.executeRuntime({
                    ...baseInput,
                    executorOptions: { secretRefs: ['not-there'] },
                })
            )
        ).rejects.toThrow(/Swarm secret\(s\) not found: not-there/)

        expect(swarmServices.create).not.toHaveBeenCalled()
    })

    it('never schedules a user workload on a control-only node (CLUSTER-022)', async () => {
        await run(service.executeRuntime(baseInput))

        expect(swarmServices.create.mock.calls[0]?.[0]).toEqual(
            expect.objectContaining({
                TaskTemplate: expect.objectContaining({
                    Placement: expect.objectContaining({
                        Constraints: expect.arrayContaining([
                            'node.labels.deployer.node.role != control',
                        ]),
                    }),
                }),
            })
        )
    })

    it('propagates cluster unavailability', async () => {
        clusterService.assertClusterReady.mockReturnValue(
            Effect.fail(new Error('swarm inactive'))
        )

        await expect(run(service.executeRuntime(baseInput))).rejects.toThrow(
            'swarm inactive'
        )
        expect(swarmServices.create).not.toHaveBeenCalled()
    })

    describe('lifecycle operations (SW-027)', () => {
        it('removes a service through the SDK with the cluster gate', async () => {
            await run(service.removeService('deployer-proj-svc'))

            expect(clusterService.assertClusterReady).toHaveBeenCalled()
            expect(swarmServices.remove).toHaveBeenCalledWith(
                'deployer-proj-svc'
            )
        })

        it('scales a service to a target replica count', async () => {
            await run(service.scaleService('deployer-proj-svc', 3))

            expect(clusterService.assertClusterReady).toHaveBeenCalled()
            expect(swarmServices.scale).toHaveBeenCalledWith(
                'deployer-proj-svc',
                3
            )
        })

        it('passes negative scale targets through to the SDK clamp', async () => {
            await run(service.scaleService('deployer-proj-svc', -2))

            expect(swarmServices.scale).toHaveBeenCalledWith(
                'deployer-proj-svc',
                -2
            )
        })

        it('rolls back a service through the SDK', async () => {
            await run(service.rollbackService('deployer-proj-svc'))

            expect(clusterService.assertClusterReady).toHaveBeenCalled()
            expect(swarmServices.rollback).toHaveBeenCalledWith(
                'deployer-proj-svc'
            )
        })

        it('propagates cluster unavailability for lifecycle ops', async () => {
            clusterService.assertClusterReady.mockReturnValue(
                Effect.fail(new Error('swarm inactive'))
            )

            await expect(run(service.removeService('x'))).rejects.toThrow(
                'swarm inactive'
            )
            await expect(run(service.scaleService('x', 1))).rejects.toThrow(
                'swarm inactive'
            )
            await expect(run(service.rollbackService('x'))).rejects.toThrow(
                'swarm inactive'
            )
        })
    })

    describe('canary ramp', () => {
        const canaryInput: RuntimeExecutionInput = {
            ...baseInput,
            deployment: {
                ...baseInput.deployment,
                deploymentStrategy: {
                    mode: 'canary',
                    canaryPauseSeconds: 0,
                    progressDeadlineSeconds: 60,
                },
            },
        }

        beforeEach(() => {
            swarmServices.inspect.mockImplementation((name: string) =>
                name.includes('-canary-')
                    ? Effect.fail(
                          new DockerNotFound({ resource: `service ${name}` })
                      )
                    : Effect.succeed(serviceSummary)
            )
            swarmServices.listTasks.mockReturnValue(
                Effect.succeed([
                    {
                        ...runningTask,
                        Status: {
                            State: 'running',
                            ContainerStatus: {
                                ContainerID: 'task-container-1',
                            },
                        },
                    },
                ])
            )
        })

        it('creates a candidate, ramps 10/25/50/100 and promotes the stable service', async () => {
            const result = await run(service.executeRuntime(canaryInput))

            const createdNames = swarmServices.create.mock.calls.map(
                (call) => (call[0] as { Name: string }).Name
            )
            expect(createdNames.some((name) => name.includes('-canary-'))).toBe(
                true
            )
            const weights = repository.mergeMetadata.mock.calls.map(
                (call) =>
                    (call[1] as { canary: { newWeight: number } }).canary
                        .newWeight
            )
            expect(weights).toEqual([10, 25, 50, 100])
            expect(swarmServices.update).toHaveBeenCalledWith(
                'deployer-service-1-default',
                expect.any(Number),
                expect.objectContaining({
                    Name: 'deployer-service-1-default',
                }),
                false,
                undefined
            )
            expect(swarmServices.remove).toHaveBeenCalledWith(
                expect.stringContaining('-canary-')
            )
            expect(repository.removeMetadataKey).toHaveBeenCalledWith(
                'deployment-1',
                'canary'
            )
            expect(result.containerName).toBe('deployer-service-1-default')
        })

        it('aborts on the operator control and leaves the stable service untouched', async () => {
            repository.findById.mockResolvedValue({
                id: 'deployment-1',
                metadata: {
                    canaryControl: {
                        action: 'abort',
                        requestedAt: new Date().toISOString(),
                    },
                },
            })

            await expect(
                run(service.executeRuntime(canaryInput))
            ).rejects.toThrow(/aborted/i)

            expect(swarmServices.update).not.toHaveBeenCalled()
            expect(swarmServices.remove).toHaveBeenCalledWith(
                expect.stringContaining('-canary-')
            )
            expect(repository.removeMetadataKey).toHaveBeenCalledWith(
                'deployment-1',
                'canary'
            )
        })

        it('rolls the candidate back when its health fails', async () => {
            containers.health.mockReturnValue(
                Effect.succeed({
                    isHealthy: false,
                    status: 'unhealthy',
                    uptime: 1,
                    restartCount: 0,
                    lastStarted: null,
                    resources: {},
                })
            )

            await expect(
                run(service.executeRuntime(canaryInput))
            ).rejects.toThrow(/reported 'unhealthy'/)

            expect(swarmServices.update).not.toHaveBeenCalled()
            expect(swarmServices.remove).toHaveBeenCalledWith(
                expect.stringContaining('-canary-')
            )
            expect(repository.removeMetadataKey).toHaveBeenCalledWith(
                'deployment-1',
                'canary'
            )
        })
    })

    describe('workload egress', () => {
        const noneInput: RuntimeExecutionInput = {
            ...baseInput,
            deployment: {
                ...baseInput.deployment,
                network: {
                    egress: {
                        mode: 'none',
                        interfaceName: 'eth0',
                        subnet: null,
                        staticDestinations: [],
                        dnsResolvers: [],
                    },
                    range: null,
                    dnsSuffix: null,
                },
            },
        }

        it('does not attach a `none` workload to the shared platform overlay', async () => {
            await run(service.executeRuntime(noneInput))

            const spec = swarmServices.create.mock.calls[0]?.[0] as {
                TaskTemplate: { Networks: { Target: string }[] }
            }
            const targets = spec.TaskTemplate.Networks.map(
                (attachment) => attachment.Target
            )
            expect(targets).toContain('deployer-project-1')
            expect(targets).not.toContain('deployer-platform-overlay')
            expect(egress.enforce).toHaveBeenCalledWith(
                expect.objectContaining({ mode: 'none' })
            )
        })

        it('fails the deployment when the agent cannot enforce the policy', async () => {
            egress.enforce.mockReturnValue(
                Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Workload egress has no node agent link; refusing to deploy with egress allowed',
                    })
                )
            )

            await expect(
                run(service.executeRuntime(noneInput))
            ).rejects.toMatchObject({
                _tag: 'RuntimeInvalid',
                reason: expect.stringContaining('node agent link'),
            })
        })

        it('labels the service and its containers with the resolved policy', async () => {
            await run(service.executeRuntime(noneInput))

            const spec = swarmServices.create.mock.calls[0]?.[0] as {
                Labels: Record<string, string>
                TaskTemplate: {
                    ContainerSpec: { Labels: Record<string, string> }
                }
            }
            expect(spec.Labels['deployer.egress.chain']).toBe(
                'DEPLOYER-EG-1234abcd'
            )
            expect(
                spec.TaskTemplate.ContainerSpec.Labels['deployer.egress.chain']
            ).toBe('DEPLOYER-EG-1234abcd')
        })
    })

    describe('fleet admission', () => {
        const readyNode = {
            nodeId: 'node-1',
            status: 'active',
            healthy: true,
            maxCpuMillicores: 2000,
            maxMemoryMb: 2048,
        }
        const enabledAllocation = {
            serverNodeId: 'node-1',
            cpuMillicores: 2000,
            memoryMb: 1024,
            maxServices: 2,
            isEnabled: true,
        }

        it('allows a deployment that fits the enabled allocation and node ceiling', async () => {
            fleetAdmissionBundle = {
                nodes: [readyNode],
                snapshot: {
                    allocations: [enabledAllocation],
                    drainStates: [],
                    reservations: [],
                },
            }

            await run(service.executeRuntime(baseInput))

            expect(swarmServices.create).toHaveBeenCalledOnce()
        })

        it('refuses a deployment above the remaining allocation capacity', async () => {
            fleetAdmissionBundle = {
                nodes: [readyNode],
                snapshot: {
                    allocations: [{ ...enabledAllocation, cpuMillicores: 500 }],
                    drainStates: [],
                    reservations: [],
                },
            }

            await expect(
                run(service.executeRuntime(baseInput))
            ).rejects.toMatchObject({
                code: 'allocation_exceeded',
                resource: 'cpu',
                nodeId: 'node-1',
            })
            expect(swarmServices.create).not.toHaveBeenCalled()
            expect(swarmServices.update).not.toHaveBeenCalled()
        })

        it('refuses a cordoned or draining node with a typed reason', async () => {
            fleetAdmissionBundle = {
                nodes: [readyNode],
                snapshot: {
                    allocations: [],
                    drainStates: [{ nodeId: 'node-1', state: 'paused' }],
                },
            }
            await expect(
                run(service.executeRuntime(baseInput))
            ).rejects.toMatchObject({ code: 'node_cordoned' })

            fleetAdmissionBundle = {
                nodes: [readyNode],
                snapshot: {
                    allocations: [],
                    drainStates: [{ nodeId: 'node-1', state: 'draining' }],
                },
            }
            await expect(
                run(service.executeRuntime(baseInput))
            ).rejects.toMatchObject({ code: 'node_draining' })
            expect(swarmServices.create).not.toHaveBeenCalled()
        })

        it('refuses a deployment above the project quota', async () => {
            fleetAdmissionBundle = {
                nodes: [readyNode],
                snapshot: {
                    allocations: [enabledAllocation],
                    drainStates: [],
                    quota: {
                        settings: { maxCpuLimit: '0.5' },
                        usage: {},
                    },
                },
            }

            await expect(
                run(service.executeRuntime(baseInput))
            ).rejects.toMatchObject({
                code: 'quota_exceeded',
                resource: 'cpu',
            })
            expect(swarmServices.create).not.toHaveBeenCalled()
        })
    })
})
