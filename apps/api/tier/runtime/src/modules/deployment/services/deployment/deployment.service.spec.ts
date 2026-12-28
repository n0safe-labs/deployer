import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { PgDialect } from 'drizzle-orm/pg-core'
import { Deferred, Effect, Fiber, Option, Stream } from 'effect'
import { describe, it, expect, beforeEach, vi } from 'vitest'

import { runPromiseUnwrapped } from '@n0safe-labs/effect-core'

import { DockerEngine } from '@deployer/docker'
import { deploymentTriggerInputSchema } from '@deployer/runtime-contracts/modules/deployment/crud'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PurposeSecrets } from '@deployer/shared/core/modules/node-state/purpose-secrets'
import {
    runtimeConfigurationContextSchema,
    meshRuntimeConfigSchema,
    projectRuntimeConfigSchema,
    serviceRuntimeConfigSchema,
    userRuntimeConfigSchema,
    type ResolvedRuntimeConfiguration,
} from '@deployer/shared/core/modules/configuration/schemas/runtime-configuration.schema'
import { DeploymentProviderBuilderRunnerStateMachineService } from '@deployer/shared/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service'
import { PreviewEnvOverlayService } from '@deployer/shared/core/modules/deployment/services/preview-env-overlay.service'
import { SwarmCluster } from '@deployer/swarm'

import { CustomSourceProvider } from '@/modules/providers/code/custom/services/custom-source-provider.service'
import { GithubCredentials } from '@/modules/providers/code/github/services/github-credentials.service'
import { GithubSourceProvider } from '@/modules/providers/code/github/services/github-source-provider.service'
import { CodeProviderRegistry } from '@/modules/providers/code/shared/code-provider-registry.service'
import { UploadBundleRegistry } from '@/modules/providers/code/upload/services/upload-bundle-registry.service'
import { UploadSourceProvider } from '@/modules/providers/code/upload/services/upload-source-provider.service'
import { SourceGitPort } from '@/modules/providers/providers.ports'
import { ComposeRuntimeRunner } from '@/modules/runners/compose/compose-runtime-runner.service'
import { DockerRuntimeRunner } from '@/modules/runners/docker/docker-runtime-runner.service'
import { KubernetesRuntimeRunner } from '@/modules/runners/kubernetes/kubernetes-runtime-runner/kubernetes-runtime-runner.service'
import { NomadRuntimeRunner } from '@/modules/runners/nomad/nomad-runtime-runner/nomad-runtime-runner.service'
import { RegistryCredentials } from '@/modules/runners/registry-credentials.service'
import { RunnerEnvPort } from '@/modules/runners/runners.ports'
import { RuntimeRunnerRegistry } from '@/modules/runners/runtime-runner-registry.service'
import { SwarmRuntimeRunner } from '@/modules/runners/swarm/swarm-runtime-runner.service'
import { WorkloadEgress } from '@/modules/runners/egress/workload-egress.service'
import { run as runEffect } from '@/modules/runners/testing'

