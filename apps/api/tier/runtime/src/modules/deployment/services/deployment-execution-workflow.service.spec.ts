import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { makeDeploymentExecutionWorkflow } from './deployment-execution-workflow.service'

describe('DeploymentExecutionWorkflow', () => {
    let deploymentRepository: {
        findById: ReturnType<typeof vi.fn>
        getServiceProjectId: ReturnType<typeof vi.fn>
        persistBuildArtifacts: ReturnType<typeof vi.fn>
        insertLog: ReturnType<typeof vi.fn>
        updateStatus: ReturnType<typeof vi.fn>
        updatePhase: ReturnType<typeof vi.fn>
        updateRollbackStatus: ReturnType<typeof vi.fn>
        updateMetadata: ReturnType<typeof vi.fn>
    }
    let runtimeRunnerRegistryService: {
        execute: ReturnType<typeof vi.fn>
    }
    let deploymentEventService: {
        emit: ReturnType<typeof vi.fn>
    }
    let domainRoutingService: {
        resolveServiceUrls: ReturnType<typeof vi.fn>
        resolvePrimaryUrl: ReturnType<typeof vi.fn>
        syncServiceRoutes: ReturnType<typeof vi.fn>
        buildVariableMap: ReturnType<typeof vi.fn>
    }

    let service: {
        persistBuildExecutionResult: (
            ...args: Parameters<
                ReturnType<
                    typeof makeDeploymentExecutionWorkflow
                >['persistBuildExecutionResult']
            >
        ) => Promise<void>
        persistDeploymentExecutionFailure: (
            ...args: Parameters<
                ReturnType<
                    typeof makeDeploymentExecutionWorkflow
                >['persistDeploymentExecutionFailure']
            >
        ) => Promise<void>
        probeDeployedDomain: (
            ...args: Parameters<
                ReturnType<
                    typeof makeDeploymentExecutionWorkflow
                >['probeDeployedDomain']
            >
        ) => Promise<void>
        executeRollbackDeployment: (
            ...args: Parameters<
                ReturnType<
                    typeof makeDeploymentExecutionWorkflow
                >['executeRollbackDeployment']
            >
        ) => Promise<{ containerImage: string }>
        deployFromManifest: (
            ...args: Parameters<
                ReturnType<
                    typeof makeDeploymentExecutionWorkflow
                >['deployFromManifest']
            >
        ) => Promise<{ replayed: boolean; containerImage: string | null }>
    }
    let egress: { external: ReturnType<typeof vi.fn> }

    beforeEach(() => {
        egress = { external: vi.fn() }
        deploymentRepository = {
            findById: vi.fn().mockResolvedValue({
                id: 'deployment-1',
                serviceId: 'service-1',
                metadata: {},
                buildStartedAt: null,
                deployStartedAt: null,
                containerName: null,
                containerImage: null,
                healthCheckUrl: null,
            }),
            getServiceProjectId: vi.fn().mockResolvedValue('project-1'),
            persistBuildArtifacts: vi.fn().mockResolvedValue(undefined),
            insertLog: vi.fn().mockResolvedValue(undefined),
            updateStatus: vi.fn().mockResolvedValue(undefined),
            updatePhase: vi.fn().mockResolvedValue(undefined),
            updateRollbackStatus: vi.fn().mockResolvedValue(undefined),
            updateMetadata: vi.fn().mockResolvedValue(undefined),
        }

        runtimeRunnerRegistryService = {
            execute: vi.fn().mockResolvedValue({
                containerId: 'container-1',
                containerName: 'runtime-container',
                containerImage: 'nginx:alpine',
                routeVerification: {
                    applied: true,
                    syncResult: {
                        configId: 'cfg-1',
                        configName: 'svc-route',
                        action: 'updated',
                        message: 'ok',
                        syncedAt: new Date().toISOString(),
                    },
                    healthSummary: {},
                    attempts: 1,
                    verifiedAt: new Date().toISOString(),
                },
                healthGate: {
                    passed: true,
                    containerId: 'container-1',
                    healthCheckUrl: null,
                    maxRetries: 10,
                    retryIntervalMs: 2000,
                    verifiedAt: new Date().toISOString(),
                },
                managedRuntime: {
                    managedBy: 'deployment_service',
                    managedReason: 'deployment_execution',
                    deploymentId: 'deployment-1',
                    serviceId: 'service-1',
                    projectId: 'project-1',
                    imageRef: 'nginx:alpine',
                    networkMode: 'bridge',
                    labels: {
                        'deployer.managed': 'true',
                        'deployer.deployment_id': 'deployment-1',
                        'deployer.service_id': 'service-1',
                        'deployer.project_id': 'project-1',
                    },
                },
            }),
        }

        deploymentEventService = {
            emit: vi.fn(),
        }

        domainRoutingService = {
            resolveServiceUrls: vi.fn(() => Effect.succeed([])),
            resolvePrimaryUrl: vi.fn(() => Effect.succeed(null)),
            syncServiceRoutes: vi.fn(() =>
                Effect.succeed({
                    success: false,
                    reason: 'no_domain_mappings',
                    urls: [],
                    primaryUrl: null,
                })
            ),
            buildVariableMap: vi.fn(() => Effect.succeed({})),
        }

        const workflow = makeDeploymentExecutionWorkflow({
            deploymentRepository: deploymentRepository as never,
            runtimeRunnerRegistry: {
                execute: (kind, input) =>
                    Effect.tryPromise({
                        try: () =>
                            (
                                runtimeRunnerRegistryService.execute as (
                                    ...a: unknown[]
                                ) => Promise<never>
                            )(kind, input),
                        catch: (cause) => cause,
                    }),
            },
            host: {
                run: (effect) =>
                    Effect.runPromise(effect as Effect.Effect<never>),
                runUnwrapped: (effect) =>
                    Effect.runPromise(effect as Effect.Effect<never>),
            },
            deploymentEventService: deploymentEventService as never,
            domainRoutingService: domainRoutingService as never,
            egress: egress as never,
        })
        service = {
            persistBuildExecutionResult: (...args) =>
                Effect.runPromise(
                    workflow.persistBuildExecutionResult(...args)
                ),
            persistDeploymentExecutionFailure: (...args) =>
                Effect.runPromise(
                    workflow.persistDeploymentExecutionFailure(...args)
                ),
            probeDeployedDomain: (...args) =>
                Effect.runPromise(workflow.probeDeployedDomain(...args)),
            executeRollbackDeployment: (...args) =>
                Effect.runPromise(workflow.executeRollbackDeployment(...args)),
            deployFromManifest: (...args) =>
                Effect.runPromise(workflow.deployFromManifest(...args)),
        }
    })

    it('passes validated storageBinding from queue result to runtime runner', async () => {
        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
            containerName: 'runtime-container',
            storageBinding: {
                storageType: 'volume',
                autoRedeployOnUpdate: false,
                updateStrategy: 'manual_update_button',
                mountPath: '/workspace/storage',
                metadata: {
                    volumeName: 'deployer-vol',
                    driver: 'local',
                },
            },
        })

        expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
            'docker',
            expect.objectContaining({
                deployment: expect.objectContaining({
                    projectId: 'project-1',
                }),
                storageBinding: expect.objectContaining({
                    storageType: 'volume',
                    mountPath: '/workspace/storage',
                    updateStrategy: 'manual_update_button',
                }),
            })
        )

        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                step: 'storage_materialization',
                metadata: expect.objectContaining({
                    storageType: 'volume',
                    updateStrategy: 'manual_update_button',
                }),
            })
        )

        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                stage: 'build',
                step: 'build_completed',
            })
        )

        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                stage: 'runner',
                step: 'runtime_execute',
            })
        )

        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                stage: 'runner',
                step: 'runtime_completed',
            })
        )

        expect(deploymentRepository.persistBuildArtifacts).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                metadata: expect.objectContaining({
                    managedRuntimeResources: expect.objectContaining({
                        ownership: expect.objectContaining({
                            managedBy: 'deployment_service',
                            deploymentId: 'deployment-1',
                            serviceId: 'service-1',
                            projectId: 'project-1',
                        }),
                        image: expect.objectContaining({
                            reference: 'nginx:alpine',
                        }),
                        network: expect.objectContaining({
                            mode: 'bridge',
                        }),
                    }),
                }),
            })
        )
    })

    it('prioritizes runtimeRunnerOptions when building runtime execution input', async () => {
        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker_compose',
            containerImage: 'ghcr.io/acme/web:latest',
            runtimeRunnerOptions: {
                runner: 'docker_compose',
                containerName: 'svc-web-runtime',
                networkMode: 'host',
                cpuShares: 3,
                memoryLimitBytes: 768 * 1024 * 1024,
                healthCheckUrl: 'http://svc-web/internal-health',
                healthCheckMaxRetries: 7,
                healthCheckRetryIntervalMs: 450,
                traefikSyncMaxAttempts: 4,
                convergenceRetryBaseDelayMs: 125,
                dockerCompose: {
                    networkMode: 'host',
                    profiles: ['prod', 'canary'],
                },
            },
            // Should be ignored in favor of runtimeRunnerOptions values
            networkMode: 'bridge',
            cpuShares: 1,
            memoryLimitBytes: 256 * 1024 * 1024,
            healthCheckMaxRetries: 2,
            healthCheckRetryIntervalMs: 100,
            traefikSyncMaxAttempts: 1,
            convergenceRetryBaseDelayMs: 1,
        })

        expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
            'docker_compose',
            expect.objectContaining({
                deployment: expect.objectContaining({
                    deploymentContainerName: 'svc-web-runtime',
                    networkMode: 'host',
                    cpuShares: 3,
                    memoryLimitBytes: 768 * 1024 * 1024,
                    healthCheckUrl: 'http://svc-web/internal-health',
                }),
                healthGateConfig: {
                    maxRetries: 7,
                    retryIntervalMs: 450,
                },
                convergenceConfig: {
                    traefikSyncMaxAttempts: 4,
                    retryBaseDelayMs: 125,
                },
                runtimeRunnerOptions: expect.objectContaining({
                    containerName: 'svc-web-runtime',
                    healthCheckMaxRetries: 7,
                    traefikSyncMaxAttempts: 4,
                    dockerCompose: {
                        networkMode: 'host',
                        profiles: ['prod', 'canary'],
                    },
                }),
            })
        )

        expect(deploymentRepository.persistBuildArtifacts).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                metadata: expect.objectContaining({
                    convergencePolicy: {
                        traefikSyncMaxAttempts: 4,
                        retryBaseDelayMs: 125,
                        source: {
                            traefikSyncMaxAttempts: 'runtimeRunnerOptions',
                            retryBaseDelayMs: 'runtimeRunnerOptions',
                        },
                    },
                }),
            })
        )

        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                step: 'convergence_policy',
                metadata: expect.objectContaining({
                    traefikSyncMaxAttempts: 4,
                    retryBaseDelayMs: 125,
                    source: {
                        traefikSyncMaxAttempts: 'runtimeRunnerOptions',
                        retryBaseDelayMs: 'runtimeRunnerOptions',
                    },
                }),
            })
        )
    })

    it('tracks explicit and default convergence sources', async () => {
        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
            runtimeRunnerOptions: {
                runner: 'docker_compose',
                traefikSyncMaxAttempts: 6,
            },
        })

        expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
            'docker',
            expect.objectContaining({
                convergenceConfig: {
                    traefikSyncMaxAttempts: 6,
                    retryBaseDelayMs: 250,
                },
            })
        )

        expect(deploymentRepository.persistBuildArtifacts).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                metadata: expect.objectContaining({
                    convergencePolicy: {
                        traefikSyncMaxAttempts: 6,
                        retryBaseDelayMs: 250,
                        source: {
                            traefikSyncMaxAttempts: 'runtimeRunnerOptions',
                            retryBaseDelayMs: 'default',
                        },
                    },
                }),
            })
        )

        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                step: 'convergence_policy',
                metadata: expect.objectContaining({
                    traefikSyncMaxAttempts: 6,
                    retryBaseDelayMs: 250,
                    source: {
                        traefikSyncMaxAttempts: 'runtimeRunnerOptions',
                        retryBaseDelayMs: 'default',
                    },
                }),
            })
        )
    })

    it('forwards runtime environment variables into executor options', async () => {
        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'ghcr.io/acme/web:latest',
            runtimeEnvironmentVariables: {
                NODE_ENV: 'production',
                API_URL: 'https://api.example.test',
                'invalid key': 'ignored',
            },
            customRunCommand: 'node server.js',
        })

        expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
            'docker',
            expect.objectContaining({
                executorOptions: {
                    startupCommand: 'node server.js',
                    environmentVariables: {
                        NODE_ENV: 'production',
                        API_URL: 'https://api.example.test',
                    },
                },
            })
        )
    })

    it('retries deploy phase runtime execution based on deploy health policy', async () => {
        runtimeRunnerRegistryService.execute
            .mockRejectedValueOnce(new Error('deploy attempt 1 failed'))
            .mockRejectedValueOnce(new Error('deploy attempt 2 failed'))
            .mockResolvedValueOnce({
                containerId: 'container-retried',
                containerName: 'runtime-container',
                containerImage: 'nginx:alpine',
                routeVerification: {
                    applied: true,
                    syncResult: {
                        configId: 'cfg-1',
                        configName: 'svc-route',
                        action: 'updated',
                        message: 'ok',
                        syncedAt: new Date().toISOString(),
                    },
                    healthSummary: {},
                    attempts: 1,
                    verifiedAt: new Date().toISOString(),
                },
                healthGate: {
                    passed: true,
                    containerId: 'container-retried',
                    healthCheckUrl: null,
                    maxRetries: 10,
                    retryIntervalMs: 2000,
                    verifiedAt: new Date().toISOString(),
                },
                managedRuntime: {
                    managedBy: 'deployment_service',
                    managedReason: 'deployment_execution',
                    deploymentId: 'deployment-1',
                    serviceId: 'service-1',
                    projectId: 'project-1',
                    imageRef: 'nginx:alpine',
                    networkMode: 'bridge',
                    labels: {
                        'deployer.managed': 'true',
                        'deployer.deployment_id': 'deployment-1',
                        'deployer.service_id': 'service-1',
                        'deployer.project_id': 'project-1',
                    },
                },
            })

        const execution = service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
            deployHealthCheckMaxRetries: 3,
            deployHealthCheckRetryIntervalMs: 1,
        })

        await execution

        expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledTimes(3)
        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                step: 'deploy_retry',
                metadata: expect.objectContaining({
                    attempt: 1,
                    maxRetries: 3,
                    retryIntervalMs: 1,
                }),
            })
        )
        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                step: 'deploy_retry',
                metadata: expect.objectContaining({
                    attempt: 2,
                    maxRetries: 3,
                    retryIntervalMs: 1,
                }),
            })
        )
    })

    it('persists a deploy/retry execution failure on the deployment row (W-Queue Q4)', async () => {
        await service.persistDeploymentExecutionFailure(
            'deployment-1',
            'build exhausted retries'
        )

        expect(deploymentRepository.updateStatus).toHaveBeenCalledWith(
            'deployment-1',
            'failed',
            expect.objectContaining({
                buildExecution: expect.objectContaining({
                    status: 'failed',
                    error: 'build exhausted retries',
                }),
                stage: 'failed',
            })
        )
        expect(deploymentRepository.updatePhase).toHaveBeenCalledWith(
            'deployment-1',
            'failed',
            100
        )
        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                level: 'error',
                phase: 'failed',
                step: 'execution_fail',
                metadata: expect.objectContaining({
                    errorMessage: 'build exhausted retries',
                }),
            })
        )
    })

    describe('executeRollbackDeployment (DEPLOY-074)', () => {
        const target = {
            id: 'deploy-target',
            serviceId: 'service-1',
            metadata: {},
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: 'ctr-target',
            containerImage: 'ghcr.io/acme/app:v1',
            healthCheckUrl: null,
            releaseManifest: {
                schema: 1,
                serviceId: 'service-1',
                plan: {
                    builder: 'dockerfile',
                    runner: 'docker',
                    runtimeRunnerOptions: null,
                },
                planHash: 'sealed-plan-hash',
            },
        }
        const rollback = {
            id: 'deploy-rollback',
            serviceId: 'service-1',
            metadata: {},
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: null,
            containerImage: null,
            healthCheckUrl: null,
        }

        beforeEach(() => {
            deploymentRepository.findById.mockImplementation(
                (id: string) =>
                    Promise.resolve(id === 'deploy-target' ? target : rollback)
            )
        })

        it('fails loudly when the target image is gone; it never reports a success', async () => {
            deploymentRepository.findById.mockImplementation(
                (id: string) =>
                    Promise.resolve(
                        id === 'deploy-target'
                            ? { ...target, containerImage: null }
                            : rollback
                    )
            )

            await expect(
                service.executeRollbackDeployment({
                    rollbackDeploymentId: 'deploy-rollback',
                    targetDeploymentId: 'deploy-target',
                })
            ).rejects.toThrow('no container image recorded')

            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
            expect(
                deploymentRepository.persistBuildArtifacts
            ).not.toHaveBeenCalledWith(
                'deploy-rollback',
                expect.objectContaining({ status: 'success' })
            )
        })

        it('redeploys the sealed target image without a build', async () => {
            const outcome = await service.executeRollbackDeployment({
                rollbackDeploymentId: 'deploy-rollback',
                targetDeploymentId: 'deploy-target',
            })

            expect(outcome.containerImage).toBe('ghcr.io/acme/app:v1')
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
                'docker',
                expect.objectContaining({
                    deployment: expect.objectContaining({
                        deploymentId: 'deploy-rollback',
                    }),
                    artifact: expect.objectContaining({
                        containerImage: 'ghcr.io/acme/app:v1',
                        containerName: 'ctr-target',
                    }),
                })
            )
            expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
                'deploy-rollback',
                expect.objectContaining({
                    message: expect.stringContaining('— no build'),
                })
            )
        })
    })

    describe('deployFromManifest (DEPLOY-006: one executor, manifest is the only replay source)', () => {
        const sealed = {
            id: 'deploy-replay',
            serviceId: 'service-1',
            metadata: {},
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: 'ctr-replay',
            containerImage: 'ghcr.io/acme/app:v3',
            healthCheckUrl: null,
            releaseManifest: {
                schema: 1,
                deploymentId: 'deploy-replay',
                serviceId: 'service-1',
                plan: {
                    builder: 'dockerfile',
                    runner: 'docker',
                    runtimeRunnerOptions: null,
                },
                planHash: 'plan-hash-3',
            },
        }

        it('build mode records the defect-built artifact and runs the lifecycle', async () => {
            await service.deployFromManifest({
                deploymentId: 'deployment-1',
                mode: 'build',
                result: {
                    containerImage: 'ghcr.io/acme/app:v4',
                    containerName: 'ctr-4',
                },
            })

            expect(deploymentRepository.persistBuildArtifacts).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({ status: 'deploying' })
            )
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalled()
        })

        it('replay fails loudly when the row has no sealed manifest', async () => {
            deploymentRepository.findById.mockResolvedValue({
                ...sealed,
                releaseManifest: null,
            })

            await expect(
                service.deployFromManifest({
                    deploymentId: 'deploy-replay',
                    mode: 'replay',
                })
            ).rejects.toThrow('no sealed release manifest')

            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
        })

        it('replay fails loudly on a pruned image and never rebuilds', async () => {
            deploymentRepository.findById.mockResolvedValue({
                ...sealed,
                containerImage: null,
            })

            await expect(
                service.deployFromManifest({
                    deploymentId: 'deploy-replay',
                    mode: 'replay',
                })
            ).rejects.toThrow('nothing to replay')

            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
        })

        it('replay redeploys the recorded image from the manifest, with no build', async () => {
            deploymentRepository.findById.mockResolvedValue(sealed)

            const outcome = await service.deployFromManifest({
                deploymentId: 'deploy-replay',
                mode: 'replay',
                context: { runtimeEnvironmentVariables: { FOO: 'bar' } },
            })

            expect(outcome).toEqual({
                replayed: true,
                containerImage: 'ghcr.io/acme/app:v3',
            })
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
                'docker',
                expect.objectContaining({
                    artifact: expect.objectContaining({
                        containerImage: 'ghcr.io/acme/app:v3',
                    }),
                    executorOptions: expect.objectContaining({
                        environmentVariables: { FOO: 'bar' },
                    }),
                })
            )
        })

        it('replay validates the manifest belongs to the deployment it replays', async () => {
            deploymentRepository.findById.mockResolvedValue({
                ...sealed,
                releaseManifest: {
                    ...sealed.releaseManifest,
                    deploymentId: 'someone-else',
                },
            })

            await expect(
                service.deployFromManifest({
                    deploymentId: 'deploy-replay',
                    mode: 'replay',
                })
            ).rejects.toThrow(/does not belong to deployment/)

            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
        })
    })

    describe('post-deploy external probe', () => {
        const probe = (url: string) =>
            service.probeDeployedDomain('deployment-1', url, 'corr-1')

        beforeEach(() => {
            deploymentRepository.persistBuildArtifacts = vi
                .fn()
                .mockResolvedValue(undefined)
            deploymentRepository.insertLog = vi
                .fn()
                .mockResolvedValue(undefined)
        })

        it('probes /health of the user-supplied domain through the external egress policy', async () => {
            egress.external.mockReturnValue(
                Effect.succeed({
                    status: 200,
                    headers: {},
                    body: new Uint8Array(),
                    url: '',
                })
            )
            await probe('https://app.example.com/')
            expect(egress.external).toHaveBeenCalledWith(
                { url: 'https://app.example.com/health' },
                { timeoutMs: 10_000 }
            )
            expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    level: 'info',
                    message: 'Deployed domain is externally reachable',
                })
            )
        })

        it('a refused target is logged as a warning with the generic reason and never blocks the deployment', async () => {
            egress.external.mockReturnValue(
                Effect.fail(
                    new Error('Target not allowed by the network policy')
                )
            )
            await expect(
                probe('http://169.254.169.254')
            ).resolves.toBeUndefined()
            expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    level: 'warn',
                    message: expect.stringContaining(
                        'Target not allowed by the network policy'
                    ) as string,
                })
            )
            expect(
                deploymentRepository.persistBuildArtifacts
            ).not.toHaveBeenCalled()
        })

        it('a non-2xx answer is reported as unreachable', async () => {
            egress.external.mockReturnValue(
                Effect.succeed({
                    status: 503,
                    headers: {},
                    body: new Uint8Array(),
                    url: '',
                })
            )
            await probe('https://app.example.com')
            expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({ level: 'warn' })
            )
        })
    })
})
