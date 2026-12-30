import * as fs from 'node:fs'
import * as path from 'node:path'

import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { ConfigNotFoundError } from '@deployer/shared/core/modules/traefik/errors/index'
import { TraefikService } from '@deployer/shared/core/modules/traefik/services/traefik.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'
import { RuntimeInvalid } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'
import { WorkloadEgress } from '../egress/workload-egress.service'
import { RegistryCredentials } from '../registry-credentials.service'
import { RunnerEnvPort } from '../runners.ports'
import { provideTo, run } from '../testing'

import { DockerRuntimeRunner } from './docker-runtime-runner.service'

import type { RuntimeExecutionInput } from '../runtime-runner.interface'

describe('DockerRuntimeRunner', () => {
    let containers: {
        stopByDeployment: ReturnType<typeof vi.fn>
        listByDeployment: ReturnType<typeof vi.fn>
        list: ReturnType<typeof vi.fn>
        remove: ReturnType<typeof vi.fn>
        create: ReturnType<typeof vi.fn>
        start: ReturnType<typeof vi.fn>
        waitForHealth: ReturnType<typeof vi.fn>
        health: ReturnType<typeof vi.fn>
    }
    let repository: {
        findById: ReturnType<typeof vi.fn>
        mergeMetadata: ReturnType<typeof vi.fn>
        removeMetadataKey: ReturnType<typeof vi.fn>
    }
    let traefikService: {
        syncServiceConfiguration: ReturnType<typeof vi.fn>
        getHealthStatus: ReturnType<typeof vi.fn>
        createServiceConfiguration: ReturnType<typeof vi.fn>
    }
    let images: { inspect: ReturnType<typeof vi.fn> }
    /** What the fake `RegistryCredentials` answers, and which images it was asked about. */
    let registryAuth: {
        username: string
        password: string
        serveraddress: string
    } | null
    let registryAuthLookups: string[]
    let service: ReturnType<
        typeof provideTo<InstanceType<typeof DockerRuntimeRunner.live>>
    >
    let runnerEnv: Record<string, string | undefined>
    let egress: {
        plan: ReturnType<typeof vi.fn>
        enforce: ReturnType<typeof vi.fn>
    }

    beforeEach(() => {
        // The workload runtime door is on by default; these specs test the door-off baseline.
        runnerEnv = { NODE_AGENT_RUNTIME_ENABLED: 'false' }
        egress = {
            plan: vi.fn(() =>
                Effect.succeed({
                    plan: { chain: 'DEPLOYER-EG-1234abcd' },
                    policy: {
                        version: 1,
                        mode: 'platform',
                        chain: 'DEPLOYER-EG-1234abcd',
                        chainKey: 'project-1:service-1',
                        serviceName: 'service-1',
                        boundaryId: 'project-1',
                        networkName: 'deployer-platform-overlay',
                        boundaryNetworkName: null,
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
                    serviceName: 'service-1',
                    nodeId: 'node-1',
                    detail: 'verified',
                    selectors: [],
                    boundarySubnet: null,
                    platformSubnet: '10.10.0.0/24',
                    checkedAt: 1,
                })
            ),
        }
        images = {
            inspect: vi.fn(() =>
                Effect.succeed({
                    Id: `sha256:${'a'.repeat(64)}`,
                    RepoDigests: [],
                })
            ),
        }
        registryAuth = null
        registryAuthLookups = []
        containers = {
            stopByDeployment: vi.fn(() => Effect.void),
            listByDeployment: vi.fn(() => Effect.succeed([])),
            list: vi.fn(() => Effect.succeed([])),
            remove: vi.fn(() => Effect.void),
            create: vi.fn(() => Effect.succeed({ id: 'container-123' })),
            start: vi.fn(() => Effect.void),
            waitForHealth: vi.fn(() => Effect.succeed(true)),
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
                Promise.resolve({
                    id: 'deployment-1',
                    metadata: null,
                })
            ),
            mergeMetadata: vi.fn(() => Promise.resolve(null)),
            removeMetadataKey: vi.fn(() => Promise.resolve(null)),
        }

        traefikService = {
            syncServiceConfiguration: vi.fn(() =>
                Effect.succeed({
                    success: true,
                    configId: 'cfg-1',
                    configName: 'service-route',
                    action: 'updated',
                    message: 'ok',
                    syncedAt: new Date().toISOString(),
                })
            ),
            getHealthStatus: vi.fn(() => Effect.succeed({ healthy: true })),
            createServiceConfiguration: vi.fn(() =>
                Effect.succeed({ id: 'cfg-generated' })
            ),
        }

        service = provideTo(new DockerRuntimeRunner.live(), (effect) =>
            effect.pipe(
                Effect.provideService(DockerEngine, {
                    containers,
                    images,
                    networks: {
                        ensureBridge: vi.fn(() => Effect.void),
                    },
                } as never),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(TraefikService, traefikService as never),
                Effect.provideService(RunnerEnvPort, {
                    get: (key: string) => runnerEnv[key],
                } as never),
                Effect.provideService(RegistryCredentials, {
                    list: () => Effect.succeed([]),
                    authForImage: (image: string) => {
                        registryAuthLookups.push(image)
                        return Effect.succeed(registryAuth)
                    },
                } as never),
                // The credential service yields these when it runs; this fake does not read them.
                Effect.provideService(RuntimeDb, {} as never),
                Effect.provideService(RuntimeDatabasePort, {} as never),
                Effect.provideService(WorkloadEgress, egress as never)
            )
        )
    })

    it('materializes volume storage binding into HostConfig.Binds and labels', async () => {
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-1',
                    serviceId: 'service-1',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                storageBinding: {
                    storageType: 'volume',
                    autoRedeployOnUpdate: false,
                    updateStrategy: 'manual_update_button',
                    mountPath: '/workspace/storage',
                    metadata: {
                        volumeName: 'deployer-storage-volume',
                        driver: 'local',
                    },
                },
            })
        )

        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                HostConfig: expect.objectContaining({
                    Binds: ['deployer-storage-volume:/workspace/storage'],
                }),
                Labels: expect.objectContaining({
                    'deployer.managed': 'true',
                    'deployer.managed_by': 'deployment_service',
                    'deployer.deployment_id': 'deployment-1',
                    'deployer.service_id': 'service-1',
                    'deployer.storage.type': 'volume',
                    'deployer.storage.update_strategy': 'manual_update_button',
                    'deployer.storage.auto_redeploy_on_update': 'false',
                }),
            })
        )
    })

    it('materializes NFS storage binding into HostConfig.Mounts', async () => {
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-2',
                    serviceId: 'service-2',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-2',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                storageBinding: {
                    storageType: 'nfs',
                    autoRedeployOnUpdate: true,
                    updateStrategy: 'auto_redeploy',
                    mountPath: '/workspace/storage',
                    metadata: {
                        server: '10.10.0.5',
                        exportPath: '/exports/apps',
                        readOnly: true,
                    },
                },
            })
        )

        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                HostConfig: expect.objectContaining({
                    Mounts: [
                        expect.objectContaining({
                            Type: 'volume',
                            Target: '/workspace/storage',
                            ReadOnly: true,
                        }),
                    ],
                }),
                Labels: expect.objectContaining({
                    'deployer.storage.type': 'nfs',
                    'deployer.storage.update_strategy': 'auto_redeploy',
                }),
            })
        )
    })

    it('normalizes local storage rootPath to absolute host bind and ensures directory exists', async () => {
        const relativeRootPath = `./storage/local-manual-${String(Date.now())}`

        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-3',
                    serviceId: 'service-3',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-3',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                storageBinding: {
                    storageType: 'local',
                    autoRedeployOnUpdate: false,
                    updateStrategy: 'manual_update_button',
                    mountPath: '/workspace/storage',
                    metadata: {
                        rootPath: relativeRootPath,
                        watchPath: relativeRootPath,
                    },
                },
            })
        )

        const expectedRootPath = path.resolve(process.cwd(), relativeRootPath)
        expect(fs.existsSync(expectedRootPath)).toBe(true)
        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                HostConfig: expect.objectContaining({
                    Binds: [`${expectedRootPath}:/workspace/storage`],
                }),
            })
        )
        fs.rmSync(expectedRootPath, { recursive: true, force: true })
    })

    it('applies the resolved limits and a restart policy to the container (DEPLOY-061)', async () => {
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-limits',
                    serviceId: 'service-limits',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                    cpuShares: 1.5,
                    memoryLimitBytes: 1024 * 1024 * 1024,
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-limits',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
            })
        )

        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                HostConfig: expect.objectContaining({
                    NanoCpus: 1_500_000_000,
                    Memory: 1024 * 1024 * 1024,
                    RestartPolicy: {
                        Name: 'unless-stopped',
                        MaximumRetryCount: 0,
                    },
                }),
            })
        )
    })

    it('returns managed runtime ownership metadata for DB persistence', async () => {
        const result = await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-managed-1',
                    serviceId: 'service-managed-1',
                    projectId: 'project-managed-1',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                    networkMode: 'bridge',
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-managed-1',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                storageBinding: null,
            })
        )

        expect(result.managedRuntime).toMatchObject({
            managedBy: 'deployment_service',
            deploymentId: 'deployment-managed-1',
            serviceId: 'service-managed-1',
            projectId: 'project-managed-1',
            imageRef: 'nginx:alpine',
            networkMode: 'deployer-platform-overlay',
        })
        expect(result.managedRuntime?.labels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_by': 'deployment_service',
            'deployer.managed_reason': 'deployment_execution',
            'deployer.deployment_id': 'deployment-managed-1',
            'deployer.service_id': 'service-managed-1',
            'deployer.project_id': 'project-managed-1',
            'deployer.network_mode': 'deployer-platform-overlay',
            'deployer.runtime_runner': 'docker',
            'deployer.image_ref': 'nginx:alpine',
        })
    })

    it('applies executor options labels and startup command to container create', async () => {
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-exec-1',
                    serviceId: 'service-exec-1',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-exec',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                executorOptions: {
                    labels: {
                        'example.runner.compose_profiles': 'prod,canary',
                    },
                    startupCommand: 'node server.js',
                    environmentVariables: {
                        NODE_ENV: 'production',
                        API_URL: 'https://api.example.test',
                    },
                },
                storageBinding: null,
            })
        )

        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                Labels: expect.objectContaining({
                    'example.runner.compose_profiles': 'prod,canary',
                }),
                Cmd: ['sh', '-lc', 'node server.js'],
                Env: expect.arrayContaining([
                    'NODE_ENV=production',
                    'API_URL=https://api.example.test',
                ]),
            })
        )
    })

    it('disables the workload runtime door only when explicitly false: no runtime volume and no runtime token/socket env', async () => {
        runnerEnv = { NODE_AGENT_RUNTIME_ENABLED: 'false' }
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-runtime-1',
                    serviceId: 'service-runtime-1',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-runtime-1',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                executorOptions: {
                    environmentVariables: {
                        NODE_ENV: 'production',
                        DEPLOYER_RUNTIME_TOKEN: 'minted-token',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                    },
                },
                storageBinding: null,
            })
        )

        const created = containers.create.mock.calls[0]?.[0] as {
            Env?: string[]
            HostConfig?: { Mounts?: { Target?: string }[] }
        }
        expect(created.Env).toContain('NODE_ENV=production')
        expect(created.Env ?? []).not.toContain(
            'DEPLOYER_RUNTIME_TOKEN=minted-token'
        )
        expect(
            (created.Env ?? []).some((entry) =>
                entry.startsWith('DEPLOYER_RUNTIME_SOCKET=')
            )
        ).toBe(false)
        expect(
            created.HostConfig?.Mounts?.some(
                (mount) => mount.Target === '/run/deployer-runtime'
            ) ?? false
        ).toBe(false)
    })

    it('mounts only the dedicated runtime volume and forwards the supplied runtime env when explicitly enabled', async () => {
        runnerEnv = {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
        }
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-runtime-1',
                    serviceId: 'service-runtime-1',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-runtime-1',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                executorOptions: {
                    environmentVariables: {
                        NODE_ENV: 'production',
                        DEPLOYER_RUNTIME_TOKEN: 'minted-token',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                    },
                },
                storageBinding: null,
            })
        )

        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                Env: expect.arrayContaining([
                    'NODE_ENV=production',
                    'DEPLOYER_RUNTIME_TOKEN=minted-token',
                    'DEPLOYER_RUNTIME_SOCKET=/run/deployer-runtime/runtime.sock',
                ]),
                HostConfig: expect.objectContaining({
                    Mounts: expect.arrayContaining([
                        expect.objectContaining({
                            Type: 'volume',
                            Source: 'deployer-node-runtime',
                            Target: '/run/deployer-runtime',
                        }),
                    ]),
                }),
            })
        )
    })

    it('delivers the trusted token-directory mount beside the runtime volume and drops untrusted runtime mounts', async () => {
        runnerEnv = {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-runtime',
            DEPLOYER_RUNTIME_TOKEN_DIR: '/var/lib/deployer/runtime-tokens',
        }
        const tokenSource =
            '/var/lib/deployer/runtime-tokens/deployment-runtime-1/service-runtime-1'
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-runtime-1',
                    serviceId: 'service-runtime-1',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                    mounts: [
                        {
                            type: 'bind',
                            source: tokenSource,
                            target: '/run/deployer-runtime-token',
                            readOnly: true,
                        },
                        {
                            type: 'bind',
                            source: '/srv/user',
                            target: '/run/deployer-runtime',
                            readOnly: true,
                        },
                        {
                            type: 'bind',
                            source: '/srv/evil',
                            target: '/run/deployer-runtime-token',
                            readOnly: true,
                        },
                        {
                            type: 'volume',
                            source: 'data',
                            target: '/data',
                        },
                    ],
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-runtime-1',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                executorOptions: {
                    environmentVariables: {
                        DEPLOYER_RUNTIME_TOKEN: 'minted-token',
                        DEPLOYER_RUNTIME_TOKEN_FILE:
                            '/run/deployer-runtime-token/token',
                        DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS:
                            '/run/deployer-runtime-token/token.previous',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                    },
                },
                storageBinding: null,
            })
        )
        const created = containers.create.mock.calls[0]?.[0] as {
            Env?: string[]
            HostConfig?: {
                Mounts?: {
                    Type?: string
                    Source?: string
                    Target?: string
                    ReadOnly?: boolean
                }[]
            }
        }
        expect(created.Env).toEqual(
            expect.arrayContaining([
                'DEPLOYER_RUNTIME_TOKEN_FILE=/run/deployer-runtime-token/token',
                'DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS=/run/deployer-runtime-token/token.previous',
            ])
        )
        const mounts = created.HostConfig?.Mounts ?? []
        expect(mounts).toEqual(
            expect.arrayContaining([
                {
                    Type: 'volume',
                    Source: 'deployer-node-runtime',
                    Target: '/run/deployer-runtime',
                },
                {
                    Type: 'bind',
                    Source: tokenSource,
                    Target: '/run/deployer-runtime-token',
                    ReadOnly: true,
                },
                {
                    Type: 'volume',
                    Source: 'data',
                    Target: '/data',
                    ReadOnly: false,
                },
            ])
        )
        expect(mounts.some((mount) => mount.Source === '/srv/user')).toBe(false)
        expect(mounts.some((mount) => mount.Source === '/srv/evil')).toBe(false)
    })

    it('drops the trusted token mount and token env while the runtime door is disabled', async () => {
        runnerEnv = { NODE_AGENT_RUNTIME_ENABLED: 'false' }
        const tokenSource =
            '/var/lib/deployer/runtime-tokens/deployment-runtime-1/service-runtime-1'
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-runtime-1',
                    serviceId: 'service-runtime-1',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                    mounts: [
                        {
                            type: 'bind',
                            source: tokenSource,
                            target: '/run/deployer-runtime-token',
                            readOnly: true,
                        },
                    ],
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-runtime-1',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: { maxRetries: 3, retryIntervalMs: 200 },
                executorOptions: {
                    environmentVariables: {
                        DEPLOYER_RUNTIME_TOKEN_FILE:
                            '/run/deployer-runtime-token/token',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                    },
                },
            })
        )
        const created = containers.create.mock.calls[0]?.[0] as {
            Env?: string[]
            HostConfig?: { Mounts?: { Target?: string }[] }
        }
        expect(
            (created.Env ?? []).some((entry) =>
                entry.startsWith('DEPLOYER_RUNTIME_TOKEN_FILE=')
            )
        ).toBe(false)
        expect(
            (created.HostConfig?.Mounts ?? []).some(
                (mount) => mount.Target === '/run/deployer-runtime-token'
            )
        ).toBe(false)
    })

    it('refuses token-file env delivery when the trusted token mount is missing and the door is enabled', async () => {
        runnerEnv = {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
        }
        await expect(
            run(
                service.executeRuntime({
                    deployment: {
                        deploymentId: 'deployment-runtime-1',
                        serviceId: 'service-runtime-1',
                        deploymentContainerName: null,
                        deploymentContainerImage: null,
                        healthCheckUrl: null,
                    },
                    artifact: {
                        containerImage: 'nginx:alpine',
                        containerName: 'runtime-container-runtime-1',
                        artifactDigest: null,
                        artifactSizeBytes: null,
                        buildLogsUrl: null,
                    },
                    healthGateConfig: { maxRetries: 3, retryIntervalMs: 200 },
                    executorOptions: {
                        environmentVariables: {
                            DEPLOYER_RUNTIME_TOKEN_FILE:
                                '/run/deployer-runtime-token/token',
                        },
                    },
                })
            )
        ).rejects.toMatchObject({ code: 'FAILED_PRECONDITION' })
        expect(containers.create).not.toHaveBeenCalled()
    })

    it.each([
        {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-node-admin/admin.sock',
        },
        {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-agent-admin',
        },
        {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_SOCKET_UID: 'root',
        },
    ])(
        'refuses invalid enabled runtime provisioning with RuntimeInvalid',
        async (env) => {
            runnerEnv = env
            await expect(
                run(
                    service.executeRuntime({
                        deployment: {
                            deploymentId: 'deployment-runtime-bad',
                            serviceId: 'service-runtime-bad',
                            deploymentContainerName: null,
                            deploymentContainerImage: null,
                            healthCheckUrl: null,
                        },
                        artifact: {
                            containerImage: 'nginx:alpine',
                            containerName: 'runtime-container-runtime-bad',
                            artifactDigest: null,
                            artifactSizeBytes: null,
                            buildLogsUrl: null,
                        },
                        healthGateConfig: {
                            maxRetries: 3,
                            retryIntervalMs: 200,
                        },
                    })
                )
            ).rejects.toBeInstanceOf(RuntimeInvalid)
            expect(containers.create).not.toHaveBeenCalled()
        }
    )

    it('refuses a supplied runtime socket that contradicts the enabled dedicated socket', async () => {
        runnerEnv = {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
        }
        await expect(
            run(
                service.executeRuntime({
                    deployment: {
                        deploymentId: 'deployment-runtime-2',
                        serviceId: 'service-runtime-2',
                        deploymentContainerName: null,
                        deploymentContainerImage: null,
                        healthCheckUrl: null,
                    },
                    artifact: {
                        containerImage: 'nginx:alpine',
                        containerName: 'runtime-container-runtime-2',
                        artifactDigest: null,
                        artifactSizeBytes: null,
                        buildLogsUrl: null,
                    },
                    healthGateConfig: {
                        maxRetries: 3,
                        retryIntervalMs: 200,
                    },
                    executorOptions: {
                        environmentVariables: {
                            DEPLOYER_RUNTIME_SOCKET:
                                '/run/deployer-node/agent.sock',
                        },
                    },
                })
            )
        ).rejects.toBeInstanceOf(RuntimeInvalid)
        expect(containers.create).not.toHaveBeenCalled()
    })

    it('rejects a user mount on the docker socket before creating the container', async () => {
        await expect(
            run(
                service.executeRuntime({
                    deployment: {
                        deploymentId: 'deployment-mount-1',
                        serviceId: 'service-mount-1',
                        deploymentContainerName: null,
                        deploymentContainerImage: null,
                        healthCheckUrl: null,
                        mounts: [
                            {
                                type: 'bind',
                                source: '/var/run/docker.sock',
                                target: '/sock',
                            },
                        ],
                    },
                    artifact: {
                        containerImage: 'nginx:alpine',
                        containerName: 'runtime-container-mount-1',
                        artifactDigest: null,
                        artifactSizeBytes: null,
                        buildLogsUrl: null,
                    },
                    healthGateConfig: {
                        maxRetries: 3,
                        retryIntervalMs: 200,
                    },
                    storageBinding: null,
                })
            )
        ).rejects.toThrow(/docker\.sock/)

        expect(containers.create).not.toHaveBeenCalled()
    })

    it('passes a legitimate user bind through to HostConfig.Mounts', async () => {
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-mount-2',
                    serviceId: 'service-mount-2',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                    mounts: [
                        {
                            type: 'bind',
                            source: '/srv/data',
                            target: '/data',
                        },
                    ],
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-mount-2',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                storageBinding: null,
            })
        )

        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                HostConfig: expect.objectContaining({
                    Mounts: expect.arrayContaining([
                        {
                            Type: 'bind',
                            Source: '/srv/data',
                            Target: '/data',
                            ReadOnly: false,
                        },
                    ]),
                }),
            })
        )
    })

    it('drops invalid executor labels and trims startup command', async () => {
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-exec-2',
                    serviceId: 'service-exec-2',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-exec-2',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                executorOptions: {
                    labels: {
                        'example.runner.valid': 'value',
                        'bad key': 'value',
                        'example.runner.too_long': 'x'.repeat(513),
                    },
                    startupCommand: '   node server.js --port 3000   ',
                    environmentVariables: {
                        NODE_ENV: 'production',
                        'BAD KEY': 'ignored',
                    },
                },
                storageBinding: null,
            })
        )

        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                Labels: expect.objectContaining({
                    'example.runner.valid': 'value',
                }),
                Cmd: ['sh', '-lc', 'node server.js --port 3000'],
                Env: ['NODE_ENV=production'],
            })
        )

        expect(containers.create).not.toHaveBeenCalledWith(
            expect.objectContaining({
                Labels: expect.objectContaining({
                    'bad key': 'value',
                }),
            })
        )
    })

    it('refuses executor labels in a platform-reserved namespace', async () => {
        await expect(
            run(
                service.executeRuntime({
                    deployment: {
                        deploymentId: 'deployment-exec-3',
                        serviceId: 'service-exec-3',
                        deploymentContainerName: null,
                        deploymentContainerImage: null,
                        healthCheckUrl: null,
                    },
                    artifact: {
                        containerImage: 'nginx:alpine',
                        containerName: null,
                        artifactDigest: null,
                        artifactSizeBytes: null,
                        buildLogsUrl: null,
                    },
                    healthGateConfig: { maxRetries: 3, retryIntervalMs: 200 },
                    executorOptions: {
                        labels: {
                            'deployer.service_id': 'spoofed-service',
                            'traefik.enable': 'true',
                        },
                    },
                    storageBinding: null,
                })
            )
        ).rejects.toMatchObject({ _tag: 'RuntimeInvalid' })

        expect(containers.create).not.toHaveBeenCalled()
    })

    it('retries Traefik sync on transient failure and succeeds', async () => {
        traefikService.syncServiceConfiguration
            .mockReturnValueOnce(
                Effect.succeed({
                    success: false,
                    configId: 'cfg-failed',
                    configName: 'service-route',
                    action: 'updated',
                    message: 'temporary traefik issue',
                    syncedAt: new Date().toISOString(),
                })
            )
            .mockReturnValueOnce(
                Effect.succeed({
                    success: true,
                    configId: 'cfg-2',
                    configName: 'service-route',
                    action: 'updated',
                    message: 'ok',
                    syncedAt: new Date().toISOString(),
                })
            )

        const result = await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-route-retry-1',
                    serviceId: 'service-route-retry-1',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-route-retry-1',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                storageBinding: null,
            })
        )

        expect(traefikService.syncServiceConfiguration).toHaveBeenCalledTimes(2)
        expect(result.routeVerification).toMatchObject({
            applied: true,
            attempts: 2,
        })
    })

    it('auto-creates Traefik service configuration when missing then retries sync', async () => {
        traefikService.syncServiceConfiguration
            .mockReturnValueOnce(
                Effect.fail(
                    new ConfigNotFoundError({
                        configId: 'service-bootstrap-1',
                        configType: 'service',
                    })
                )
            )
            .mockReturnValueOnce(
                Effect.succeed({
                    success: true,
                    configId: 'cfg-bootstrap-1',
                    configName: 'service-bootstrap-1',
                    action: 'created',
                    message: 'auto-bootstrap',
                    syncedAt: new Date().toISOString(),
                })
            )

        const result = await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-bootstrap-1',
                    serviceId: 'service-bootstrap-1',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'nginx:alpine',
                    containerName: 'runtime-container-bootstrap-1',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: {
                    maxRetries: 3,
                    retryIntervalMs: 200,
                },
                convergenceConfig: {
                    traefikSyncMaxAttempts: 2,
                    retryBaseDelayMs: 1,
                },
                storageBinding: null,
            })
        )

        expect(traefikService.createServiceConfiguration).toHaveBeenCalledWith(
            'service-bootstrap-1',
            expect.objectContaining({
                domain: 'localhost',
                port: 80,
                pathPrefix: '/',
            })
        )
        expect(traefikService.syncServiceConfiguration).toHaveBeenCalledTimes(2)
        expect(result.routeVerification).toMatchObject({
            applied: true,
            attempts: 2,
        })
    })

    it('respects typed convergence max attempts for Traefik sync failure', async () => {
        traefikService.syncServiceConfiguration.mockReturnValue(
            Effect.succeed({
                success: false,
                configId: 'cfg-failed',
                configName: 'service-route',
                action: 'updated',
                message: 'still unavailable',
                syncedAt: new Date().toISOString(),
            })
        )

        await expect(
            run(
                service.executeRuntime({
                    deployment: {
                        deploymentId: 'deployment-route-retry-fail-1',
                        serviceId: 'service-route-retry-fail-1',
                        deploymentContainerName: null,
                        deploymentContainerImage: null,
                        healthCheckUrl: null,
                    },
                    artifact: {
                        containerImage: 'nginx:alpine',
                        containerName: 'runtime-container-route-retry-fail-1',
                        artifactDigest: null,
                        artifactSizeBytes: null,
                        buildLogsUrl: null,
                    },
                    healthGateConfig: {
                        maxRetries: 3,
                        retryIntervalMs: 200,
                    },
                    convergenceConfig: {
                        traefikSyncMaxAttempts: 2,
                        retryBaseDelayMs: 1,
                    },
                    storageBinding: null,
                })
            )
        ).rejects.toThrow(
            'Traefik route apply/verification failed after 2 attempts'
        )

        expect(traefikService.syncServiceConfiguration).toHaveBeenCalledTimes(2)
    })

    it('fails loudly instead of running nginx when the build produced no image', async () => {
        // Regression (DEPLOY-001): `?? "nginx:alpine"` made a builder-less deploy
        // start a stock nginx and report success.
        await expect(
            run(
                service.executeRuntime({
                    deployment: {
                        deploymentId: 'deployment-no-image',
                        serviceId: 'service-no-image',
                        deploymentContainerName: null,
                        deploymentContainerImage: null,
                        healthCheckUrl: null,
                    },
                    artifact: {
                        containerImage: null,
                        containerName: null,
                        artifactDigest: null,
                        artifactSizeBytes: null,
                        buildLogsUrl: null,
                    },
                    healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
                    storageBinding: null,
                })
            )
        ).rejects.toThrow(/No container image was produced/)

        expect(containers.create).not.toHaveBeenCalled()
        expect(traefikService.syncServiceConfiguration).not.toHaveBeenCalled()
    })

    it('treats the stored `bridge` default as the platform network, not the node bridge', async () => {
        // `bridge` is what every service is created with; attaching to it put the
        // container on a network the ingress cannot join, so its route only 502ed.
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-bridge-network',
                    serviceId: 'service-bridge-network',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                    networkMode: 'bridge',
                },
                artifact: {
                    containerImage: 'deployer/app:latest',
                    containerName: null,
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
                storageBinding: null,
            })
        )

        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                HostConfig: expect.objectContaining({
                    NetworkMode: 'deployer-platform-overlay',
                }),
            })
        )
    })

    it('removes the previous deployment that still owns the service container name', async () => {
        // Regression: the name is `<service>-<runner>`, so the second deploy of a
        // service hit a 409 "name is already in use". The old container is ours
        // (`deployer.managed`) and a redeploy replaces it; foreign ones are left alone.
        containers.list.mockReturnValue(
            Effect.succeed([
                {
                    Id: 'previous-deployment',
                    Names: ['/service-replace-dockerfile-runtime'],
                    Labels: { 'deployer.managed': 'true' },
                },
            ])
        )

        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-replace',
                    serviceId: 'service-replace',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'deployer/app:latest',
                    containerName: 'service-replace-dockerfile-runtime',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
                storageBinding: null,
            })
        )

        expect(containers.remove).toHaveBeenCalledWith('previous-deployment')
    })

    it('attaches to the platform overlay by default when no network is configured', async () => {
        // Regression (DEPLOY-056): an unset network fell back to Docker's node-local
        // bridge, which Traefik cannot resolve — the route existed and every request 502ed.
        await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-default-network',
                    serviceId: 'service-default-network',
                    environment: 'production',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'deployer/app:latest',
                    containerName: null,
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
                storageBinding: null,
            })
        )

        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                HostConfig: expect.objectContaining({
                    NetworkMode: 'deployer-platform-overlay',
                }),
                Labels: expect.objectContaining({
                    'deployer.environment': 'production',
                }),
            })
        )
    })

    it('removes the previous containers of the service once the new one is healthy', async () => {
        // Regression (DEPLOY-057): only containers of the SAME deploymentId were
        // stopped, so every previous version kept running (CPU and port leak).
        containers.list.mockReturnValue(
            Effect.succeed([
                {
                    Id: 'previous-container',
                    Names: ['/old'],
                    State: 'running',
                    Labels: { 'deployer.managed': 'true' },
                },
            ])
        )

        const result = await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-cleanup',
                    serviceId: 'service-cleanup',
                    environment: 'production',
                    deploymentContainerName: null,
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'deployer/app:latest',
                    containerName: null,
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
                storageBinding: null,
            })
        )

        expect(result.containerId).toBe('container-123')
        expect(containers.list).toHaveBeenCalledWith({
            all: true,
            filters: {
                label: [
                    'deployer.managed=true',
                    'deployer.service_id=service-cleanup',
                    'deployer.environment=production',
                ],
            },
        })
        expect(containers.remove).toHaveBeenCalledWith('previous-container')
        expect(containers.remove).not.toHaveBeenCalledWith('container-123')
    })

    it('reuses a running container with the same name and image instead of recreating it (DEPLOY-071 restore)', async () => {
        containers.list.mockImplementation(
            (options: { filters?: { name?: string[] } } | undefined) =>
                options?.filters?.name
                    ? Effect.succeed([
                          {
                              Id: 'running-v1',
                              Names: ['/runtime-container'],
                              Image: 'ghcr.io/acme/app:v1',
                          },
                      ])
                    : Effect.succeed([])
        )

        const result = await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-restore',
                    serviceId: 'service-1',
                    environment: 'production',
                    deploymentContainerName: 'runtime-container',
                    deploymentContainerImage: 'ghcr.io/acme/app:v1',
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'ghcr.io/acme/app:v1',
                    containerName: 'runtime-container',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
                storageBinding: null,
            })
        )

        // The live container is verified, never stopped or recreated: the rollback exists to keep it serving.
        expect(containers.create).not.toHaveBeenCalled()
        expect(containers.stopByDeployment).not.toHaveBeenCalled()
        expect(containers.waitForHealth).toHaveBeenCalledWith(
            'running-v1',
            expect.anything()
        )
        expect(result.containerId).toBe('running-v1')
    })

    it('authenticates the pull of a prebuilt private image and records its pulled digest (DEPLOY-037, DEPLOY-005)', async () => {
        const digest = `sha256:${'b'.repeat(64)}`
        registryAuth = {
            username: 'robot',
            password: 'secret',
            serveraddress: 'ghcr.io',
        }
        images.inspect.mockReturnValue(
            Effect.succeed({
                Id: `sha256:${'a'.repeat(64)}`,
                RepoDigests: [`ghcr.io/acme/app@${digest}`],
            })
        )

        const result = await run(
            service.executeRuntime({
                deployment: {
                    deploymentId: 'deployment-prebuilt',
                    serviceId: 'service-prebuilt',
                    deploymentContainerName: 'prebuilt',
                    deploymentContainerImage: null,
                    healthCheckUrl: null,
                },
                artifact: {
                    containerImage: 'ghcr.io/acme/app:1.2.3',
                    containerName: 'prebuilt',
                    artifactDigest: null,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
                storageBinding: null,
            })
        )

        // The credential the encrypted store resolved for THIS image's host is the one the engine pulls with.
        expect(registryAuthLookups).toContain('ghcr.io/acme/app:1.2.3')
        expect(containers.create).toHaveBeenCalledWith(
            expect.objectContaining({
                Image: 'ghcr.io/acme/app:1.2.3',
                registryAuth: {
                    username: 'robot',
                    password: 'secret',
                    serveraddress: 'ghcr.io',
                },
            })
        )
        // A tag has no digest until the pull: the engine's repo digest is what the row records.
        expect(result.imageDigest).toBe(digest)
    })

    describe('canary ramp', () => {
        const canaryInput = {
            deployment: {
                deploymentId: 'deployment-1',
                serviceId: 'service-1',
                deploymentContainerName: 'new-app',
                deploymentContainerImage: null,
                healthCheckUrl: null,
                deploymentStrategy: {
                    mode: 'canary' as const,
                    canaryPauseSeconds: 0,
                    progressDeadlineSeconds: 60,
                },
            },
            artifact: {
                containerImage: 'nginx:alpine',
                containerName: 'new-app',
                artifactDigest: null,
                artifactSizeBytes: null,
                buildLogsUrl: null,
            },
            healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
        }

        beforeEach(() => {
            containers.list.mockImplementation(
                (options?: { filters?: { name?: string[] } }) => {
                    if (options?.filters?.name?.[0] === 'new-app') {
                        return Effect.succeed([])
                    }
                    return Effect.succeed([
                        {
                            Id: 'old-1',
                            Names: ['/old-app'],
                            Labels: { 'deployer.managed': 'true' },
                        },
                    ])
                }
            )
        })

        it('ramps through 10/25/50/100 and retires the old container after 100', async () => {
            await run(service.executeRuntime(canaryInput))

            const weights = repository.mergeMetadata.mock.calls.map(
                (call) =>
                    (call[1] as { canary: { newWeight: number } }).canary
                        .newWeight
            )
            expect(weights).toEqual([10, 25, 50, 100])
            expect(repository.removeMetadataKey).toHaveBeenCalledWith(
                'deployment-1',
                'canary'
            )
            expect(containers.remove).toHaveBeenCalledWith('old-1')
        })

        it('aborts on the operator control and leaves the old container serving', async () => {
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

            expect(containers.remove).toHaveBeenCalledWith('container-123')
            expect(containers.remove).not.toHaveBeenCalledWith('old-1')
            expect(repository.removeMetadataKey).toHaveBeenCalledWith(
                'deployment-1',
                'canary'
            )
        })

        it('rolls back automatically when the new container fails health', async () => {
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

            expect(containers.remove).toHaveBeenCalledWith('container-123')
            expect(containers.remove).not.toHaveBeenCalledWith('old-1')
            expect(repository.removeMetadataKey).toHaveBeenCalledWith(
                'deployment-1',
                'canary'
            )
        })
    })

    describe('workload egress', () => {
        const egressDeployment = (
            mode: 'platform' | 'static' | 'none'
        ): RuntimeExecutionInput => ({
            deployment: {
                deploymentId: 'deployment-1',
                serviceId: 'service-1',
                projectId: 'project-1',
                deploymentContainerName: null,
                deploymentContainerImage: null,
                healthCheckUrl: null,
                network: {
                    egress: {
                        mode,
                        interfaceName: 'eth0',
                        subnet: '10.20.0.0/16',
                        staticDestinations: ['203.0.113.0/24'],
                        dnsResolvers: ['10.20.0.53'],
                    },
                    range: '10.20.0.0/16',
                    dnsSuffix: null,
                },
            },
            artifact: {
                containerImage: 'nginx:alpine',
                containerName: 'service-1',
                artifactDigest: null,
                artifactSizeBytes: null,
                buildLogsUrl: null,
            },
            healthGateConfig: { maxRetries: 1, retryIntervalMs: 10 },
        })

        it('does not attach a `none` container to the platform network', async () => {
            await run(service.executeRuntime(egressDeployment('none')))

            const spec = containers.create.mock.calls[0]?.[0] as {
                HostConfig: { NetworkMode: string }
                NetworkingConfig?: unknown
            }
            expect(spec.HostConfig.NetworkMode).toContain(
                'deployer-egress-none'
            )
            expect(spec.NetworkingConfig).toBeUndefined()
            expect(egress.enforce).toHaveBeenCalledWith(
                expect.objectContaining({ mode: 'none' })
            )
        })

        it('fails a static deployment when the agent link is missing', async () => {
            egress.enforce.mockReturnValue(
                Effect.fail(
                    new RuntimeInvalid({
                        reason: 'Workload egress static cannot be enforced: this runtime has no node agent link',
                    })
                )
            )

            await expect(
                run(service.executeRuntime(egressDeployment('static')))
            ).rejects.toMatchObject({
                _tag: 'RuntimeInvalid',
                reason: expect.stringContaining('node agent link'),
            })
        })
    })

    describe('workload hardening (G05 F4)', () => {
        const deploymentInput = {
            deployment: {
                deploymentId: 'deployment-hardening',
                serviceId: 'service-hardening',
                deploymentContainerName: null,
                deploymentContainerImage: null,
                healthCheckUrl: null,
            },
            artifact: {
                containerImage: 'nginx:alpine',
                containerName: 'hardening-container',
                artifactDigest: null,
                artifactSizeBytes: null,
                buildLogsUrl: null,
            },
            healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
        } satisfies RuntimeExecutionInput

        it('creates containers with non-root hardening, dropped caps, read-only rootfs, tmpfs and bounded logs', async () => {
            await run(service.executeRuntime(deploymentInput))
            const spec = containers.create.mock.calls[0]?.[0] as {
                HostConfig: Record<string, unknown>
            }
            expect(spec.HostConfig).toMatchObject({
                User: '1001:1001',
                CapDrop: ['ALL'],
                SecurityOpt: ['no-new-privileges:true'],
                ReadonlyRootfs: true,
                Tmpfs: { '/tmp': expect.stringContaining('size=64m') },
                PidsLimit: 256,
                Memory: 512 * 1024 * 1024,
                MemorySwap: 512 * 1024 * 1024,
                NanoCpus: 1_000_000_000,
                LogConfig: {
                    Type: 'json-file',
                    Config: { 'max-size': '10m', 'max-file': '5' },
                },
                StorageOpt: { size: '10g' },
            })
        })

        it('aligns group_add and workload user with the enabled runtime socket ownership', async () => {
            runnerEnv = {
                NODE_AGENT_RUNTIME_ENABLED: 'true',
                NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
                NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-runtime',
                NODE_AGENT_SOCKET_UID: '1000',
                NODE_AGENT_SOCKET_GID: '2000',
            }
            await run(service.executeRuntime(deploymentInput))
            const spec = containers.create.mock.calls[0]?.[0] as {
                HostConfig: Record<string, unknown>
            }
            expect(spec.HostConfig).toMatchObject({
                User: '1000:2000',
                GroupAdd: ['2000'],
            })
            expect(spec.HostConfig.Mounts).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        Type: 'volume',
                        Source: 'deployer-node-runtime',
                        Target: '/run/deployer-runtime',
                    }),
                ])
            )
        })
    })
})