import {
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { DeploymentQueueLifecycle } from '../../queue/deployment-queue-lifecycle/deployment-queue-lifecycle.service'
import { InMemoryDeploymentQueueRepository } from '../../queue/repositories/in-memory-deployment-queue.repository'
import { InMemoryDeploymentRunRepository } from '../../repositories/in-memory-deployment-run.repository'
import { StoragePolicyResolverRegistry } from '../../storage/policy/storage-policy-resolver-registry.service'
import { StorageProviderRegistry } from '../../storage/storage-provider-registry.service'
import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import { APPROVAL_JOB_HOLD_AVAILABLE_AT } from '../deployment-approval/deployment-approval.policy'
import {
    DeploymentExecutionWorkflow,
    type DeploymentExecutionWorkflowShape,
} from '../deployment-execution-workflow/deployment-execution-workflow.service'
import { buildDeploymentManifestRecord } from '../deployment-manifest/deployment-manifest'
import {
    DeploymentManifestForeign,
    DeploymentManifestMissing,
    DeploymentManifestTampered,
} from '../deployment-manifest/deployment-manifest.errors'
import { hashEnvironmentVariables } from '../deployment-request-resolution/deployment-request-resolution'
import {
    DeploymentService,
    type DeploymentServiceShape,
} from './deployment.service'
import { PreviewTeardownService } from '../preview-teardown/preview-teardown.service'

import type { DynamicEnvironmentRow } from '../dynamic-environment/dynamic-environment'
import type { DeploymentRunRepositoryRequirements } from '../../repositories/deployment-run.repository'

/**
 * The in-memory run ledger reuses the real shape, whose methods name the database tags they yield.
 * It reads no database, so the spec discharges them here.
 */
const runRunLedger = <A, E>(
    effect: Effect.Effect<A, E, DeploymentRunRepositoryRequirements>
) =>
    runPromiseUnwrapped(
        effect.pipe(
            Effect.provideService(DatabasePort, { db: {} } as never)
        )
    )

/** The service answers Effects; the suite reads better awaiting them, so each Effect-returning method becomes a Promise. */
type Awaitable<T> = {
    [K in keyof T]: T[K] extends (
        ...args: infer A
    ) => Effect.Effect<infer R, any, any>
        ? (...args: A) => Promise<R>
        : T[K]
}

function awaitable<T extends object>(
    shape: T,
    provide: (
        effect: Effect.Effect<unknown>
    ) => Effect.Effect<unknown> = (effect) => effect
): Awaitable<T> {
    // The service is a class: its methods live on the prototype, not as own enumerable properties.
    const names = new Set<string>()
    for (
        let target: object | null = shape;
        target !== null && target !== Object.prototype;
        target = Object.getPrototypeOf(target) as object | null
    ) {
        for (const name of Object.getOwnPropertyNames(target)) {
            if (name !== 'constructor') names.add(name)
        }
    }
    return Object.fromEntries(
        [...names].map((name) => {
            const member = (shape as Record<string, unknown>)[name]
            return [
                name,
                typeof member === 'function'
                    ? (...args: unknown[]) => {
                          const result = (
                              member as (...a: unknown[]) => unknown
                          ).apply(shape, args)
                          return Effect.isEffect(result)
                              ? runPromiseUnwrapped(
                                    provide(
                                        result as Effect.Effect<unknown>
                                    )
                                )
                              : result
                      }
                    : member,
            ]
        })
    ) as Awaitable<T>
}

/* eslint-disable turbo/no-undeclared-env-vars -- specs exercise runtime env inputs */

/** One `environment_variables` row as the repository returns it (decrypted). */
const environmentVariableRow = (
    overrides: Partial<DynamicEnvironmentRow> = {}
): DynamicEnvironmentRow => ({
    key: 'DATABASE_URL',
    value: '',
    serviceId: 'service-1',
    isDynamic: true,
    template: null,
    resolutionStatus: 'resolved',
    resolvedValue: null,
    resolutionError: null,
    ...overrides,
})

describe('DeploymentService', () => {
    let service: Awaitable<DeploymentServiceShape>
    let deploymentRuns: InMemoryDeploymentRunRepository
    let queueRepository: InMemoryDeploymentQueueRepository
    let workflow: DeploymentExecutionWorkflowShape
    let mockRepository: any
    let mockDeploymentEventService: any
    let mockApprovalOutbox: { enqueue: ReturnType<typeof vi.fn> }
    let mockMaintenanceWindows: {
        listMaintenanceWindows: ReturnType<typeof vi.fn>
    }
    let mockCoreEventSyncService: any
    let mockGitService: any
    let mockGithubCredentials: any
    let mockContainers: any
    let mockPeerClient: any
    let mockPeer: any
    let mockDeploymentQueueEventService: any
    let mockProjectAccessService: any
    let mockUploadBundleRegistryService: any
    let mockRuntimeConfigurationAccessor: any
    let mockIngressRefresher: any
    let mockTeardownService: {
        teardownResources: ReturnType<typeof vi.fn>
    }
    const now = '2024-01-01T00:00:00.000Z'

    function defaultResolvedRuntimeConfiguration(): ResolvedRuntimeConfiguration {
        return {
            scope: 'project',
            context: runtimeConfigurationContextSchema.parse({}),
            mesh: meshRuntimeConfigSchema.parse({}),
            project: projectRuntimeConfigSchema.parse({}),
            service: serviceRuntimeConfigSchema.parse({}),
            user: userRuntimeConfigSchema.parse({}),
            effective: {
                deployment: {
                    strategy: 'rolling',
                    autoDeployEnabled: true,
                    previewEnabled: true,
                    requireApprovalForProduction: false,
                },
                routing: { forceHttps: false, domains: [] },
                execution: { providerType: 'github', runnerType: 'docker' },
                replicas: { min: 0, desired: 1, max: 3 },
                resources: { cpuMillicores: 100, memoryMb: 128 },
                envPolicy: { required: [], allowList: [], denyList: [] },
                traefik: {
                    enabled: true,
                    entryPoints: ['web'],
                    middlewares: [],
                    stripPrefix: null,
                    domains: [],
                    tls: { enabled: false, resolver: null },
                },
                lifecycle: { current: 'active', allowedNextStates: [] },
                environmentDomains: {
                    build: {},
                    runtime: {},
                    deployment: {},
                    network: {},
                    traefik: {},
                    provider: {},
                    runner: {},
                    security: {},
                },
                environment: {},
                featureFlags: {},
                constraints: {
                    canDeployToRequestedEnvironment: true,
                    providerAllowed: true,
                    runnerAllowed: true,
                    replicasWithinLimits: true,
                    resourcesWithinProjectLimits: true,
                    envPolicyValid: true,
                    lifecycleTransitionAllowed: true,
                    reason: null,
                    reasons: [],
                },
            },
            dispatchAudit: { evaluatedRules: 0, appliedRuleIds: [] },
        }
    }

    /** The saved service the runtime resolves for a deployment; tests override pieces per case. */
    function defaultRuntimeConfigurationSeed() {
        return {
            projectId: 'proj-1',
            projectSettings: null,
            service: {
                providerId: 'github',
                providerConfig: {
                    sourceUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                    rootPath: '/',
                    buildContext: '.',
                    dockerfilePath: 'Dockerfile',
                    image: '',
                    autoSyncEnabled: true,
                    webhookEnabled: true,
                    authSecretRef: 'default',
                },
                builderId: 'dockerfile',
                builderConfig: {
                    strategy: 'rolling',
                    networkMode: 'bridge',
                    gracefulShutdownSeconds: 30,
                    startCommand: '',
                    args: [],
                    ports: [3000],
                    volumeMounts: [],
                    secretRefs: [],
                },
                port: 3000,
                healthCheckPath: '/health',
                healthCheckInterval: 30,
                healthCheckTimeout: 10,
                healthCheckRetries: 3,
                customDomains: null,
                environmentVariables: null,
                resourceLimits: null,
            },
        }
    }

    const mockDeployment = {
        id: 'deploy-1',
        serviceId: 'service-1',
        triggeredBy: 'user-1',
        status: 'queued' as const,
        environment: 'production' as const,
        sourceType: 'github' as const,
        sourceConfig: { branch: 'main' },
        containerName: null,
        containerImage: null,
        domainUrl: null,
        healthCheckUrl: null,
        errorMessage: null,
        buildStartedAt: null,
        buildCompletedAt: null,
        deployStartedAt: null,
        deployCompletedAt: null,
        metadata: null,
        createdAt: now,
        updatedAt: now,
    }

    const mockSealedManifest = {
        schema: 1,
        deploymentId: 'deploy-2',
        serviceId: 'service-1',
        environment: 'production',
        environmentId: null,
        createdAt: now,
        actor: { userId: 'user-1' },
        parentDeploymentId: null,
        source: {
            sourceType: 'github',
            repositoryUrl: 'https://github.com/acme/repo',
            branch: 'main',
        },
        plan: {
            builder: 'dockerfile',
            runner: 'docker',
            runtimeRunnerOptions: null,
        },
        effectiveConfig: {},
        environmentVariables: {},
        planHash: 'sealed-plan-hash',
    }

    const mockSuccessDeployment = {
        ...mockDeployment,
        id: 'deploy-2',
        status: 'success' as const,
        environmentId: 'env-production',
        containerImage: 'ghcr.io/acme/app:v1',
        containerName: 'ctr-app-1',
        releaseManifest: mockSealedManifest,
    }

    const mockFailedDeployment = {
        ...mockDeployment,
        id: 'deploy-failed',
        status: 'failed' as const,
        // Real persisted shape: the discriminated trigger source (nested).
        sourceConfig: {
            sourceType: 'github',
            repositoryUrl: 'https://github.com/acme/repo',
            branch: 'main',
        },
    }

    const mockRollback = {
        id: 'rollback-1',
        fromDeploymentId: 'deploy-1',
        toDeploymentId: 'deploy-2',
        triggeredBy: 'user-1',
        status: 'completed' as const,
        reason: null,
        startedAt: now,
        completedAt: now,
        failedAt: null,
        errorMessage: null,
        metadata: null,
        createdAt: now,
        updatedAt: now,
    }

    const mockLog = {
        id: 'log-1',
        deploymentId: 'deploy-1',
        level: 'info' as const,
        message: 'Build started',
        phase: 'build',
        step: null,
        service: null,
        stage: null,
        metadata: null,
        timestamp: now,
    }

    const mockEventLog = {
        id: 'log-event-1',
        deploymentId: 'deploy-1',
        level: 'info' as const,
        message: 'Deployment queued',
        phase: 'queued',
        step: null,
        service: null,
        stage: 'queue',
        metadata: null,
        timestamp: now,
    }

    beforeEach(() => {
        deploymentRuns = new InMemoryDeploymentRunRepository()
        queueRepository = new InMemoryDeploymentQueueRepository()
        mockRepository = {
            findMany: vi.fn(() => Effect.void),
            findById: vi.fn(() => Effect.void),
            create: vi.fn(() => Effect.void),
            recordEnvironmentPromotion: vi.fn(() => Effect.void),
            updateStatus: vi.fn(() => Effect.void),
            persistBuildArtifacts: vi.fn(() => Effect.void),
            delete: vi.fn(() => Effect.void),
            findLogs: vi.fn(() => Effect.void),
            countLogs: vi.fn(() => Effect.void),
            findRollbacks: vi.fn(() => Effect.void),
            createRollback: vi.fn(() => Effect.void),
            createRollbackAttempt: vi.fn(() => Effect.void),
            findRollbackByToDeploymentId: vi.fn().mockReturnValue(Effect.succeed(null)),
            updateRollbackStatus: vi.fn(() => Effect.void),
            updatePhase: vi.fn(() => Effect.void),
            updateMetadata: vi.fn(() => Effect.void),
            mergeMetadata: vi.fn(() => Effect.void),
            insertLog: vi.fn(() => Effect.void),
            findRecentDeployments: vi.fn(() => Effect.void),
            findRecentLogs: vi.fn(() => Effect.void),
            findLatestSuccessfulDeployment: vi.fn().mockReturnValue(Effect.succeed(null)),
            findServiceIdsByProject: vi.fn(() => Effect.void),
            getServiceProjectId: vi.fn(() => Effect.void),
            getRuntimeConfigurationSeed: vi.fn(() => Effect.void),
            getProjectServices: vi.fn().mockReturnValue(Effect.succeed([])),
            getServiceDependencies: vi.fn(() => Effect.void),
            resolveEnvironment: vi.fn(() => Effect.void),
            getDeploymentEnforcementSeed: vi.fn().mockReturnValue(Effect.succeed({
                environment: {
                    id: 'env-prod-1',
                    isActive: true,
                    kind: 'stable',
                    rules: { autoDeployEnabled: true },
                    deploymentConfig: null,
                },
                link: null,
            })),
            // Rows, scoped by `(environmentId, serviceId)`. The fail-closed matrix
            // lives in `dynamic-environment.spec.ts`; this suite proves the seam asks
            // in scope and propagates the selector's refusal.
            getEnvironmentVariableRows: vi.fn().mockReturnValue(Effect.succeed([])),
            // PROJ-089: the production approval gate. A spec that exercises the
            // gate overrides these; the defaults keep every other case ungated.
            createApproval: vi.fn().mockReturnValue(Effect.succeed(null)),
            findApproval: vi.fn().mockReturnValue(Effect.succeed(null)),
            // C02: a sealed manifest read; a test that exercises replay/passport
            // supplies a row built by `buildDeploymentManifestRecord`.
            findDeploymentManifest: vi.fn().mockReturnValue(Effect.succeed(null)),
            findDeploymentManifestById: vi.fn().mockReturnValue(Effect.succeed(null)),
            settleApproval: vi.fn().mockReturnValue(Effect.succeed(null)),
            listApprovalVotes: vi.fn().mockReturnValue(Effect.succeed([])),
            insertApprovalVote: vi.fn((vote: any) =>
                Effect.succeed({
                    userId: vote.userId,
                    decision: vote.decision,
                    comment: vote.comment,
                    decidedAt: vote.decidedAt,
                })
            ),
            countEligibleApprovers: vi.fn().mockReturnValue(Effect.succeed(2)),
            getEnvironmentRequireApproval: vi.fn().mockReturnValue(Effect.succeed(false)),
            expireOverdueApprovals: vi.fn().mockReturnValue(Effect.succeed([])),
            listPendingApprovals: vi.fn().mockReturnValue(Effect.succeed([])),
            isSoleProjectMember: vi.fn().mockReturnValue(Effect.succeed(false)),
        }

        mockProjectAccessService = {
            findProjectById: vi.fn(),
            findCollaboratorByUserAndProject: vi.fn(),
        }

        mockDeploymentEventService = {
            emit: vi.fn(),
            // The service reads `subscribe$` (a Stream); the double forwards it to the same
            // mock so a test that stubs `subscribe` keeps working unchanged.
            subscribe$: vi.fn(),
        }
        mockApprovalOutbox = {
            enqueue: vi.fn(() => Effect.void),
        }
        mockMaintenanceWindows = {
            listMaintenanceWindows: vi.fn(() => Effect.succeed([])),
        }

        mockCoreEventSyncService = {
            registerNamespaceAdapter: vi.fn(),
            createStream: vi.fn(),
            updateStream: vi.fn(),
            deleteStream: vi.fn(),
        }

        mockGitService = {
            validateRepository: vi.fn(() => Effect.succeed(false)),
            resolveDefaultBranch: vi.fn(),
        }
        // DEPLOY-029: the provider probes the default branch (with the service credential) instead
        // of a bare `ls-remote`; this spec drives reachability through `validateRepository`.
        mockGitService.resolveDefaultBranch.mockImplementation(() =>
            mockGitService
                .validateRepository()
                .pipe(Effect.map((ok: boolean) => (ok ? 'main' : null)))
        )
        mockGithubCredentials = {
            forService: vi.fn(() => Effect.succeed(null)),
        }

        mockContainers = {
            stopByDeployment: vi.fn(() => Effect.void),
            listByDeployment: vi.fn(),
            list: vi.fn(() => Effect.succeed([])),
            remove: vi.fn(() => Effect.void),
            create: vi.fn(),
            start: vi.fn(),
            waitForHealth: vi.fn(),
        }

        mockPeerClient = {
            promotePreviewMapping: vi.fn(() =>
                Effect.succeed({ promoted: true, host: null })
            ),
            serviceDomainUrls: vi.fn(() => Effect.succeed({ urls: [] })),
            ingressSyncServiceConfiguration: vi.fn(() =>
                Effect.succeed({
                    success: true,
                    configId: 'cfg-1',
                    configName: 'service-route',
                    action: 'updated',
                    message: 'ok',
                })
            ),
            ingressHealthStatus: vi.fn(() => Effect.succeed({ rows: [] })),
            ingressCreateServiceConfiguration: vi.fn(() =>
                Effect.succeed({ created: true })
            ),
            ingressSyncServiceRoutes: vi.fn(() =>
                Effect.succeed({
                    success: false,
                    reason: 'no_domain_mappings',
                    urls: [],
                    primaryUrl: null,
                })
            ),
            ingressProvisionTlsCertificate: vi.fn(() =>
                Effect.succeed({ provisioned: false, host: null })
            ),
        }
        mockPeer = {
            call: vi.fn(
                (
                    _service: string,
                    _contract: unknown,
                    run: (client: typeof mockPeerClient) => Effect.Effect<unknown>
                ) => run(mockPeerClient)
            ),
        }

        mockRuntimeConfigurationAccessor = {
            resolveForDeployment: vi.fn(() =>
                Effect.succeed(defaultResolvedRuntimeConfiguration())
            ),
        }

        mockIngressRefresher = {
            refresh: vi.fn().mockResolvedValue(undefined),
        }

        mockTeardownService = {
            teardownResources: vi.fn(() =>
                Effect.succeed({
                    deploymentId: 'deploy-1',
                    resourceRemoved: true,
                    imageRemoved: false,
                })
            ),
        }

        mockDeploymentQueueEventService = {
            emit: vi.fn(),
        }

        mockUploadBundleRegistryService = {
            register: vi.fn((record: any) => ({
                ...record,
                uploadedAt: now,
            })),
            findByUploadId: vi.fn(),
        }

        const uploadBundles = {
            register: (record: any) =>
                Effect.sync(() =>
                    mockUploadBundleRegistryService.register(record)
                ),
            findByUploadId: (id: string) =>
                Effect.sync(() =>
                    mockUploadBundleRegistryService.findByUploadId(id)
                ),
        }
        // Test-only Effect context: what the module's providers and the runtime service
        // context supply when the service and workflow yield their tags directly.
        const provideTestContext = (effect: Effect.Effect<unknown>) =>
            effect.pipe(
                // The workflow mints the workload runtime token through PurposeSecrets;
                // this suite never asserts the token itself.
                Effect.provideService(PurposeSecrets, {
                    get: (purpose) =>
                        Effect.succeed(
                            purpose === 'workload'
                                ? 'test-platform-secret'
                                : null
                        ),
                    accepted: (purpose) =>
                        Effect.succeed(
                            purpose === 'workload'
                                ? ['test-platform-secret']
                                : []
                        ),
                    ring: (purpose) =>
                        Effect.succeed(
                            purpose === 'workload'
                                ? {
                                      generation: 1,
                                      current: 'test-platform-secret',
                                      previous: [],
                                  }
                                : null
                        ),
                }),
                Effect.provideService(
                    PreviewTeardownService,
                    mockTeardownService as never
                ),
                // The registry yields the provider for the source type; each provider
                // yields its collaborators when `resolveSourceCheckout` runs.
                Effect.provideService(
                    GithubSourceProvider,
                    new GithubSourceProvider.live()
                ),
                Effect.provideService(
                    UploadSourceProvider,
                    new UploadSourceProvider.live()
                ),
                Effect.provideService(
                    CustomSourceProvider,
                    new CustomSourceProvider.live()
                ),
                Effect.provideService(SourceGitPort, mockGitService as never),
                Effect.provideService(
                    GithubCredentials,
                    mockGithubCredentials as never
                ),
                Effect.provideService(
                    UploadBundleRegistry,
                    uploadBundles as never
                ),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    mockRepository as never
                ),
                Effect.provideService(
                    RuntimeRunnerRegistry,
                    new RuntimeRunnerRegistry.live()
                )
            )
            .pipe(
                Effect.provideService(
                    DockerRuntimeRunner,
                    new DockerRuntimeRunner.live(mockPeer as never)
                ),
                Effect.provideService(
                    SwarmRuntimeRunner,
                    new SwarmRuntimeRunner.live()
                ),
                Effect.provideService(
                    ComposeRuntimeRunner,
                    new ComposeRuntimeRunner.live()
                ),
                // The registry yields every runner before choosing; this suite
                // never executes the cluster-API runners, so stubs suffice.
                Effect.provideService(KubernetesRuntimeRunner, {
                    runnerType: 'kubernetes',
                    executeRuntime: () =>
                        Effect.die(
                            'kubernetes runner is not used in this suite'
                        ),
                } as never),
                Effect.provideService(NomadRuntimeRunner, {
                    runnerType: 'nomad',
                    executeRuntime: () =>
                        Effect.die(
                            'nomad runner is not used in this suite'
                        ),
                } as never),
                Effect.provideService(WorkloadEgress, {
                    plan: () => Effect.succeed({ labels: {} }),
                    enforce: () => Effect.succeed({ state: 'enforced' }),
                } as never),
                Effect.provideService(DockerEngine, {
                    containers: mockContainers,
                    // DEPLOY-005: the runner reads the started image's digest; the engine
                    // substitute must answer like a real one.
                    images: {
                        inspect: vi.fn(() =>
                            Effect.succeed({
                                Id: `sha256:${'a'.repeat(64)}`,
                                RepoDigests: [],
                            })
                        ),
                    },
                    swarmServices: {},
                    networks: {
                        ensureOverlay: vi.fn(() => Effect.void),
                    },
                } as never),
                Effect.provideService(SwarmCluster, {
                    getSwarmState: vi
                        .fn()
                        .mockResolvedValue({ active: false }),
                    assertClusterReady: vi.fn(() =>
                        Effect.fail(new Error('no swarm in unit tests'))
                    ),
                } as never),
                // `DEPLOYER_PREFIX` is the only env key read; "" is the unprefixed default install.
                Effect.provideService(RunnerEnvPort, {
                    get: vi.fn(() => ''),
                } as never),
                // Registry auth is resolved by the runner/build path; an empty
                // store is the anonymous-pull default this suite exercises.
                Effect.provideService(RegistryCredentials, {
                    list: vi.fn(() => Effect.succeed([])),
                    authForImage: vi.fn(() => Effect.succeed(null)),
                } as never)
            )
        // The workflow keeps its positional host argument for DI compatibility; it now yields Effects directly.
        const runnerHost = {
            run: (effect: Effect.Effect<unknown>) =>
                runEffect(provideTestContext(effect)),
        }
        // Test-only construction: `live` takes its collaborators positionally, exactly as the module wires them.
        workflow = new DeploymentExecutionWorkflow.live(
            mockRepository,
            new RuntimeRunnerRegistry.live(),
            runnerHost as never,
            mockDeploymentEventService,
            mockPeer,
            { external: vi.fn() } as never,
            // DEPLOY-054: no test here configures a release phase, so the executor is never
            // reached; it only has to satisfy the workflow's port.
            {
                run: () =>
                    Effect.succeed({
                        exitCode: 0,
                        timedOut: false,
                        logs: '',
                        durationMs: 0,
                    }),
            },
            {
                scanImage: vi.fn().mockResolvedValue({
                    vulnerabilities: [],
                    scanSummary: null,
                }),
            }
        )
        // Test-only construction: `live` takes its collaborators positionally, exactly as the module wires them.
        const built = new DeploymentService.live(
            mockRepository,
            mockDeploymentEventService,
            mockCoreEventSyncService,
            new CodeProviderRegistry.live(),
            new StorageProviderRegistry.live(),
            new StoragePolicyResolverRegistry.live(),
            workflow,
            new DeploymentQueueLifecycle.live(
                queueRepository,
                mockDeploymentQueueEventService
            ),
            deploymentRuns,
            DeploymentProviderBuilderRunnerStateMachineService.live,
            uploadBundles,
            mockProjectAccessService,
            mockPeer,
            mockRuntimeConfigurationAccessor,
            new PreviewEnvOverlayService.live(),
            mockIngressRefresher,
            {
                // The service yields Effect tags directly; its host is retained for DI compatibility.
                runUnwrapped: (effect: Effect.Effect<unknown>) =>
                    runPromiseUnwrapped(provideTestContext(effect)),
            } as never,
            // Approval has its own spec; this suite's deploys are assumed approved.
            { require: () => Effect.void },
            mockApprovalOutbox as never,
            mockMaintenanceWindows as never
        )
        service = awaitable(built, provideTestContext)
        vi.clearAllMocks()

        // Replay reads the newest log window: the offset comes from this count. One row is
        // the default so a replay window smaller than the page starts at the beginning.
        mockRepository.countLogs.mockReturnValue(Effect.succeed(1))
        mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))
        mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed(
            defaultRuntimeConfigurationSeed()
        ))
        mockRepository.getServiceDependencies.mockReturnValue(Effect.succeed([]))
        // DEPLOY-007: the resolved row mirrors the requested name, like a project
        // whose environment names match this suite's inputs. Re-established every
        // test so a case that overrides it cannot leak into the next one.
        mockRepository.resolveEnvironment.mockImplementation(
            (_serviceId: string, reference: string) =>
                Effect.succeed({
                    id: `env-${reference}`,
                    name: reference,
                    type: reference === 'preview' ? 'preview' : 'production',
                    kind: reference === 'preview' ? 'preview' : 'stable',
                    requireApproval: false,
                })
        )
        mockProjectAccessService.findProjectById.mockReturnValue(
            Effect.succeed({ id: 'proj-1', ownerId: 'user-1' })
        )
        mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
            Effect.succeed(null)
        )

        mockRepository.updatePhase.mockReturnValue(Effect.succeed(mockDeployment))
        mockRepository.persistBuildArtifacts.mockReturnValue(Effect.succeed(mockDeployment))
        mockRepository.insertLog.mockReturnValue(Effect.succeed(mockEventLog))
        mockRepository.createRollbackAttempt.mockReturnValue(Effect.succeed({
            deployment: {
                ...mockDeployment,
                id: 'deploy-rollback-1',
                status: 'queued',
                metadata: {
                    rollbackFrom: 'deploy-1',
                    targetDeploymentId: 'deploy-2',
                },
            },
            rollback: {
                id: 'rb-1',
                fromDeploymentId: 'deploy-1',
                toDeploymentId: 'deploy-rollback-1',
                triggeredBy: 'user-1',
                status: 'pending',
                reason: null,
                startedAt: null,
                completedAt: null,
                failedAt: null,
                errorMessage: null,
                metadata: { targetDeploymentId: 'deploy-2' },
                createdAt: now,
                updatedAt: now,
            },
            job: {
                id: 'job-rollback-1',
                type: 'rollback',
                status: 'queued',
                idempotencyKey: 'rollback:rb-1',
                workerId: null,
                lockToken: null,
                payload: {
                    deploymentId: 'deploy-rollback-1',
                    serviceId: 'service-1',
                    projectId: 'proj-1',
                    environment: 'production',
                    context: {
                        rollbackId: 'rb-1',
                        fromDeploymentId: 'deploy-1',
                        targetDeploymentId: 'deploy-2',
                    },
                },
                attempts: 0,
                maxAttempts: 5,
                availableAt: now,
                lastHeartbeatAt: null,
                leaseExpiresAt: null,
                connectivityStatus: null,
                startedAt: null,
                completedAt: null,
                lastError: null,
                metadata: {
                    reason: 'deployment_rollback',
                    source: 'deployment.rollback',
                },
                createdAt: now,
                updatedAt: now,
            },
        }))
        mockRepository.updateRollbackStatus.mockReturnValue(Effect.succeed({
            id: 'rb-1',
            fromDeploymentId: 'deploy-1',
            toDeploymentId: 'deploy-3',
            triggeredBy: 'user-1',
            status: 'in_progress',
            reason: null,
            startedAt: now,
            completedAt: null,
            failedAt: null,
            errorMessage: null,
            metadata: null,
            createdAt: now,
            updatedAt: now,
        }))
        mockContainers.listByDeployment.mockReturnValue(Effect.succeed([]))
        mockContainers.create.mockReturnValue(
            Effect.succeed({ id: 'container-1' })
        )
        mockContainers.start.mockReturnValue(Effect.succeed(undefined))
        mockContainers.waitForHealth.mockReturnValue(Effect.succeed(true))
        mockPeerClient.ingressSyncServiceConfiguration.mockReturnValue(
            Effect.succeed({
                configId: 'cfg-1',
                configName: 'service-route',
                success: true,
                action: 'updated',
                message: 'ok',
            })
        )
        mockPeerClient.ingressHealthStatus.mockReturnValue(
            Effect.succeed({ rows: [] })
        )
    })

    it('should be defined', () => {
        expect(service).toBeDefined()
    })

    it('registers the deployment event namespace when it starts', async () => {
        await service.onModuleInit()

        expect(
            mockCoreEventSyncService.registerNamespaceAdapter
        ).toHaveBeenCalledWith('deployment', expect.any(Function))
    })

    // ========================================
    // listDeployments
    // ========================================

    describe('listDeployments', () => {
        it('should delegate to repository findMany', async () => {
            const input = { limit: 20, offset: 0 }
            const mockResult = {
                data: [mockDeployment],
                meta: { total: 1, limit: 20, offset: 0, hasMore: false },
            }
            mockRepository.findMany.mockReturnValue(Effect.succeed(mockResult))

            const result = await service.listDeployments(input)

            expect(result).toEqual(mockResult)
            expect(mockRepository.findMany).toHaveBeenCalledWith(input)
        })
    })

    // ========================================
    // getDeploymentById
    // ========================================

    describe('getDeploymentById', () => {
        it('should return deployment when found', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))

            const result = await service.getDeploymentById('deploy-1')

            expect(result).toEqual(mockDeployment)
            expect(mockRepository.findById).toHaveBeenCalledWith('deploy-1')
        })

        it('should throw RuntimeNotFound when not found', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(null))

            await expect(service.getDeploymentById('missing')).rejects.toThrow(
                RuntimeNotFound
            )
        })
    })

    describe('uploadBundle', () => {
        it('should register uploaded bundle metadata in registry', async () => {
            const previous = process.env.DEPLOYER_UPLOADS_DIR
            process.env.DEPLOYER_UPLOADS_DIR = mkdtempSync(
                path.join(tmpdir(), 'deployer-upload-')
            )
            try {
                const file = new File(
                    [new Uint8Array([1, 2, 3, 4])],
                    'bundle.zip',
                    {
                        type: 'application/zip',
                    }
                )

                const result = await service.uploadBundle({ file })

                expect(result.uploadId).toBeTruthy()
                expect(result.fileName).toBe('bundle.zip')
                expect(result.fileSize).toBe(4)
                // DEPLOY-031: the stored path is derived from the server id, not the client name.
                expect(result.uploadPath).toBe(
                    `${path.dirname(result.uploadPath)}/${result.uploadId}.zip`
                )
                expect(
                    mockUploadBundleRegistryService.register
                ).toHaveBeenCalledWith(
                    expect.objectContaining({
                        uploadId: result.uploadId,
                        uploadPath: result.uploadPath,
                        fileName: 'bundle.zip',
                        fileSize: 4,
                        mimeType: 'application/zip',
                    })
                )
            } finally {
                if (previous === undefined) {
                    delete process.env.DEPLOYER_UPLOADS_DIR
                } else {
                    process.env.DEPLOYER_UPLOADS_DIR = previous
                }
            }
        })

        it('refuses an upload over the configured size cap', async () => {
            const previous = process.env.DEPLOYER_MAX_UPLOAD_BYTES
            process.env.DEPLOYER_MAX_UPLOAD_BYTES = '2'
            try {
                const file = new File(
                    [new Uint8Array([1, 2, 3, 4])],
                    'bundle.zip'
                )
                await expect(service.uploadBundle({ file })).rejects.toThrow(
                    RuntimeInvalid
                )
            } finally {
                if (previous === undefined) {
                    delete process.env.DEPLOYER_MAX_UPLOAD_BYTES
                } else {
                    process.env.DEPLOYER_MAX_UPLOAD_BYTES = previous
                }
            }
        })

        it('refuses a target service the caller may not deploy to', async () => {
            const file = new File([new Uint8Array([1])], 'bundle.zip')
            await expect(
                service.uploadBundle(
                    { file, serviceId: 'service-1' },
                    'other-user'
                )
            ).rejects.toThrow(RuntimeForbidden)
        })
    })

    // ========================================
    // triggerDeployment
    // ========================================

    describe('deploymentTriggerInputSchema (DEPLOY-007)', () => {
        it('accepts a free-form environment name and leaves an omitted one undefined', () => {
            expect(
                deploymentTriggerInputSchema.parse({
                    serviceId: '0b6f1c2e-8f2f-4c0c-9a0e-3f0e2f0e2f0e',
                    environment: 'qa',
                }).environment
            ).toBe('qa')
            // Omitted is "not given", not production: the runtime rejects it.
            expect(
                deploymentTriggerInputSchema.parse({
                    serviceId: '0b6f1c2e-8f2f-4c0c-9a0e-3f0e2f0e2f0e',
                }).environment
            ).toBeUndefined()
        })

        it('accepts an environment id', () => {
            expect(
                deploymentTriggerInputSchema.parse({
                    serviceId: '0b6f1c2e-8f2f-4c0c-9a0e-3f0e2f0e2f0e',
                    environment: '7f2a0d55-1a3c-4a8e-9d2f-6b1c8e0a7d31',
                }).environment
            ).toBe('7f2a0d55-1a3c-4a8e-9d2f-6b1c8e0a7d31')
        })
    })

    describe('triggerDeployment', () => {
        it('resolves a custom project environment by name and stores it (DEPLOY-007)', async () => {
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-qa-1',
                name: 'qa',
                type: 'development',
                kind: 'stable',
                requireApproval: false,
            }))
            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                environment: 'qa',
            }))

            await service.triggerDeployment(
                {
                    serviceId: 'service-1',
                    environment: 'qa',
                },
                'user-1'
            )

            expect(mockRepository.resolveEnvironment).toHaveBeenCalledWith(
                'service-1',
                'qa'
            )
            expect(mockRepository.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    environment: 'qa',
                    environmentId: 'env-qa-1',
                })
            )
            // The configuration resolver only speaks legacy names: a custom
            // stable env is resolved as its legacy `type`, not as `qa`.
            expect(
                mockRuntimeConfigurationAccessor.resolveForDeployment
            ).toHaveBeenCalledWith(
                expect.objectContaining({ environment: 'development' })
            )
        })

        it('refuses an unknown environment with a typed not-found (DEPLOY-007)', async () => {
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed(null))

            await expect(
                service.triggerDeployment(
                    {
                        serviceId: 'service-1',
                        environment: 'nope',
                    } as any,
                    'user-1'
                )
            ).rejects.toThrow(RuntimeNotFound)
            expect(mockRepository.create).not.toHaveBeenCalled()
            expect(
                mockRuntimeConfigurationAccessor.resolveForDeployment
            ).not.toHaveBeenCalled()
        })

        it('refuses a trigger that names no environment instead of assuming production', async () => {
            await expect(
                service.triggerDeployment(
                    { serviceId: 'service-1' } as any,
                    'user-1'
                )
            ).rejects.toThrow(/Choose an environment/)
            expect(mockRepository.resolveEnvironment).not.toHaveBeenCalled()
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should create a deployment record and return it', async () => {
            mockRepository.create.mockReturnValue(Effect.succeed(mockDeployment))
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                },
            } as any
            const result = await service.triggerDeployment(input, 'user-1')

            expect(result).toEqual(mockDeployment)
            expect(mockRepository.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    serviceId: 'service-1',
                    triggeredBy: 'user-1',
                })
            )
            expect(mockRepository.insertLog).toHaveBeenCalledWith(
                'deploy-1',
                expect.objectContaining({
                    stage: 'provider',
                    step: 'checkout_resolved',
                    phase: 'queued',
                })
            )
        })

        it('refuses a deploy to a paused environment with a typed reason (DEPLOY-008)', async () => {
            mockRepository.getDeploymentEnforcementSeed.mockReturnValue(Effect.succeed({
                environment: {
                    id: 'env-prod-1',
                    isActive: false,
                    kind: 'stable',
                    rules: { autoDeployEnabled: true },
                    deploymentConfig: null,
                },
                link: null,
            }))

            await expect(
                service.triggerDeployment(
                    {
                        serviceId: 'service-1',
                        environment: 'production',
                    } as any,
                    'user-1'
                )
            ).rejects.toMatchObject({
                code: 'environment_inactive',
                reason: expect.stringContaining('inactive'),
            })
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('refuses a deploy to a disabled service↔environment link (DEPLOY-008)', async () => {
            mockRepository.getDeploymentEnforcementSeed.mockReturnValue(Effect.succeed({
                environment: {
                    id: 'env-prod-1',
                    isActive: true,
                    kind: 'stable',
                    rules: { autoDeployEnabled: true },
                    deploymentConfig: null,
                },
                link: { isEnabled: false, overrides: null },
            }))

            await expect(
                service.triggerDeployment(
                    {
                        serviceId: 'service-1',
                        environment: 'production',
                    } as any,
                    'user-1'
                )
            ).rejects.toMatchObject({ code: 'environment_link_disabled' })
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('refuses a system-triggered deploy when auto-sync is off (DEPLOY-096)', async () => {
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                projectId: 'proj-1',
                projectSettings: null,
                service: {
                    providerId: 'github',
                    providerConfig: {
                        sourceUrl: 'https://github.com/acme/repo',
                        branch: 'main',
                        rootPath: '/',
                        buildContext: '.',
                        dockerfilePath: 'Dockerfile',
                        image: '',
                        autoSyncEnabled: false,
                        webhookEnabled: true,
                        authSecretRef: 'default',
                    },
                    builderId: 'dockerfile',
                    builderConfig: {
                        strategy: 'rolling',
                        networkMode: 'bridge',
                        gracefulShutdownSeconds: 30,
                        startCommand: '',
                        args: [],
                        ports: [3000],
                        volumeMounts: [],
                        secretRefs: [],
                    },
                    port: 3000,
                    healthCheckPath: '/health',
                    healthCheckInterval: 30,
                    healthCheckTimeout: 10,
                    healthCheckRetries: 3,
                    customDomains: null,
                    environmentVariables: null,
                    resourceLimits: null,
                },
            }))

            await expect(
                service.triggerDeploymentAsSystem(
                    {
                        serviceId: 'service-1',
                        environment: 'production',
                    } as any,
                    'github-push'
                )
            ).rejects.toMatchObject({ code: 'auto_sync_disabled' })
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should enqueue a deploy orchestration queue job', async () => {
            mockRepository.create.mockReturnValue(Effect.succeed(mockDeployment))
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                },
            } as any
            await service.triggerDeployment(input, 'user-1')

            const jobs = (
                await service.listQueueJobs({ limit: 100, offset: 0 })
            ).items
            expect(jobs).toHaveLength(1)
            expect(jobs[0]).toMatchObject({
                type: 'deploy',
                status: 'queued',
                idempotencyKey: 'deploy:deploy-1:trigger',
                payload: {
                    deploymentId: 'deploy-1',
                    serviceId: 'service-1',
                    projectId: 'proj-1',
                    environment: 'production',
                    context: {
                        dependencyGraph: {
                            serviceId: 'service-1',
                            dependencies: [],
                            requiredServiceIds: [],
                        },
                        sourceCheckout: {
                            provider: 'github',
                            repositoryUrl: 'https://github.com/acme/repo',
                            branch: 'main',
                        },
                    },
                },
            })
        })

        it('stores environment references, not values, in the queued job (DEPLOY-023)', async () => {
            mockRepository.create.mockReturnValue(Effect.succeed(mockDeployment))
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            const resolved = defaultResolvedRuntimeConfiguration()
            mockRuntimeConfigurationAccessor.resolveForDeployment.mockReturnValue(
                Effect.succeed({
                    ...resolved,
                    effective: {
                        ...resolved.effective,
                        environment: {
                            DATABASE_URL: 'postgres://user:s3cret@db/app',
                            NODE_ENV: 'production',
                        },
                    },
                })
            )

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                },
            } as any
            await service.triggerDeployment(input, 'user-1')

            // The API read is the job row: keys stay, values are references.
            const jobs = (
                await service.listQueueJobs({ limit: 100, offset: 0 })
            ).items
            expect(jobs[0]?.payload.context).toMatchObject({
                runtimeConfiguration: {
                    environment: {
                        DATABASE_URL: 'env:DATABASE_URL',
                        NODE_ENV: 'env:NODE_ENV',
                    },
                },
            })
            expect(JSON.stringify(jobs)).not.toContain('s3cret')
        })

        it('should reject deployment when service dependency graph crosses project boundaries', async () => {
            mockRepository.getServiceDependencies.mockReturnValue(Effect.succeed([
                {
                    dependsOnServiceId: 'service-2',
                    isRequired: true,
                    dependsOnProjectId: 'proj-2',
                },
            ]))

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should propagate required dependency ids into deployment queue context', async () => {
            mockRepository.getServiceDependencies.mockReturnValue(Effect.succeed([
                {
                    dependsOnServiceId: 'service-2',
                    isRequired: true,
                    dependsOnProjectId: 'proj-1',
                },
                {
                    dependsOnServiceId: 'service-3',
                    isRequired: false,
                    dependsOnProjectId: 'proj-1',
                },
            ]))
            mockRepository.create.mockReturnValue(Effect.succeed(mockDeployment))
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )

            await service.triggerDeployment(
                {
                    serviceId: 'service-1',
                    environment: 'production',
                    source: {
                        sourceType: 'github',
                        repositoryUrl: 'https://github.com/acme/repo',
                        branch: 'main',
                    },
                } as any,
                'user-1'
            )

            const jobs: {
                payload?: { context?: { dependencyGraph?: unknown } }
            }[] = Array.from(
                (await service.listQueueJobs({ limit: 100, offset: 0 })).items
            )

            expect(jobs).toHaveLength(1)
            expect(jobs[0]?.payload?.context?.dependencyGraph).toEqual({
                serviceId: 'service-1',
                dependencies: [
                    { dependsOnServiceId: 'service-2', isRequired: true },
                    { dependsOnServiceId: 'service-3', isRequired: false },
                ],
                requiredServiceIds: ['service-2'],
            })
        })

        it('should reject github trigger when the saved service has no repository url', async () => {
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                projectId: 'proj-1',
                projectSettings: null,
                service: {
                    providerId: 'github',
                    providerConfig: null,
                    builderId: 'dockerfile',
                    builderConfig: null,
                    port: null,
                    healthCheckPath: null,
                    healthCheckInterval: null,
                    healthCheckTimeout: null,
                    healthCheckRetries: null,
                    customDomains: null,
                    environmentVariables: null,
                    resourceLimits: null,
                },
            }))
            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should reject github trigger when repository is not accessible', async () => {
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(false)
            )

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should reject deployment when runtime configuration blocks target environment', async () => {
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                projectId: 'proj-1',
                projectSettings: {
                    requireApprovalForProduction: true,
                },
                service: {
                    providerId: 'github',
                    builderId: 'dockerfile',
                    customDomains: null,
                    environmentVariables: null,
                    resourceLimits: null,
                },
            }))

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should throw RuntimeForbidden when caller is not owner or collaborator', async () => {
            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'other-user')
            ).rejects.toThrow(RuntimeForbidden)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should allow platform operator to trigger deployment without project membership', async () => {
            mockRepository.create.mockReturnValue(Effect.succeed(mockDeployment))
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                },
            } as any

            const result = await service.triggerDeployment(
                input,
                'other-user',
                'operator'
            )

            expect(result).toEqual(mockDeployment)
            expect(mockRepository.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    serviceId: 'service-1',
                    triggeredBy: 'other-user',
                })
            )
        })

        it('should enqueue an upload deployment with upload source context', async () => {
            mockUploadBundleRegistryService.findByUploadId.mockReturnValue({
                uploadId: 'upload-123',
                uploadPath: '/tmp/uploads/upload-123',
                fileName: 'bundle.zip',
                fileSize: 12345,
                mimeType: 'application/zip',
                uploadedAt: now,
            })
            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                id: 'deploy-upload-1',
                sourceType: 'upload',
                sourceConfig: {
                    fileName: 'bundle.zip',
                    fileSize: 12345,
                    customData: {
                        uploadId: 'upload-123',
                        uploadPath: '/tmp/uploads/upload-123',
                    },
                },
            }))

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'upload',
                    fileName: 'bundle.zip',
                    fileSize: 12345,
                    uploadId: 'upload-123',
                    uploadPath: '/tmp/uploads/upload-123',
                    customData: {
                        uploadId: 'upload-123',
                        uploadPath: '/tmp/uploads/upload-123',
                    },
                },
            } as any

            const result = await service.triggerDeployment(input, 'user-1')

            expect(result.id).toBe('deploy-upload-1')
            const jobs: {
                payload?: { context?: { sourceCheckout?: unknown } }
            }[] = Array.from(
                (await service.listQueueJobs({ limit: 100, offset: 0 })).items
            )
            expect(jobs).toHaveLength(1)
            expect(jobs[0]?.payload?.context?.sourceCheckout).toEqual({
                provider: 'upload',
                uploadId: 'upload-123',
                uploadPath: '/tmp/uploads/upload-123',
                fileName: 'bundle.zip',
                fileSize: 12345,
            })
            expect(
                (
                    jobs[0]?.payload as
                        { context?: { storageBinding?: unknown } } | undefined
                )?.context?.storageBinding
            ).toMatchObject({
                storageType: 'volume',
                autoRedeployOnUpdate: false,
                updateStrategy: 'manual_update_button',
            })
            expect(mockGitService.validateRepository).not.toHaveBeenCalled()
        })

        it('should resolve upload source path from registry when trigger provides uploadId only', async () => {
            mockUploadBundleRegistryService.findByUploadId.mockReturnValue({
                uploadId: 'upload-registry-1',
                uploadPath: '/tmp/uploads/upload-registry-1-bundle.zip',
                fileName: 'bundle.zip',
                fileSize: 45678,
                mimeType: 'application/zip',
                uploadedAt: now,
            })

            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                id: 'deploy-upload-registry-1',
                sourceType: 'upload',
                sourceConfig: {
                    fileName: 'bundle.zip',
                    fileSize: 45678,
                    customData: {
                        uploadId: 'upload-registry-1',
                    },
                },
            }))

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'upload',
                    uploadId: 'upload-registry-1',
                    customData: {
                        uploadId: 'upload-registry-1',
                    },
                },
            } as any

            const result = await service.triggerDeployment(input, 'user-1')

            expect(result.id).toBe('deploy-upload-registry-1')
            expect(
                mockUploadBundleRegistryService.findByUploadId
            ).toHaveBeenCalledWith('upload-registry-1')

            const jobs: {
                payload?: { context?: { sourceCheckout?: unknown } }
            }[] = Array.from(
                (await service.listQueueJobs({ limit: 100, offset: 0 })).items
            )
            expect(jobs).toHaveLength(1)
            expect(jobs[0]?.payload?.context?.sourceCheckout).toEqual({
                provider: 'upload',
                uploadId: 'upload-registry-1',
                uploadPath: '/tmp/uploads/upload-registry-1-bundle.zip',
                fileName: 'bundle.zip',
                fileSize: 45678,
            })
        })

        it('should reject upload trigger when uploadId cannot be resolved and uploadPath is absent', async () => {
            mockUploadBundleRegistryService.findByUploadId.mockReturnValue(null)

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'upload',
                    uploadId: 'upload-missing-1',
                    customData: {
                        uploadId: 'upload-missing-1',
                    },
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
            expect(
                mockUploadBundleRegistryService.findByUploadId
            ).toHaveBeenCalledWith('upload-missing-1')
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should derive storage redeploy policy from service metadata when trigger has no storage config', async () => {
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                projectId: 'proj-1',
                projectSettings: null,
                service: {
                    providerId: 'github',
                    providerConfig: {
                        sourceUrl: 'https://github.com/acme/repo',
                        branch: 'main',
                        rootPath: '/',
                        buildContext: '.',
                        dockerfilePath: 'Dockerfile',
                        image: '',
                        autoSyncEnabled: true,
                        webhookEnabled: true,
                        authSecretRef: 'default',
                    },
                    builderId: 'dockerfile',
                    builderConfig: null,
                    port: null,
                    healthCheckPath: null,
                    healthCheckInterval: null,
                    healthCheckTimeout: null,
                    healthCheckRetries: null,
                    customDomains: null,
                    environmentVariables: null,
                    resourceLimits: null,
                    metadata: {
                        customData: {
                            storage: {
                                type: 'local',
                                autoRedeployOnUpdate: true,
                                mountPath: '/workspace/persisted',
                                local: {
                                    rootPath: '/srv/storage/services/service-1',
                                },
                            },
                        },
                    },
                },
            }))
            mockRuntimeConfigurationAccessor.resolveForDeployment.mockReturnValue(
                Effect.succeed({
                    ...defaultResolvedRuntimeConfiguration(),
                    service: {
                        ...defaultResolvedRuntimeConfiguration().service,
                        metadata: {
                            customData: {
                                storage: {
                                    type: 'local',
                                    autoRedeployOnUpdate: true,
                                    mountPath: '/workspace/persisted',
                                    local: {
                                        rootPath:
                                            '/srv/storage/services/service-1',
                                    },
                                },
                            },
                        },
                    },
                })
            )

            mockRepository.create.mockReturnValue(Effect.succeed(mockDeployment))
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                },
            } as any

            await service.triggerDeployment(input, 'user-1')

            const jobs: {
                payload?: { context?: { storageBinding?: unknown } }
            }[] = Array.from(
                (await service.listQueueJobs({ limit: 100, offset: 0 })).items
            )
            expect(jobs).toHaveLength(1)
            expect(jobs[0]?.payload?.context?.storageBinding).toMatchObject({
                storageType: 'local',
                autoRedeployOnUpdate: true,
                updateStrategy: 'auto_redeploy',
                mountPath: '/workspace/persisted',
            })
        })

        it('should reject upload trigger without sourceConfig.customData.uploadId', async () => {
            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'upload',
                    fileName: 'bundle.zip',
                    fileSize: 12345,
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should reject upload trigger targeting dockerfile runtime without containerImage', async () => {
            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'upload',
                    fileName: 'bundle.zip',
                    fileSize: 12345,
                    uploadId: 'upload-123',
                    runtimeRunner: 'dockerfile',
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should ignore execution.builder and use the saved dockerfile plan', async () => {
            mockUploadBundleRegistryService.findByUploadId.mockReturnValue({
                uploadId: 'upload-123',
                uploadPath: '/tmp/uploads/upload-123',
                fileName: 'bundle.zip',
                fileSize: 12345,
                mimeType: 'application/zip',
                uploadedAt: now,
            })
            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                id: 'deploy-upload-builder-1',
                sourceType: 'upload',
                sourceConfig: {
                    fileName: 'bundle.zip',
                    fileSize: 12345,
                    customData: {
                        uploadId: 'upload-123',
                        uploadPath: '/tmp/uploads/upload-123',
                        runtimeRunner: 'dockerfile',
                    },
                },
            }))

            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'upload',
                    fileName: 'bundle.zip',
                    fileSize: 12345,
                    uploadId: 'upload-123',
                    uploadPath: '/tmp/uploads/upload-123',
                    runtimeRunner: 'dockerfile',
                    customData: {
                        uploadId: 'upload-123',
                        uploadPath: '/tmp/uploads/upload-123',
                        runtimeRunner: 'dockerfile',
                    },
                },
                execution: {
                    builder: 'nixpacks',
                    runner: 'dockerfile',
                    healthChecks: {
                        runtime: {
                            maxRetries: 7,
                            retryIntervalMs: 600,
                        },
                    },
                },
            } as any

            const result = await service.triggerDeployment(input, 'user-1')

            expect(result.id).toBe('deploy-upload-builder-1')
            const jobs: {
                payload?: { context?: { executionPlan?: unknown } }
            }[] = Array.from(
                (await service.listQueueJobs({ limit: 100, offset: 0 })).items
            )
            expect(jobs).toHaveLength(1)
            expect(jobs[0]?.payload?.context?.executionPlan).toEqual(
                expect.objectContaining({
                    // DEPLOY-002: the saved service wins; execution.nixpacks is ignored.
                    builder: 'dockerfile',
                    runner: 'dockerfile',
                    customCommands: null,
                    healthChecks: null,
                })
            )
        })

        it('should enqueue a saved prebuilt-image deployment with the external builder', async () => {
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                projectId: 'proj-1',
                projectSettings: null,
                service: {
                    providerId: 'container-registry',
                    providerConfig: {
                        sourceUrl: '',
                        branch: 'main',
                        rootPath: '/',
                        buildContext: '.',
                        image: 'registry.local/custom:latest',
                        autoSyncEnabled: false,
                        webhookEnabled: false,
                        authSecretRef: 'default',
                    },
                    builderId: 'manual',
                    builderConfig: {
                        strategy: 'rolling',
                        networkMode: 'bridge',
                        gracefulShutdownSeconds: 30,
                        startCommand: '',
                        args: [],
                        ports: [],
                        volumeMounts: [],
                        secretRefs: [],
                    },
                    port: null,
                    healthCheckPath: null,
                    healthCheckInterval: null,
                    healthCheckTimeout: null,
                    healthCheckRetries: null,
                    customDomains: null,
                    environmentVariables: null,
                    resourceLimits: null,
                },
            }))
            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                id: 'deploy-custom-1',
                sourceType: 'custom',
                sourceConfig: {
                    customData: {
                        containerImage: 'registry.local/custom:latest',
                    },
                },
            }))

            const input = {
                serviceId: 'service-1',
                environment: 'preview',
            } as any

            const result = await service.triggerDeployment(input, 'user-1')

            expect(result.id).toBe('deploy-custom-1')

            const jobs: {
                payload?: { context?: { sourceCheckout?: unknown } }
            }[] = Array.from(
                (await service.listQueueJobs({ limit: 100, offset: 0 })).items
            )

            expect(jobs).toHaveLength(1)
            expect(jobs[0]?.payload?.context?.sourceCheckout).toEqual(
                expect.objectContaining({
                    provider: 'custom',
                    containerImage: 'registry.local/custom:latest',
                })
            )
            expect(
                (
                    jobs[0]?.payload as
                        | {
                              context?: {
                                  executionPlan?: { builder?: string | null }
                              }
                          }
                        | undefined
                )?.context?.executionPlan?.builder
            ).toBe('external')
        })

        it('should reject non-external builder for docker registry/custom provider', async () => {
            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'custom',
                    customData: {
                        containerImage: 'registry.local/custom:latest',
                        runtimeRunner: 'dockerfile',
                    },
                },
                execution: {
                    builder: 'nixpacks',
                    runner: 'dockerfile',
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should reject custom commands for docker registry/custom provider', async () => {
            const input = {
                serviceId: 'service-1',
                environment: 'production',
                source: {
                    sourceType: 'custom',
                    customData: {
                        containerImage: 'registry.local/custom:latest',
                        runtimeRunner: 'dockerfile',
                    },
                },
                execution: {
                    customCommands: {
                        cli: { node: true },
                        runCommand: 'node server.js',
                    },
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('should reject preview deployment when state-machine policy disables preview creation', async () => {
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                projectId: 'proj-1',
                projectSettings: {
                    deploymentStateMachine: {
                        preview: {
                            createEnabled: false,
                        },
                    },
                },
                service: {
                    providerId: 'github',
                    builderId: 'dockerfile',
                    customDomains: null,
                    environmentVariables: null,
                    resourceLimits: null,
                },
            }))

            const input = {
                serviceId: 'service-1',
                environment: 'preview',
                source: {
                    sourceType: 'github',
                    repositoryUrl: 'https://github.com/acme/repo',
                    branch: 'main',
                },
            } as any

            await expect(
                service.triggerDeployment(input, 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('wires the persisted resolution of a dynamic variable into the deployment environment', async () => {
            mockRepository.create.mockReturnValue(Effect.succeed(mockDeployment))
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.getEnvironmentVariableRows.mockReturnValue(Effect.succeed([
                environmentVariableRow({
                    template: 'postgres://${project.DB_USER}@db:5432/app',
                    resolvedValue: 'postgres://app:s3cret@db:5432/app',
                }),
            ]))

            await service.triggerDeployment(
                {
                    serviceId: 'service-1',
                    environment: 'production',
                },
                'user-1'
            )

            // The read is scoped to the service, so a sibling's row cannot leak in.
            expect(
                mockRepository.getEnvironmentVariableRows
            ).toHaveBeenCalledWith('env-production', 'service-1')
            // The manifest holds a hash, never a value: matching the hash of the
            // RESOLVED text (and not of the template) proves the selector's output
            // reached the map the deployment starts with.
            const manifest = mockRepository.create.mock.calls[0][0]
                .releaseManifest as {
                environmentVariables: Record<string, { hash: string }>
            }
            const resolvedHash = hashEnvironmentVariables({
                DATABASE_URL: 'postgres://app:s3cret@db:5432/app',
            }).DATABASE_URL?.hash
            const templateHash = hashEnvironmentVariables({
                DATABASE_URL: 'postgres://${project.DB_USER}@db:5432/app',
            }).DATABASE_URL?.hash
            expect(manifest.environmentVariables.DATABASE_URL?.hash).toBe(
                resolvedHash
            )
            expect(manifest.environmentVariables.DATABASE_URL?.hash).not.toBe(
                templateHash
            )
        })

        it('refuses the deployment when a dynamic variable failed, naming the variable', async () => {
            mockRepository.getEnvironmentVariableRows.mockReturnValue(Effect.succeed([
                environmentVariableRow({
                    resolutionStatus: 'failed',
                    resolutionError: "Reference 'DB_USER' is missing",
                }),
            ]))

            await expect(
                service.triggerDeployment(
                    {
                        serviceId: 'service-1',
                        environment: 'production',
                    },
                    'user-1'
                )
            ).rejects.toThrow(
                "Environment variable 'DATABASE_URL' is dynamic and could not be resolved: Reference 'DB_USER' is missing"
            )
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('refuses the deployment when a dynamic variable is still pending, naming the variable', async () => {
            mockRepository.getEnvironmentVariableRows.mockReturnValue(Effect.succeed([
                environmentVariableRow({ resolutionStatus: 'pending' }),
            ]))

            await expect(
                service.triggerDeployment(
                    {
                        serviceId: 'service-1',
                        environment: 'production',
                    },
                    'user-1'
                )
            ).rejects.toThrow(
                "Environment variable 'DATABASE_URL' is dynamic and its references were not resolved for this deployment"
            )
            expect(mockRepository.create).not.toHaveBeenCalled()
        })
    })

    describe('queue build execution persistence', () => {
        it('should complete MVP smoke flow (trigger -> reachable URL metadata -> health green)', async () => {
            const queuedDeployment = {
                ...mockDeployment,
                id: 'deploy-smoke-1',
                healthCheckUrl: 'http://service-1.internal/healthz',
            }

            mockRepository.create.mockReturnValue(Effect.succeed(queuedDeployment))
            mockRepository.findById.mockReturnValue(Effect.succeed(queuedDeployment))
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockContainers.waitForHealth.mockReturnValue(Effect.succeed(true))
            mockPeerClient.ingressHealthStatus.mockReturnValue(
                Effect.succeed({
                    rows: [
                        {
                            configId: 'cfg-1',
                            serviceId: 'service-1',
                            domain: 'app.example.com',
                            totalTargets: 1,
                            healthyTargets: 1,
                            unhealthyTargets: 0,
                            unknownTargets: 0,
                        },
                    ],
                })
            )

            const triggered = await service.triggerDeployment(
                {
                    serviceId: 'service-1',
                    environment: 'production',
                    source: {
                        sourceType: 'github',
                        repositoryUrl: 'https://github.com/acme/repo',
                        branch: 'main',
                    },
                } as any,
                'user-1'
            )

            expect(triggered.id).toBe('deploy-smoke-1')

            const claim = await service.claimQueueJobs({
                workerId: 'worker-smoke-1',
                limit: 1,
                leaseDurationSec: 120,
                types: ['deploy'],
            } as any)

            const claimedJob = claim.claimed[0]
            expect(claimedJob).toBeDefined()
            expect(claimedJob?.lockToken).toBeTruthy()

            const lockToken = claimedJob?.lockToken
            if (!lockToken) {
                throw new Error('Expected smoke flow lock token')
            }

            const completion = await service.completeQueueJob(claimedJob.id, {
                workerId: 'worker-smoke-1',
                lockToken,
                result: {
                    containerImage: 'registry.local/my-app:smoke',
                    containerName: 'svc-my-app-smoke',
                    healthCheckMaxRetries: 4,
                    healthCheckRetryIntervalMs: 250,
                },
            })

            expect(completion.updated).toBe(true)
            expect(completion.job.status).toBe('succeeded')
            expect(mockContainers.waitForHealth).toHaveBeenCalledWith(
                'container-1',
                {
                    maxRetries: 4,
                    retryIntervalMs: 250,
                }
            )

            expect(mockRepository.persistBuildArtifacts).toHaveBeenCalledWith(
                'deploy-smoke-1',
                expect.objectContaining({
                    status: 'success',
                    phase: 'active',
                    phaseProgress: 100,
                    metadata: expect.objectContaining({
                        routeVerification: expect.objectContaining({
                            applied: true,
                            healthSummary: expect.arrayContaining([
                                expect.objectContaining({
                                    healthyTargets: 1,
                                }),
                            ]),
                        }),
                        healthGate: expect.objectContaining({
                            passed: true,
                        }),
                    }),
                })
            )
            expect(
                mockPeerClient.ingressSyncServiceConfiguration
            ).toHaveBeenCalledWith({ serviceId: 'service-1' })
            expect(mockPeerClient.ingressHealthStatus).toHaveBeenCalled()
        })

        it('should mark deployment as building when deploy job is claimed', async () => {
            const enqueued = await service.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'deploy:test:claim',
                payload: {
                    deploymentId: 'deploy-1',
                    serviceId: 'service-1',
                    environment: 'production',
                    context: {},
                },
                maxAttempts: 3,
            } as any)

            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))

            const claimed = await service.claimQueueJobs({
                workerId: 'worker-1',
                limit: 1,
                leaseDurationSec: 120,
            })

            expect(claimed.claimed).toHaveLength(1)
            expect(claimed.claimed[0]?.id).toBe(enqueued.job.id)
            expect(mockRepository.persistBuildArtifacts).toHaveBeenCalledWith(
                'deploy-1',
                expect.objectContaining({
                    status: 'building',
                    phase: 'building',
                    phaseProgress: 25,
                })
            )
        })

        it('should claim only the targeted queued job by idempotency key', async () => {
            const first = await service.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'deploy:test:target:first',
                payload: {
                    deploymentId: 'deploy-first',
                    serviceId: 'service-1',
                    environment: 'production',
                    context: {},
                },
                maxAttempts: 3,
            } as any)

            const second = await service.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'deploy:test:target:second',
                payload: {
                    deploymentId: 'deploy-second',
                    serviceId: 'service-1',
                    environment: 'production',
                    context: {},
                },
                maxAttempts: 3,
            } as any)

            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-first')
                    return Effect.succeed({
                        ...mockDeployment,
                        id: 'deploy-first',
                    })
                if (id === 'deploy-second')
                    return Effect.succeed({
                        ...mockDeployment,
                        id: 'deploy-second',
                    })
                return Effect.succeed(mockDeployment)
            })

            const claimed = await service.claimQueueJobByIdempotencyKey(
                'deploy:test:target:second',
                {
                    workerId: 'worker-targeted-1',
                    limit: 1,
                    leaseDurationSec: 120,
                    types: ['deploy'],
                } as any
            )

            expect(claimed?.id).toBe(second.job.id)
            expect((await service.findQueueJobById(first.job.id))?.status).toBe(
                'queued'
            )
            expect(
                (await service.findQueueJobById(second.job.id))?.status
            ).toBe('claimed')
            expect(mockRepository.persistBuildArtifacts).toHaveBeenCalledWith(
                'deploy-second',
                expect.objectContaining({
                    status: 'building',
                    phase: 'building',
                    phaseProgress: 25,
                })
            )
        })

        it('should return null when targeted idempotency key cannot be claimed', async () => {
            const claimed = await service.claimQueueJobByIdempotencyKey(
                'deploy:test:missing',
                {
                    workerId: 'worker-targeted-2',
                    limit: 1,
                    leaseDurationSec: 120,
                    types: ['deploy'],
                } as any
            )

            expect(claimed).toBeNull()
            expect(
                mockRepository.persistBuildArtifacts
            ).not.toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({ status: 'building' })
            )
        })

        it('should persist artifact metadata when deploy job is completed', async () => {
            const enqueued = await service.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'deploy:test:complete',
                payload: {
                    deploymentId: 'deploy-1',
                    serviceId: 'service-1',
                    environment: 'production',
                    context: {},
                },
                maxAttempts: 3,
            } as any)

            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))

            const claimed = await service.claimQueueJobs({
                workerId: 'worker-2',
                limit: 1,
                leaseDurationSec: 120,
            })

            const claimedJob = claimed.claimed[0]
            expect(claimedJob).toBeDefined()
            expect(claimedJob?.lockToken).toBeTruthy()

            const lockToken = claimedJob?.lockToken
            if (!lockToken) {
                throw new Error('Expected claimed queue job lock token')
            }

            const result = await service.completeQueueJob(enqueued.job.id, {
                workerId: 'worker-2',
                lockToken,
                result: {
                    containerImage: 'registry.local/my-app:sha-123',
                    containerName: 'svc-my-app-123',
                    artifactDigest: 'sha256:abc123',
                    artifactSizeBytes: 2048,
                    buildLogsUrl: 'https://logs.example.com/build/123',
                },
            })

            expect(result.updated).toBe(true)
            expect(result.job.status).toBe('succeeded')
            expect(mockRepository.persistBuildArtifacts).toHaveBeenCalledWith(
                'deploy-1',
                expect.objectContaining({
                    containerImage: 'registry.local/my-app:sha-123',
                    containerName: 'svc-my-app-123',
                    status: 'success',
                    phase: 'active',
                    phaseProgress: 100,
                })
            )
            expect(mockContainers.stopByDeployment).toHaveBeenCalledWith(
                'deploy-1'
            )
            expect(mockContainers.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    Image: 'registry.local/my-app:sha-123',
                    name: 'svc-my-app-123',
                })
            )
            expect(mockContainers.start).toHaveBeenCalledWith('container-1')
            expect(
                mockPeerClient.ingressSyncServiceConfiguration
            ).toHaveBeenCalledWith({ serviceId: 'service-1' })
            expect(mockPeerClient.ingressHealthStatus).toHaveBeenCalled()
            expect(mockContainers.waitForHealth).toHaveBeenCalledWith(
                'container-1',
                {
                    maxRetries: 10,
                    retryIntervalMs: 2000,
                }
            )
        })

        it('should fail fast when readiness health gate does not pass', async () => {
            const healthCheckedDeployment = {
                ...mockDeployment,
                healthCheckUrl: 'http://service-1.internal/healthz',
            }

            const enqueued = await service.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'deploy:test:health-gate-fail',
                payload: {
                    deploymentId: 'deploy-1',
                    serviceId: 'service-1',
                    environment: 'production',
                    context: {},
                },
                maxAttempts: 3,
            } as any)

            mockRepository.findById.mockReturnValue(Effect.succeed(healthCheckedDeployment))
            mockContainers.waitForHealth.mockReturnValue(Effect.succeed(false))

            const claimed = await service.claimQueueJobs({
                workerId: 'worker-3',
                limit: 1,
                leaseDurationSec: 120,
            })

            const claimedJob = claimed.claimed[0]
            expect(claimedJob).toBeDefined()
            expect(claimedJob?.lockToken).toBeTruthy()

            const lockToken = claimedJob?.lockToken
            if (!lockToken) {
                throw new Error('Expected claimed queue job lock token')
            }

            await expect(
                service.completeQueueJob(enqueued.job.id, {
                    workerId: 'worker-3',
                    lockToken,
                    result: {
                        containerImage: 'registry.local/my-app:sha-health-fail',
                        containerName: 'svc-my-app-health-fail',
                        healthCheckMaxRetries: 3,
                        healthCheckRetryIntervalMs: 500,
                    },
                })
            ).rejects.toThrow(RuntimeInvalid)

            expect(mockContainers.waitForHealth).toHaveBeenCalledWith(
                'container-1',
                {
                    maxRetries: 3,
                    retryIntervalMs: 500,
                }
            )
            expect(mockContainers.remove).toHaveBeenCalledWith('container-1')
            expect(mockRepository.updateStatus).toHaveBeenCalledWith(
                'deploy-1',
                'failed',
                expect.objectContaining({
                    containerLifecycle: expect.objectContaining({
                        status: 'failed',
                    }),
                })
            )
        })

        it('should execute manual upload lifecycle with local storage bind and traefik sync', async () => {
            const manualDeployment = {
                ...mockDeployment,
                id: 'deploy-manual-1',
                sourceType: 'upload' as const,
                sourceConfig: {
                    fileName: 'manual.zip',
                    fileSize: 256,
                    customData: {
                        uploadId: 'upload-manual-1',
                        uploadPath: '/tmp/uploads/upload-manual-1',
                    },
                },
            }

            const enqueued = await service.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'deploy:test:manual-upload-local-storage',
                payload: {
                    deploymentId: 'deploy-manual-1',
                    serviceId: 'service-1',
                    environment: 'production',
                    context: {
                        sourceCheckout: {
                            provider: 'upload',
                            uploadId: 'upload-manual-1',
                            uploadPath: '/tmp/uploads/upload-manual-1',
                            fileName: 'manual.zip',
                            fileSize: 256,
                        },
                    },
                },
                maxAttempts: 3,
            } as any)

            mockRepository.findById.mockReturnValue(Effect.succeed(manualDeployment))

            const claimed = await service.claimQueueJobs({
                workerId: 'worker-manual-1',
                limit: 1,
                leaseDurationSec: 120,
            })

            const lockToken = claimed.claimed[0]?.lockToken
            if (!lockToken) {
                throw new Error('Expected claimed queue job lock token')
            }

            await service.completeQueueJob(enqueued.job.id, {
                workerId: 'worker-manual-1',
                lockToken,
                result: {
                    containerImage: 'registry.local/manual:latest',
                    containerName: 'svc-manual-upload-1',
                    storageBinding: {
                        storageType: 'local',
                        autoRedeployOnUpdate: false,
                        updateStrategy: 'manual_update_button',
                        mountPath: '/workspace/storage',
                        metadata: {
                            rootPath: './storage/manual-upload',
                            watchPath: './storage/manual-upload',
                        },
                    },
                },
            })

            expect(mockContainers.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    Image: 'registry.local/manual:latest',
                    name: 'svc-manual-upload-1',
                    HostConfig: expect.objectContaining({
                        Binds: [
                            expect.stringMatching(/:\/workspace\/storage$/),
                        ],
                    }),
                    Labels: expect.objectContaining({
                        'deployer.storage.type': 'local',
                        'deployer.storage.update_strategy':
                            'manual_update_button',
                    }),
                })
            )
            expect(
                mockPeerClient.ingressSyncServiceConfiguration
            ).toHaveBeenCalledWith({ serviceId: 'service-1' })
            expect(mockPeerClient.ingressHealthStatus).toHaveBeenCalled()
        })
    })

    // ========================================
    // cancelDeployment
    // ========================================

    describe('cancelDeployment', () => {
        it('should cancel a queued deployment', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockRepository.updateStatus.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'cancelled',
            }))

            const result = await service.cancelDeployment(
                'deploy-1',
                'user-1',
                'user_requested'
            )

            expect(result.deploymentId).toBe('deploy-1')
            expect(result.cancelledAt).toBeDefined()
            expect(mockRepository.updateStatus).toHaveBeenCalledWith(
                'deploy-1',
                'cancelled',
                expect.objectContaining({ cancelReason: 'user_requested' })
            )
        })

        it('keeps the metadata the deploy wrote when it cancels', async () => {
            // `updateStatus` replaces `metadata` wholesale: a cancel must merge, or the build/artifact/container
            // facts disappear from the row.
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                metadata: { buildExecution: { logPath: 'logs/deploy-1.log' } },
            }))
            mockRepository.updateStatus.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'cancelled',
            }))

            await service.cancelDeployment(
                'deploy-1',
                'user-1',
                'user_requested'
            )

            expect(mockRepository.updateStatus).toHaveBeenCalledWith(
                'deploy-1',
                'cancelled',
                expect.objectContaining({
                    buildExecution: { logPath: 'logs/deploy-1.log' },
                    cancelReason: 'user_requested',
                })
            )
        })

        it('refuses to cancel when the run finished first, and emits no cancellation', async () => {
            // The guarded status write matches 0 rows: the run reached a terminal state between
            // the read above and the cancel. Nothing was cancelled, so no event may say it was.
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockRepository.updateStatus.mockReturnValue(Effect.succeed(null))

            await expect(
                service.cancelDeployment('deploy-1', 'user-1', 'user_requested')
            ).rejects.toMatchObject({
                _tag: 'RuntimeConflict',
                reason: expect.stringContaining(
                    'finished before it could be cancelled'
                ),
            })
            expect(mockDeploymentEventService.emit).not.toHaveBeenCalledWith(
                'deploymentCancelled',
                expect.anything(),
                expect.anything()
            )
        })

        it('marks a rollback ledger cancelled with its run', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                metadata: { rollbackFrom: 'deploy-parent' },
            }))
            mockRepository.updateStatus.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'cancelled',
            }))
            mockRepository.findRollbackByToDeploymentId.mockReturnValue(Effect.succeed({
                id: 'rb-cancelled-1',
                fromDeploymentId: 'deploy-parent',
                toDeploymentId: 'deploy-1',
                triggeredBy: 'user-1',
                status: 'pending',
                reason: null,
                startedAt: null,
                completedAt: null,
                failedAt: null,
                errorMessage: null,
                metadata: null,
                createdAt: now,
                updatedAt: now,
            }))

            await service.cancelDeployment(
                'deploy-1',
                'user-1',
                'user_requested'
            )

            expect(
                mockRepository.findRollbackByToDeploymentId
            ).toHaveBeenCalledWith('deploy-1')
            expect(mockRepository.updateRollbackStatus).toHaveBeenCalledWith(
                'rb-cancelled-1',
                'cancelled',
                {
                    failedAt: expect.any(Date),
                    errorMessage: 'user_requested',
                }
            )
        })

        it('should throw RuntimeNotFound when deployment not found', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(null))

            await expect(
                service.cancelDeployment('missing', 'user-1')
            ).rejects.toThrow(RuntimeNotFound)
        })

        it('should throw RuntimeConflict for already-completed deployment', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockSuccessDeployment))

            await expect(
                service.cancelDeployment('deploy-2', 'user-1')
            ).rejects.toThrow(RuntimeConflict)
        })

        it('should throw RuntimeConflict for cancelled deployment', async () => {
            const cancelledDeploy = {
                ...mockDeployment,
                status: 'cancelled' as const,
            }
            mockRepository.findById.mockReturnValue(Effect.succeed(cancelledDeploy))

            await expect(
                service.cancelDeployment('deploy-1', 'user-1')
            ).rejects.toThrow(RuntimeConflict)
        })

        it('should throw RuntimeForbidden when caller is not owner or collaborator', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))

            await expect(
                service.cancelDeployment('deploy-1', 'other-user')
            ).rejects.toThrow(RuntimeForbidden)
        })

        it('should allow platform admin to cancel deployment without project membership', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockRepository.updateStatus.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'cancelled',
            }))

            await expect(
                service.cancelDeployment(
                    'deploy-1',
                    'other-user',
                    'operator_cancel',
                    'admin'
                )
            ).resolves.toEqual(
                expect.objectContaining({ deploymentId: 'deploy-1' })
            )
            expect(mockRepository.updateStatus).toHaveBeenCalledWith(
                'deploy-1',
                'cancelled',
                expect.objectContaining({ cancelReason: 'operator_cancel' })
            )
        })
    })

    // ========================================
    // rollbackDeployment
    // ========================================

    describe('rollbackDeployment', () => {
        const rollbackApprovalFixture = {
            id: 'approval-rollback-1',
            deploymentId: 'deploy-rollback-1',
            status: 'pending' as const,
            requestedBy: 'user-1',
            requestedBySystem: null,
            requiredRole: 'maintainer' as const,
            requiredApprovals: 1,
            approvals: 0,
            rejected: false,
            votes: [] as {
                userId: string
                decision: 'approved' | 'rejected' | 'break_glass'
                comment: string | null
                decidedAt: string
            }[],
            decidedBy: null,
            decidedAt: null,
            comment: null,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            createdAt: now,
            updatedAt: now,
        }

        it('queues a manifest-driven rollback that targets the sealed release (DEPLOY-074)', async () => {
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2')
                    return Effect.succeed(mockSuccessDeployment)
                return Effect.succeed(null)
            })
            const created = await service.rollbackDeployment(
                'deploy-1',
                'deploy-2',
                'user-1',
                'operator asked'
            )

            expect(created.id).toBe('deploy-rollback-1')
            // The row, the ledger and the job are ONE atomic write; nothing is created twice.
            expect(mockRepository.create).not.toHaveBeenCalled()
            expect(mockRepository.createRollback).not.toHaveBeenCalled()
            expect(mockRepository.createRollbackAttempt).toHaveBeenCalledTimes(
                1
            )
            const attempt = mockRepository.createRollbackAttempt.mock
                .calls[0][0] as {
                deployment: { id: string }
                rollback: { id: string; toDeploymentId: string }
                job: {
                    idempotencyKey: string
                    maxAttempts: number
                    metadata: Record<string, unknown>
                    payload: {
                        deploymentId?: string
                        serviceId?: string
                        projectId?: string
                        context: Record<string, unknown>
                    }
                }
            }
            expect(attempt.deployment).toEqual(
                expect.objectContaining({
                    id: attempt.rollback.toDeploymentId,
                    serviceId: 'service-1',
                    releaseManifest: expect.objectContaining({
                        parentDeploymentId: 'deploy-1',
                        planHash: 'sealed-plan-hash',
                        plan: expect.objectContaining({
                            builder: 'dockerfile',
                            runner: 'docker',
                        }),
                    }),
                    metadata: expect.objectContaining({
                        rollbackFrom: 'deploy-1',
                        targetDeploymentId: 'deploy-2',
                    }),
                })
            )
            expect(attempt.rollback).toEqual(
                expect.objectContaining({
                    fromDeploymentId: 'deploy-1',
                    toDeploymentId: attempt.deployment.id,
                    metadata: { targetDeploymentId: 'deploy-2' },
                })
            )
            expect(attempt.rollback.id).toEqual(expect.any(String))
            expect(attempt.job).toEqual(
                expect.objectContaining({
                    idempotencyKey: `rollback:${attempt.rollback.id}`,
                    maxAttempts: 5,
                    metadata: {
                        reason: 'deployment_rollback',
                        source: 'deployment.rollback',
                    },
                    payload: expect.objectContaining({
                        deploymentId: attempt.deployment.id,
                        serviceId: 'service-1',
                        projectId: 'proj-1',
                        context: expect.objectContaining({
                            rollbackId: attempt.rollback.id,
                            fromDeploymentId: 'deploy-1',
                            targetDeploymentId: 'deploy-2',
                        }),
                    }),
                })
            )
            // The stored job is announced through the lifecycle, not enqueued a second time.
            expect(mockDeploymentQueueEventService.emit).toHaveBeenCalledWith(
                'jobEnqueued',
                { queue: 'deployment' },
                expect.objectContaining({
                    job: expect.objectContaining({ id: 'job-rollback-1' }),
                })
            )
        })

        it('refuses when the target has no sealed release manifest (DEPLOY-074)', async () => {
            const unsealed = {
                ...mockSuccessDeployment,
                releaseManifest: null,
            }
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2') return Effect.succeed(unsealed)
                return Effect.succeed(null)
            })

            await expect(
                service.rollbackDeployment('deploy-1', 'deploy-2', 'user-1')
            ).rejects.toMatchObject({
                _tag: 'RuntimeConflict',
                reason: expect.stringContaining('no sealed release manifest'),
            })
            expect(mockRepository.create).not.toHaveBeenCalled()
            expect(mockRepository.createRollback).not.toHaveBeenCalled()
            expect(mockRepository.createRollbackAttempt).not.toHaveBeenCalled()
        })

        it('refuses an over-limit project BEFORE the rollback rows are written', async () => {
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2')
                    return Effect.succeed(mockSuccessDeployment)
                return Effect.succeed(null)
            })
            // Fill the project to its default cap of three live jobs without going through the
            // service (the enqueue gate would refuse the fourth one).
            for (const key of ['capacity-1', 'capacity-2', 'capacity-3']) {
                await Effect.runPromise(
                    queueRepository.enqueue({
                        type: 'deploy',
                        idempotencyKey: key,
                        payload: {
                            deploymentId: key,
                            serviceId: 'service-1',
                            projectId: 'proj-1',
                            environment: 'production',
                            context: {},
                        },
                        maxAttempts: 3,
                    })
                )
            }

            await expect(
                service.rollbackDeployment('deploy-1', 'deploy-2', 'user-1')
            ).rejects.toMatchObject({
                _tag: 'RuntimeConflict',
                reason: expect.stringContaining('concurrency limit'),
            })
            expect(mockRepository.createRollbackAttempt).not.toHaveBeenCalled()
        })

        it('refuses when the target image is gone (pruned) instead of pretending to revert (DEPLOY-074)', async () => {
            const pruned = {
                ...mockSuccessDeployment,
                containerImage: null,
            }
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2') return Effect.succeed(pruned)
                return Effect.succeed(null)
            })

            await expect(
                service.rollbackDeployment('deploy-1', 'deploy-2', 'user-1')
            ).rejects.toMatchObject({
                _tag: 'RuntimeConflict',
                reason: expect.stringContaining('no recorded container image'),
            })
            expect(mockRepository.create).not.toHaveBeenCalled()
            expect(mockRepository.createRollbackAttempt).not.toHaveBeenCalled()
        })

        it('should throw RuntimeNotFound when from-deployment not found', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(null))

            await expect(
                service.rollbackDeployment('missing', 'deploy-2', 'user-1')
            ).rejects.toThrow(RuntimeNotFound)
        })

        it('should throw RuntimeInvalid when services differ', async () => {
            const differentService = {
                ...mockSuccessDeployment,
                serviceId: 'service-99',
            }
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2') return Effect.succeed(differentService)
                return Effect.succeed(null)
            })

            await expect(
                service.rollbackDeployment('deploy-1', 'deploy-2', 'user-1')
            ).rejects.toThrow(RuntimeInvalid)
        })

        it('should throw RuntimeConflict when target deployment is not successful', async () => {
            const failedTarget = {
                ...mockDeployment,
                id: 'deploy-2',
                status: 'failed' as const,
            }
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2') return Effect.succeed(failedTarget)
                return Effect.succeed(null)
            })

            await expect(
                service.rollbackDeployment('deploy-1', 'deploy-2', 'user-1')
            ).rejects.toThrow(RuntimeConflict)
        })

        it('should throw RuntimeForbidden when caller is not owner or collaborator', async () => {
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2')
                    return Effect.succeed(mockSuccessDeployment)
                return Effect.succeed(null)
            })

            await expect(
                service.rollbackDeployment('deploy-1', 'deploy-2', 'other-user')
            ).rejects.toThrow(RuntimeForbidden)
        })

        it('should reject rollback when state-machine policy disables rollback', async () => {
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                projectId: 'proj-1',
                projectSettings: {
                    deploymentStateMachine: {
                        rollback: {
                            enabled: false,
                        },
                    },
                },
                service: {
                    providerId: 'github',
                    builderId: 'dockerfile',
                    customDomains: null,
                    environmentVariables: null,
                    resourceLimits: null,
                },
            }))

            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2')
                    return Effect.succeed(mockSuccessDeployment)
                return Effect.succeed(null)
            })

            mockRuntimeConfigurationAccessor.resolveForDeployment.mockReturnValue(
                Effect.succeed({
                    ...defaultResolvedRuntimeConfiguration(),
                    project: {
                        ...defaultResolvedRuntimeConfiguration().project,
                        metadata: {
                            deploymentStateMachine: {
                                rollback: { enabled: false },
                            },
                        },
                    },
                })
            )

            await expect(
                service.rollbackDeployment('deploy-1', 'deploy-2', 'user-1')
            ).rejects.toThrow(RuntimeConflict)
            expect(mockRepository.create).not.toHaveBeenCalled()
            expect(mockRepository.createRollbackAttempt).not.toHaveBeenCalled()
        })

        it('parks a rollback when the environment requires approval', async () => {
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2')
                    return Effect.succeed(mockSuccessDeployment)
                return Effect.succeed(null)
            })
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: true,
            }))
            mockRepository.createApproval.mockReturnValue(Effect.succeed({
                ...rollbackApprovalFixture,
            }))

            const created = await service.rollbackDeployment(
                'deploy-1',
                'deploy-2',
                'user-1'
            )

            expect(created.id).toBe('deploy-rollback-1')
            const attempt = mockRepository.createRollbackAttempt.mock
                .calls[0]![0] as {
                deployment: {
                    status: string
                    metadata: Record<string, unknown>
                }
                job: { availableAt?: Date }
            }
            expect(attempt.deployment.status).toBe('awaiting_approval')
            expect(attempt.deployment.metadata).toEqual(
                expect.objectContaining({ approvalRequired: true })
            )
            expect(attempt.job.availableAt).toEqual(
                new Date(APPROVAL_JOB_HOLD_AVAILABLE_AT)
            )
            expect(mockRepository.createApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    deploymentId: 'deploy-rollback-1',
                    requestedBy: 'user-1',
                    requestedBySystem: null,
                    requiredRole: 'maintainer',
                    requiredApprovals: 1,
                })
            )
        })

        it('uses the configured approver count for a rollback', async () => {
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2')
                    return Effect.succeed(mockSuccessDeployment)
                return Effect.succeed(null)
            })
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                ...defaultRuntimeConfigurationSeed(),
                settings: {
                    'releases.approvers': 2,
                },
            }))
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: true,
            }))
            mockRepository.countEligibleApprovers.mockReturnValue(Effect.succeed(3))
            mockRepository.createApproval.mockReturnValue(Effect.succeed({
                ...rollbackApprovalFixture,
                requiredApprovals: 2,
            }))

            await service.rollbackDeployment('deploy-1', 'deploy-2', 'user-1')

            expect(mockRepository.createApproval).toHaveBeenCalledWith(
                expect.objectContaining({ requiredApprovals: 2 })
            )
        })

        it('refuses a rollback blocked by a release freeze window', async () => {
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2')
                    return Effect.succeed(mockSuccessDeployment)
                return Effect.succeed(null)
            })
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                ...defaultRuntimeConfigurationSeed(),
                settings: {
                    'releases.freezeWindows': JSON.stringify([
                        {
                            id: 'f',
                            name: 'Freeze',
                            days: [],
                            from: '00:00',
                            to: '00:00',
                            timezone: 'UTC',
                            action: 'block',
                            enabled: true,
                        },
                    ]),
                },
            }))
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))
            // A deployer is not the owner, so it holds no break-glass capability.
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )

            await expect(
                service.rollbackDeployment('deploy-1', 'deploy-2', 'user-2')
            ).rejects.toMatchObject({ code: 'freeze_window' })
            expect(mockRepository.createRollbackAttempt).not.toHaveBeenCalled()
        })

        it('queues a rollback until the active freeze window ends', async () => {
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2')
                    return Effect.succeed(mockSuccessDeployment)
                return Effect.succeed(null)
            })
            const current = new Date()
            const minutes = current.getUTCHours() * 60 + current.getUTCMinutes()
            const day = current.getUTCDay()
            const clock = (value: number) =>
                `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
            const window =
                minutes < 5 || minutes > 1434
                    ? {
                          days: [minutes < 5 ? (day + 6) % 7 : day],
                          from: '23:55',
                          to: '00:05',
                      }
                    : {
                          days: [day],
                          from: clock(minutes - 5),
                          to: clock(minutes + 5),
                      }
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                ...defaultRuntimeConfigurationSeed(),
                settings: {
                    'releases.freezeWindows': JSON.stringify([
                        {
                            name: 'Release train',
                            ...window,
                            timezone: 'UTC',
                            action: 'queue',
                            enabled: true,
                        },
                    ]),
                },
            }))
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )

            await service.rollbackDeployment('deploy-1', 'deploy-2', 'user-2')

            const attempt = mockRepository.createRollbackAttempt.mock
                .calls[0]![0] as {
                deployment: {
                    status: string
                    metadata: Record<string, unknown>
                }
                job: { availableAt?: Date }
            }
            expect(attempt.deployment.status).toBe('queued')
            const freezeUntil = attempt.deployment.metadata.freezeUntil
            expect(freezeUntil).toEqual(expect.any(String))
            expect(attempt.job.availableAt).toEqual(
                new Date(String(freezeUntil))
            )
        })

        it('lets the project owner bypass an active freeze window with break glass', async () => {
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2')
                    return Effect.succeed(mockSuccessDeployment)
                return Effect.succeed(null)
            })
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                ...defaultRuntimeConfigurationSeed(),
                settings: {
                    'releases.freezeWindows': JSON.stringify([
                        {
                            id: 'f',
                            name: 'Freeze',
                            days: [],
                            from: '00:00',
                            to: '00:00',
                            timezone: 'UTC',
                            action: 'block',
                            enabled: true,
                        },
                    ]),
                },
            }))
            mockProjectAccessService.findProjectById.mockReturnValue(
                Effect.succeed({ id: 'proj-1', ownerId: 'user-1' })
            )

            const created = await service.rollbackDeployment(
                'deploy-1',
                'deploy-2',
                'user-1'
            )

            expect(created.id).toBe('deploy-rollback-1')
            const attempt = mockRepository.createRollbackAttempt.mock
                .calls[0]![0] as {
                deployment: { auditEvents?: { scope: string }[] }
            }
            expect(attempt.deployment.auditEvents).toEqual([
                expect.objectContaining({ scope: 'freeze' }),
            ])
        })

        it('seals the currently resolved environment into the replay manifest', async () => {
            const targetManifest = {
                ...mockSealedManifest,
                environmentVariables: {
                    OLD: { ref: 'env:OLD', hash: 'old-hash' },
                },
            }
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2')
                    return Effect.succeed({
                        ...mockSuccessDeployment,
                        releaseManifest: targetManifest,
                    })
                return Effect.succeed(null)
            })
            const configuration = defaultResolvedRuntimeConfiguration()
            configuration.effective.environment = { NEW: 'new-value' }
            mockRuntimeConfigurationAccessor.resolveForDeployment.mockReturnValue(
                Effect.succeed(configuration)
            )

            await service.rollbackDeployment('deploy-1', 'deploy-2', 'user-1')

            const attempt = mockRepository.createRollbackAttempt.mock
                .calls[0]![0] as {
                deployment: {
                    releaseManifest: {
                        environmentVariables: Record<string, unknown>
                        planHash: string
                        plan: Record<string, unknown>
                    }
                }
            }
            expect(
                attempt.deployment.releaseManifest.environmentVariables
            ).toEqual(hashEnvironmentVariables({ NEW: 'new-value' }))
            expect(
                attempt.deployment.releaseManifest.environmentVariables
            ).not.toHaveProperty('OLD')
            // The replayed plan is still the target's sealed plan.
            expect(attempt.deployment.releaseManifest.planHash).toBe(
                'sealed-plan-hash'
            )
            expect(attempt.deployment.releaseManifest.plan).toEqual(
                expect.objectContaining({
                    builder: 'dockerfile',
                    runner: 'docker',
                })
            )
        })
    })

    describe('rollback queue execution', () => {
        it('should mark rollback in progress when rollback job is claimed', async () => {
            const rollbackDeployment = {
                ...mockDeployment,
                id: 'deploy-rollback',
                metadata: {
                    rollbackFrom: 'deploy-1',
                    targetDeploymentId: 'deploy-2',
                },
            }

            await service.enqueueQueueJob({
                type: 'rollback',
                idempotencyKey: 'rollback:test:claim',
                payload: {
                    deploymentId: 'deploy-rollback',
                    serviceId: 'service-1',
                    environment: 'production',
                    context: {
                        rollbackId: 'rb-claim-1',
                        fromDeploymentId: 'deploy-1',
                    },
                },
                maxAttempts: 3,
            } as any)

            mockRepository.findById.mockReturnValue(Effect.succeed(rollbackDeployment))

            const claimed = await service.claimQueueJobs({
                workerId: 'worker-rb-1',
                limit: 1,
                leaseDurationSec: 120,
            })

            expect(claimed.claimed).toHaveLength(1)
            expect(mockRepository.updateRollbackStatus).toHaveBeenCalledWith(
                'rb-claim-1',
                'in_progress',
                expect.objectContaining({ startedAt: expect.any(Date) })
            )
        })

        it('should mark rollback completed when rollback job is completed', async () => {
            const rollbackDeployment = {
                ...mockDeployment,
                id: 'deploy-rollback-complete',
                status: 'deploying' as const,
                containerImage: 'ghcr.io/acme/app:v1',
                metadata: {
                    rollbackFrom: 'deploy-1',
                    targetDeploymentId: 'deploy-2',
                },
            }

            const enqueued = await service.enqueueQueueJob({
                type: 'rollback',
                idempotencyKey: 'rollback:test:complete',
                payload: {
                    deploymentId: 'deploy-rollback-complete',
                    serviceId: 'service-1',
                    environment: 'production',
                    context: {
                        rollbackId: 'rb-complete-1',
                        fromDeploymentId: 'deploy-1',
                        targetDeploymentId: 'deploy-2',
                    },
                },
                maxAttempts: 3,
            } as any)

            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-2')
                    return Effect.succeed(mockSuccessDeployment)
                return Effect.succeed(rollbackDeployment)
            })

            const claimed = await service.claimQueueJobs({
                workerId: 'worker-rb-2',
                limit: 1,
                leaseDurationSec: 120,
            })

            const lockToken = claimed.claimed[0]?.lockToken
            if (!lockToken) {
                throw new Error(
                    'Expected rollback claimed queue job lock token'
                )
            }

            await service.completeQueueJob(enqueued.job.id, {
                workerId: 'worker-rb-2',
                lockToken,
                result: {
                    rollbackCompletedAt: now,
                },
            })

            expect(mockRepository.updateRollbackStatus).toHaveBeenCalledWith(
                'rb-complete-1',
                'completed',
                expect.objectContaining({ completedAt: expect.any(Date) })
            )
            expect(mockDeploymentEventService.emit).toHaveBeenCalledWith(
                'rollbackCompleted',
                { serviceId: 'service-1' },
                expect.objectContaining({
                    fromDeploymentId: 'deploy-1',
                    toDeploymentId: 'deploy-rollback-complete',
                    success: true,
                })
            )
        })
    })

    // ========================================
    // promoteDeployment
    // ========================================

    describe('promoteDeployment', () => {
        it('replays the successful artifact into the target environment without rebuilding', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockSuccessDeployment))
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                ...defaultRuntimeConfigurationSeed(),
                settings: {
                    'promotion.enabled': true,
                    'promotion.allowedRoles': ['owner', 'maintainer'],
                    'promotion.targetKinds': ['stable'],
                },
            }))
            const promotedRow = {
                ...mockSuccessDeployment,
                id: 'deploy-promoted',
                status: 'queued' as const,
                environment: 'staging',
                environmentId: 'env-staging',
            }
            mockRepository.create.mockReturnValue(Effect.succeed(promotedRow))
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))

            const promoted = await service.promoteDeployment(
                'deploy-2',
                'env-staging',
                'user-1',
                'rehearsal'
            )

            expect(promoted.id).toBe('deploy-promoted')
            expect(mockRepository.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    environment: 'staging',
                    environmentId: 'env-staging',
                    metadata: expect.objectContaining({
                        promotedFrom: 'deploy-2',
                        promotionReason: 'rehearsal',
                    }),
                })
            )
            expect(
                mockRepository.recordEnvironmentPromotion
            ).toHaveBeenCalledWith({
                sourceEnvironmentId: 'env-production',
                targetEnvironmentId: 'env-staging',
                serviceId: 'service-1',
                status: 'success',
                promotedBy: 'user-1',
                sourceDeploymentId: 'deploy-2',
                targetDeploymentId: 'deploy-promoted',
                metadata: {
                    reason: 'rehearsal',
                    approvalRequired: false,
                },
            })

            const jobs = await service.listQueueJobs({ limit: 100, offset: 0 })
            const replay = jobs.items.find((job) => job.type === 'rollback')
            expect(replay?.payload.context).toEqual(
                expect.objectContaining({
                    targetDeploymentId: 'deploy-2',
                })
            )
        })

        it('refuses when the service has not enabled promotion', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockSuccessDeployment))
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))

            await expect(
                service.promoteDeployment('deploy-2', 'env-staging', 'user-1')
            ).rejects.toMatchObject({
                _tag: 'RuntimeForbidden',
                reason: 'Promotion is disabled for this service or group.',
            })
            expect(mockRepository.create).not.toHaveBeenCalled()
            expect(
                mockRepository.recordEnvironmentPromotion
            ).not.toHaveBeenCalled()
        })

        it('refuses a role the policy does not allow', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockSuccessDeployment))
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                ...defaultRuntimeConfigurationSeed(),
                settings: {
                    'promotion.enabled': true,
                    'promotion.allowedRoles': ['owner'],
                    'promotion.targetKinds': ['stable'],
                },
            }))
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))
            mockProjectAccessService.findProjectById.mockReturnValue(
                Effect.succeed({ id: 'proj-1', ownerId: 'someone-else' })
            )
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )

            await expect(
                service.promoteDeployment('deploy-2', 'env-staging', 'user-1')
            ).rejects.toMatchObject({
                _tag: 'RuntimeForbidden',
                reason: 'The deployer role cannot promote this service. Allowed roles: owner.',
            })
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('refuses to promote a source that did not succeed', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockFailedDeployment))

            await expect(
                service.promoteDeployment(
                    'deploy-failed',
                    'env-staging',
                    'user-1'
                )
            ).rejects.toMatchObject({
                _tag: 'RuntimeConflict',
                reason: expect.stringContaining("must be 'success'"),
            })
            expect(mockRepository.create).not.toHaveBeenCalled()
        })
    })

    // ========================================
    // getDeploymentLogs
    // ========================================

    describe('getDeploymentLogs', () => {
        it('should return logs with pagination metadata', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockRepository.findLogs.mockReturnValue(Effect.succeed([mockLog]))
            mockRepository.countLogs.mockReturnValue(Effect.succeed(1))

            const result = await service.getDeploymentLogs('deploy-1', 100, 0)

            expect(result.logs).toEqual([mockLog])
            expect(result.total).toBe(1)
            expect(result.hasMore).toBe(false)
            expect(mockRepository.findLogs).toHaveBeenCalledWith(
                'deploy-1',
                100,
                0,
                undefined
            )
            expect(mockRepository.countLogs).toHaveBeenCalledWith(
                'deploy-1',
                undefined
            )
            expect(result).not.toHaveProperty('retrySummary')
        })

        it('should read the NEWEST lines when tail is requested', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockRepository.findLogs.mockReturnValue(Effect.succeed([mockLog]))
            mockRepository.countLogs.mockReturnValue(Effect.succeed(1200))

            const result = await service.getDeploymentLogs(
                'deploy-1',
                500,
                0,
                undefined,
                { tail: true }
            )

            expect(mockRepository.findLogs).toHaveBeenCalledWith(
                'deploy-1',
                500,
                700,
                undefined
            )
            expect(result.total).toBe(1200)
            expect(result.hasMore).toBe(false)
        })

        it('should clamp the tail window to the first line of a short log', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockRepository.findLogs.mockReturnValue(Effect.succeed([mockLog]))
            mockRepository.countLogs.mockReturnValue(Effect.succeed(120))

            await service.getDeploymentLogs('deploy-1', 500, 0, undefined, {
                tail: true,
            })

            expect(mockRepository.findLogs).toHaveBeenCalledWith(
                'deploy-1',
                500,
                0,
                undefined
            )
        })

        it('should apply log filters when provided', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockRepository.findLogs.mockReturnValue(Effect.succeed([mockLog]))
            mockRepository.countLogs.mockReturnValue(Effect.succeed(1))

            const result = await service.getDeploymentLogs('deploy-1', 50, 0, {
                level: 'info',
                phase: 'deploying',
                step: 'convergence_policy',
            })

            expect(result.logs).toEqual([mockLog])
            expect(mockRepository.findLogs).toHaveBeenCalledWith(
                'deploy-1',
                50,
                0,
                {
                    level: 'info',
                    phase: 'deploying',
                    step: 'convergence_policy',
                }
            )
            expect(mockRepository.countLogs).toHaveBeenCalledWith('deploy-1', {
                level: 'info',
                phase: 'deploying',
                step: 'convergence_policy',
            })
        })

        it('should include retry summary when requested', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockRepository.findLogs.mockReturnValue(Effect.succeed([mockLog]))
            mockRepository.countLogs
                .mockReturnValueOnce(Effect.succeed(12))
                .mockReturnValueOnce(Effect.succeed(2))
                .mockReturnValueOnce(Effect.succeed(3))

            const result = await service.getDeploymentLogs(
                'deploy-1',
                100,
                0,
                undefined,
                { includeRetrySummary: true }
            )

            expect(result.retrySummary).toEqual({
                scope: 'deployment',
                build: {
                    retryEvents: 2,
                },
                deploy: {
                    retryEvents: 3,
                },
                totalRetryEvents: 5,
            })
            expect(mockRepository.countLogs).toHaveBeenNthCalledWith(
                1,
                'deploy-1',
                undefined
            )
            expect(mockRepository.countLogs).toHaveBeenNthCalledWith(
                2,
                'deploy-1',
                {
                    step: 'build_retry',
                }
            )
            expect(mockRepository.countLogs).toHaveBeenNthCalledWith(
                3,
                'deploy-1',
                {
                    step: 'deploy_retry',
                }
            )
        })

        it('should throw RuntimeNotFound when deployment not found', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(null))

            await expect(
                service.getDeploymentLogs('missing', 100, 0)
            ).rejects.toThrow(RuntimeNotFound)
        })

        it('should indicate hasMore when more logs available', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockRepository.findLogs.mockReturnValue(Effect.succeed([mockLog]))
            mockRepository.countLogs.mockReturnValue(Effect.succeed(200))

            const result = await service.getDeploymentLogs('deploy-1', 100, 0)

            expect(result.hasMore).toBe(true)
        })
    })

    // ========================================
    // deleteDeployment
    // ========================================

    describe('deleteDeployment', () => {
        it('deletes a terminal deployment and tears its resources down (DEPLOY-077)', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'success',
            }))
            mockRepository.delete.mockReturnValue(Effect.succeed(undefined))

            await expect(
                service.deleteDeployment('deploy-1', 'user-1')
            ).resolves.toBeUndefined()
            expect(mockTeardownService.teardownResources).toHaveBeenCalledWith(
                'deploy-1'
            )
            expect(mockRepository.delete).toHaveBeenCalledWith('deploy-1')
        })

        it('refuses to delete a running deployment with a 409 (DEPLOY-077)', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))

            await expect(
                service.deleteDeployment('deploy-1', 'user-1')
            ).rejects.toThrow(RuntimeConflict)
            expect(mockTeardownService.teardownResources).not.toHaveBeenCalled()
            expect(mockRepository.delete).not.toHaveBeenCalled()
        })

        it('should throw RuntimeNotFound when not found', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(null))

            await expect(
                service.deleteDeployment('missing', 'user-1')
            ).rejects.toThrow(RuntimeNotFound)
        })

        it('should throw RuntimeForbidden when requester is not owner or collaborator', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))

            await expect(
                service.deleteDeployment('deploy-1', 'other-user')
            ).rejects.toThrow(RuntimeForbidden)
        })
    })

    // ========================================
    // retryDeployment
    // ========================================

    describe('retryDeployment', () => {
        const enableRetryCheckout = () => {
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
        }

        it('should create a retry deployment for failed deployment', async () => {
            enableRetryCheckout()
            const retryDeployment = { ...mockDeployment, id: 'deploy-retry' }
            mockRepository.findById.mockReturnValue(Effect.succeed(mockFailedDeployment))
            mockRepository.create.mockReturnValue(Effect.succeed(retryDeployment))
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))

            const result = await service.retryDeployment(
                'deploy-failed',
                'user-1'
            )

            expect(result.id).toBe('deploy-retry')
            expect(mockRepository.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    serviceId: mockFailedDeployment.serviceId,
                    triggeredBy: 'user-1',
                })
            )
        })

        it('should enqueue a real retry job carrying the original source context (W10)', async () => {
            enableRetryCheckout()
            const retryDeployment = { ...mockDeployment, id: 'deploy-retry' }
            mockRepository.findById.mockReturnValue(Effect.succeed(mockFailedDeployment))
            mockRepository.create.mockReturnValue(Effect.succeed(retryDeployment))
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))

            await service.retryDeployment('deploy-failed', 'user-1')

            const jobs = (
                await service.listQueueJobs({ limit: 100, offset: 0 })
            ).items
            expect(jobs).toHaveLength(1)
            expect(jobs[0]).toMatchObject({
                type: 'retry',
                idempotencyKey: 'retry:deploy-retry',
                payload: {
                    deploymentId: 'deploy-retry',
                    serviceId: mockFailedDeployment.serviceId,
                    projectId: 'proj-1',
                    environment: mockFailedDeployment.environment,
                    context: {
                        sourceType: mockFailedDeployment.sourceType,
                        retryOf: 'deploy-failed',
                        triggeredBy: 'user-1',
                        // Re-resolved checkout so the builder can rebuild.
                        sourceCheckout: expect.objectContaining({
                            provider: 'github',
                            repositoryUrl: 'https://github.com/acme/repo',
                        }),
                    },
                },
            })
        })

        it('should throw RuntimeConflict for non-retryable status', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))

            await expect(
                service.retryDeployment('deploy-1', 'user-1')
            ).rejects.toThrow(RuntimeConflict)
        })

        it('should throw RuntimeForbidden when caller is not owner or collaborator', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockFailedDeployment))

            await expect(
                service.retryDeployment('deploy-failed', 'other-user')
            ).rejects.toThrow(RuntimeForbidden)
        })

        it('carries the persisted execution plan and runtime configuration of the original deployment (DEPLOY-004)', async () => {
            enableRetryCheckout()
            const retryDeployment = { ...mockDeployment, id: 'deploy-retry' }
            mockRepository.findById.mockReturnValue(Effect.succeed(mockFailedDeployment))
            mockRepository.create.mockReturnValue(Effect.succeed(retryDeployment))
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))

            // The original deploy's job is the durable record of its plan + env.
            await service.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'deploy:deploy-failed:trigger',
                payload: {
                    deploymentId: mockFailedDeployment.id,
                    serviceId: mockFailedDeployment.serviceId,
                    projectId: 'proj-1',
                    environment: mockFailedDeployment.environment,
                    context: {
                        executionPlan: {
                            builder: 'dockerfile',
                            runner: 'docker',
                            customCommands: { buildCommand: 'bun run build' },
                        },
                        runtimeConfiguration: {
                            environment: {
                                DATABASE_URL: 'postgres://db/app',
                                FEATURE_FLAG: 'on',
                            },
                        },
                        storageBinding: {
                            storageType: 'volume',
                            mountPath: '/data',
                        },
                        dependencyGraph: {
                            serviceId: 'svc-1',
                            dependencies: [],
                            requiredServiceIds: [],
                        },
                    },
                },
                maxAttempts: 5,
            })

            await service.retryDeployment('deploy-failed', 'user-1')

            const jobs = (
                await service.listQueueJobs({ limit: 100, offset: 0 })
            ).items
            const retryJob = jobs.find(
                (job) => job.idempotencyKey === 'retry:deploy-retry'
            )

            expect(retryJob?.payload.context).toMatchObject({
                executionPlan: {
                    builder: 'dockerfile',
                    runner: 'docker',
                    customCommands: { buildCommand: 'bun run build' },
                },
                runtimeConfiguration: {
                    environment: {
                        // DEPLOY-023: a job stores references, never the values.
                        DATABASE_URL: 'env:DATABASE_URL',
                        FEATURE_FLAG: 'env:FEATURE_FLAG',
                    },
                },
                storageBinding: {
                    storageType: 'volume',
                    mountPath: '/data',
                },
                dependencyGraph: {
                    serviceId: 'svc-1',
                    dependencies: [],
                    requiredServiceIds: [],
                },
                retryOf: 'deploy-failed',
            })
        })

        it('retries a cancelled deployment (DEPLOY-004)', async () => {
            enableRetryCheckout()
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockFailedDeployment,
                status: 'cancelled',
            }))
            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                id: 'deploy-retry',
            }))
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))

            await expect(
                service.retryDeployment('deploy-failed', 'user-1')
            ).resolves.toMatchObject({ id: 'deploy-retry' })
        })
    })

    // ========================================
    // C02 — sealed manifest: replay / rollback-from-manifest / passport
    // ========================================

    describe('sealed manifest release actions (C02)', () => {
        const c02Now = new Date('2026-01-02T00:00:00.000Z')
        const c02Image = 'ghcr.io/acme/app:v1'
        const c02Digest = `sha256:${'a'.repeat(64)}`
        const c02Body = (): Record<string, unknown> => ({
            schema: 1,
            deploymentId: 'deploy-2',
            serviceId: 'service-1',
            environment: 'production',
            environmentId: 'env-production',
            createdAt: c02Now.toISOString(),
            actor: { userId: 'user-1', systemActor: null },
            parentDeploymentId: null,
            source: {
                sourceType: 'github',
                repositoryUrl: 'https://github.com/acme/repo',
                branch: 'main',
                commitSha: 'abc123',
            },
            plan: {
                builder: 'dockerfile',
                runner: 'docker',
                runtimeRunnerOptions: { placement: { region: 'eu-west' } },
            },
            effectiveConfig: { port: 3000 },
            environmentVariables: hashEnvironmentVariables({
                DATABASE_URL: 'postgres://db/app',
            }),
            planHash: 'sealed-plan-hash',
            artifact: {
                image: c02Image,
                digest: c02Digest,
                recordedAt: c02Now.toISOString(),
            },
        })
        const c02Deployment = (
            overrides: Record<string, unknown> = {}
        ): any => ({
            ...mockSuccessDeployment,
            organizationId: 'org-1',
            imageDigest: c02Digest,
            releaseManifest: c02Body(),
            ...overrides,
        })
        const c02Row = (
            deployment: any = c02Deployment(),
            body: Record<string, unknown> = c02Body()
        ): any => ({
            ...buildDeploymentManifestRecord({
                deployment,
                manifest: body,
                sealedAt: c02Now,
            }),
            id: 'manifest-1',
            createdAt: c02Now,
            updatedAt: c02Now,
        })

        it.each(['failed', 'cancelled'] as const)(
            'refuses a replay of a %s deployment',
            async (status) => {
                mockRepository.findById.mockReturnValue(Effect.succeed(
                    c02Deployment({ status })
                ))

                await expect(
                    service.replayDeployment('deploy-2', 'user-1')
                ).rejects.toThrow(RuntimeConflict)
                expect(
                    mockRepository.findDeploymentManifest
                ).not.toHaveBeenCalled()
            }
        )

        it('refuses a replay when no sealed manifest exists (never rebuilds)', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(c02Deployment()))
            mockRepository.findDeploymentManifest.mockReturnValue(Effect.succeed(null))

            const error = await service
                .replayDeployment('deploy-2', 'user-1')
                .catch((cause: unknown) => cause)

            expect(error).toBeInstanceOf(DeploymentManifestMissing)
            expect((error as DeploymentManifestMissing).code).toBe(
                'manifest_missing'
            )
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('refuses a tampered sealed manifest instead of rebuilding', async () => {
            const deployment = c02Deployment()
            mockRepository.findById.mockReturnValue(Effect.succeed(deployment))
            mockRepository.findDeploymentManifest.mockReturnValue(Effect.succeed(
                c02Row(deployment, {
                    ...c02Body(),
                    planHash: 'someone-changed-the-plan',
                })
            ))

            await expect(
                service.replayDeployment('deploy-2', 'user-1')
            ).rejects.toThrow(DeploymentManifestTampered)
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('queues a replay with the sealed manifest and context.replay=true', async () => {
            const deployment = c02Deployment()
            mockRepository.findById.mockReturnValue(Effect.succeed(deployment))
            mockRepository.findDeploymentManifest.mockReturnValue(Effect.succeed(
                c02Row(deployment)
            ))
            mockRepository.create.mockImplementation((input: any) =>
                Effect.succeed({
                    ...mockDeployment,
                    id: input.id,
                    status: input.status,
                    environment: input.environment,
                    environmentId: input.environmentId,
                    sourceType: input.sourceType,
                    sourceConfig: input.sourceConfig ?? null,
                    releaseManifest: input.releaseManifest ?? null,
                    containerImage: input.containerImage ?? null,
                    imageDigest: input.imageDigest ?? null,
                    metadata: input.metadata ?? null,
                    triggeredBy: input.triggeredBy,
                })
            )

            const result = await service.replayDeployment(
                'deploy-2',
                'user-1',
                'restore the good release'
            )

            expect(mockRepository.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: result.deploymentId,
                    serviceId: 'service-1',
                    status: 'queued',
                    containerImage: c02Image,
                    imageDigest: c02Digest,
                    releaseManifest: expect.objectContaining({
                        deploymentId: result.deploymentId,
                        parentDeploymentId: 'deploy-2',
                        planHash: 'sealed-plan-hash',
                    }),
                    metadata: expect.objectContaining({
                        replayOf: 'deploy-2',
                        replayReason: 'restore the good release',
                    }),
                })
            )

            const jobs = (
                await service.listQueueJobs({ limit: 100, offset: 0 })
            ).items
            expect(jobs).toHaveLength(1)
            expect(jobs[0]).toMatchObject({
                type: 'deploy',
                idempotencyKey: `replay:${result.deploymentId}`,
                payload: {
                    deploymentId: result.deploymentId,
                    serviceId: 'service-1',
                    environment: 'production',
                    context: {
                        replay: true,
                        replayOf: 'deploy-2',
                    },
                },
            })
        })

        it('still applies the release freeze gate to a replay', async () => {
            const deployment = c02Deployment()
            mockRepository.findById.mockReturnValue(Effect.succeed(deployment))
            mockRepository.findDeploymentManifest.mockReturnValue(Effect.succeed(
                c02Row(deployment)
            ))
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                ...defaultRuntimeConfigurationSeed(),
                settings: {
                    'releases.freezeWindows': JSON.stringify([
                        {
                            id: 'f',
                            name: 'Freeze',
                            days: [],
                            from: '00:00',
                            to: '00:00',
                            timezone: 'UTC',
                            action: 'block',
                            enabled: true,
                        },
                    ]),
                },
            }))
            // A deployer is not the owner, so it holds no break-glass capability.
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )

            await expect(
                service.replayDeployment('deploy-2', 'user-2')
            ).rejects.toMatchObject({ code: 'freeze_window' })
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('parks a replay when the environment requires approval', async () => {
            const deployment = c02Deployment()
            mockRepository.findById.mockReturnValue(Effect.succeed(deployment))
            mockRepository.findDeploymentManifest.mockReturnValue(Effect.succeed(
                c02Row(deployment)
            ))
            mockRepository.getEnvironmentRequireApproval.mockReturnValue(Effect.succeed(true))
            mockRepository.create.mockImplementation((input: any) =>
                Effect.succeed({
                    ...mockDeployment,
                    id: input.id,
                    status: input.status,
                    environment: input.environment,
                    environmentId: input.environmentId,
                    sourceType: input.sourceType,
                    releaseManifest: input.releaseManifest ?? null,
                    metadata: input.metadata ?? null,
                })
            )
            mockRepository.createApproval.mockReturnValue(Effect.succeed({
                id: 'approval-1',
                deploymentId: 'deploy-replay',
                status: 'pending',
                requestedBy: 'user-1',
                requestedBySystem: null,
                requiredRole: 'maintainer',
                requiredApprovals: 1,
                approvals: 0,
                rejected: false,
                votes: [],
                decidedBy: null,
                decidedAt: null,
                comment: null,
                expiresAt: '2026-01-03T00:00:00.000Z',
                createdAt: c02Now.toISOString(),
                updatedAt: c02Now.toISOString(),
            }))

            await service.replayDeployment('deploy-2', 'user-1')

            expect(mockRepository.create).toHaveBeenCalledWith(
                expect.objectContaining({ status: 'awaiting_approval' })
            )
            expect(mockRepository.createApproval).toHaveBeenCalledWith(
                expect.objectContaining({ requiredRole: 'maintainer' })
            )
        })

        it('rolls back to the deployment a sealed manifest recorded', async () => {
            const target = c02Deployment()
            mockRepository.findById.mockImplementation((id: string) => {
                if (id === 'deploy-1') return Effect.succeed(mockDeployment)
                if (id === 'deploy-2') return Effect.succeed(target)
                return Effect.succeed(null)
            })
            mockRepository.findDeploymentManifestById.mockReturnValue(Effect.succeed(
                c02Row(target)
            ))

            const result = await service.rollbackFromManifest(
                'deploy-1',
                'manifest-1',
                'user-1',
                'revert'
            )

            expect(result.id).toBe('deploy-rollback-1')
            expect(mockRepository.createRollbackAttempt).toHaveBeenCalledWith(
                expect.objectContaining({
                    deployment: expect.objectContaining({
                        releaseManifest: expect.objectContaining({
                            planHash: 'sealed-plan-hash',
                        }),
                    }),
                })
            )
        })

        it('refuses a manifest owned by another service', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(c02Deployment()))
            mockRepository.findDeploymentManifestById.mockReturnValue(Effect.succeed({
                ...c02Row(c02Deployment()),
                serviceId: 'service-other',
            }))

            await expect(
                service.rollbackFromManifest('deploy-1', 'manifest-1', 'user-1')
            ).rejects.toThrow(DeploymentManifestForeign)
            expect(mockRepository.createRollbackAttempt).not.toHaveBeenCalled()
        })

        it('refuses a tampered manifest instead of delegating the rollback', async () => {
            const target = c02Deployment()
            mockRepository.findById.mockReturnValue(Effect.succeed(target))
            mockRepository.findDeploymentManifestById.mockReturnValue(Effect.succeed(
                c02Row(target, {
                    ...c02Body(),
                    planHash: 'someone-changed-the-plan',
                })
            ))

            await expect(
                service.rollbackFromManifest('deploy-1', 'manifest-1', 'user-1')
            ).rejects.toThrow(DeploymentManifestTampered)
            expect(mockRepository.createRollbackAttempt).not.toHaveBeenCalled()
        })

        it('reports a missing/tampered manifest on the passport instead of throwing', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(
                c02Deployment({ status: 'failed' })
            ))
            mockRepository.findDeploymentManifest.mockReturnValue(Effect.succeed(null))
            mockRepository.findLogs.mockReturnValue(Effect.succeed([]))
            mockRepository.findApproval.mockReturnValue(Effect.succeed(null))
            mockRepository.listApprovalVotes.mockReturnValue(Effect.succeed([]))

            const passport = await service.getDeploymentPassport('deploy-2')

            expect(passport.manifest).toBeNull()
            expect(passport.manifestRefusal).toMatchObject({
                code: 'manifest_missing',
            })
        })

        it('completes a replay job in replay mode, without a rollback target', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(c02Deployment()))
            const enqueued = await service.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'replay:deploy-2',
                payload: {
                    deploymentId: 'deploy-2',
                    serviceId: 'service-1',
                    projectId: 'proj-1',
                    environment: 'production',
                    context: { replay: true, replayOf: 'deploy-1' },
                },
                maxAttempts: 5,
            } as any)
            const claimed = await service.claimQueueJobByIdempotencyKey(
                'replay:deploy-2',
                {
                    workerId: 'worker-replay',
                    limit: 1,
                    leaseDurationSec: 60,
                    types: ['deploy'],
                } as any
            )
            if (!claimed?.lockToken) throw new Error('expected a claimed job')
            const spy = vi
                .spyOn(workflow, 'deployFromManifest')
                .mockReturnValue(
                    Effect.succeed({
                        replayed: true,
                        containerImage: c02Image,
                    })
                )

            await service.completeQueueJob(enqueued.job.id, {
                workerId: 'worker-replay',
                lockToken: claimed.lockToken,
                result: {},
            })

            expect(spy).toHaveBeenCalledWith(
                expect.objectContaining({
                    deploymentId: 'deploy-2',
                    mode: 'replay',
                })
            )
            expect(spy.mock.calls[0]![0]).not.toHaveProperty(
                'targetDeploymentId'
            )
        })
    })

    // ========================================
    // getRollbackHistory
    // ========================================

    describe('getRollbackHistory', () => {
        it('should return rollback history when deployment exists', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockRepository.findRollbacks.mockReturnValue(Effect.succeed([mockRollback]))

            const result = await service.getRollbackHistory('deploy-1')

            expect(result).toEqual({ rollbacks: [mockRollback] })
            expect(mockRepository.findRollbacks).toHaveBeenCalledWith(
                'deploy-1'
            )
        })

        it('should throw RuntimeNotFound when deployment does not exist', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(null))

            await expect(service.getRollbackHistory('missing')).rejects.toThrow(
                RuntimeNotFound
            )
        })
    })

    // ========================================
    // getDeploymentReplayEvents
    // ========================================

    describe('getDeploymentReplayEvents', () => {
        it('should return status/phase/log replay events', async () => {
            const deploymentWithPhase = {
                ...mockDeployment,
                phase: 'deploying' as const,
                phaseProgress: 42,
            }
            mockRepository.findById.mockReturnValue(Effect.succeed(deploymentWithPhase))
            mockRepository.findLogs.mockReturnValue(Effect.succeed([mockLog]))

            const events = await service.getDeploymentReplayEvents(
                'deploy-1',
                20
            )

            expect(events[0]).toMatchObject({
                type: 'statusChanged',
                status: 'queued',
            })
            expect(events).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        type: 'phaseUpdated',
                        phase: 'deploying',
                        phaseProgress: 42,
                    }),
                    expect.objectContaining({
                        type: 'logAppended',
                        log: mockLog,
                    }),
                ])
            )
            expect(mockRepository.findLogs).toHaveBeenCalledWith(
                'deploy-1',
                20,
                0
            )
        })
    })

    // ========================================
    // getServiceReplayEvents
    // ========================================

    describe('getServiceReplayEvents', () => {
        it('should map deployment history to service events', async () => {
            mockRepository.findRecentDeployments.mockReturnValue(Effect.succeed([
                {
                    deployment: { ...mockDeployment, status: 'success' },
                    projectId: null,
                },
                {
                    deployment: {
                        ...mockDeployment,
                        id: 'deploy-3',
                        status: 'failed',
                        errorMessage: 'boom',
                    },
                    projectId: null,
                },
                {
                    deployment: {
                        ...mockDeployment,
                        id: 'deploy-4',
                        status: 'cancelled',
                        metadata: { cancelReason: 'manual' },
                    },
                    projectId: null,
                },
            ]))

            const events = await service.getServiceReplayEvents('service-1', 10)

            expect(events).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ type: 'deploymentTriggered' }),
                    expect.objectContaining({
                        type: 'deploymentCompleted',
                        deploymentId: 'deploy-1',
                    }),
                    expect.objectContaining({
                        type: 'deploymentFailed',
                        deploymentId: 'deploy-3',
                    }),
                    expect.objectContaining({
                        type: 'deploymentCancelled',
                        deploymentId: 'deploy-4',
                    }),
                ])
            )
            expect(mockRepository.findRecentDeployments).toHaveBeenCalledWith(
                { serviceId: 'service-1' },
                10
            )
        })
    })

    // ========================================
    // getFilteredReplayEvents / getProjectServiceIds
    // ========================================

    describe('getFilteredReplayEvents', () => {
        it('should combine deployment and log replay events with filters', async () => {
            mockRepository.findRecentDeployments.mockReturnValue(Effect.succeed([
                {
                    deployment: {
                        ...mockDeployment,
                        phase: 'build' as const,
                        phaseProgress: 12,
                        metadata: { rollbackFrom: 'deploy-origin' },
                    },
                    projectId: 'project-1',
                },
            ]))
            mockRepository.findRecentLogs.mockReturnValue(Effect.succeed([
                {
                    log: mockLog,
                    deploymentId: 'deploy-1',
                    serviceId: 'service-1',
                    projectId: 'project-1',
                },
            ]))

            const events = await service.getFilteredReplayEvents(
                { projectId: 'project-1' },
                30
            )

            expect(events).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ type: 'deploymentTriggered' }),
                    expect.objectContaining({
                        type: 'statusChanged',
                        projectId: 'project-1',
                    }),
                    expect.objectContaining({
                        type: 'phaseUpdated',
                        phase: 'build',
                    }),
                    expect.objectContaining({
                        type: 'rollbackStarted',
                        fromDeploymentId: 'deploy-origin',
                    }),
                    expect.objectContaining({
                        type: 'logAppended',
                        log: mockLog,
                    }),
                ])
            )
            expect(mockRepository.findRecentDeployments).toHaveBeenCalledWith(
                { projectId: 'project-1' },
                30
            )
            expect(mockRepository.findRecentLogs).toHaveBeenCalledWith(
                { projectId: 'project-1' },
                30
            )
        })

        it('should apply aggregateId/eventType/since filters to replay payloads', async () => {
            mockRepository.findRecentDeployments.mockReturnValue(Effect.succeed([
                {
                    deployment: {
                        ...mockDeployment,
                        id: 'deploy-old',
                        createdAt: '2026-03-19T10:00:00.000Z',
                        updatedAt: '2026-03-19T10:05:00.000Z',
                    },
                    projectId: 'project-1',
                },
                {
                    deployment: {
                        ...mockDeployment,
                        id: 'deploy-new',
                        createdAt: '2026-03-21T10:00:00.000Z',
                        updatedAt: '2026-03-21T10:05:00.000Z',
                    },
                    projectId: 'project-1',
                },
            ]))
            mockRepository.findRecentLogs.mockReturnValue(Effect.succeed([]))

            const events = await service.getFilteredReplayEvents(
                {
                    projectId: 'project-1',
                    aggregateId: 'deploy-new',
                    eventType: 'statusChanged',
                    since: '2026-03-20T00:00:00.000Z',
                },
                30
            )

            expect(events).toEqual([
                expect.objectContaining({
                    type: 'statusChanged',
                    deploymentId: 'deploy-new',
                }),
            ])
        })
    })

    describe('getProjectServiceIds', () => {
        it('should return project service ids from repository', async () => {
            mockRepository.findServiceIdsByProject.mockReturnValue(Effect.succeed([
                'service-1',
                'service-2',
            ]))

            const result = await service.getProjectServiceIds('project-1')

            expect(result).toEqual(['service-1', 'service-2'])
            expect(mockRepository.findServiceIdsByProject).toHaveBeenCalledWith(
                'project-1'
            )
        })
    })

    describe('streamQueryEvents', () => {
        it('should emit sequenced replay events before live events', async () => {
            // The replay is read through the repository (the service calls its own method directly, so it cannot be spied).
            mockRepository.findRecentDeployments.mockReturnValue(Effect.succeed([
                {
                    deployment: {
                        ...mockDeployment,
                        phase: null,
                        status: 'queued',
                    },
                    projectId: undefined,
                },
            ]))
            mockRepository.findRecentLogs.mockReturnValue(Effect.succeed([]))

            mockDeploymentEventService.subscribe$.mockImplementation(
                (name: string) =>
                    Stream.fromIterable(
                        name === 'statusChanged'
                            ? [
                                  {
                                      deploymentId: 'deploy-1',
                                      status: 'deploying',
                                  },
                              ]
                            : []
                    )
            )

            const iterable = service.streamQueryEvents({
                deploymentId: 'deploy-1',
                eventType: 'statusChanged',
                replay: true,
                replayLimit: 10,
            })

            // `take(2)` + `runCollect` is the RxJS `take(2)` + `toArray()`: the stream is
            // live, so reading exactly two elements is what ends it.
            const [first, second] = [
                ...(await Effect.runPromise(
                    iterable.pipe(Stream.take(2), Stream.runCollect)
                )),
            ]

            expect(first).toMatchObject({
                type: 'statusChanged',
                sequence: 1,
                replayed: true,
            })

            expect(second).toMatchObject({
                type: 'statusChanged',
                sequence: 2,
                replayed: false,
            })
        })

        it('should resume sequence from cursor and filter live events by type/aggregate', async () => {
            vi.spyOn(service, 'getFilteredReplayEvents').mockResolvedValue([])

            mockDeploymentEventService.subscribe$.mockImplementation(
                (name: string) =>
                    Stream.fromIterable(
                        name === 'statusChanged'
                            ? [
                                  {
                                      deploymentId: 'deploy-allowed',
                                      status: 'deploying',
                                  },
                                  {
                                      deploymentId: 'deploy-blocked',
                                      status: 'failed',
                                  },
                              ]
                            : []
                    )
            )

            const iterable = service.streamQueryEvents({
                deploymentId: 'deploy-allowed',
                aggregateId: 'deploy-allowed',
                eventType: 'statusChanged',
                replay: false,
                replayLimit: 10,
                cursor: 9,
            })

            const first = await Effect.runPromise(
                iterable.pipe(
                    Stream.runHead,
                    Effect.map((option) => Option.getOrThrow(option))
                )
            )

            expect(first).toMatchObject({
                type: 'statusChanged',
                deploymentId: 'deploy-allowed',
                sequence: 10,
                cursor: '10',
                replayed: false,
            })
        })
    })

    describe('deployment stream delivery', () => {
        const uuid = (suffix: string) =>
            `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`

        it('replays the newest bounded window and emits the terminal event once', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'success',
                phase: 'active',
                phaseProgress: 100,
            }))
            mockRepository.countLogs.mockReturnValue(Effect.succeed(50))
            mockRepository.findLogs.mockReturnValue(Effect.succeed([mockLog]))
            mockDeploymentEventService.subscribe$.mockReturnValue(Stream.empty)

            const events = [
                ...(await Effect.runPromise(
                    service
                        .streamDeploymentEvents({
                            deploymentId: 'deploy-1',
                            replay: true,
                            replayLimit: 10,
                        })
                        .pipe(Stream.runCollect)
                )),
            ]

            // The window is the newest 10 rows, not the first page of the log.
            expect(mockRepository.findLogs).toHaveBeenCalledWith(
                'deploy-1',
                10,
                40
            )
            expect(events.map((event) => event.type)).toEqual([
                'statusChanged',
                'phaseUpdated',
                'logAppended',
                'completed',
            ])
            expect(events.at(-1)).toMatchObject({
                type: 'completed',
                sequence: 4,
                replayed: true,
            })
            // The bus journal is not a second replay: every live subscription is live-only.
            expect(mockDeploymentEventService.subscribe$).toHaveBeenCalledWith(
                'statusChanged',
                { deploymentId: 'deploy-1' },
                { includePersisted: false, replayLimit: 0 }
            )
            expect(mockDeploymentEventService.subscribe$).toHaveBeenCalledWith(
                'logAppended',
                { deploymentId: 'deploy-1' },
                { includePersisted: false, replayLimit: 0 }
            )
        })

        it('announces the live terminal progress event for success and failed', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockDeploymentEventService.subscribe$.mockImplementation(
                (name: string) =>
                    name === 'statusChanged'
                        ? Stream.make(
                              {
                                  deploymentId: 'deploy-1',
                                  status: 'success' as const,
                              },
                              {
                                  deploymentId: 'deploy-1',
                                  status: 'failed' as const,
                              }
                          )
                        : Stream.empty
            )

            const events = [
                ...(await Effect.runPromise(
                    service
                        .streamDeploymentEvents({
                            deploymentId: 'deploy-1',
                            replay: false,
                            replayLimit: 10,
                        })
                        .pipe(Stream.runCollect)
                )),
            ]

            expect(events.map((event) => event.type)).toEqual([
                'statusChanged',
                'completed',
                'statusChanged',
                'failed',
            ])
        })

        it('announces the live service terminal event once per status', async () => {
            mockDeploymentEventService.subscribe$.mockImplementation(
                (name: string) =>
                    name === 'serviceStatusChanged'
                        ? Stream.make({
                              serviceId: 'service-1',
                              deploymentId: 'deploy-1',
                              status: 'failed' as const,
                          })
                        : Stream.empty
            )

            const events = [
                ...(await Effect.runPromise(
                    service
                        .streamServiceEvents({
                            serviceId: 'service-1',
                            replay: false,
                            replayLimit: 10,
                        })
                        .pipe(Stream.runCollect)
                )),
            ]

            expect(events.map((event) => event.type)).toEqual([
                'statusChanged',
                'deploymentFailed',
            ])
            expect(mockDeploymentEventService.subscribe$).toHaveBeenCalledWith(
                'serviceStatusChanged',
                { serviceId: 'service-1' },
                { includePersisted: false, replayLimit: 0 }
            )
        })

        it('replays service history oldest first with its terminal rows', async () => {
            mockRepository.findRecentDeployments.mockReturnValue(Effect.succeed([
                {
                    deployment: {
                        ...mockDeployment,
                        id: 'deploy-new',
                        status: 'success',
                    },
                    projectId: null,
                },
                {
                    deployment: {
                        ...mockDeployment,
                        id: 'deploy-old',
                        status: 'failed',
                        errorMessage: 'boom',
                    },
                    projectId: null,
                },
            ]))
            mockDeploymentEventService.subscribe$.mockReturnValue(Stream.empty)

            const events = await service.getServiceReplayEvents('service-1', 10)

            expect(events.map((event) => event.type)).toEqual([
                'deploymentTriggered',
                'statusChanged',
                'deploymentFailed',
                'deploymentTriggered',
                'statusChanged',
                'deploymentCompleted',
            ])
            expect(events[1]).toMatchObject({
                deploymentId: 'deploy-old',
                status: 'failed',
            })
            expect(events[2]).toMatchObject({
                deploymentId: 'deploy-old',
                errorMessage: 'boom',
            })
        })

        it('collapses one transition delivered on the deployment and service channels', async () => {
            mockDeploymentEventService.subscribe$.mockImplementation(
                (name: string) =>
                    name === 'statusChanged'
                        ? Stream.make({
                              deploymentId: 'deploy-1',
                              status: 'deploying' as const,
                          })
                        : name === 'serviceStatusChanged'
                          ? Stream.make({
                                serviceId: 'service-1',
                                deploymentId: 'deploy-1',
                                status: 'deploying' as const,
                            })
                          : Stream.empty
            )

            const events = [
                ...(await Effect.runPromise(
                    service
                        .streamQueryEvents({
                            deploymentId: 'deploy-1',
                            serviceId: 'service-1',
                            replay: false,
                            replayLimit: 10,
                        })
                        .pipe(Stream.runCollect)
                )),
            ]

            expect(events).toHaveLength(1)
            expect(events[0]).toMatchObject({
                type: 'statusChanged',
                deploymentId: 'deploy-1',
                status: 'deploying',
                sequence: 1,
            })
        })

        it('stops the event sources when the subscriber is cancelled', async () => {
            const finalized = vi.fn()
            const started = Effect.runSync(Deferred.make<undefined>())
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockDeploymentEventService.subscribe$.mockImplementation(() =>
                Stream.never.pipe(
                    Stream.onStart(Deferred.succeed(started, undefined)),
                    Stream.ensuring(Effect.sync(() => finalized()))
                )
            )

            const fiber = Effect.runFork(
                Stream.runDrain(
                    service.streamDeploymentEvents({
                        deploymentId: 'deploy-1',
                        replay: false,
                        replayLimit: 10,
                    })
                )
            )
            // The merged live source has acquired its subscription; interrupt is
            // the cancellation under test.
            await Effect.runPromise(Deferred.await(started))
            await Effect.runPromise(Fiber.interrupt(fiber))

            expect(finalized).toHaveBeenCalled()
        })

        it('delivers node lifecycle events from the same bus, after the replay', async () => {
            const deploymentId = uuid('1')
            const runId = uuid('2')
            const liveEvent = {
                id: uuid('3'),
                deploymentId,
                runId,
                nodeId: 'node-2',
                nodeType: 'container',
                type: 'success' as const,
                sequence: 2,
                attempt: 1,
                progress: null,
                observability: null,
                connectivityStatus: null,
                errorCode: null,
                errorMessage: null,
                rollbackToNodeId: null,
                durationMs: null,
                metadata: null,
                emittedAt: '2026-12-08T10:00:01.000Z',
            }
            mockDeploymentEventService.subscribe$.mockReturnValue(
                Stream.make(liveEvent)
            )

            const emitted = await service.emitNodeLifecycleEvent(runId, {
                deploymentId,
                runId,
                nodeId: 'node-1',
                nodeType: 'container',
                type: 'start',
                sequence: 1,
                attempt: 1,
                emittedAt: '2026-12-08T10:00:00.000Z',
            })

            expect(mockDeploymentEventService.emit).toHaveBeenCalledWith(
                'nodeLifecycleEvent',
                { runId },
                emitted.event
            )

            const events = [
                ...(await Effect.runPromise(
                    service
                        .streamNodeLifecycleEvents({
                            runId,
                            replay: true,
                            replayLimit: 10,
                        })
                        .pipe(Stream.take(2), Stream.runCollect)
                )),
            ]

            expect(events.map((event) => event.sequence)).toEqual([1, 2])
            expect(mockDeploymentEventService.subscribe$).toHaveBeenCalledWith(
                'nodeLifecycleEvent',
                { runId },
                { includePersisted: false, replayLimit: 0 }
            )
        })
    })

    describe('DEPLOY-089 read authorization', () => {
        it('lets a platform operator read any scope', async () => {
            await expect(
                service.assertReadAccess(
                    { deploymentId: 'unknown-deployment' },
                    'stranger',
                    'operator'
                )
            ).resolves.toBeUndefined()
            expect(mockRepository.findById).not.toHaveBeenCalled()
        })

        it('lets the project owner read a deployment', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))

            await expect(
                service.assertReadAccess(
                    { deploymentId: 'deploy-1' },
                    'user-1',
                    null
                )
            ).resolves.toBeUndefined()
        })

        it('lets a project collaborator with a read role read a service', async () => {
            mockProjectAccessService.findProjectById.mockReturnValue(
                Effect.succeed({ id: 'proj-1', ownerId: 'someone-else' })
            )
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )

            await expect(
                service.assertReadAccess(
                    { serviceId: 'service-1' },
                    'user-1',
                    null
                )
            ).resolves.toBeUndefined()
        })

        it('refuses a non-member on a deployment', async () => {
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            mockProjectAccessService.findProjectById.mockReturnValue(
                Effect.succeed({ id: 'proj-1', ownerId: 'someone-else' })
            )
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed(null)
            )

            await expect(
                service.assertReadAccess(
                    { deploymentId: 'deploy-1' },
                    'stranger',
                    null
                )
            ).rejects.toThrow(RuntimeForbidden)
        })

        it('lets a project member read the project', async () => {
            mockProjectAccessService.findProjectById.mockReturnValue(
                Effect.succeed({ id: 'proj-1', ownerId: 'someone-else' })
            )
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'member' })
            )

            await expect(
                service.assertReadAccess(
                    { projectId: 'proj-1' },
                    'stranger',
                    null
                )
            ).resolves.toBeUndefined()
        })

        it('refuses a view-only collaborator role that is not a project role', async () => {
            mockProjectAccessService.findProjectById.mockReturnValue(
                Effect.succeed({ id: 'proj-1', ownerId: 'someone-else' })
            )
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'viewer' })
            )

            await expect(
                service.assertReadAccess(
                    { projectId: 'proj-1' },
                    'stranger',
                    null
                )
            ).rejects.toThrow(RuntimeForbidden)
        })

        it('refuses an unscoped list for a non-operator', async () => {
            await expect(
                service.assertReadAccess({}, 'user-1', null)
            ).rejects.toThrow(RuntimeForbidden)
        })

        it('answers empty for a run with no recorded plan', async () => {
            await expect(
                service.assertReadAccess(
                    { runId: '00000000-0000-0000-0000-000000000099' },
                    'stranger',
                    null
                )
            ).resolves.toBeUndefined()
        })
    })

    // ========================================
    // DEPLOY-080 / PROJ-164: runs
    // ========================================

    // ========================================
    // DEPLOY-019: failure persistence vs the retry that owns the row
    // ========================================

    describe('queue failure ownership', () => {
        const enqueueAndClaim = async (maxAttempts: number) => {
            await service.enqueueQueueJob({
                type: 'deploy',
                idempotencyKey: 'deploy:test:ownership',
                payload: {
                    deploymentId: 'deploy-1',
                    serviceId: 'service-1',
                    environment: 'production',
                    context: {},
                },
                maxAttempts,
            } as any)
            mockRepository.findById.mockReturnValue(Effect.succeed(mockDeployment))
            const claimed = await service.claimQueueJobs({
                workerId: 'worker-1',
                limit: 1,
                leaseDurationSec: 120,
            })
            const job = claimed.claimed[0]
            if (!job?.lockToken) throw new Error('expected a claimed job')
            return { job, lockToken: job.lockToken }
        }

        it('stamps the claiming attempt on the row and CASes a terminal failure on its lock token', async () => {
            const { job, lockToken } = await enqueueAndClaim(1)

            // The claim records WHICH attempt owns the row.
            expect(mockRepository.persistBuildArtifacts).toHaveBeenCalledWith(
                'deploy-1',
                expect.objectContaining({
                    metadata: expect.objectContaining({
                        queueClaim: expect.objectContaining({ lockToken }),
                    }),
                })
            )

            await service.failQueueJob(job.id, {
                workerId: 'worker-1',
                lockToken,
                error: 'build blew up',
                retryable: false,
            })

            const failureWrite = mockRepository.updateStatus.mock.calls.find(
                (call: unknown[]) =>
                    call[0] === 'deploy-1' && call[1] === 'failed'
            )
            expect(failureWrite).toBeDefined()
            // The fourth argument is the ownership guard, and it carries THIS attempt's token: a retry that
            // already re-claimed the row has a different token, so the late write matches 0 rows.
            const guard = new PgDialect().sqlToQuery(failureWrite?.[3] as never)
            expect(guard.sql).toMatch(/queueClaim/)
            expect(guard.params).toContain(lockToken)
        })

        it('records a retryable failure as retrying and never writes failed', async () => {
            const { job, lockToken } = await enqueueAndClaim(3)

            await service.failQueueJob(job.id, {
                workerId: 'worker-1',
                lockToken,
                error: 'network blip',
                retryable: true,
            })

            expect(mockRepository.updateMetadata).toHaveBeenCalledWith(
                'deploy-1',
                expect.objectContaining({
                    buildExecution: expect.objectContaining({
                        status: 'retrying',
                        error: 'network blip',
                    }),
                }),
                expect.anything()
            )
            expect(mockRepository.updateStatus).not.toHaveBeenCalledWith(
                'deploy-1',
                'failed',
                expect.anything(),
                expect.anything()
            )
            expect((await service.findQueueJobById(job.id))?.status).toBe(
                'queued'
            )
        })
    })

    describe('dependency-ordered runs', () => {
        /** The deployments this suite creates, by id. */
        const created = new Map<string, any>()

        beforeEach(() => {
            created.clear()
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.create.mockImplementation(
                (input: {
                    id?: string
                    serviceId: string
                    releaseManifest?: unknown
                }) => {
                    const id = input.id ?? `deploy-${String(created.size + 1)}`
                    const row = {
                        ...mockDeployment,
                        id,
                        serviceId: input.serviceId,
                        releaseManifest: input.releaseManifest ?? null,
                    }
                    created.set(id, row)
                    return Effect.succeed(row)
                }
            )
            mockRepository.findById.mockImplementation((id: string) =>
                Effect.succeed(created.get(id) ?? null)
            )
        })

        it('cascades the persisted graph: the dependency is queued, the root waits', async () => {
            mockRepository.getServiceDependencies.mockImplementation(
                (id: string) =>
                    Effect.succeed(
                        id === 'service-1'
                            ? [
                                  {
                                      dependsOnServiceId: 'service-db',
                                      isRequired: true,
                                      dependsOnProjectId: 'proj-1',
                                  },
                              ]
                            : []
                    )
            )

            const result = await service.deployCascade(
                {
                    serviceId: 'service-1',
                    environment: 'production',
                },
                'user-1'
            )

            expect(
                result.waves.map((wave) =>
                    wave.deployments.map((entry) => entry.serviceId)
                )
            ).toEqual([['service-db'], ['service-1']])

            const jobs = (
                await service.listQueueJobs({ limit: 100, offset: 0 })
            ).items
            // Only the first wave is claimable: the root cannot build before its dependency.
            expect(jobs).toHaveLength(1)
            expect(jobs[0]?.payload.serviceId).toBe('service-db')

            const run = await runRunLedger(deploymentRuns.findRun(result.runId))
            expect(run?.status).toBe('running')
            expect(run?.kind).toBe('cascade')
        })

        it('fails the rest of the run when a REQUIRED dependency fails', async () => {
            mockRepository.getServiceDependencies.mockImplementation(
                (id: string) =>
                    Effect.succeed(
                        id === 'service-1'
                            ? [
                                  {
                                      dependsOnServiceId: 'service-db',
                                      isRequired: true,
                                      dependsOnProjectId: 'proj-1',
                                  },
                              ]
                            : []
                    )
            )

            const result = await service.deployCascade(
                {
                    serviceId: 'service-1',
                    environment: 'production',
                },
                'user-1'
            )

            const claimed = await service.claimQueueJobs({
                workerId: 'worker-run',
                limit: 1,
                leaseDurationSec: 60,
            })
            const dbJob = claimed.claimed[0]
            if (!dbJob?.lockToken) throw new Error('expected a claimed job')

            await service.failQueueJob(dbJob.id, {
                workerId: 'worker-run',
                lockToken: dbJob.lockToken,
                error: 'db exploded',
                retryable: false,
            })

            const rootDeploymentId =
                result.waves.at(-1)?.deployments[0]?.deploymentId ?? ''
            const rootFailure = mockRepository.updateStatus.mock.calls.find(
                (call: unknown[]) =>
                    call[0] === rootDeploymentId && call[1] === 'failed'
            )
            expect(rootFailure).toBeDefined()
            expect(
                (rootFailure?.[2] as { runBlockedReason?: string })
                    .runBlockedReason
            ).toContain('db exploded')

            const run = await runRunLedger(deploymentRuns.findRun(result.runId))
            expect(run?.status).toBe('failed')
        })

        it('advances the run only after the whole wave succeeded', async () => {
            mockRepository.getServiceDependencies.mockImplementation(
                (id: string) =>
                    Effect.succeed(
                        id === 'service-1'
                            ? [
                                  {
                                      dependsOnServiceId: 'service-db',
                                      isRequired: true,
                                      dependsOnProjectId: 'proj-1',
                                  },
                              ]
                            : []
                    )
            )

            const result = await service.deployCascade(
                {
                    serviceId: 'service-1',
                    environment: 'production',
                },
                'user-1'
            )

            // The executor is proven by its own spec; this case asserts only that the RUN advances
            // (and that it advances only after the wave is durably succeeded).
            vi.spyOn(workflow, 'deployFromManifest').mockReturnValue(
                Effect.succeed({
                    replayed: false,
                    containerImage: 'ghcr.io/acme/db:v1',
                })
            )

            const claimed = await service.claimQueueJobs({
                workerId: 'worker-run',
                limit: 1,
                leaseDurationSec: 60,
            })
            const dbJob = claimed.claimed[0]
            if (!dbJob?.lockToken) throw new Error('expected a claimed job')

            await service.completeQueueJob(dbJob.id, {
                workerId: 'worker-run',
                lockToken: dbJob.lockToken,
                result: {
                    containerImage: 'ghcr.io/acme/db:v1',
                    containerName: 'ctr-db',
                },
            })

            const jobs = (
                await service.listQueueJobs({ limit: 100, offset: 0 })
            ).items
            expect(jobs.map((job) => job.payload.serviceId).sort()).toEqual([
                'service-1',
                'service-db',
            ])
            const rootJob = jobs.find(
                (job) => job.payload.serviceId === 'service-1'
            )
            expect(rootJob?.status).toBe('queued')
            expect(result.runId).toBeDefined()
        })

        const API_SERVICE = '00000000-0000-4000-8000-0000000000a1'
        const WEB_SERVICE = '00000000-0000-4000-8000-0000000000a2'
        const previewPlan = {
            projectId: '00000000-0000-4000-8000-0000000000aa',
            rootKey: 'web',
            dependencies: [
                { key: 'db', mode: 'shared', dependsOn: [], seed: 'none' },
                {
                    key: 'api',
                    serviceId: API_SERVICE,
                    mode: 'isolated',
                    dependsOn: ['db'],
                    seed: 'none',
                },
                {
                    key: 'web',
                    serviceId: WEB_SERVICE,
                    mode: 'isolated',
                    dependsOn: ['api', 'db'],
                    seed: 'none',
                },
            ],
            links: { db: { DATABASE_URL: 'postgres://staging/shared' } },
        }

        it('creates only owned preview resources, links the reused one, and orders the graph', async () => {
            const result = await service.deployPreviewRun(
                { plan: previewPlan },
                'user-1'
            )

            // api depends on db; web depends on api and db.
            expect(
                result.waves.map((wave) =>
                    wave.deployments.map((entry) => entry.key)
                )
            ).toEqual([['api'], ['web']])

            const resources = await runRunLedger(
                deploymentRuns.listResources(result.runId)
            )
            const owned = resources.filter((resource) => resource.owned)
            const reused = resources.filter((resource) => !resource.owned)
            expect(
                owned.map((resource) => resource.dependencyKey).sort()
            ).toEqual(['api', 'web'])
            expect(reused.map((resource) => resource.dependencyKey)).toEqual([
                'db',
            ])

            const jobs = (
                await service.listQueueJobs({ limit: 100, offset: 0 })
            ).items
            expect(jobs).toHaveLength(1)
            expect(jobs[0]?.payload.serviceId).toBe(API_SERVICE)
            // DEPLOY-023: the job names the dependency whose links it receives; the values are
            // resolved when the workload starts, so no credential is persisted in the row.
            expect(
                (
                    jobs[0]?.payload.context as {
                        previewDependsOnKeys?: string[]
                    }
                ).previewDependsOnKeys
            ).toEqual(['db'])
            expect(JSON.stringify(jobs[0]?.payload)).not.toContain(
                'postgres://staging/shared'
            )
            expect(jobs[0]?.payload.runId).toBe(result.runId)
        })

        it('refuses to route two previews to the same owned resource', async () => {
            const pinned = {
                ...previewPlan,
                dependencies: previewPlan.dependencies.map((dependency) =>
                    dependency.key === 'api'
                        ? { ...dependency, resourceId: 'shared-owned-api' }
                        : dependency
                ),
            }

            const results = await Promise.allSettled([
                service.deployPreviewRun({ plan: pinned }, 'user-1'),
                service.deployPreviewRun({ plan: pinned }, 'user-1'),
            ])

            expect(
                results.filter((result) => result.status === 'fulfilled')
            ).toHaveLength(1)
            const rejected = results.find(
                (result) => result.status === 'rejected'
            )
            expect(String(rejected!.reason)).toContain(
                'already owned by another live run'
            )
        })

        it('tears down only what the run created, idempotently', async () => {
            const result = await service.deployPreviewRun(
                { plan: previewPlan },
                'user-1'
            )

            const first = await service.teardownRun(result.runId, 'user-1')
            expect(first.released.map((entry) => entry.key).sort()).toEqual([
                'api',
                'web',
            ])

            const resources = await runRunLedger(
                deploymentRuns.listResources(result.runId)
            )
            const db = resources.find(
                (resource) => resource.dependencyKey === 'db'
            )
            expect(db?.owned).toBe(false)
            expect(db?.releasedAt).toBeNull()

            const second = await service.teardownRun(result.runId, 'user-1')
            expect(second.alreadyTornDown).toBe(true)
            expect(second.released).toEqual([])

            const run = await runRunLedger(deploymentRuns.findRun(result.runId))
            expect(run?.status).toBe('torn_down')
        })

        const DB_SERVICE = '00000000-0000-4000-8000-0000000000a3'

        it("completes a reused hop's URL reference from its domain mapping", async () => {
            mockPeerClient.serviceDomainUrls = vi.fn(() =>
                Effect.succeed({
                    urls: [
                        {
                            id: 'm-staging',
                            domain: 'example.com',
                            subdomain: 'staging-api',
                            basePath: null,
                            isPrimary: true,
                            sslEnabled: true,
                            sslProvider: 'letsencrypt',
                        },
                    ],
                })
            )
            const result = await service.deployPreviewRun(
                {
                    plan: {
                        ...previewPlan,
                        dependencies: previewPlan.dependencies.map(
                            (dependency) =>
                                dependency.key === 'db'
                                    ? {
                                          ...dependency,
                                          serviceId: DB_SERVICE,
                                      }
                                    : dependency
                        ),
                        links: { db: { DATABASE_URL: '${{db.url}}' } },
                    },
                },
                'user-1'
            )

            // PROJ-070: the plan carries a REF; the run stores the staging instance's
            // real address, so the workloads that depend on it can reach it.
            expect(mockPeerClient.serviceDomainUrls).toHaveBeenCalledWith({
                serviceId: DB_SERVICE,
            })
            const run = await runRunLedger(deploymentRuns.findRun(result.runId))
            expect(
                (
                    run?.plan as {
                        links?: Record<string, Record<string, string>>
                    }
                ).links?.db
            ).toEqual({ DATABASE_URL: 'https://staging-api.example.com' })
        })

        it('refuses a link reference it was not given a value for', async () => {
            await expect(
                service.deployPreviewRun(
                    {
                        plan: {
                            ...previewPlan,
                            links: { db: { DB_PASSWORD: '${{db.password}}' } },
                        },
                    },
                    'user-1'
                )
            ).rejects.toThrow(/is unresolved/)
        })
    })

    // ========================================
    // PROJ-089 production approval gate
    // ========================================

    describe('dry-run resolution', () => {
        it('surfaces a maintenance hold in the plan without refusing the read', async () => {
            const now = Date.now()
            mockMaintenanceWindows.listMaintenanceWindows.mockReturnValue(
                Effect.succeed([
                    {
                        id: 'window-1',
                        name: 'DB migration',
                        scope: 'service',
                        projectId: null,
                        serviceId: 'service-1',
                        nodeId: null,
                        scheduleKind: 'one_off',
                        startsAt: new Date(now - 60_000),
                        endsAt: new Date(now + 300_000),
                        days: [],
                        fromTime: '00:00',
                        toTime: '00:00',
                        timezone: 'UTC',
                        suppressNotifications: false,
                        deploymentAction: 'block',
                        enabled: true,
                        reason: null,
                        createdBy: null,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    },
                ])
            )

            const resolved = await service.dryRunDeployment(
                { serviceId: 'service-1', environmentId: 'production' },
                'user-1',
                null
            )

            expect(resolved.verdicts.freeze).toMatchObject({
                decision: 'block',
                source: 'maintenance',
                window: 'DB migration',
            })
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('answers what a release would do without writing or starting anything', async () => {
            mockPeerClient.serviceDomainUrls = vi.fn(() =>
                Effect.succeed({
                    urls: [
                        {
                            id: 'm-1',
                            domain: 'example.com',
                            subdomain: 'api',
                            basePath: null,
                            isPrimary: true,
                            sslEnabled: true,
                            sslProvider: 'letsencrypt',
                        },
                    ],
                })
            )

            const resolved = await service.dryRunDeployment(
                { serviceId: 'service-1', environmentId: 'production' },
                'user-1',
                null
            )

            expect(resolved.writes).toBe(false)
            expect(resolved.environment?.name).toBe('production')
            expect(resolved.routes).toEqual([
                {
                    host: 'api.example.com',
                    basePath: null,
                    primary: true,
                    ssl: true,
                },
            ])
            expect(resolved.verdicts.approval.required).toBe(false)
            expect(mockRepository.create).not.toHaveBeenCalled()
            expect(mockRepository.createApproval).not.toHaveBeenCalled()
            expect(mockRepository.updateStatus).not.toHaveBeenCalled()
        })
    })

    describe('production approval gate (PROJ-089)', () => {
        const approvalFixture = {
            id: 'approval-1',
            deploymentId: 'deploy-1',
            status: 'pending' as const,
            requestedBy: 'user-1',
            requestedBySystem: null,
            requiredRole: 'maintainer',
            requiredApprovals: 1,
            approvals: 0,
            rejected: false,
            votes: [] as {
                userId: string
                decision: 'approved' | 'rejected' | 'break_glass'
                comment: string | null
                decidedAt: string
            }[],
            decidedBy: null,
            decidedAt: null,
            comment: null,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        }

        function requireApprovalConfiguration() {
            const configuration = defaultResolvedRuntimeConfiguration()
            configuration.effective.deployment.requireApprovalForProduction = true
            mockRuntimeConfigurationAccessor.resolveForDeployment.mockReturnValue(
                Effect.succeed(configuration)
            )
        }

        it('parks a production deploy and holds its queue job', async () => {
            requireApprovalConfiguration()
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.createApproval.mockReturnValue(Effect.succeed(approvalFixture))
            mockRepository.findApproval.mockReturnValue(Effect.succeed(approvalFixture))

            const result = await service.triggerDeployment(
                {
                    serviceId: 'service-1',
                    environment: 'production',
                },
                'user-1'
            )

            expect(result.status).toBe('awaiting_approval')
            expect(mockRepository.create).toHaveBeenCalledWith(
                expect.objectContaining({ status: 'awaiting_approval' })
            )
            expect(mockRepository.createApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    deploymentId: 'deploy-1',
                    requestedBy: 'user-1',
                    requiredRole: 'maintainer',
                    requiredApprovals: 1,
                })
            )
            // The job exists (a restart keeps the plan) but is not due for 8000 years.
            const jobs = await service.listQueueJobs({
                deploymentId: 'deploy-1',
                limit: 1,
                offset: 0,
            })
            expect(new Date(jobs.items[0]!.availableAt).getUTCFullYear()).toBe(
                9999
            )
            expect(mockDeploymentEventService.emit).toHaveBeenCalledWith(
                'approvalUpdated',
                { deploymentId: 'deploy-1' },
                expect.objectContaining({ status: 'pending' })
            )
        })

        it('emits approval.requested through the notification outbox', async () => {
            requireApprovalConfiguration()
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.createApproval.mockReturnValue(Effect.succeed(approvalFixture))
            mockRepository.findApproval.mockReturnValue(Effect.succeed(approvalFixture))

            await service.triggerDeployment(
                { serviceId: 'service-1', environment: 'production' },
                'user-1'
            )

            expect(mockApprovalOutbox.enqueue).toHaveBeenCalledWith(
                expect.objectContaining({
                    topic: 'approval.requested',
                    payload: expect.objectContaining({
                        aggregateType: 'approval',
                        aggregateId: 'approval-1',
                        payload: expect.objectContaining({
                            approvalId: 'approval-1',
                            deploymentId: 'deploy-1',
                            serviceId: 'service-1',
                            environment: 'production',
                        }),
                    }),
                })
            )
        })

        it('does not park a staging deploy even when the project set the flag', async () => {
            requireApprovalConfiguration()
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))
            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                environment: 'staging',
            }))

            await service.triggerDeployment(
                { serviceId: 'service-1', environment: 'staging' },
                'user-1'
            )

            expect(mockRepository.create).toHaveBeenCalledWith(
                expect.objectContaining({ status: 'queued' })
            )
            expect(mockRepository.createApproval).not.toHaveBeenCalled()
        })

        it('waits for a webhook-triggered production deploy too', async () => {
            requireApprovalConfiguration()
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.createApproval.mockReturnValue(Effect.succeed({
                ...approvalFixture,
                requestedBy: null,
                requestedBySystem: 'system:github-push',
            }))

            const result = await service.triggerDeploymentAsSystem(
                {
                    serviceId: 'service-1',
                    environment: 'production',
                },
                'github-push'
            )

            expect(result.status).toBe('awaiting_approval')
            expect(mockRepository.createApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    requestedBy: null,
                    requestedBySystem: 'system:github-push',
                })
            )
        })

        it('queues the deployment when a maintainer approves', async () => {
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.findApproval.mockReturnValue(Effect.succeed(approvalFixture))
            mockRepository.settleApproval.mockReturnValue(Effect.succeed({
                ...approvalFixture,
                status: 'approved',
                decidedBy: 'user-2',
                decidedAt: new Date().toISOString(),
                comment: 'ship it',
            }))
            mockRepository.updateStatus.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'queued',
            }))
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'maintainer' })
            )

            const result = await service.approveDeployment(
                'deploy-1',
                'user-2',
                null,
                'ship it'
            )

            expect(result.approval.status).toBe('approved')
            expect(mockRepository.settleApproval).toHaveBeenCalledWith(
                'deploy-1',
                expect.objectContaining({
                    status: 'approved',
                    decidedBy: 'user-2',
                })
            )
            expect(mockRepository.updateStatus).toHaveBeenCalledWith(
                'deploy-1',
                'queued',
                expect.objectContaining({ approvalStatus: 'approved' })
            )
        })

        it('refuses a deployer approving and a requester approving their own deploy', async () => {
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.findApproval.mockReturnValue(Effect.succeed(approvalFixture))
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )

            await expect(
                service.approveDeployment('deploy-1', 'user-2', null)
            ).rejects.toThrow(RuntimeForbidden)

            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'maintainer' })
            )
            await expect(
                service.approveDeployment('deploy-1', 'user-1', null)
            ).rejects.toThrow(RuntimeForbidden)
            expect(mockRepository.settleApproval).not.toHaveBeenCalled()
        })

        it('fails the deployment and cancels its job on rejection', async () => {
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.findApproval.mockReturnValue(Effect.succeed(approvalFixture))
            mockRepository.settleApproval.mockReturnValue(Effect.succeed({
                ...approvalFixture,
                status: 'rejected',
                decidedBy: 'user-2',
                decidedAt: new Date().toISOString(),
                comment: 'not today',
            }))
            mockRepository.updateStatus.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'failed',
            }))
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'maintainer' })
            )

            const result = await service.rejectDeployment(
                'deploy-1',
                'user-2',
                null,
                'not today'
            )

            expect(result.deployment.status).toBe('failed')
            expect(mockRepository.updateStatus).toHaveBeenCalledWith(
                'deploy-1',
                'failed',
                expect.objectContaining({ approvalStatus: 'rejected' }),
                undefined,
                'Production deployment rejected: not today'
            )
        })

        it('settles an overdue request as expired instead of approving it', async () => {
            const expired = {
                ...approvalFixture,
                status: 'expired' as const,
                decidedAt: new Date().toISOString(),
                comment: 'Approval expired without a decision',
            }
            mockRepository.expireOverdueApprovals.mockReturnValue(Effect.succeed([expired]))
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.updateStatus.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'failed',
            }))

            const approval = await service.getDeploymentApproval(
                'deploy-1',
                'user-1',
                null
            )

            expect(approval).toBeNull()
            expect(mockRepository.updateStatus).toHaveBeenCalledWith(
                'deploy-1',
                'failed',
                expect.objectContaining({ approvalStatus: 'expired' }),
                undefined,
                'Production approval expired without a decision'
            )
        })

        it('scopes the approval inbox to a project the caller may read', async () => {
            mockRepository.listPendingApprovals.mockReturnValue(Effect.succeed([
                {
                    ...approvalFixture,
                    serviceId: 'service-1',
                    environment: 'production',
                },
            ]))

            const result = await service.listPendingApprovals(
                { projectId: 'proj-1' },
                'user-1',
                null
            )

            expect(result.total).toBe(1)
            expect(mockRepository.listPendingApprovals).toHaveBeenCalledWith({
                projectId: 'proj-1',
            })
        })

        it('annotates the approval read with whether the viewer may break glass', async () => {
            mockRepository.findApproval.mockReturnValue(Effect.succeed(approvalFixture))
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))
            mockProjectAccessService.findProjectById.mockReturnValue(
                Effect.succeed({ id: 'proj-1', ownerId: 'user-1' })
            )

            const ownerView = await service.getDeploymentApproval(
                'deploy-1',
                'user-1',
                null
            )
            expect(ownerView?.breakGlassAllowed).toBe(true)

            mockProjectAccessService.findProjectById.mockReturnValue(
                Effect.succeed({ id: 'proj-1', ownerId: 'someone-else' })
            )
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )
            const deployerView = await service.getDeploymentApproval(
                'deploy-1',
                'user-2',
                null
            )
            expect(deployerView?.breakGlassAllowed).toBe(false)
        })

        it('parks a staging deploy when the environment itself requires approval', async () => {
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: true,
            }))
            mockRepository.create.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
                environment: 'staging',
            }))
            mockRepository.createApproval.mockReturnValue(Effect.succeed(approvalFixture))
            mockRepository.findApproval.mockReturnValue(Effect.succeed(approvalFixture))

            const result = await service.triggerDeployment(
                { serviceId: 'service-1', environment: 'staging' },
                'user-1'
            )

            expect(result.status).toBe('awaiting_approval')
            expect(mockRepository.createApproval).toHaveBeenCalledWith(
                expect.objectContaining({
                    requiredRole: 'maintainer',
                    requiredApprovals: 1,
                })
            )
        })

        it('keeps the deployment parked until the second distinct approver', async () => {
            const pending = { ...approvalFixture, requiredApprovals: 2 }
            const firstVote = {
                userId: 'user-2',
                decision: 'approved' as const,
                comment: null,
                decidedAt: new Date().toISOString(),
            }
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.findApproval.mockReturnValue(Effect.succeed(pending))
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'maintainer' })
            )

            const first = await service.approveDeployment(
                'deploy-1',
                'user-2',
                null
            )

            expect(first.approval.approvals).toBe(1)
            expect(first.deployment.status).toBe('awaiting_approval')
            expect(mockRepository.settleApproval).not.toHaveBeenCalled()
            expect(mockRepository.updateStatus).not.toHaveBeenCalled()
            expect(mockRepository.insertLog).toHaveBeenCalledWith(
                'deploy-1',
                expect.objectContaining({
                    message: 'Approval 1 of 2 recorded; 1 more needed',
                    step: 'approval',
                })
            )

            mockRepository.listApprovalVotes.mockReturnValue(Effect.succeed([firstVote]))
            mockRepository.settleApproval.mockReturnValue(Effect.succeed({
                ...pending,
                status: 'approved',
                approvals: 2,
                votes: [firstVote],
                decidedBy: 'user-3',
                decidedAt: new Date().toISOString(),
            }))
            mockRepository.updateStatus.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'queued',
            }))

            const second = await service.approveDeployment(
                'deploy-1',
                'user-3',
                null
            )

            expect(second.deployment.status).toBe('queued')
            expect(mockRepository.settleApproval).toHaveBeenCalledTimes(1)
            expect(mockRepository.settleApproval).toHaveBeenCalledWith(
                'deploy-1',
                expect.objectContaining({
                    status: 'approved',
                    decidedBy: 'user-3',
                })
            )
        })

        it('refuses a second vote from the same person', async () => {
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.findApproval.mockReturnValue(Effect.succeed(approvalFixture))
            mockRepository.listApprovalVotes.mockReturnValue(Effect.succeed([
                {
                    userId: 'user-2',
                    decision: 'approved',
                    comment: null,
                    decidedAt: new Date().toISOString(),
                },
            ]))

            await expect(
                service.approveDeployment('deploy-1', 'user-2', null)
            ).rejects.toThrow(/already voted on this approval request/)
            expect(mockRepository.insertApprovalVote).not.toHaveBeenCalled()
        })

        it('releases with break glass for an owner and records its audit reason', async () => {
            mockRepository.getServiceProjectId.mockReturnValue(Effect.succeed('proj-1'))
            mockRepository.findById.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'awaiting_approval',
            }))
            mockRepository.findApproval.mockReturnValue(Effect.succeed(approvalFixture))
            mockProjectAccessService.findProjectById.mockReturnValue(
                Effect.succeed({ id: 'proj-1', ownerId: 'user-2' })
            )
            mockRepository.settleApproval.mockReturnValue(Effect.succeed({
                ...approvalFixture,
                status: 'approved',
                decidedBy: 'user-2',
                decidedAt: new Date().toISOString(),
                comment: 'severe incident',
            }))
            mockRepository.updateStatus.mockReturnValue(Effect.succeed({
                ...mockDeployment,
                status: 'queued',
            }))

            const result = await service.breakGlassDeployment(
                'deploy-1',
                'user-2',
                null,
                'severe incident'
            )

            expect(result.deployment.status).toBe('queued')
            expect(mockRepository.insertApprovalVote).toHaveBeenCalledWith(
                expect.objectContaining({
                    deploymentId: 'deploy-1',
                    userId: 'user-2',
                    decision: 'break_glass',
                    audit: {
                        serviceId: 'service-1',
                        scope: 'approval',
                        reason: 'severe incident',
                    },
                })
            )
            expect(mockRepository.updateStatus).toHaveBeenCalledWith(
                'deploy-1',
                'queued',
                expect.objectContaining({
                    approvalBreakGlass: true,
                    approvalBreakGlassReason: 'severe incident',
                })
            )
        })

        it('refuses a strike deploy when a block freeze window is active', async () => {
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                ...defaultRuntimeConfigurationSeed(),
                settings: {
                    'releases.freezeWindows': JSON.stringify([
                        {
                            name: 'Change freeze',
                            days: [],
                            from: '00:00',
                            to: '00:00',
                            timezone: 'UTC',
                            action: 'block',
                            enabled: true,
                        },
                    ]),
                },
            }))
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )

            await expect(
                service.triggerDeployment(
                    { serviceId: 'service-1', environment: 'staging' },
                    'user-2'
                )
            ).rejects.toMatchObject({ code: 'freeze_window' })
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('refuses a deploy the project maintenance window blocks', async () => {
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )
            const now = Date.now()
            mockMaintenanceWindows.listMaintenanceWindows.mockReturnValue(
                Effect.succeed([
                    {
                        id: 'window-1',
                        name: 'DB migration',
                        scope: 'service',
                        projectId: null,
                        serviceId: 'service-1',
                        nodeId: null,
                        scheduleKind: 'one_off',
                        startsAt: new Date(now - 60_000),
                        endsAt: new Date(now + 300_000),
                        days: [],
                        fromTime: '00:00',
                        toTime: '00:00',
                        timezone: 'UTC',
                        suppressNotifications: false,
                        deploymentAction: 'block',
                        enabled: true,
                        reason: null,
                        createdBy: null,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    },
                ])
            )

            await expect(
                service.triggerDeployment(
                    { serviceId: 'service-1', environment: 'staging' },
                    'user-2'
                )
            ).rejects.toMatchObject({ code: 'maintenance_window' })
            expect(mockRepository.create).not.toHaveBeenCalled()
        })

        it('queues a deploy until the maintenance window closes', async () => {
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )
            const now = Date.now()
            const endsAt = new Date(now + 300_000)
            mockMaintenanceWindows.listMaintenanceWindows.mockReturnValue(
                Effect.succeed([
                    {
                        id: 'window-2',
                        name: 'DB migration',
                        scope: 'project',
                        projectId: 'proj-1',
                        serviceId: null,
                        nodeId: null,
                        scheduleKind: 'one_off',
                        startsAt: new Date(now - 60_000),
                        endsAt,
                        days: [],
                        fromTime: '00:00',
                        toTime: '00:00',
                        timezone: 'UTC',
                        suppressNotifications: false,
                        deploymentAction: 'queue',
                        enabled: true,
                        reason: null,
                        createdBy: null,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    },
                ])
            )
            mockRepository.create.mockImplementation((input: any) =>
                Effect.succeed({
                    ...mockDeployment,
                    id: input.id,
                    environment: 'staging',
                    status: input.status,
                    metadata: input.metadata ?? null,
                })
            )

            const result = await service.triggerDeployment(
                { serviceId: 'service-1', environment: 'staging' },
                'user-2'
            )

            expect(result.status).toBe('queued')
            const createArgs = mockRepository.create.mock.calls[0]![0]
            expect(createArgs.metadata.freezeUntil).toBe(endsAt.toISOString())
            expect(createArgs.metadata.releaseGuard).toMatchObject({
                decision: 'queue',
                source: 'maintenance',
                until: endsAt.toISOString(),
                label: 'DB migration',
            })
        })

        it('queues a deploy until the active freeze window ends', async () => {
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            const current = new Date()
            const minutes = current.getUTCHours() * 60 + current.getUTCMinutes()
            const day = current.getUTCDay()
            const clock = (value: number) =>
                `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
            const window =
                minutes < 5 || minutes > 1434
                    ? {
                          days: [minutes < 5 ? (day + 6) % 7 : day],
                          from: '23:55',
                          to: '00:05',
                      }
                    : {
                          days: [day],
                          from: clock(minutes - 5),
                          to: clock(minutes + 5),
                      }
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                ...defaultRuntimeConfigurationSeed(),
                settings: {
                    'releases.freezeWindows': JSON.stringify([
                        {
                            name: 'Release train',
                            ...window,
                            timezone: 'UTC',
                            action: 'queue',
                            enabled: true,
                        },
                    ]),
                },
            }))
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))
            mockProjectAccessService.findCollaboratorByUserAndProject.mockReturnValue(
                Effect.succeed({ role: 'deployer' })
            )
            mockRepository.create.mockImplementation((input: any) =>
                Effect.succeed({
                    ...mockDeployment,
                    id: input.id,
                    environment: 'staging',
                    status: input.status,
                    metadata: input.metadata ?? null,
                })
            )

            const result = await service.triggerDeployment(
                { serviceId: 'service-1', environment: 'staging' },
                'user-2'
            )

            expect(result.status).toBe('queued')
            const createArgs = mockRepository.create.mock.calls[0]![0]
            expect(createArgs.status).toBe('queued')
            expect(createArgs.metadata.freezeUntil).toEqual(expect.any(String))
            const freezeUntil = createArgs.metadata.freezeUntil

            const jobs = await service.listQueueJobs({
                deploymentId: result.id,
                limit: 1,
                offset: 0,
            })
            expect(jobs.items[0]!.availableAt).toBe(freezeUntil)
        })

        it('refuses an approval policy that can never reach its approver count', async () => {
            mockGitService.validateRepository.mockReturnValue(
                Effect.succeed(true)
            )
            mockRepository.getRuntimeConfigurationSeed.mockReturnValue(Effect.succeed({
                ...defaultRuntimeConfigurationSeed(),
                settings: {
                    'releases.approvals': true,
                    'releases.approvers': 3,
                },
            }))
            mockRepository.countEligibleApprovers.mockReturnValue(Effect.succeed(1))
            mockRepository.resolveEnvironment.mockReturnValue(Effect.succeed({
                id: 'env-staging-1',
                name: 'staging',
                type: 'staging',
                kind: 'stable',
                requireApproval: false,
            }))

            await expect(
                service.triggerDeployment(
                    { serviceId: 'service-1', environment: 'staging' },
                    'user-1'
                )
            ).rejects.toMatchObject({ code: 'approval_policy_unsatisfiable' })
            expect(mockRepository.create).not.toHaveBeenCalled()
        })
    })
})
