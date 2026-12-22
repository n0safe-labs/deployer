import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Effect } from 'effect'
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
    type Mock,
} from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeDb } from '../../../../core/database/runtime-db'
import { DatabasePreDeploySnapshotService } from '../../../database/services/database-pre-deploy-snapshot.service'
import { RunnerEnvPort } from '../../../runners/runners.ports'
import { RuntimeDoorProvisioningService } from '../runtime-door-provisioning/runtime-door-provisioning.service'
import { WorkloadCredentialTargetError } from '../workload-token/workload-credential-lifecycle.errors'
import { buildWorkloadToken } from '../workload-token/workload-token'
import { WorkloadCredentialSyncError } from '../workload-token/workload-token.errors'

import {
    DeploymentExecutionWorkflow,
    type DeploymentExecutionWorkflowOptions,
    type DeploymentExecutionWorkflowShape,
} from './deployment-execution-workflow.service'

import type { WorkloadTokenServiceShape } from '../workload-token/workload-token.service'

describe('DeploymentExecutionWorkflow', () => {
    let deploymentRepository: {
        findById: ReturnType<typeof vi.fn>
        findLatestSuccessfulDeployment: ReturnType<typeof vi.fn>
        findDeploymentManifest: Mock<(deploymentId: string) => Promise<unknown>>
        getServiceProjectId: ReturnType<typeof vi.fn>
        getRuntimeConfigurationSeed: ReturnType<typeof vi.fn>
        getProjectStorageBytes: ReturnType<typeof vi.fn>
        getServiceStorageBytes: ReturnType<typeof vi.fn>
        persistBuildArtifacts: ReturnType<typeof vi.fn>
        insertLog: ReturnType<typeof vi.fn>
        updateStatus: ReturnType<typeof vi.fn>
        updatePhase: ReturnType<typeof vi.fn>
        updateRollbackStatus: ReturnType<typeof vi.fn>
        updateMetadata: ReturnType<typeof vi.fn>
        recordSchemaMigration: ReturnType<typeof vi.fn>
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
        markBuildExecutionStarted: (
            ...args: Parameters<
                DeploymentExecutionWorkflowShape['markBuildExecutionStarted']
            >
        ) => Promise<void>
        persistBuildExecutionResult: (
            ...args: Parameters<
                DeploymentExecutionWorkflowShape['persistBuildExecutionResult']
            >
        ) => Promise<void>
        persistDeploymentExecutionFailure: (
            ...args: Parameters<
                DeploymentExecutionWorkflowShape['persistDeploymentExecutionFailure']
            >
        ) => Promise<boolean>
        persistDeploymentRetry: (
            ...args: Parameters<
                DeploymentExecutionWorkflowShape['persistDeploymentRetry']
            >
        ) => Promise<void>
        probeDeployedDomain: (
            ...args: Parameters<
                DeploymentExecutionWorkflowShape['probeDeployedDomain']
            >
        ) => Promise<void>
        executeRollbackDeployment: (
            ...args: Parameters<
                DeploymentExecutionWorkflowShape['executeRollbackDeployment']
            >
        ) => Promise<{ containerImage: string }>
        deployFromManifest: (
            ...args: Parameters<
                DeploymentExecutionWorkflowShape['deployFromManifest']
            >
        ) => Promise<{ replayed: boolean; containerImage: string | null }>
    }
    let egress: { external: ReturnType<typeof vi.fn> }
    let deploymentCommand: { run: ReturnType<typeof vi.fn> }
    let operatorNotifier: { notify: ReturnType<typeof vi.fn> }
    let imageScan: { scanImage: ReturnType<typeof vi.fn> }
    let preDeploySnapshot: { snapshotBeforeDeploy: ReturnType<typeof vi.fn> }
    let workloadTokenService: WorkloadTokenServiceShape
    let runtimeDoorProvisioningService: {
        provisionRuntimeDoor: ReturnType<typeof vi.fn>
        reconcileRuntimeDoor: ReturnType<typeof vi.fn>
        applyDeployment: ReturnType<typeof vi.fn>
        reconcileDeployment: ReturnType<typeof vi.fn>
        deleteDeployment: ReturnType<typeof vi.fn>
        getDeploymentResources: ReturnType<typeof vi.fn>
    }
    let runtimeDoorEnv: { get: ReturnType<typeof vi.fn> }
    let tokenRootDir: string
    let tokenFileBaseDir: string
    let clusterNodeRows: Record<string, unknown>[]
    let buildService: (
        options?: DeploymentExecutionWorkflowOptions
    ) => typeof service

    afterEach(async () => {
        await rm(tokenRootDir, { recursive: true, force: true })
    })

    beforeEach(async () => {
        tokenRootDir = await mkdtemp(join(tmpdir(), 'deployer-workflow-token-'))
        tokenFileBaseDir = tokenRootDir
        clusterNodeRows = []
        workloadTokenService = {
            issueForDeployment: (input) => {
                const built = buildWorkloadToken(
                    'test-platform-secret',
                    {
                        credentialId: 'workload-credential-1',
                        generation: 1,
                        organizationId: 'org-1',
                        projectId: input.projectId ?? '',
                        environment: input.environment,
                        serviceId: input.serviceId,
                        workloadId: `${input.serviceId}:${input.environment}`,
                        deploymentId: input.deploymentId,
                        nodeId: 'node-a',
                    },
                    Math.floor(Date.now() / 1_000)
                )
                const credential = {
                    credentialId: 'workload-credential-1',
                    tokenHash: 'a'.repeat(64),
                    organizationId: 'org-1',
                    projectId: input.projectId ?? '',
                    workloadId: `${input.serviceId}:${input.environment}`,
                    serviceId: input.serviceId,
                    deploymentId: input.deploymentId,
                    environment: input.environment,
                    nodeId: 'node-a',
                    scopes: [...built.claims.scopes],
                    status: 'active' as const,
                    generation: 1,
                    issuedAt: built.claims.iat * 1_000,
                    expiresAt: built.claims.exp * 1_000,
                    rotatedFrom: null,
                    overlapExpiresAt: null,
                    revokedAt: null,
                }
                return Promise.resolve({
                    token: built.token,
                    credential,
                    snapshot: {
                        nodeId: 'node-a',
                        syncedAt: Date.now(),
                        credentials: [credential],
                    },
                })
            },
            revokeCredential: () =>
                Promise.resolve({
                    credential: {
                        credentialId: 'workload-credential-1',
                        tokenHash: 'a'.repeat(64),
                        organizationId: 'org-1',
                        projectId: 'project-1',
                        workloadId: 'service-1:production',
                        serviceId: 'service-1',
                        deploymentId: 'deployment-1',
                        environment: 'production',
                        nodeId: 'node-a',
                        scopes: ['identity', 'discovery', 'logs.read'],
                        status: 'revoked' as const,
                        generation: 1,
                        issuedAt: 0,
                        expiresAt: 0,
                        rotatedFrom: null,
                        overlapExpiresAt: null,
                        revokedAt: Date.now(),
                    },
                    snapshot: {
                        nodeId: 'node-a',
                        syncedAt: Date.now(),
                        credentials: [],
                    },
                }),
        }
        operatorNotifier = { notify: vi.fn().mockResolvedValue(undefined) }
        preDeploySnapshot = {
            snapshotBeforeDeploy: vi.fn(() => Effect.succeed(null)),
        }
        const runtimeDoorSuccess = {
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
        }
        runtimeDoorProvisioningService = {
            provisionRuntimeDoor: vi.fn(() =>
                Effect.succeed({
                    ok: true,
                    status: 'succeeded',
                    resources: [],
                    refusalCode: null,
                    dependency: null,
                    manualPath: null,
                    reason: null,
                })
            ),
            reconcileRuntimeDoor: vi.fn(() =>
                Effect.succeed({
                    ok: true,
                    status: 'succeeded',
                    resources: [],
                    refusalCode: null,
                    dependency: null,
                    manualPath: null,
                    reason: null,
                })
            ),
            applyDeployment: vi.fn(() => Effect.succeed(runtimeDoorSuccess)),
            reconcileDeployment: vi.fn(() =>
                Effect.succeed(runtimeDoorSuccess)
            ),
            deleteDeployment: vi.fn(() => Effect.succeed(runtimeDoorSuccess)),
            getDeploymentResources: vi.fn(() => Effect.succeed([])),
        }
        runtimeDoorEnv = {
            get: vi.fn((key: string) =>
                key === 'NODE_AGENT_RUNTIME_ENABLED' ? 'true' : ''
            ),
        }
        imageScan = {
            scanImage: vi.fn().mockResolvedValue({
                vulnerabilities: [],
                scanSummary: {
                    scannedAt: '2026-11-17T10:01:00.000Z',
                    totalFindings: 0,
                    cached: false,
                    scanners: [
                        {
                            scanner: 'trivy',
                            status: 'completed',
                            findingsCount: 0,
                            durationMs: 10,
                            executedAt: '2026-11-17T10:01:00.000Z',
                            error: null,
                        },
                        {
                            scanner: 'grype',
                            status: 'completed',
                            findingsCount: 0,
                            durationMs: 10,
                            executedAt: '2026-11-17T10:01:00.000Z',
                            error: null,
                        },
                        {
                            scanner: 'dive',
                            status: 'completed',
                            findingsCount: 0,
                            durationMs: 10,
                            executedAt: '2026-11-17T10:01:00.000Z',
                            error: null,
                        },
                    ],
                },
            }),
        }
        egress = { external: vi.fn() }
        deploymentCommand = {
            run: vi.fn().mockResolvedValue({
                exitCode: 0,
                timedOut: false,
                logs: 'migration applied',
                durationMs: 12,
            }),
        }
        deploymentRepository = {
            findById: vi.fn().mockResolvedValue({
                id: 'deployment-1',
                serviceId: 'service-1',
                environment: 'production',
                domainUrl: null,
                metadata: {},
                buildStartedAt: null,
                deployStartedAt: null,
                containerName: null,
                containerImage: null,
                healthCheckUrl: null,
            }),
            findLatestSuccessfulDeployment: vi.fn().mockResolvedValue(null),
            findDeploymentManifest: vi
                .fn<(deploymentId: string) => Promise<unknown>>()
                .mockResolvedValue(null),
            getServiceProjectId: vi.fn().mockResolvedValue('project-1'),
            getRuntimeConfigurationSeed: vi.fn().mockResolvedValue(null),
            getProjectStorageBytes: vi.fn().mockResolvedValue(null),
            getServiceStorageBytes: vi.fn().mockResolvedValue(null),
            persistBuildArtifacts: vi.fn().mockResolvedValue(undefined),
            insertLog: vi.fn().mockResolvedValue(undefined),
            updateStatus: vi.fn().mockResolvedValue(undefined),
            updatePhase: vi.fn().mockResolvedValue(undefined),
            updateRollbackStatus: vi.fn().mockResolvedValue(undefined),
            updateMetadata: vi.fn().mockResolvedValue(undefined),
            recordSchemaMigration: vi.fn().mockResolvedValue(undefined),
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
                    mode: 'container_running',
                    containerId: 'container-1',
                    healthCheckUrl: null,
                    healthCheckPath: null,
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

        const fakeRuntimeDb = {
            use: (fn: (db: unknown) => Promise<unknown>) =>
                Effect.tryPromise({
                    try: () =>
                        fn({
                            select: () => ({
                                from: () => ({
                                    where: () => clusterNodeRows,
                                }),
                            }),
                        }),
                    catch: (cause) => cause as never,
                }),
        }
        buildService = (options: DeploymentExecutionWorkflowOptions = {}) => {
            const workflow = new DeploymentExecutionWorkflow.live(
                deploymentRepository as never,
                {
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
                {
                    run: (effect) =>
                        Effect.runPromise(
                            (effect as Effect.Effect<never>).pipe(
                                Effect.provideService(
                                    DatabasePreDeploySnapshotService,
                                    preDeploySnapshot as never
                                ),
                                Effect.provideService(PlatformSecret, {
                                    get: () =>
                                        Effect.succeed('test-platform-secret'),
                                    accepted: () =>
                                        Effect.succeed([
                                            'test-platform-secret',
                                        ]),
                                }),
                                Effect.provideService(
                                    RuntimeDb,
                                    fakeRuntimeDb as never
                                ),
                                Effect.provideService(
                                    RuntimeDoorProvisioningService,
                                    runtimeDoorProvisioningService as never
                                ),
                                Effect.provideService(
                                    RunnerEnvPort,
                                    runtimeDoorEnv as never
                                )
                            )
                        ),
                    runUnwrapped: (effect) =>
                        Effect.runPromise(effect as Effect.Effect<never>),
                },
                deploymentEventService as never,
                domainRoutingService as never,
                egress as never,
                {
                    run: (input) =>
                        Effect.tryPromise({
                            try: () =>
                                (
                                    deploymentCommand.run as (
                                        ...a: unknown[]
                                    ) => Promise<never>
                                )(input),
                            catch: (cause) => cause,
                        }),
                },
                imageScan as never,
                operatorNotifier as never,
                workloadTokenService,
                {
                    tokenFileBaseDir: () => tokenFileBaseDir,
                    tokenFileUid: process.getuid?.() ?? null,
                    tokenFileGid: process.getgid?.() ?? null,
                    ...options,
                }
            )
            return {
                markBuildExecutionStarted: (...args) =>
                    Effect.runPromise(
                        workflow.markBuildExecutionStarted(...args)
                    ),
                persistBuildExecutionResult: (...args) =>
                    Effect.runPromise(
                        workflow.persistBuildExecutionResult(...args)
                    ),
                persistDeploymentExecutionFailure: (...args) =>
                    Effect.runPromise(
                        workflow.persistDeploymentExecutionFailure(...args)
                    ),
                persistDeploymentRetry: (...args) =>
                    Effect.runPromise(workflow.persistDeploymentRetry(...args)),
                probeDeployedDomain: (...args) =>
                    Effect.runPromise(workflow.probeDeployedDomain(...args)),
                executeRollbackDeployment: (...args) =>
                    Effect.runPromise(
                        workflow.executeRollbackDeployment(...args)
                    ),
                deployFromManifest: (...args) =>
                    Effect.runPromise(workflow.deployFromManifest(...args)),
            }
        }
        service = buildService()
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

    it('resolves the saved service health check into the runner and the route (DEPLOY-069)', async () => {
        deploymentRepository.findById.mockResolvedValue({
            id: 'deployment-1',
            serviceId: 'service-1',
            metadata: {},
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: null,
            containerImage: null,
            healthCheckUrl: null,
            releaseManifest: {
                effectiveConfig: {
                    port: 8080,
                    healthCheck: {
                        path: '/ready',
                        intervalSeconds: 5,
                        timeoutSeconds: 4,
                        retries: 6,
                    },
                },
            },
        })

        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'swarm',
            containerImage: 'nginx:alpine',
        })

        expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
            'swarm',
            expect.objectContaining({
                healthCheck: {
                    path: '/ready',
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
        expect(domainRoutingService.syncServiceRoutes).toHaveBeenCalledWith(
            'service-1',
            { healthCheckPath: '/ready', port: 8080 }
        )
        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                step: 'health_check_resolved',
                metadata: expect.objectContaining({
                    path: '/ready',
                    port: 8080,
                }),
            })
        )
    })

    it('does not claim an endpoint health pass when no probe ran (DEPLOY-070)', async () => {
        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
        })

        const gateLog = deploymentRepository.insertLog.mock.calls
            .map(
                (call: unknown[]) =>
                    call[1] as
                        | { step?: string; level?: string; message?: string }
                        | undefined
            )
            .find((entry) => entry?.step === 'readiness_gate')
        expect(gateLog?.level).toBe('warn')
        expect(gateLog?.message).toContain(
            'no health check endpoint was probed'
        )
    })

    describe('image security scan gate (FEAT-067)', () => {
        const sealedPolicy = (
            securityScan: Record<string, unknown> = {}
        ): Record<string, unknown> => ({
            plan: {
                securityScan: {
                    enabled: true,
                    severityThreshold: 'high',
                    failOnScannerError: true,
                    ...securityScan,
                },
            },
        })

        const useSealedPolicy = (
            securityScan: Record<string, unknown> = {}
        ): void => {
            deploymentRepository.findById.mockResolvedValue({
                id: 'deployment-1',
                serviceId: 'service-1',
                environment: 'production',
                domainUrl: null,
                metadata: {},
                buildStartedAt: null,
                deployStartedAt: null,
                containerName: null,
                containerImage: null,
                healthCheckUrl: null,
                releaseManifest: sealedPolicy(securityScan),
            })
        }

        const scannerReport = (
            scanner: string,
            status: string,
            error: string | null = null
        ) => ({
            scanner,
            status,
            findingsCount: 0,
            durationMs: 10,
            executedAt: '2026-11-17T10:01:00.000Z',
            error,
        })

        const scanSummary = (scanners: readonly Record<string, unknown>[]) => ({
            vulnerabilities: [],
            scanSummary: {
                scannedAt: '2026-11-17T10:01:00.000Z',
                totalFindings: 0,
                cached: false,
                scanners,
            },
        })

        it('does not invoke the scanner when the sealed policy is disabled', async () => {
            // The default fixture has no securityScan in its manifest: the pre-feature form.
            await service.persistBuildExecutionResult('deployment-1', {
                runtimeRunner: 'docker',
                containerImage: 'nginx:alpine',
            })

            expect(imageScan.scanImage).not.toHaveBeenCalled()
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalled()
            expect(
                deploymentRepository.persistBuildArtifacts
            ).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    metadata: expect.objectContaining({
                        securityScan: expect.objectContaining({
                            status: 'disabled',
                        }),
                    }),
                })
            )
        })

        it('records a passed verdict and continues when nothing is at the threshold', async () => {
            useSealedPolicy()

            await service.persistBuildExecutionResult('deployment-1', {
                runtimeRunner: 'docker',
                containerImage: 'nginx:alpine',
            })

            expect(imageScan.scanImage).toHaveBeenCalledWith('nginx:alpine')
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalled()
            expect(
                deploymentRepository.persistBuildArtifacts
            ).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    metadata: expect.objectContaining({
                        securityScan: expect.objectContaining({
                            status: 'passed',
                            threshold: 'high',
                            totalFindings: 0,
                            scanners: ['trivy', 'grype', 'dive'],
                        }),
                    }),
                })
            )
        })

        it('fails the release before the runner starts on a finding at the threshold', async () => {
            useSealedPolicy()
            imageScan.scanImage.mockResolvedValue({
                vulnerabilities: [
                    { severity: 'critical' },
                    { severity: 'high' },
                    { severity: 'low' },
                ],
                scanSummary: {
                    scannedAt: '2026-11-17T10:01:00.000Z',
                    totalFindings: 3,
                    cached: false,
                    scanners: [
                        scannerReport('trivy', 'completed'),
                        scannerReport('grype', 'completed'),
                        scannerReport('dive', 'completed'),
                    ],
                },
            })

            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    runtimeRunner: 'docker',
                    containerImage: 'nginx:alpine',
                })
            ).rejects.toThrow(/at or above 'high'/)

            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
            expect(deploymentRepository.updateStatus).toHaveBeenCalledWith(
                'deployment-1',
                'failed',
                expect.objectContaining({
                    securityScan: expect.objectContaining({
                        status: 'blocked',
                        threshold: 'high',
                        totalFindings: 3,
                        counts: expect.objectContaining({
                            critical: 1,
                            high: 1,
                            low: 1,
                        }),
                        scanners: ['trivy', 'grype', 'dive'],
                    }),
                }),
                undefined,
                expect.stringContaining("'high'")
            )
            expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    level: 'error',
                    step: 'security_scan_blocked',
                    stage: 'security_scan',
                })
            )
        })

        it('continues with a warning when a scanner failed and the policy allows it', async () => {
            useSealedPolicy({ failOnScannerError: false })
            imageScan.scanImage.mockResolvedValue(
                scanSummary([
                    scannerReport('trivy', 'failed', 'exec failed'),
                    scannerReport('grype', 'completed'),
                    scannerReport('dive', 'completed'),
                ])
            )

            await service.persistBuildExecutionResult('deployment-1', {
                runtimeRunner: 'docker',
                containerImage: 'nginx:alpine',
            })

            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalled()
            expect(
                deploymentRepository.persistBuildArtifacts
            ).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    metadata: expect.objectContaining({
                        securityScan: expect.objectContaining({
                            status: 'warning',
                            scanners: ['trivy', 'grype', 'dive'],
                        }),
                    }),
                })
            )
            expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    level: 'warn',
                    step: 'security_scan_warning',
                    stage: 'security_scan',
                })
            )
        })

        it('blocks on a scanner failure when the policy fails on scanner errors', async () => {
            useSealedPolicy()
            imageScan.scanImage.mockResolvedValue(
                scanSummary([
                    scannerReport('trivy', 'failed', 'exec failed'),
                    scannerReport('grype', 'completed'),
                ])
            )

            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    runtimeRunner: 'docker',
                    containerImage: 'nginx:alpine',
                })
            ).rejects.toThrow(/blocked on scanner errors/)

            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
            expect(deploymentRepository.updateStatus).toHaveBeenCalledWith(
                'deployment-1',
                'failed',
                expect.objectContaining({
                    securityScan: expect.objectContaining({
                        status: 'blocked',
                    }),
                }),
                undefined,
                expect.stringContaining('trivy')
            )
        })

        it('treats an invocation error as a scanner failure, never a pass', async () => {
            useSealedPolicy()
            imageScan.scanImage.mockRejectedValue(
                new Error('engine unavailable')
            )

            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    runtimeRunner: 'docker',
                    containerImage: 'nginx:alpine',
                })
            ).rejects.toThrow(/could not be invoked/)

            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
        })
    })

    const runnerResult = (
        healthGate: Record<string, unknown> = {}
    ): Record<string, unknown> => ({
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
            mode: 'container_running',
            containerId: 'container-1',
            healthCheckUrl: null,
            healthCheckPath: null,
            maxRetries: 10,
            retryIntervalMs: 2000,
            verifiedAt: new Date().toISOString(),
            ...healthGate,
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

    it('reports the HTTP probe that actually passed (DEPLOY-070)', async () => {
        runtimeRunnerRegistryService.execute.mockResolvedValue(
            runnerResult({
                mode: 'http',
                healthCheckUrl: 'http://service-1.internal/health',
                healthCheckPath: '/health',
            })
        )

        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
        })

        const gateLog = deploymentRepository.insertLog.mock.calls
            .map(
                (call: unknown[]) =>
                    call[1] as
                        | { step?: string; level?: string; message?: string }
                        | undefined
            )
            .find((entry) => entry?.step === 'readiness_gate')
        expect(gateLog?.level).toBe('info')
        expect(gateLog?.message).toBe(
            'Readiness health gate passed (HTTP probe on /health)'
        )
    })

    it('fails the deployment when the health gate did not pass (DEPLOY-070)', async () => {
        runtimeRunnerRegistryService.execute.mockResolvedValue(
            runnerResult({ passed: false })
        )

        await expect(
            service.persistBuildExecutionResult('deployment-1', {
                runtimeRunner: 'docker',
                containerImage: 'nginx:alpine',
            })
        ).rejects.toThrow(/Readiness health gate did not pass/)

        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                step: 'readiness_gate',
                level: 'error',
            })
        )
        expect(
            deploymentRepository.persistBuildArtifacts
        ).not.toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({ status: 'success' })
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
                executorOptions: expect.objectContaining({
                    startupCommand: 'node server.js',
                    environmentVariables: expect.objectContaining({
                        NODE_ENV: 'production',
                        API_URL: 'https://api.example.test',
                    }),
                }),
            })
        )
    })

    it('writes the minted workload runtime identity to the token file only', async () => {
        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
            runtimeEnvironmentVariables: {
                NODE_ENV: 'production',
                // User-supplied values for the injected keys must lose.
                DEPLOYER_RUNTIME_TOKEN: 'spoofed',
                DEPLOYER_SERVICE_ID: 'spoofed',
            },
            lifecycleCommands: {
                preDeployCommand: 'npm run migrate',
            },
        })

        const executedInput = runtimeRunnerRegistryService.execute.mock
            .calls[0]?.[1] as {
            executorOptions: {
                environmentVariables: Record<string, string>
            }
        }
        const env = executedInput.executorOptions.environmentVariables
        const tokenPath = join(
            tokenFileBaseDir,
            'deployment-1',
            'service-1',
            'token'
        )
        const token = await readFile(tokenPath, 'utf8')

        expect(env).toMatchObject({
            NODE_ENV: 'production',
            DEPLOYER_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            DEPLOYER_PLATFORM: 'deployer',
            DEPLOYER_RUNTIME_PROTOCOL: '1',
            DEPLOYER_SERVICE_ID: 'service-1',
            DEPLOYER_PROJECT_ID: 'project-1',
            DEPLOYER_ENVIRONMENT: 'production',
            DEPLOYER_RUNTIME_TOKEN_FILE: '/run/deployer-runtime-token/token',
            DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS:
                '/run/deployer-runtime-token/token.previous',
        })
        expect(env).not.toHaveProperty('DEPLOYER_RUNTIME_TOKEN')
        expect(token).not.toBe('spoofed')
        expect(token.split('.')).toHaveLength(3)
        const encodedPayload = token.split('.')[1]
        if (encodedPayload === undefined) {
            throw new Error('expected the runtime token to carry a payload')
        }
        const payload = JSON.parse(
            Buffer.from(encodedPayload, 'base64url').toString('utf8')
        ) as Record<string, unknown>
        expect(payload).toMatchObject({
            aud: 'deployer-runtime',
            v: 1,
            jti: 'workload-credential-1',
            gen: 1,
            org: 'org-1',
            sub: 'service-1',
            service: 'service-1',
            workload: 'service-1:production',
            deployment: 'deployment-1',
            project: 'project-1',
            environment: 'production',
            node: 'node-a',
        })
        expect(payload.scopes).toEqual(
            expect.arrayContaining([
                'identity',
                'discovery',
                'config.read',
                'flags.read',
                'logs.read',
            ])
        )

        // The lifecycle (migration) container receives the shared user env
        // map UNCHANGED — no minted token, no injected identity keys.
        expect(deploymentCommand.run).toHaveBeenCalledWith(
            expect.objectContaining({
                environmentVariables: {
                    NODE_ENV: 'production',
                    DEPLOYER_RUNTIME_TOKEN: 'spoofed',
                    DEPLOYER_SERVICE_ID: 'spoofed',
                },
            })
        )
    })

    it('writes the 0400 workload token file and mounts its directory read-only without a raw env token', async () => {
        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
        })

        const executedInput = runtimeRunnerRegistryService.execute.mock
            .calls[0]?.[1] as {
            deployment: {
                mounts?: readonly {
                    type: string
                    source: string
                    target: string
                    readOnly?: boolean
                }[]
            }
            executorOptions: {
                environmentVariables: Record<string, string>
            }
        }
        const env = executedInput.executorOptions.environmentVariables
        const expectedTokenDir = join(
            tokenFileBaseDir,
            'deployment-1',
            'service-1'
        )
        const tokenPath = join(expectedTokenDir, 'token')
        const token = await readFile(tokenPath, 'utf8')

        expect(env.DEPLOYER_RUNTIME_TOKEN_FILE).toBe(
            '/run/deployer-runtime-token/token'
        )
        expect(env.DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS).toBe(
            '/run/deployer-runtime-token/token.previous'
        )
        expect(env).not.toHaveProperty('DEPLOYER_RUNTIME_TOKEN')
        expect(token.split('.')).toHaveLength(3)
        expect((await stat(tokenPath)).mode & 0o777).toBe(0o400)
        expect(executedInput.deployment.mounts).toContainEqual({
            type: 'bind',
            source: expectedTokenDir,
            target: '/run/deployer-runtime-token',
            readOnly: true,
        })
    })

    it('strips a spoofed DEPLOYER_RUNTIME_TOKEN and keeps the token-file delivery env', async () => {
        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
            runtimeEnvironmentVariables: {
                DEPLOYER_RUNTIME_TOKEN: 'spoofed-token',
                DEPLOYER_RUNTIME_TOKEN_FILE: '/tmp/spoofed-token-file',
                KEEP: 'yes',
            },
        })

        const executedInput = runtimeRunnerRegistryService.execute.mock
            .calls[0]?.[1] as {
            executorOptions: {
                environmentVariables: Record<string, string>
            }
        }
        const env = executedInput.executorOptions.environmentVariables
        const token = await readFile(
            join(tokenFileBaseDir, 'deployment-1', 'service-1', 'token'),
            'utf8'
        )

        expect(env).not.toHaveProperty('DEPLOYER_RUNTIME_TOKEN')
        expect(env.DEPLOYER_RUNTIME_TOKEN_FILE).toBe(
            '/run/deployer-runtime-token/token'
        )
        expect(env.KEEP).toBe('yes')
        expect(token).not.toBe('spoofed-token')
        expect(token.split('.')).toHaveLength(3)
    })

    it('passes explicit target and placement node ids to credential issuance', async () => {
        const issueCalls: unknown[] = []
        const original = workloadTokenService.issueForDeployment
        workloadTokenService.issueForDeployment = async (input) => {
            issueCalls.push(input)
            return original(input)
        }

        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
            targetNodeIds: ['node-b', 'node-a'],
            placementNodeIds: ['node-c'],
        })

        expect(issueCalls).toHaveLength(1)
        expect(issueCalls[0]).toMatchObject({
            targetNodeIds: ['node-b', 'node-a'],
            placementNodeIds: ['node-c'],
        })
    })

    it('resolves persisted manifest placement when the result has no explicit targets', async () => {
        deploymentRepository.findDeploymentManifest.mockResolvedValue({
            manifest: {
                plan: {
                    runtimeRunnerOptions: {
                        placement: {
                            constraints: ['node.labels.zone == eu-west'],
                            strategy: 'spread',
                        },
                    },
                },
            },
        })
        clusterNodeRows = [
            {
                nodeId: 'node-p2',
                status: 'active',
                healthy: true,
                labels: { zone: 'eu-west' },
            },
            {
                nodeId: 'node-p1',
                status: 'active',
                healthy: true,
                labels: { zone: 'eu-west' },
            },
            {
                nodeId: 'node-p3',
                status: 'active',
                healthy: true,
                labels: { zone: 'us-east' },
            },
        ]
        const issueCalls: unknown[] = []
        const original = workloadTokenService.issueForDeployment
        workloadTokenService.issueForDeployment = async (input) => {
            issueCalls.push(input)
            return original(input)
        }

        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
        })

        expect(issueCalls).toHaveLength(1)
        expect(issueCalls[0]).toMatchObject({
            deploymentId: 'deployment-1',
            placementNodeIds: ['node-p1', 'node-p2'],
        })
        expect(issueCalls[0]).not.toHaveProperty('targetNodeIds')
    })

    it('keeps explicit result target and placement ids over persisted placement', async () => {
        const resolvePlacement = vi.fn(() =>
            Promise.resolve(['node-persisted'])
        )
        service = buildService({ resolveCredentialPlacement: resolvePlacement })
        deploymentRepository.findDeploymentManifest.mockResolvedValue({
            manifest: {
                plan: {
                    runtimeRunnerOptions: {
                        placement: {
                            constraints: ['node.labels.zone == eu-west'],
                        },
                    },
                },
            },
        })
        const issueCalls: unknown[] = []
        const original = workloadTokenService.issueForDeployment
        workloadTokenService.issueForDeployment = async (input) => {
            issueCalls.push(input)
            return original(input)
        }

        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
            targetNodeIds: ['node-b', 'node-a'],
            placementNodeIds: ['node-c'],
        })

        expect(resolvePlacement).not.toHaveBeenCalled()
        expect(
            deploymentRepository.findDeploymentManifest
        ).not.toHaveBeenCalled()
        expect(issueCalls[0]).toMatchObject({
            targetNodeIds: ['node-b', 'node-a'],
            placementNodeIds: ['node-c'],
        })
    })

    it('keeps explicit target ids over placement resolution', async () => {
        const resolvePlacement = vi.fn(() =>
            Promise.resolve(['node-persisted'])
        )
        service = buildService({ resolveCredentialPlacement: resolvePlacement })
        const issueCalls: unknown[] = []
        const original = workloadTokenService.issueForDeployment
        workloadTokenService.issueForDeployment = async (input) => {
            issueCalls.push(input)
            return original(input)
        }

        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
            targetNodeIds: ['node-b', 'node-a'],
        })

        expect(resolvePlacement).not.toHaveBeenCalled()
        expect(issueCalls[0]).toMatchObject({
            targetNodeIds: ['node-b', 'node-a'],
        })
        expect(issueCalls[0]).not.toHaveProperty('placementNodeIds')
    })

    it('keeps the local fallback path when the persisted manifest has no placement', async () => {
        const issueCalls: unknown[] = []
        const original = workloadTokenService.issueForDeployment
        workloadTokenService.issueForDeployment = async (input) => {
            issueCalls.push(input)
            return original(input)
        }

        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'docker',
            containerImage: 'nginx:alpine',
        })

        expect(
            deploymentRepository.findDeploymentManifest
        ).toHaveBeenCalledWith('deployment-1')
        expect(issueCalls[0]).not.toHaveProperty('targetNodeIds')
        expect(issueCalls[0]).not.toHaveProperty('placementNodeIds')
    })

    it('resolves persisted placement for a replay deployment', async () => {
        deploymentRepository.findById.mockResolvedValue({
            id: 'deploy-replay',
            serviceId: 'service-1',
            environment: 'production',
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
        })
        deploymentRepository.findDeploymentManifest.mockImplementation(
            (deploymentId: string) =>
                Promise.resolve(
                    deploymentId === 'deploy-replay'
                        ? {
                              manifest: {
                                  plan: {
                                      runtimeRunnerOptions: {
                                          placement: {
                                              constraints: [
                                                  'node.labels.zone == eu-west',
                                              ],
                                          },
                                      },
                                  },
                              },
                          }
                        : null
                )
        )
        clusterNodeRows = [
            {
                nodeId: 'node-r1',
                status: 'active',
                healthy: true,
                labels: { zone: 'eu-west' },
            },
        ]
        const issueCalls: unknown[] = []
        const original = workloadTokenService.issueForDeployment
        workloadTokenService.issueForDeployment = async (input) => {
            issueCalls.push(input)
            return original(input)
        }

        await service.deployFromManifest({
            deploymentId: 'deploy-replay',
            mode: 'replay',
        })

        expect(issueCalls[0]).toMatchObject({
            deploymentId: 'deploy-replay',
            placementNodeIds: ['node-r1'],
        })
    })

    it('resolves persisted placement for a rollback deployment', async () => {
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
        deploymentRepository.findById.mockImplementation((id: string) =>
            id === 'deploy-target' ? target : rollback
        )
        deploymentRepository.findDeploymentManifest.mockImplementation(
            (deploymentId: string) =>
                Promise.resolve(
                    deploymentId === 'deploy-rollback'
                        ? {
                              manifest: {
                                  effectiveConfig: {
                                      placement: {
                                          constraints: [
                                              'node.labels.zone == eu-west',
                                          ],
                                      },
                                  },
                              },
                          }
                        : null
                )
        )
        clusterNodeRows = [
            {
                nodeId: 'node-rb1',
                status: 'active',
                healthy: true,
                labels: { zone: 'eu-west' },
            },
        ]
        const issueCalls: unknown[] = []
        const original = workloadTokenService.issueForDeployment
        workloadTokenService.issueForDeployment = async (input) => {
            issueCalls.push(input)
            return original(input)
        }

        await service.executeRollbackDeployment({
            rollbackDeploymentId: 'deploy-rollback',
            targetDeploymentId: 'deploy-target',
        })

        expect(
            deploymentRepository.findDeploymentManifest
        ).toHaveBeenCalledWith('deploy-rollback')
        expect(issueCalls[0]).toMatchObject({
            deploymentId: 'deploy-rollback',
            placementNodeIds: ['node-rb1'],
        })
    })

    it('fails closed with the typed target error when persisted placement matches no nodes', async () => {
        deploymentRepository.findDeploymentManifest.mockResolvedValue({
            manifest: {
                plan: {
                    runtimeRunnerOptions: {
                        placement: {
                            constraints: ['node.labels.zone == nowhere'],
                        },
                    },
                },
            },
        })
        clusterNodeRows = [
            {
                nodeId: 'node-p1',
                status: 'active',
                healthy: true,
                labels: { zone: 'eu-west' },
            },
        ]

        await expect(
            service.persistBuildExecutionResult('deployment-1', {
                runtimeRunner: 'docker',
                containerImage: 'nginx:alpine',
            })
        ).rejects.toBeInstanceOf(WorkloadCredentialTargetError)
        expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
    })

    it('fails the deployment with the typed sync error when target sync is unavailable', async () => {
        workloadTokenService.issueForDeployment = () => {
            throw new WorkloadCredentialSyncError({
                reason: 'node node-a (admin socket /run/admin.sock): connection refused',
            })
        }

        await expect(
            service.persistBuildExecutionResult('deployment-1', {
                runtimeRunner: 'docker',
                containerImage: 'nginx:alpine',
            })
        ).rejects.toMatchObject({
            _tag: 'WorkloadCredentialSyncError',
            reason: expect.stringContaining('node node-a'),
        })
        expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
    })

    it('fails the deployment with the typed token-file error when the file cannot be written', async () => {
        const blocker = join(tokenRootDir, 'not-a-directory')
        await writeFile(blocker, 'blocker', 'utf8')
        tokenFileBaseDir = blocker

        await expect(
            service.persistBuildExecutionResult('deployment-1', {
                runtimeRunner: 'docker',
                containerImage: 'nginx:alpine',
            })
        ).rejects.toMatchObject({
            _tag: 'WorkloadTokenFileError',
            operation: 'write',
        })
        expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
    })

    it('mounts referenced swarm secrets instead of embedding values (DEPLOY-063)', async () => {
        deploymentRepository.findById.mockResolvedValue({
            id: 'deployment-1',
            serviceId: 'service-1',
            metadata: {},
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: null,
            containerImage: null,
            healthCheckUrl: null,
            releaseManifest: {
                effectiveConfig: {
                    secretRefs: ['db-password', '  '],
                },
            },
        })

        await service.persistBuildExecutionResult('deployment-1', {
            runtimeRunner: 'swarm',
            containerImage: 'nginx:alpine',
        })

        // The name is mounted at /run/secrets/<name>; the platform never holds the value.
        expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
            'swarm',
            expect.objectContaining({
                executorOptions: expect.objectContaining({
                    secretRefs: ['db-password'],
                }),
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
                    mode: 'container_running',
                    containerId: 'container-retried',
                    healthCheckUrl: null,
                    healthCheckPath: null,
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
        const notified = new Promise<unknown>((resolve) => {
            // eslint-disable-next-line @typescript-eslint/no-misused-promises -- the notifier is deliberately fire-and-forget
            operatorNotifier.notify.mockImplementation((payload: unknown) => {
                resolve(payload)
                return Promise.resolve()
            })
        })
        deploymentRepository.updateStatus.mockResolvedValueOnce({
            id: 'deployment-1',
            status: 'failed',
        })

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
            }),
            // DEPLOY-019: no claim given (a pre-queue caller), so no ownership guard.
            undefined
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
        await expect(notified).resolves.toMatchObject({
            event: 'deployment.failed',
            deploymentId: 'deployment-1',
            serviceId: 'service-1',
            environment: 'production',
            status: 'failed',
        })
    })

    it('never overwrites the retry that already claimed the row (DEPLOY-019)', async () => {
        // The retry claimed the row first: its `building` write stamped `queueClaim.lockToken = lock-attempt-2`,
        // so the guarded write of the failed attempt matches nothing.
        deploymentRepository.findById.mockResolvedValueOnce({
            id: 'deployment-1',
            serviceId: 'service-1',
            status: 'building',
            metadata: {
                queueClaim: {
                    jobId: 'job-2',
                    lockToken: 'lock-attempt-2',
                    claimedAt: new Date().toISOString(),
                },
            },
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: null,
            containerImage: null,
            healthCheckUrl: null,
        })
        deploymentRepository.updateStatus.mockResolvedValueOnce(null)

        const recorded = await service.persistDeploymentExecutionFailure(
            'deployment-1',
            'attempt 1 blew up',
            { jobId: 'job-1', lockToken: 'lock-attempt-1' }
        )

        expect(recorded).toBe(false)
        // The guard is the CAS on this attempt's own claim, not a bare id.
        expect(deploymentRepository.updateStatus).toHaveBeenCalledWith(
            'deployment-1',
            'failed',
            expect.anything(),
            expect.anything()
        )
        // A refused write leaves the retry's `building` alone: no phase move, no "failed" log.
        expect(deploymentRepository.updatePhase).not.toHaveBeenCalled()
        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                step: 'execution_fail_superseded',
                level: 'warn',
            })
        )
        // The row did not move, so the operator chat must not hear about this attempt.
        expect(operatorNotifier.notify).not.toHaveBeenCalled()
    })

    it('records a retryable failure as retrying instead of failed (DEPLOY-019)', async () => {
        await service.persistDeploymentRetry(
            'deployment-1',
            {
                error: 'network blip',
                attempt: 1,
                maxAttempts: 5,
                retryAt: '2026-11-18T10:00:05.000Z',
            },
            { jobId: 'job-1', lockToken: 'lock-attempt-1' }
        )

        // The status stays live; only the attempt's metadata and a log line say it is retrying.
        expect(deploymentRepository.updateStatus).not.toHaveBeenCalled()
        expect(deploymentRepository.updateMetadata).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                buildExecution: expect.objectContaining({
                    status: 'retrying',
                    error: 'network blip',
                    attempt: 1,
                    maxAttempts: 5,
                }),
            }),
            expect.anything()
        )
        expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                step: 'execution_retry',
                level: 'warn',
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
            deploymentRepository.findById.mockImplementation((id: string) =>
                id === 'deploy-target' ? target : rollback
            )
        })

        it('fails loudly when the target image is gone; it never reports a success', async () => {
            deploymentRepository.findById.mockImplementation((id: string) =>
                id === 'deploy-target'
                    ? { ...target, containerImage: null }
                    : rollback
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

            expect(
                deploymentRepository.persistBuildArtifacts
            ).toHaveBeenCalledWith(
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
                        environmentVariables: expect.objectContaining({
                            FOO: 'bar',
                        }),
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

    describe('digest persistence and replay (DEPLOY-005)', () => {
        const digest = `sha256:${'1'.repeat(64)}`
        const digestRef = `ghcr.io/acme/app@${digest}`
        const plan = {
            builder: 'dockerfile',
            runner: 'docker',
            runtimeRunnerOptions: null,
        }
        const targetRow = (overrides: Record<string, unknown> = {}) => ({
            id: 'deploy-target',
            serviceId: 'service-1',
            metadata: {},
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: 'ctr-target',
            containerImage: digestRef,
            imageDigest: digest,
            healthCheckUrl: null,
            releaseManifest: {
                schema: 1,
                serviceId: 'service-1',
                plan,
                planHash: 'sealed-plan-hash',
                artifact: { image: digestRef, digest, recordedAt: 'now' },
            },
            ...overrides,
        })
        const rollbackRow = {
            id: 'deploy-rollback',
            serviceId: 'service-1',
            metadata: {},
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: null,
            containerImage: null,
            imageDigest: null,
            healthCheckUrl: null,
        }
        const runnerResult = (overrides: Record<string, unknown> = {}) => ({
            containerId: 'container-1',
            containerName: 'runtime-container',
            containerImage: 'ghcr.io/acme/app:latest',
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
                mode: 'container_running',
                containerId: 'container-1',
                healthCheckUrl: null,
                healthCheckPath: null,
                maxRetries: 10,
                retryIntervalMs: 2000,
                verifiedAt: new Date().toISOString(),
            },
            ...overrides,
        })

        it('a rollback replays the recorded digest reference, never the mutable tag', async () => {
            deploymentRepository.findById.mockImplementation((id: string) =>
                id === 'deploy-target' ? targetRow() : rollbackRow
            )

            const outcome = await service.executeRollbackDeployment({
                rollbackDeploymentId: 'deploy-rollback',
                targetDeploymentId: 'deploy-target',
            })

            expect(outcome.containerImage).toBe(digestRef)
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
                'docker',
                expect.objectContaining({
                    artifact: expect.objectContaining({
                        containerImage: digestRef,
                        artifactDigest: digest,
                    }),
                })
            )
            // the rollback row carries the digest before it runs…
            expect(
                deploymentRepository.persistBuildArtifacts
            ).toHaveBeenCalledWith(
                'deploy-rollback',
                expect.objectContaining({
                    containerImage: digestRef,
                    imageDigest: digest,
                    status: 'deploying',
                })
            )
            // …and the success write keeps it.
            expect(
                deploymentRepository.persistBuildArtifacts
            ).toHaveBeenCalledWith(
                'deploy-rollback',
                expect.objectContaining({
                    status: 'success',
                    imageDigest: digest,
                })
            )
        })

        it('a row that only kept a tag replays the digest reference recorded on its manifest', async () => {
            deploymentRepository.findById.mockImplementation((id: string) =>
                id === 'deploy-target'
                    ? targetRow({
                          containerImage: 'ghcr.io/acme/app:v1',
                          imageDigest: null,
                      })
                    : rollbackRow
            )

            const outcome = await service.executeRollbackDeployment({
                rollbackDeploymentId: 'deploy-rollback',
                targetDeploymentId: 'deploy-target',
            })

            expect(outcome.containerImage).toBe(digestRef)
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
                'docker',
                expect.objectContaining({
                    artifact: expect.objectContaining({
                        artifactDigest: digest,
                    }),
                })
            )
        })

        it('a successful deploy records the digest the runner started', async () => {
            runtimeRunnerRegistryService.execute.mockResolvedValue(
                runnerResult({
                    containerImage: 'ghcr.io/acme/app:latest',
                    imageDigest: digest,
                })
            )

            await service.deployFromManifest({
                deploymentId: 'deployment-1',
                mode: 'build',
                result: {
                    containerImage: 'ghcr.io/acme/app:latest',
                    containerName: 'runtime-container',
                },
            })

            expect(
                deploymentRepository.persistBuildArtifacts
            ).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    status: 'success',
                    imageDigest: digest,
                })
            )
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

    describe('live progress events (DEPLOY-085)', () => {
        it('emits status, phase and log events in workflow order for one deployment', async () => {
            const row: Record<string, unknown> = {
                id: 'deployment-1',
                serviceId: 'service-1',
                status: 'queued',
                phase: 'queued',
                phaseProgress: 0,
                environment: 'production',
                metadata: {},
                buildStartedAt: null,
                deployStartedAt: null,
                containerName: null,
                containerImage: null,
                healthCheckUrl: null,
                updatedAt: '2026-11-18T00:00:00.000Z',
            }
            deploymentRepository.findById.mockImplementation(() => ({
                ...row,
            }))
            // Mirror the repository's write so the next read sees the transition it just made.
            deploymentRepository.persistBuildArtifacts.mockImplementation(
                (_id: string, data: Record<string, unknown>) => {
                    if (data.status !== undefined) row.status = data.status
                    if (data.phase !== undefined) row.phase = data.phase
                    if (data.phaseProgress !== undefined) {
                        row.phaseProgress = data.phaseProgress
                    }
                    return { ...row }
                }
            )

            await service.markBuildExecutionStarted(
                'deployment-1',
                new Date('2026-11-18T00:00:00.000Z')
            )
            await service.persistBuildExecutionResult('deployment-1', {
                containerImage: 'nginx:alpine',
                containerName: 'runtime-container',
                buildStartedAt: '2026-11-18T00:00:00.000Z',
                buildCompletedAt: '2026-11-18T00:01:00.000Z',
            })

            const calls = deploymentEventService.emit.mock.calls as [
                string,
                Record<string, unknown>,
                Record<string, unknown>,
            ][]

            expect(
                calls
                    .filter(([name]) => name === 'statusChanged')
                    .map(([, , payload]) => [
                        payload.status,
                        payload.previousStatus,
                        payload.phase,
                    ])
            ).toEqual([
                ['building', 'queued', 'building'],
                ['deploying', 'building', 'copying_files'],
                ['success', 'deploying', 'active'],
            ])

            expect(
                calls
                    .filter(([name]) => name === 'serviceStatusChanged')
                    .map(([, key, payload]) => [
                        key.serviceId,
                        payload.deploymentId,
                        payload.status,
                    ])
            ).toEqual([
                ['service-1', 'deployment-1', 'building'],
                ['service-1', 'deployment-1', 'deploying'],
                ['service-1', 'deployment-1', 'success'],
            ])

            expect(
                calls
                    .filter(([name]) => name === 'phaseUpdated')
                    .map(([, , payload]) => [payload.phase, payload.progress])
            ).toEqual([
                ['building', 25],
                ['copying_files', 50],
                ['active', 100],
            ])

            // Every line the attempt writes is published on the deployment's own key.
            const logs = calls.filter(([name]) => name === 'logAppended')
            expect(logs.length).toBeGreaterThan(0)
            for (const [, key] of logs) {
                expect(key).toEqual({ deploymentId: 'deployment-1' })
            }
        })

        it('does not publish a transition the terminal guard refused', async () => {
            deploymentRepository.findById.mockResolvedValue({
                id: 'deployment-1',
                serviceId: 'service-1',
                status: 'cancelled',
                phase: 'failed',
                phaseProgress: 100,
                environment: 'production',
                metadata: {},
                buildStartedAt: null,
                deployStartedAt: null,
                containerName: null,
                containerImage: null,
                healthCheckUrl: null,
                updatedAt: '2026-11-18T00:00:00.000Z',
            })
            deploymentRepository.persistBuildArtifacts.mockResolvedValue(null)

            await service.markBuildExecutionStarted(
                'deployment-1',
                new Date('2026-11-18T00:00:00.000Z')
            )

            expect(deploymentEventService.emit).not.toHaveBeenCalledWith(
                'statusChanged',
                expect.anything(),
                expect.anything()
            )
        })
    })

    describe('automatic rollback on a failed attempt (DEPLOY-071)', () => {
        const previous = {
            id: 'deploy-previous',
            serviceId: 'service-1',
            status: 'success',
            environment: 'production',
            metadata: {},
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: 'ctr-v1',
            containerImage: 'ghcr.io/acme/app:v1',
            healthCheckUrl: null,
            releaseManifest: {
                schema: 1,
                deploymentId: 'deploy-previous',
                serviceId: 'service-1',
                plan: {
                    builder: 'dockerfile',
                    runner: 'docker',
                    runtimeRunnerOptions: null,
                },
                planHash: 'plan-hash-v1',
            },
        }

        const failed = {
            id: 'deployment-1',
            serviceId: 'service-1',
            status: 'deploying',
            environment: 'production',
            metadata: {},
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: null,
            containerImage: null,
            healthCheckUrl: null,
        }

        const gateFailure = new Error(
            "Readiness health gate failed for container 'ctr-v2' after 10 retries"
        )

        beforeEach(() => {
            deploymentRepository.findById.mockImplementation((id: string) =>
                id === 'deploy-previous' ? previous : failed
            )
            deploymentRepository.findLatestSuccessfulDeployment.mockResolvedValue(
                previous
            )
            runtimeRunnerRegistryService.execute
                .mockRejectedValueOnce(gateFailure)
                .mockResolvedValueOnce({
                    containerId: 'container-v1',
                    containerName: 'ctr-v1',
                    containerImage: 'ghcr.io/acme/app:v1',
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
                        mode: 'container_running',
                        containerId: 'container-v1',
                        healthCheckUrl: null,
                        healthCheckPath: null,
                        maxRetries: 10,
                        retryIntervalMs: 2000,
                        verifiedAt: new Date().toISOString(),
                    },
                })
        })

        it('restores the previous sealed image under its own container name, once, without rebuilding', async () => {
            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    runtimeRunner: 'docker',
                    containerImage: 'ghcr.io/acme/app:v2',
                    containerName: 'ctr-v2',
                })
            ).rejects.toThrow('Container lifecycle failed')

            // The gate failure, then exactly ONE restore attempt.
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledTimes(
                2
            )
            expect(
                runtimeRunnerRegistryService.execute
            ).toHaveBeenNthCalledWith(
                2,
                'docker',
                expect.objectContaining({
                    deployment: expect.objectContaining({
                        deploymentContainerName: 'ctr-v1',
                    }),
                    artifact: expect.objectContaining({
                        containerImage: 'ghcr.io/acme/app:v1',
                        containerName: 'ctr-v1',
                    }),
                })
            )
        })

        it('keeps the failed deployment failed and records what is serving instead', async () => {
            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    runtimeRunner: 'docker',
                    containerImage: 'ghcr.io/acme/app:v2',
                    containerName: 'ctr-v2',
                })
            ).rejects.toThrow()

            expect(deploymentRepository.updateStatus).toHaveBeenCalledWith(
                'deployment-1',
                'failed',
                expect.anything()
            )
            expect(
                deploymentRepository.persistBuildArtifacts
            ).not.toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({ status: 'success' })
            )
            expect(deploymentRepository.updateMetadata).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    autoRollback: expect.objectContaining({
                        status: 'completed',
                        targetDeploymentId: 'deploy-previous',
                        containerImage: 'ghcr.io/acme/app:v1',
                        attempts: 1,
                    }),
                })
            )
            expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    step: 'auto_rollback_complete',
                    message: expect.stringContaining('Still serving') as string,
                })
            )
        })

        it('restores a swarm deployment with the sealed plan runner', async () => {
            deploymentRepository.findLatestSuccessfulDeployment.mockResolvedValue(
                {
                    ...previous,
                    releaseManifest: {
                        ...previous.releaseManifest,
                        plan: {
                            builder: 'dockerfile',
                            runner: 'swarm',
                            runtimeRunnerOptions: null,
                        },
                    },
                }
            )

            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    runtimeRunner: 'swarm',
                    containerImage: 'ghcr.io/acme/app:v2',
                    containerName: 'ctr-v2',
                })
            ).rejects.toThrow()

            expect(
                runtimeRunnerRegistryService.execute
            ).toHaveBeenNthCalledWith(
                2,
                'swarm',
                expect.objectContaining({
                    artifact: expect.objectContaining({
                        containerImage: 'ghcr.io/acme/app:v1',
                    }),
                })
            )
        })

        it('does not retry a restore when the failed attempt is itself a rollback', async () => {
            deploymentRepository.findById.mockResolvedValue({
                ...failed,
                metadata: { rollbackFrom: 'deploy-original' },
            })

            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    runtimeRunner: 'docker',
                    containerImage: 'ghcr.io/acme/app:v1',
                    containerName: 'ctr-v1',
                })
            ).rejects.toThrow()

            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledTimes(
                1
            )
            expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({ step: 'auto_rollback_skipped' })
            )
        })
    })

    describe('release phase (DEPLOY-054)', () => {
        const deployment = {
            runtimeRunner: 'docker',
            containerImage: 'ghcr.io/acme/app:v2',
            containerName: 'ctr-v2',
        }

        it('runs the pre-deploy command before anything is rolled out and refuses the attempt when it fails', async () => {
            deploymentCommand.run.mockResolvedValue({
                exitCode: 1,
                timedOut: false,
                logs: 'migration 004 failed',
                durationMs: 40,
            })

            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    ...deployment,
                    lifecycleCommands: { preDeployCommand: 'bun run migrate' },
                })
            ).rejects.toThrow(/pre-deploy command exited with code 1/)

            expect(deploymentCommand.run).toHaveBeenCalledTimes(1)
            expect(deploymentCommand.run).toHaveBeenCalledWith(
                expect.objectContaining({
                    deploymentId: 'deployment-1',
                    phase: 'pre_deploy',
                    command: 'bun run migrate',
                    image: 'ghcr.io/acme/app:v2',
                })
            )
            // Nothing was started, so the previous version keeps serving.
            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
            expect(deploymentRepository.updateStatus).toHaveBeenCalledWith(
                'deployment-1',
                'failed',
                expect.anything()
            )
            expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({ message: 'migration 004 failed' })
            )
            expect(
                deploymentRepository.recordSchemaMigration
            ).not.toHaveBeenCalled()
        })

        it('fails the deployment when the post-deploy command fails, after the new version came up', async () => {
            deploymentCommand.run
                .mockResolvedValueOnce({
                    exitCode: 0,
                    timedOut: false,
                    logs: 'migrated',
                    durationMs: 30,
                })
                .mockResolvedValueOnce({
                    exitCode: 3,
                    timedOut: false,
                    logs: 'seed failed',
                    durationMs: 10,
                })

            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    ...deployment,
                    lifecycleCommands: {
                        preDeployCommand: 'bun run migrate',
                        postDeployCommand: 'bun run seed',
                        timeoutSeconds: 120,
                    },
                })
            ).rejects.toThrow(/post-deploy command exited with code 3/)

            expect(deploymentCommand.run).toHaveBeenNthCalledWith(
                2,
                expect.objectContaining({
                    phase: 'post_deploy',
                    command: 'bun run seed',
                    timeoutMs: 120_000,
                })
            )
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledTimes(
                1
            )
            // A successful release phase is recorded on the sealed manifest.
            expect(
                deploymentRepository.recordSchemaMigration
            ).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    command: 'bun run migrate',
                    exitCode: 0,
                })
            )
            expect(deploymentRepository.updateStatus).toHaveBeenCalledWith(
                'deployment-1',
                'failed',
                expect.anything()
            )
        })

        it('runs the release phase in order: pre-deploy, rollout, post-deploy', async () => {
            await service.persistBuildExecutionResult('deployment-1', {
                ...deployment,
                lifecycleCommands: {
                    preDeployCommand: 'bun run migrate',
                    postDeployCommand: 'bun run seed',
                },
            })

            expect(deploymentCommand.run).toHaveBeenCalledTimes(2)
            const preDeploy =
                deploymentCommand.run.mock.invocationCallOrder[0] ?? 0
            const rollout =
                runtimeRunnerRegistryService.execute.mock
                    .invocationCallOrder[0] ?? 0
            const postDeploy =
                deploymentCommand.run.mock.invocationCallOrder[1] ?? 0

            expect(preDeploy).toBeLessThan(rollout)
            expect(rollout).toBeLessThan(postDeploy)
            expect(
                deploymentRepository.recordSchemaMigration
            ).toHaveBeenCalledTimes(1)
        })

        it('runs nothing when the service configures no release phase', async () => {
            await service.persistBuildExecutionResult('deployment-1', {
                ...deployment,
            })

            expect(deploymentCommand.run).not.toHaveBeenCalled()
            expect(
                deploymentRepository.recordSchemaMigration
            ).not.toHaveBeenCalled()
        })

        it('takes the pre-deploy snapshot before the migration and records the restore pointer', async () => {
            const snapshot = {
                databaseId: 'database-1',
                databaseName: 'orders',
                executionId: 'backup-1',
                status: 'succeeded' as const,
                sizeBytes: 1_024,
                storageKey: 'database-1/backup-1.dbk',
                checksum: 'a'.repeat(64),
                startedAt: '2026-12-08T10:00:00.000Z',
                finishedAt: '2026-12-08T10:00:01.000Z',
                error: null,
                restore: {
                    kind: 'backup-execution' as const,
                    databaseId: 'database-1',
                    executionId: 'backup-1',
                    procedure: 'databases.backupDrill' as const,
                },
            }
            preDeploySnapshot.snapshotBeforeDeploy.mockReturnValue(
                Effect.succeed(snapshot)
            )

            await service.persistBuildExecutionResult('deployment-1', {
                ...deployment,
                lifecycleCommands: {
                    preDeployCommand: 'bun run migrate',
                    preDeploySnapshot: true,
                },
            })

            const snapshotCall =
                preDeploySnapshot.snapshotBeforeDeploy.mock
                    .invocationCallOrder[0] ?? 0
            const migrationCall =
                deploymentCommand.run.mock.invocationCallOrder[0] ?? 0
            const rolloutCall =
                runtimeRunnerRegistryService.execute.mock
                    .invocationCallOrder[0] ?? 0
            expect(snapshotCall).toBeLessThan(migrationCall)
            expect(migrationCall).toBeLessThan(rolloutCall)
            expect(preDeploySnapshot.snapshotBeforeDeploy).toHaveBeenCalledWith(
                'service-1'
            )

            expect(deploymentRepository.updateMetadata).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    preDeploySnapshot: expect.objectContaining({
                        executionId: 'backup-1',
                    }),
                })
            )
            expect(deploymentRepository.updateMetadata).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    rollbackPlan: expect.objectContaining({
                        schemaMigrated: true,
                        restoreStrategy:
                            'restore-pre-deploy-snapshot-then-redeploy',
                        databaseSnapshot: expect.objectContaining({
                            executionId: 'backup-1',
                        }),
                    }),
                })
            )
        })

        it('aborts before the migration and routing when the pre-deploy snapshot fails', async () => {
            preDeploySnapshot.snapshotBeforeDeploy.mockReturnValue(
                Effect.succeed({
                    databaseId: 'database-1',
                    databaseName: 'orders',
                    executionId: 'backup-1',
                    status: 'failed' as const,
                    sizeBytes: 0,
                    storageKey: null,
                    checksum: null,
                    startedAt: '2026-12-08T10:00:00.000Z',
                    finishedAt: '2026-12-08T10:00:01.000Z',
                    error: 'the dump command produced no output',
                    restore: {
                        kind: 'backup-execution' as const,
                        databaseId: 'database-1',
                        executionId: 'backup-1',
                        procedure: 'databases.backupDrill' as const,
                    },
                })
            )

            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    ...deployment,
                    lifecycleCommands: {
                        preDeployCommand: 'bun run migrate',
                        preDeploySnapshot: true,
                    },
                })
            ).rejects.toThrow(/Pre-deploy database snapshot failed/)

            expect(deploymentCommand.run).not.toHaveBeenCalled()
            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
            // The pointer is kept: the operator can see which artifact failed.
            expect(deploymentRepository.updateMetadata).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    preDeploySnapshot: expect.objectContaining({
                        status: 'failed',
                    }),
                })
            )
        })

        it('refuses to route when a migration is required but none is configured', async () => {
            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    ...deployment,
                    lifecycleCommands: {
                        requirePreDeployMigration: true,
                    },
                })
            ).rejects.toThrow(/requires a pre-deploy migration/)

            expect(
                preDeploySnapshot.snapshotBeforeDeploy
            ).not.toHaveBeenCalled()
            expect(deploymentCommand.run).not.toHaveBeenCalled()
            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
        })
    })

    describe('Kubernetes/Nomad runtime-door provisioning lifecycle', () => {
        const kubernetesDeploymentRow = {
            id: 'deployment-1',
            organizationId: 'org-1',
            serviceId: 'service-1',
            triggeredBy: 'user-1',
            environment: 'production',
            domainUrl: null,
            metadata: {},
            buildStartedAt: null,
            deployStartedAt: null,
            containerName: null,
            containerImage: null,
            healthCheckUrl: null,
            releaseManifest: {
                effectiveConfig: {
                    port: 3000,
                    network: {
                        egress: {
                            mode: 'static',
                            staticDestinations: ['10.0.0.0/24'],
                            dnsResolvers: ['10.0.0.2'],
                        },
                    },
                },
            },
        }
        const doorOk = {
            ok: true,
            status: 'succeeded',
            resources: [],
            refusalCode: null,
            dependency: null,
            manualPath: null,
            reason: null,
        }

        it('applies and reconciles policy-only provisioning for kubernetes without skipping the runner', async () => {
            deploymentRepository.findById.mockResolvedValue(
                kubernetesDeploymentRow
            )
            await service.persistBuildExecutionResult('deployment-1', {
                runtimeRunner: 'kubernetes',
                containerImage: 'ghcr.io/acme/web:1',
                runtimeRunnerOptions: {
                    runner: 'kubernetes',
                    replicas: 2,
                    kubernetes: {
                        clusterId: '11111111-1111-4111-8111-111111111111',
                        namespace: 'team-a',
                    },
                },
            })

            expect(
                runtimeDoorProvisioningService.provisionRuntimeDoor
            ).toHaveBeenCalledWith({
                provider: 'kubernetes',
                clusterId: '11111111-1111-4111-8111-111111111111',
                namespace: 'team-a',
            })
            expect(
                runtimeDoorProvisioningService.applyDeployment
            ).toHaveBeenCalledWith(
                expect.objectContaining({
                    provider: 'kubernetes',
                    clusterId: '11111111-1111-4111-8111-111111111111',
                    namespace: 'team-a',
                    includeWorkload: false,
                    idempotencyKey:
                        'deployment-runtime-door:deployment-1:apply',
                    selectorLabels: {
                        'app.kubernetes.io/name':
                            'deployer-service-1-production',
                        'app.kubernetes.io/instance':
                            'deployer-service-1-production',
                    },
                    scope: expect.objectContaining({
                        organizationId: 'org-1',
                        projectId: 'project-1',
                        deploymentId: 'deployment-1',
                    }),
                    deployment: expect.objectContaining({
                        image: 'ghcr.io/acme/web:1',
                        replicas: 2,
                        podDisruptionBudget: true,
                        networkPolicy: {
                            egress: {
                                mode: 'static',
                                staticDestinations: ['10.0.0.0/24'],
                                dnsResolvers: ['10.0.0.2'],
                            },
                        },
                    }),
                })
            )
            expect(
                runtimeDoorProvisioningService.reconcileDeployment
            ).toHaveBeenCalledWith(
                expect.objectContaining({
                    idempotencyKey:
                        'deployment-runtime-door:deployment-1:reconcile',
                })
            )
            expect(
                runtimeDoorProvisioningService.reconcileRuntimeDoor
            ).toHaveBeenCalledWith({
                provider: 'kubernetes',
                clusterId: '11111111-1111-4111-8111-111111111111',
                namespace: 'team-a',
            })
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
                'kubernetes',
                expect.anything()
            )
            expect(
                deploymentRepository.persistBuildArtifacts
            ).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    metadata: expect.objectContaining({
                        runtimeDoorProvisioning: expect.objectContaining({
                            provider: 'kubernetes',
                            runtimeTransportEnabled: true,
                        }),
                    }),
                })
            )
        })

        it('fails the attempt honestly when runtime-door apply is refused and never starts the runner', async () => {
            deploymentRepository.findById.mockResolvedValue(
                kubernetesDeploymentRow
            )
            runtimeDoorProvisioningService.applyDeployment.mockReturnValue(
                Effect.succeed({
                    ok: false,
                    status: 'refused',
                    operation: null,
                    resources: [],
                    refusalCode: 'ownership_conflict',
                    dependency: null,
                    manualPath: 'manual: cleanup foreign policy',
                    reason: 'foreign deployment owns the policy',
                    idempotentReplay: false,
                    persisted: true,
                })
            )

            await expect(
                service.persistBuildExecutionResult('deployment-1', {
                    runtimeRunner: 'kubernetes',
                    containerImage: 'ghcr.io/acme/web:1',
                    runtimeRunnerOptions: {
                        runner: 'kubernetes',
                        kubernetes: {
                            clusterId: '11111111-1111-4111-8111-111111111111',
                            namespace: 'team-a',
                        },
                    },
                })
            ).rejects.toThrow(/ownership_conflict/)

            expect(runtimeRunnerRegistryService.execute).not.toHaveBeenCalled()
            expect(deploymentRepository.updateStatus).toHaveBeenCalledWith(
                'deployment-1',
                'failed',
                expect.anything()
            )
        })

        it('persists the Nomad host-volume refusal as a warning while completing policy reconciliation', async () => {
            deploymentRepository.findById.mockResolvedValue({
                ...kubernetesDeploymentRow,
                releaseManifest: { effectiveConfig: { port: 3000 } },
            })
            const refusedDoor = {
                ...doorOk,
                ok: false,
                status: 'refused',
                refusalCode: 'nomad_host_volume_unavailable',
                dependency: 'NOMAD_RUNTIME_HOST_VOLUME',
                manualPath: 'manual: register host volume',
                reason: 'Nomad cannot create host volumes',
            }
            runtimeDoorProvisioningService.provisionRuntimeDoor.mockReturnValue(
                Effect.succeed(refusedDoor)
            )
            runtimeDoorProvisioningService.reconcileRuntimeDoor.mockReturnValue(
                Effect.succeed(refusedDoor)
            )

            await service.persistBuildExecutionResult('deployment-1', {
                runtimeRunner: 'nomad',
                containerImage: 'ghcr.io/acme/web:1',
                runtimeRunnerOptions: {
                    runner: 'nomad',
                    nomad: {
                        nomadNamespace: 'batch',
                        datacenter: 'dc1',
                    },
                },
            })

            expect(
                runtimeDoorProvisioningService.applyDeployment
            ).toHaveBeenCalledWith(
                expect.objectContaining({
                    provider: 'nomad',
                    namespace: 'batch',
                    datacenter: 'dc1',
                    includeWorkload: false,
                })
            )
            expect(
                runtimeDoorProvisioningService.reconcileDeployment
            ).toHaveBeenCalled()
            expect(deploymentRepository.insertLog).toHaveBeenCalledWith(
                'deployment-1',
                expect.objectContaining({
                    level: 'warn',
                    step: 'runtime_door',
                    metadata: expect.objectContaining({
                        provider: 'nomad',
                        refusalCode: 'nomad_host_volume_unavailable',
                    }),
                })
            )
            expect(runtimeRunnerRegistryService.execute).toHaveBeenCalledWith(
                'nomad',
                expect.anything()
            )
        })

        it('never invokes runtime-door provisioning for docker, swarm or compose', async () => {
            for (const runnerKind of ['docker', 'swarm', 'docker_compose']) {
                await service.persistBuildExecutionResult('deployment-1', {
                    runtimeRunner: runnerKind,
                    containerImage: 'nginx:alpine',
                })
            }
            expect(
                runtimeDoorProvisioningService.provisionRuntimeDoor
            ).not.toHaveBeenCalled()
            expect(
                runtimeDoorProvisioningService.applyDeployment
            ).not.toHaveBeenCalled()
            expect(
                runtimeDoorProvisioningService.reconcileDeployment
            ).not.toHaveBeenCalled()
            expect(
                runtimeDoorProvisioningService.reconcileRuntimeDoor
            ).not.toHaveBeenCalled()
        })
    })
})
