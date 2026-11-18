import { Context } from 'effect'

import type { DeploymentObservabilityContext } from '@deployer/contracts-entities'
import { runtimeRunnerOptionsSchema } from '@deployer/contracts-entities'
import type { EffectHostShape } from '@deployer/nest-effect'
import type {
    DomainRoutingService,
    RouteSyncResult,
} from '@deployer/shared/core/modules/domain/services/domain-routing.service'
import type { EgressServiceShape } from '@deployer/shared/core/modules/egress/egress.service'
import { isRecord } from '@n0safe-labs/type-guards'

import type { RuntimeRunnerRegistryShape } from '@/modules/runners/runtime-runner-registry.service'
import type {
    BuildArtifactResult,
    HealthGateConfig,
    RuntimeConvergenceConfig,
    RuntimeRunnerExecutionOptions,
} from '@/modules/runners/runtime-runner.interface'

import { lift } from '../../../core/effects'
import { RuntimeInvalid, RuntimeNotFound } from '../../../core/runtime.errors'
import { TERMINAL_DEPLOYMENT_STATUSES } from '../repositories/deployment.repository'
import {
    deploymentStorageBindingSchema,
    type DeploymentStorageBinding,
} from '../storage/base/storage-provider.interface'

import type { DeploymentRepositoryPort } from '../deployment.ports'
import type { DeploymentEventService } from '../events/deployment-event.service'

type RuntimeConvergenceSource = 'runtimeRunnerOptions' | 'default'

type RuntimeConvergenceConfigResolution = {
    config: RuntimeConvergenceConfig
    source: {
        traefikSyncMaxAttempts: RuntimeConvergenceSource
        retryBaseDelayMs: RuntimeConvergenceSource
    }
}

type DeployPhaseRetryPolicy = {
    maxRetries: number
    retryIntervalMs: number
}

export type DeploymentExecutionWorkflowPorts = {
    readonly deploymentRepository: Context.Service.Shape<
        typeof DeploymentRepositoryPort
    >
    /** The runner registry; its program needs the runners' own services, so it runs on the app-wide host. */
    readonly runtimeRunnerRegistry: RuntimeRunnerRegistryShape
    readonly host: Pick<EffectHostShape, 'run' | 'runUnwrapped'>
    readonly deploymentEventService: DeploymentEventService
    readonly domainRoutingService: Context.Service.Shape<
        typeof DomainRoutingService
    >
    readonly egress: EgressServiceShape
}

export function makeDeploymentExecutionWorkflow(
    ports: DeploymentExecutionWorkflowPorts
) {
    const {
        deploymentRepository,
        runtimeRunnerRegistry,
        host,
        deploymentEventService,
        domainRoutingService,
        egress,
    } = ports

    async function markBuildExecutionStarted(
        deploymentId: string,
        startedAt: Date,
        observability?: DeploymentObservabilityContext | null
    ) {
        const deployment = await getDeploymentById(deploymentId)
        const metadata = mergeMetadata(deployment.metadata, {
            buildExecution: {
                status: 'started',
                startedAt: startedAt.toISOString(),
            },
            stage: 'building',
        })

        await deploymentRepository.persistBuildArtifacts(deploymentId, {
            buildStartedAt: startedAt,
            status: 'building',
            phase: 'building',
            phaseProgress: 25,
            metadata,
        })

        await deploymentRepository.insertLog(deploymentId, {
            level: 'info',
            message: 'Build execution started',
            phase: 'building',
            step: 'build_started',
            stage: 'build',
            correlationId: observability?.correlationId ?? deploymentId,
            traceId: observability?.traceId,
            spanId: observability?.spanId,
            metadata: {
                startedAt: startedAt.toISOString(),
                structured: true,
            },
        })
    }

    async function persistBuildExecutionResult(
        deploymentId: string,
        result: Record<string, unknown> | undefined,
        observability?: DeploymentObservabilityContext | null
    ) {
        const completedAt =
            getResultDate(result, 'buildCompletedAt') ?? new Date()
        const startedAt = getResultDate(result, 'buildStartedAt')
        const artifact = extractArtifactResult(result)
        const deployment = await getDeploymentById(deploymentId)
        const buildDuration =
            startedAt !== undefined
                ? Math.max(0, completedAt.getTime() - startedAt.getTime())
                : undefined

        const metadata = mergeMetadata(deployment.metadata, {
            artifact: {
                containerImage: artifact.containerImage,
                containerName: artifact.containerName,
                digest: artifact.artifactDigest,
                sizeBytes: artifact.artifactSizeBytes,
                buildLogsUrl: artifact.buildLogsUrl,
                persistedAt: completedAt.toISOString(),
            },
            buildExecution: {
                status: 'completed',
                startedAt:
                    startedAt?.toISOString() ??
                    deployment.buildStartedAt ??
                    null,
                completedAt: completedAt.toISOString(),
                durationMs: buildDuration,
            },
            ...(buildDuration !== undefined ? { buildDuration } : {}),
            stage: 'deploying',
        })

        await deploymentRepository.persistBuildArtifacts(deploymentId, {
            buildCompletedAt: completedAt,
            ...(startedAt ? { buildStartedAt: startedAt } : {}),
            containerImage: artifact.containerImage,
            containerName: artifact.containerName,
            status: 'deploying',
            phase: 'copying_files',
            phaseProgress: 50,
            metadata,
        })

        await deploymentRepository.insertLog(deploymentId, {
            level: 'info',
            message:
                'Build execution completed and artifact metadata persisted',
            phase: 'building',
            step: 'build_completed',
            stage: 'build',
            correlationId: observability?.correlationId ?? deploymentId,
            traceId: observability?.traceId,
            spanId: observability?.spanId,
            metadata: {
                containerImage: artifact.containerImage,
                containerName: artifact.containerName,
                digest: artifact.artifactDigest,
                sizeBytes: artifact.artifactSizeBytes,
                buildLogsUrl: artifact.buildLogsUrl,
                durationMs: buildDuration,
                structured: true,
            },
        })

        await applyContainerLifecycle(
            deploymentId,
            artifact,
            result,
            observability
        )
    }

    async function markRollbackExecutionStarted(
        rollbackDeploymentId: string,
        rollbackId: string | null,
        fromDeploymentId: string | null,
        observability?: DeploymentObservabilityContext | null
    ) {
        const startedAt = new Date()
        const rollbackDeployment = await getDeploymentById(rollbackDeploymentId)
        const metadata = mergeMetadata(rollbackDeployment.metadata, {
            rollbackExecution: {
                status: 'in_progress',
                rollbackId,
                startedAt: startedAt.toISOString(),
            },
            stage: 'rollback',
        })

        await deploymentRepository.persistBuildArtifacts(rollbackDeploymentId, {
            status: 'deploying',
            phase: 'copying_files',
            phaseProgress: 65,
            metadata,
        })

        if (rollbackId) {
            await deploymentRepository.updateRollbackStatus(
                rollbackId,
                'in_progress',
                {
                    startedAt,
                }
            )
        }

        await deploymentRepository.insertLog(rollbackDeploymentId, {
            level: 'info',
            message: 'Rollback execution started',
            phase: 'deploying',
            stage: 'rollback',
            step: 'rollback_start',
            correlationId: observability?.correlationId ?? rollbackDeploymentId,
            traceId: observability?.traceId,
            spanId: observability?.spanId,
            metadata: {
                rollbackId,
                fromDeploymentId,
                startedAt: startedAt.toISOString(),
                structured: true,
            },
        })
    }

    /**
     * DEPLOY-074: actually revert a service by redeploying the target deployment's artifact.
     *
     * The target's SEALED release manifest is the source of truth for the plan (runner + runtime options); its
     * recorded `containerImage` is the artifact. Nothing is built: the target already built successfully, and a
     * rebuild could fail for reasons unrelated to the rollback. When either the manifest or the image is gone
     * (pruned, external, a row from before manifests existed) this FAILS LOUDLY — a rollback that reports success
     * without touching the running system is the bug this replaces.
     */
    async function executeRollbackDeployment(input: {
        rollbackDeploymentId: string
        targetDeploymentId: string
        /** The rollback job's context: carries the target's recorded env snapshot and storage binding. */
        context?: Record<string, unknown> | undefined
        observability?: DeploymentObservabilityContext | null
    }): Promise<{ containerImage: string }> {
        const [rollbackDeployment, targetDeployment] = await Promise.all([
            getDeploymentById(input.rollbackDeploymentId),
            getDeploymentById(input.targetDeploymentId),
        ])

        const manifest = isRecord(targetDeployment.releaseManifest)
            ? targetDeployment.releaseManifest
            : null
        if (!manifest) {
            throw new RuntimeInvalid({
                reason:
                    `Deployment '${input.targetDeploymentId}' has no sealed release manifest, so this runtime ` +
                    'cannot reconstruct what to roll back to. Deploy the service once with the current runtime.',
            })
        }
        if (
            typeof manifest.serviceId === 'string' &&
            manifest.serviceId !== rollbackDeployment.serviceId
        ) {
            throw new RuntimeInvalid({
                reason: `Release manifest of '${input.targetDeploymentId}' belongs to service '${manifest.serviceId}', not '${rollbackDeployment.serviceId}'`,
            })
        }

        const image = targetDeployment.containerImage?.trim()
        if (!image) {
            throw new RuntimeInvalid({
                reason:
                    `Deployment '${input.targetDeploymentId}' has no container image recorded, so there is nothing ` +
                    'to roll back to. Its image may have been pruned; rollback cannot rebuild it.',
            })
        }

        const plan = isRecord(manifest.plan) ? manifest.plan : null
        const runtimeRunner =
            typeof plan?.runner === 'string' && plan.runner.trim().length > 0
                ? plan.runner
                : 'docker'
        const runtimeRunnerOptions = runtimeRunnerOptionsSchema.safeParse(
            plan?.runtimeRunnerOptions
        )

        const startedAt = new Date()
        const metadata = mergeMetadata(rollbackDeployment.metadata, {
            rollbackExecution: {
                status: 'in_progress',
                targetDeploymentId: input.targetDeploymentId,
                containerImage: image,
                startedAt: startedAt.toISOString(),
            },
            stage: 'rollback',
        })

        // The runtime execution below reads the image and container name from the row.
        await deploymentRepository.persistBuildArtifacts(
            input.rollbackDeploymentId,
            {
                deployStartedAt: startedAt,
                containerImage: image,
                containerName: targetDeployment.containerName,
                status: 'deploying',
                phase: 'copying_files',
                phaseProgress: 65,
                metadata,
            }
        )

        await deploymentRepository.insertLog(input.rollbackDeploymentId, {
            level: 'info',
            message: `Reverting to deployment ${input.targetDeploymentId} (image ${image}) — no build`,
            phase: 'deploying',
            stage: 'rollback',
            step: 'rollback_redeploy',
            correlationId:
                input.observability?.correlationId ??
                input.rollbackDeploymentId,
            metadata: {
                rollbackId: input.context?.rollbackId ?? null,
                fromDeploymentId: input.context?.fromDeploymentId ?? null,
                targetDeploymentId: input.targetDeploymentId,
                image,
                planHash: manifest.planHash ?? null,
                structured: true,
            },
        })

        const runtimeEnvironmentVariables =
            resolveRuntimeEnvironmentVariables(input.context)
        const storageBinding = resolveStorageBinding(input.context)

        await applyContainerLifecycle(
            input.rollbackDeploymentId,
            {
                containerImage: image,
                containerName: targetDeployment.containerName,
                artifactDigest: null,
                artifactSizeBytes: null,
                buildLogsUrl: null,
            },
            {
                runtimeRunner,
                ...(runtimeRunnerOptions.success
                    ? { runtimeRunnerOptions: runtimeRunnerOptions.data }
                    : {}),
                ...(runtimeEnvironmentVariables
                    ? { runtimeEnvironmentVariables }
                    : {}),
                ...(storageBinding ? { storageBinding } : {}),
            },
            input.observability
        )

        return { containerImage: image }
    }

    /**
     * DEPLOY-006: the ONE executor for a deployment attempt, driven by the sealed release manifest
     * persisted on the row (DEPLOY-003).
     *
     * - `build` — the worker already built an artifact (a fresh trigger or a retry). Persist the build
     *   result and run the container lifecycle. Same code path as before; this is the only entry.
     * - `replay` — nothing is built. A rollback replays the target's recorded image and sealed plan;
     *   a self-replay replays the row's own. A missing manifest or a pruned image FAILS LOUDLY: a replay
     *   never falls back to rebuilding, because a rebuild would produce a different artifact than the
     *   one the manifest describes.
     */
    async function deployFromManifest(input: {
        deploymentId: string
        mode: 'build' | 'replay'
        /** Rollback only: the deployment whose artifact is replayed. */
        targetDeploymentId?: string | null | undefined
        /** The worker's build result; only read for `build`. */
        result?: Record<string, unknown> | undefined
        /** The job's context: the recorded env snapshot and storage binding a replay restores. */
        context?: Record<string, unknown> | undefined
        observability?: DeploymentObservabilityContext | null
    }): Promise<{ replayed: boolean; containerImage: string | null }> {
        const deployment = await getDeploymentById(input.deploymentId)

        if (input.mode === 'build') {
            await persistBuildExecutionResult(
                input.deploymentId,
                input.result,
                input.observability ?? null
            )
            return {
                replayed: false,
                containerImage: getResultString(input.result, 'containerImage'),
            }
        }

        // A rollback replays the TARGET's sealed manifest; that is the row that owns the plan and the
        // recorded image, and `executeRollbackDeployment` validates both and refuses loudly when either
        // is gone. Requiring a manifest on the rollback row here would reject a legitimate revert.
        if (input.targetDeploymentId) {
            const replayed = await executeRollbackDeployment({
                rollbackDeploymentId: deployment.id,
                targetDeploymentId: input.targetDeploymentId,
                context: input.context,
                observability: input.observability ?? null,
            })
            return { replayed: true, containerImage: replayed.containerImage }
        }

        const manifest = isRecord(deployment.releaseManifest)
            ? deployment.releaseManifest
            : null
        if (!manifest) {
            throw new RuntimeInvalid({
                reason:
                    `Deployment '${deployment.id}' has no sealed release manifest, so a replay cannot ` +
                    'reconstruct the plan. Deploy the service once with the current runtime.',
            })
        }
        if (
            typeof manifest.deploymentId === 'string' &&
            manifest.deploymentId !== deployment.id
        ) {
            throw new RuntimeInvalid({
                reason: `Release manifest '${manifest.deploymentId}' does not belong to deployment '${deployment.id}'; refusing to replay another attempt's plan`,
            })
        }
        if (
            typeof manifest.serviceId === 'string' &&
            manifest.serviceId !== deployment.serviceId
        ) {
            throw new RuntimeInvalid({
                reason: `Release manifest of '${deployment.id}' belongs to service '${manifest.serviceId}', not '${deployment.serviceId}'`,
            })
        }

        const image = deployment.containerImage?.trim()
        if (!image) {
            throw new RuntimeInvalid({
                reason:
                    `Deployment '${deployment.id}' has no recorded container image, so there is nothing ` +
                    'to replay. Its image may have been pruned; a replay never rebuilds.',
            })
        }

        const plan = isRecord(manifest.plan) ? manifest.plan : null
        const runtimeRunner =
            typeof plan?.runner === 'string' && plan.runner.trim().length > 0
                ? plan.runner
                : 'docker'
        const runtimeRunnerOptions = runtimeRunnerOptionsSchema.safeParse(
            plan?.runtimeRunnerOptions
        )
        const replayContext = input.context
        const runtimeEnvironmentVariables =
            resolveRuntimeEnvironmentVariables(replayContext)
        const storageBinding = resolveStorageBinding(replayContext)

        await deploymentRepository.insertLog(input.deploymentId, {
            level: 'info',
            message: `Replaying the sealed artifact ${image} from manifest ${String(manifest.planHash ?? deployment.id)} — no build`,
            phase: 'deploying',
            stage: 'replay',
            step: 'replay_redeploy',
            correlationId: input.observability?.correlationId ?? deployment.id,
            metadata: {
                image,
                planHash: manifest.planHash ?? null,
                structured: true,
            },
        })

        await applyContainerLifecycle(
            input.deploymentId,
            {
                containerImage: image,
                containerName: deployment.containerName,
                artifactDigest: null,
                artifactSizeBytes: null,
                buildLogsUrl: null,
            },
            {
                runtimeRunner,
                ...(runtimeRunnerOptions.success
                    ? { runtimeRunnerOptions: runtimeRunnerOptions.data }
                    : {}),
                ...(runtimeEnvironmentVariables
                    ? { runtimeEnvironmentVariables }
                    : {}),
                ...(storageBinding ? { storageBinding } : {}),
            },
            input.observability ?? null
        )

        return { replayed: true, containerImage: image }
    }

    async function persistRollbackExecutionResult(
        rollbackDeploymentId: string,
        rollbackId: string | null,
        fromDeploymentId: string | null,
        observability?: DeploymentObservabilityContext | null,
        result?: Record<string, unknown>
    ) {
        const completedAt =
            getResultDate(result, 'rollbackCompletedAt') ?? new Date()
        const rollbackDeployment = await getDeploymentById(rollbackDeploymentId)
        const metadata = mergeMetadata(rollbackDeployment.metadata, {
            rollbackExecution: {
                status: 'completed',
                rollbackId,
                completedAt: completedAt.toISOString(),
            },
            stage: 'active',
        })

        const persisted = await deploymentRepository.persistBuildArtifacts(
            rollbackDeploymentId,
            {
                deployCompletedAt: completedAt,
                status: 'success',
                phase: 'active',
                phaseProgress: 100,
                metadata,
            }
        )
        // The executor already persisted `success`; the terminal guard refuses a second status write, so only
        // the completed-rollback metadata is left to record.
        if (persisted === null) {
            await deploymentRepository.updateMetadata(
                rollbackDeploymentId,
                metadata
            )
        }

        if (rollbackId) {
            await deploymentRepository.updateRollbackStatus(
                rollbackId,
                'completed',
                {
                    completedAt,
                    metadata: {
                        ...(rollbackDeployment.metadata ?? {}),
                        completedByQueue: true,
                    },
                }
            )
        }

        await deploymentRepository.insertLog(rollbackDeploymentId, {
            level: 'info',
            message: 'Rollback execution completed',
            phase: 'active',
            stage: 'rollback',
            step: 'rollback_complete',
            correlationId: observability?.correlationId ?? rollbackDeploymentId,
            traceId: observability?.traceId,
            spanId: observability?.spanId,
            metadata: {
                rollbackId,
                fromDeploymentId,
                completedAt: completedAt.toISOString(),
                structured: true,
            },
        })

        if (fromDeploymentId) {
            deploymentEventService.emit(
                'rollbackCompleted',
                { serviceId: rollbackDeployment.serviceId },
                {
                    serviceId: rollbackDeployment.serviceId,
                    fromDeploymentId,
                    toDeploymentId: rollbackDeploymentId,
                    success: true,
                    timestamp: completedAt.toISOString(),
                }
            )
        }
    }

    async function persistRollbackExecutionFailure(
        rollbackDeploymentId: string,
        rollbackId: string | null,
        fromDeploymentId: string | null,
        errorMessage: string
    ) {
        const failedAt = new Date()
        const rollbackDeployment = await getDeploymentById(rollbackDeploymentId)
        const metadata = mergeMetadata(rollbackDeployment.metadata, {
            rollbackExecution: {
                status: 'failed',
                rollbackId,
                failedAt: failedAt.toISOString(),
                error: errorMessage,
            },
            stage: 'failed',
        })

        await deploymentRepository.updateStatus(
            rollbackDeploymentId,
            'failed',
            metadata
        )
        await deploymentRepository.updatePhase(
            rollbackDeploymentId,
            'failed',
            100
        )

        if (rollbackId) {
            await deploymentRepository.updateRollbackStatus(
                rollbackId,
                'failed',
                {
                    failedAt,
                    errorMessage,
                }
            )
        }

        await deploymentRepository.insertLog(rollbackDeploymentId, {
            level: 'error',
            message: 'Rollback execution failed',
            phase: 'failed',
            stage: 'rollback',
            step: 'rollback_fail',
            metadata: {
                rollbackId,
                fromDeploymentId,
                errorMessage,
                failedAt: failedAt.toISOString(),
                structured: true,
            },
        })

        if (fromDeploymentId) {
            deploymentEventService.emit(
                'rollbackCompleted',
                { serviceId: rollbackDeployment.serviceId },
                {
                    serviceId: rollbackDeployment.serviceId,
                    fromDeploymentId,
                    toDeploymentId: rollbackDeploymentId,
                    success: false,
                    timestamp: failedAt.toISOString(),
                }
            )
        }
    }

    /**
     * W-Queue (Q4): persist a DEPLOY/RETRY queue-job failure onto the
     * deployment row. Previously only ROLLBACK failures were persisted
     * (`persistRollbackExecutionFailure`), leaving deploys stuck at
     * `status = "building"` after exhaust/dead-letter. Mirrors the rollback
     * path: status → failed, phase → failed (progress 100), error log, and
     * execution metadata stamped.
     */
    async function persistDeploymentExecutionFailure(
        deploymentId: string,
        errorMessage: string
    ) {
        const failedAt = new Date()
        const deployment = await getDeploymentById(deploymentId)
        const metadata = mergeMetadata(deployment.metadata, {
            buildExecution: {
                status: 'failed',
                failedAt: failedAt.toISOString(),
                error: errorMessage,
            },
            stage: 'failed',
        })

        await deploymentRepository.updateStatus(
            deploymentId,
            'failed',
            metadata
        )
        await deploymentRepository.updatePhase(deploymentId, 'failed', 100)

        await deploymentRepository.insertLog(deploymentId, {
            level: 'error',
            message: 'Deployment execution failed (queue exhausted)',
            phase: 'failed',
            stage: 'build',
            step: 'execution_fail',
            metadata: {
                errorMessage,
                failedAt: failedAt.toISOString(),
                structured: true,
            },
        })
    }

    async function applyContainerLifecycle(
        deploymentId: string,
        artifact: BuildArtifactResult,
        result: Record<string, unknown> | undefined,
        observability?: DeploymentObservabilityContext | null
    ) {
        const deployment = await getDeploymentById(deploymentId)
        // A cancelled/pruned attempt must not start a container at all: the success write at the end of
        // this function is refused for a terminal row, so starting one would leave a routed container
        // that no deployment claims and that the orphan sweep cannot see (its row still exists).
        if (
            (TERMINAL_DEPLOYMENT_STATUSES as readonly string[]).includes(
                deployment.status
            )
        ) {
            throw new RuntimeInvalid({
                reason: `Deployment '${deploymentId}' is already '${deployment.status}'; refusing to start its container`,
            })
        }
        const deployStartedAt = deployment.deployStartedAt
            ? new Date(deployment.deployStartedAt)
            : new Date()

        try {
            await deploymentRepository.insertLog(deploymentId, {
                level: 'info',
                message: 'Container lifecycle cleanup started',
                phase: 'deploying',
                step: 'cleanup',
                stage: 'container_lifecycle',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    runner: resolveRuntimeRunnerKind(result),
                },
            })

            const storageBinding = resolveStorageBinding(result)
            const runtimeRunnerOptions = resolveRuntimeRunnerOptions(result)
            const customRunCommand = getResultString(result, 'customRunCommand')
            const runtimeEnvironmentVariables =
                resolveRuntimeEnvironmentVariables(result)
            const convergenceResolution =
                resolveRuntimeConvergenceConfig(runtimeRunnerOptions)
            const deployRetryPolicy = resolveDeployPhaseRetryPolicy(result)
            const projectId = await deploymentRepository.getServiceProjectId(
                deployment.serviceId
            )

            await deploymentRepository.insertLog(deploymentId, {
                level: 'info',
                message: 'Runtime convergence policy resolved',
                phase: 'deploying',
                step: 'convergence_policy',
                stage: 'routing',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    ...convergenceResolution.config,
                    source: convergenceResolution.source,
                    structured: true,
                },
            })

            if (storageBinding) {
                await deploymentRepository.insertLog(deploymentId, {
                    level: 'info',
                    message:
                        'Storage binding materialized for runtime execution',
                    phase: 'deploying',
                    step: 'storage_materialization',
                    stage: 'container_lifecycle',
                    correlationId: observability?.correlationId ?? deploymentId,
                    traceId: observability?.traceId,
                    spanId: observability?.spanId,
                    metadata: {
                        storageType: storageBinding.storageType,
                        mountPath: storageBinding.mountPath,
                        autoRedeployOnUpdate:
                            storageBinding.autoRedeployOnUpdate,
                        updateStrategy: storageBinding.updateStrategy,
                        structured: true,
                    },
                })
            }

            const runtimeRunnerKind = resolveRuntimeRunnerKind(result)
            await deploymentRepository.insertLog(deploymentId, {
                level: 'info',
                message: 'Runtime runner execution started',
                phase: 'deploying',
                step: 'runtime_execute',
                stage: 'runner',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    runner: runtimeRunnerKind,
                    structured: true,
                },
            })

            const runtimeExecutionInput = {
                deployment: {
                    deploymentId,
                    serviceId: deployment.serviceId,
                    projectId,
                    environment: deployment.environment,
                    deploymentContainerName:
                        runtimeRunnerOptions?.containerName ??
                        deployment.containerName,
                    deploymentContainerImage: deployment.containerImage,
                    healthCheckUrl:
                        runtimeRunnerOptions?.healthCheckUrl ??
                        deployment.healthCheckUrl,
                    networkMode:
                        runtimeRunnerOptions?.networkMode ??
                        getResultString(result, 'networkMode') ??
                        undefined,
                    cpuShares:
                        runtimeRunnerOptions?.cpuShares ??
                        getResultNumber(result, 'cpuShares') ??
                        undefined,
                    memoryLimitBytes:
                        runtimeRunnerOptions?.memoryLimitBytes ??
                        getResultNumber(result, 'memoryLimitBytes') ??
                        undefined,
                },
                artifact,
                healthGateConfig: resolveHealthGateConfig(
                    result,
                    runtimeRunnerOptions
                ),
                convergenceConfig: convergenceResolution.config,
                runtimeRunnerOptions: runtimeRunnerOptions ?? undefined,
                executorOptions: resolveExecutorOptions(
                    runtimeRunnerOptions,
                    customRunCommand,
                    runtimeEnvironmentVariables
                ),
                storageBinding,
                observability,
            }

            // A1: derive the service's reachable URLs from its domain mappings
            // and upsert the Traefik routes BEFORE runtime execution, so the
            // runner finds a real config instead of bootstrapping `localhost`.
            // Pure data-driven (domain mappings) — never env vars.
            let routeSync: RouteSyncResult | null = null
            try {
                routeSync = await host.run(
                    domainRoutingService.syncServiceRoutes(
                        deployment.serviceId,
                        {
                            healthCheckPath: '/health',
                        }
                    )
                )
            } catch (error) {
                // Non-fatal: deployment continues; the runner will fall back to
                // its default (localhost) routing when no mappings resolve.
                await deploymentRepository.insertLog(deploymentId, {
                    level: 'warn',
                    message: `Domain route sync skipped for service ${deployment.serviceId}: ${error instanceof Error ? error.message : String(error)}`,
                    phase: 'deploying',
                    step: 'domain_route_sync',
                    stage: 'routing',
                    correlationId: observability?.correlationId ?? deploymentId,
                    traceId: observability?.traceId,
                    spanId: observability?.spanId,
                    metadata: { structured: true },
                })
            }

            // A5: provision TLS certificate for the primary mapped domain
            // (idempotent, data-driven from the mapping's ssl fields).
            let tlsProvision: {
                provisioned: boolean
                host: string | null
                reason?: string
            }
            try {
                tlsProvision = await host.run(
                    domainRoutingService.provisionTlsCertificate(
                        deployment.serviceId
                    )
                )
                if (
                    tlsProvision.provisioned &&
                    tlsProvision.reason !== 'already_provisioned'
                ) {
                    await deploymentRepository.insertLog(deploymentId, {
                        level: 'info',
                        message:
                            'TLS certificate provisioned for primary domain',
                        phase: 'deploying',
                        step: 'tls_provision',
                        stage: 'routing',
                        correlationId:
                            observability?.correlationId ?? deploymentId,
                        traceId: observability?.traceId,
                        spanId: observability?.spanId,
                        metadata: { host: tlsProvision.host, structured: true },
                    })
                }
            } catch (error) {
                await deploymentRepository.insertLog(deploymentId, {
                    level: 'warn',
                    message: `TLS provisioning skipped for service ${deployment.serviceId}: ${error instanceof Error ? error.message : String(error)}`,
                    phase: 'deploying',
                    step: 'tls_provision',
                    stage: 'routing',
                    correlationId: observability?.correlationId ?? deploymentId,
                    traceId: observability?.traceId,
                    spanId: observability?.spanId,
                    metadata: { structured: true },
                })
            }

            const runtimeResult = await executeRuntimeWithDeployRetryPolicy(
                deploymentId,
                runtimeRunnerKind,
                runtimeExecutionInput,
                deployRetryPolicy,
                observability
            )

            const deployCompletedAt = new Date()
            const deployDuration = Math.max(
                0,
                deployCompletedAt.getTime() - deployStartedAt.getTime()
            )
            // A2: primary URL comes from the domain mappings (the single source
            // of truth for how this service is reachable).
            const domainUrl = routeSync?.success
                ? (routeSync.primaryUrl ?? null)
                : null

            // A3: snapshot ALL reachable URLs for this deployment (previous
            // deployments keep their own snapshot — "current vs previous" URLs).
            const reachableUrls = routeSync?.success
                ? routeSync.urls.map((u) => u.fullUrl)
                : domainUrl
                  ? [domainUrl]
                  : []

            const metadata = mergeMetadata(deployment.metadata, {
                reachableUrls,
                ...(domainUrl ? { deployedDomainUrl: domainUrl } : {}),
                containerLifecycle: {
                    status: 'started',
                    containerId: runtimeResult.containerId,
                    containerName: runtimeResult.containerName,
                    containerImage: runtimeResult.containerImage,
                    startedAt: new Date().toISOString(),
                },
                // SW-024: swarm service identity as the inventory root — maps
                // deploymentId ↔ serviceId ↔ serviceName ↔ tasks so the
                // reconciliation and ops surfaces resolve `docker service ps`
                // rows back to the deployment without a separate table.
                ...(runtimeResult.serviceId ||
                (runtimeResult.taskIds?.length ?? 0) > 0
                    ? {
                          swarmIdentity: {
                              serviceId: runtimeResult.serviceId ?? null,
                              serviceName:
                                  runtimeResult.serviceName ??
                                  runtimeResult.containerName,
                              taskIds: runtimeResult.taskIds ?? [],
                              inventorySource: 'deployment_execution',
                          },
                      }
                    : {}),
                ...(runtimeResult.managedRuntime?.managedBy ===
                'deployment_service'
                    ? {
                          managedRuntimeResources: {
                              ownership: {
                                  managedBy:
                                      runtimeResult.managedRuntime.managedBy,
                                  managedReason:
                                      runtimeResult.managedRuntime
                                          .managedReason,
                                  deploymentId:
                                      runtimeResult.managedRuntime.deploymentId,
                                  serviceId:
                                      runtimeResult.managedRuntime.serviceId,
                                  projectId:
                                      runtimeResult.managedRuntime.projectId,
                              },
                              container: {
                                  id: runtimeResult.containerId,
                                  name: runtimeResult.containerName,
                                  labels: runtimeResult.managedRuntime.labels,
                              },
                              image: {
                                  reference:
                                      runtimeResult.managedRuntime.imageRef,
                              },
                              network: {
                                  mode: runtimeResult.managedRuntime
                                      .networkMode,
                              },
                              persistedAt: new Date().toISOString(),
                          },
                      }
                    : {}),
                routeVerification: runtimeResult.routeVerification,
                healthGate: runtimeResult.healthGate,
                convergencePolicy: {
                    ...convergenceResolution.config,
                    source: convergenceResolution.source,
                },
                deployDuration,
                ...(storageBinding
                    ? {
                          storageBinding: {
                              storageType: storageBinding.storageType,
                              mountPath: storageBinding.mountPath,
                              updateStrategy: storageBinding.updateStrategy,
                              autoRedeployOnUpdate:
                                  storageBinding.autoRedeployOnUpdate,
                          },
                      }
                    : {}),
                stage: 'active',
            })

            const persisted = await deploymentRepository.persistBuildArtifacts(
                deploymentId,
                {
                    deployStartedAt,
                    deployCompletedAt,
                    containerName: runtimeResult.containerName,
                    containerImage: runtimeResult.containerImage,
                    domainUrl,
                    healthCheckUrl: runtimeResult.healthGate.healthCheckUrl,
                    status: 'success',
                    phase: 'active',
                    phaseProgress: 100,
                    metadata,
                }
            )
            // The repository refuses a status write to a terminal row. A null here means this attempt was
            // cancelled (or pruned) while it was deploying: logging "completed" and returning as if the
            // deploy had landed is exactly the false success this gate exists to stop.
            if (persisted === null) {
                throw new RuntimeInvalid({
                    reason: `Deployment '${deploymentId}' became terminal while it was deploying; the container it started cannot be recorded as a successful deployment`,
                })
            }

            await deploymentRepository.insertLog(deploymentId, {
                level: 'info',
                message: 'Container lifecycle create/start completed',
                phase: 'deploying',
                step: 'start',
                stage: 'container_lifecycle',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    containerId: runtimeResult.containerId,
                    containerName: runtimeResult.containerName,
                    containerImage: runtimeResult.containerImage,
                    deployStartedAt: deployStartedAt.toISOString(),
                    deployCompletedAt: deployCompletedAt.toISOString(),
                    durationMs: deployDuration,
                    convergencePolicy: {
                        ...convergenceResolution.config,
                        source: convergenceResolution.source,
                    },
                    structured: true,
                },
            })

            await deploymentRepository.insertLog(deploymentId, {
                level: 'info',
                message: 'Runtime runner execution completed',
                phase: 'deploying',
                step: 'runtime_completed',
                stage: 'runner',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    runner: runtimeRunnerKind,
                    containerId: runtimeResult.containerId,
                    structured: true,
                },
            })

            await deploymentRepository.insertLog(deploymentId, {
                level: 'info',
                message: 'Traefik route apply and verification completed',
                phase: 'deploying',
                step: 'route_verification',
                stage: 'routing',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: runtimeResult.routeVerification,
            })
            await deploymentRepository.insertLog(deploymentId, {
                level: 'info',
                message: 'Readiness health gate passed',
                phase: 'health_check',
                step: 'readiness_gate',
                stage: 'health',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: runtimeResult.healthGate,
            })
            // A4: non-blocking external probe of the deployed domain(s) — the
            // internal health gate proves the container is up; this proves the
            // public URL is actually reachable from the internet. Best-effort.
            if (domainUrl) {
                void probeDeployedDomain(
                    deploymentId,
                    domainUrl,
                    observability?.correlationId ?? deploymentId
                )
            }
            await deploymentRepository.insertLog(deploymentId, {
                level: 'info',
                message: 'Deployment timeline persisted',
                phase: 'active',
                step: 'timeline',
                stage: 'timeline',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    deployStartedAt: deployStartedAt.toISOString(),
                    deployCompletedAt: deployCompletedAt.toISOString(),
                    deployDuration,
                    convergencePolicy: {
                        ...convergenceResolution.config,
                        source: convergenceResolution.source,
                    },
                    structured: true,
                },
            })
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error)
            const metadata = mergeMetadata(deployment.metadata, {
                containerLifecycle: {
                    status: 'failed',
                    error: message,
                    failedAt: new Date().toISOString(),
                },
            })

            await deploymentRepository.updateStatus(
                deploymentId,
                'failed',
                metadata
            )
            await deploymentRepository.insertLog(deploymentId, {
                level: 'error',
                message: 'Container lifecycle failed',
                phase: 'failed',
                step: 'container_lifecycle',
                stage: 'container_lifecycle',
                metadata: {
                    error: message,
                },
            })

            throw new RuntimeInvalid({
                reason: `Container lifecycle failed: ${message}`,
            })
        }
    }

    async function executeRuntimeWithDeployRetryPolicy(
        deploymentId: string,
        runtimeRunnerKind: string,
        runtimeExecutionInput: Parameters<
            RuntimeRunnerRegistryShape['execute']
        >[1],
        policy: DeployPhaseRetryPolicy,
        observability?: DeploymentObservabilityContext | null
    ) {
        let lastError: unknown

        for (let attempt = 1; attempt <= policy.maxRetries; attempt += 1) {
            try {
                return await host.run(
                    runtimeRunnerRegistry.execute(
                        runtimeRunnerKind,
                        runtimeExecutionInput
                    )
                )
            } catch (error) {
                lastError = error

                if (attempt >= policy.maxRetries) {
                    break
                }

                const errorMessage =
                    error instanceof Error ? error.message : String(error)
                await deploymentRepository.insertLog(deploymentId, {
                    level: 'warn',
                    message:
                        'Deploy phase runtime execution attempt failed; retry scheduled',
                    phase: 'deploying',
                    step: 'deploy_retry',
                    stage: 'container_lifecycle',
                    correlationId: observability?.correlationId ?? deploymentId,
                    traceId: observability?.traceId,
                    spanId: observability?.spanId,
                    metadata: {
                        attempt,
                        maxRetries: policy.maxRetries,
                        retryIntervalMs: policy.retryIntervalMs,
                        error: errorMessage,
                        structured: true,
                    },
                })

                await sleep(policy.retryIntervalMs)
            }
        }

        throw lastError instanceof Error
            ? lastError
            : new Error('Deploy phase failed after retry policy exhausted')
    }

    function resolveHealthGateConfig(
        result: Record<string, unknown> | undefined,
        runtimeRunnerOptions?: RuntimeRunnerExecutionOptions | null
    ): HealthGateConfig {
        const maxRetries =
            runtimeRunnerOptions?.healthCheckMaxRetries ??
            getResultNumber(result, 'healthCheckMaxRetries')
        const retryIntervalMs =
            runtimeRunnerOptions?.healthCheckRetryIntervalMs ??
            getResultNumber(result, 'healthCheckRetryIntervalMs')

        return {
            maxRetries:
                typeof maxRetries === 'number' &&
                Number.isInteger(maxRetries) &&
                maxRetries > 0
                    ? maxRetries
                    : 10,
            retryIntervalMs:
                typeof retryIntervalMs === 'number' &&
                Number.isInteger(retryIntervalMs) &&
                retryIntervalMs > 0
                    ? retryIntervalMs
                    : 2_000,
        }
    }

    function resolveDeployPhaseRetryPolicy(
        result: Record<string, unknown> | undefined
    ): DeployPhaseRetryPolicy {
        const maxRetries = getResultNumber(
            result,
            'deployHealthCheckMaxRetries'
        )
        const retryIntervalMs = getResultNumber(
            result,
            'deployHealthCheckRetryIntervalMs'
        )

        return {
            maxRetries:
                typeof maxRetries === 'number' &&
                Number.isInteger(maxRetries) &&
                maxRetries > 0
                    ? maxRetries
                    : 1,
            retryIntervalMs:
                typeof retryIntervalMs === 'number' &&
                Number.isInteger(retryIntervalMs) &&
                retryIntervalMs > 0
                    ? retryIntervalMs
                    : 250,
        }
    }

    function resolveRuntimeRunnerKind(
        result: Record<string, unknown> | undefined
    ): string {
        const runtimeRunner = getResultString(result, 'runtimeRunner')
        const buildRunner = getResultString(result, 'buildRunner')
        return runtimeRunner ?? buildRunner ?? 'docker'
    }

    function resolveStorageBinding(
        result: Record<string, unknown> | undefined
    ): DeploymentStorageBinding | null {
        const parsedStorageBinding = deploymentStorageBindingSchema.safeParse(
            result?.storageBinding
        )
        return parsedStorageBinding.success ? parsedStorageBinding.data : null
    }

    function resolveRuntimeRunnerOptions(
        result: Record<string, unknown> | undefined
    ): RuntimeRunnerExecutionOptions | null {
        const parsedRuntimeRunnerOptions = runtimeRunnerOptionsSchema.safeParse(
            result?.runtimeRunnerOptions
        )
        return parsedRuntimeRunnerOptions.success
            ? parsedRuntimeRunnerOptions.data
            : null
    }

    function resolveRuntimeConvergenceConfig(
        runtimeRunnerOptions?: RuntimeRunnerExecutionOptions | null
    ): RuntimeConvergenceConfigResolution {
        const optionTraefik = runtimeRunnerOptions?.traefikSyncMaxAttempts
        const optionDelay = runtimeRunnerOptions?.convergenceRetryBaseDelayMs

        const traefikSyncMaxAttempts =
            normalizePositiveInteger(optionTraefik) ?? 3
        const retryBaseDelayMs = normalizePositiveInteger(optionDelay) ?? 250

        return {
            config: {
                traefikSyncMaxAttempts,
                retryBaseDelayMs,
            },
            source: {
                traefikSyncMaxAttempts: resolveConvergenceSource(optionTraefik),
                retryBaseDelayMs: resolveConvergenceSource(optionDelay),
            },
        }
    }

    function resolveExecutorOptions(
        runtimeRunnerOptions: RuntimeRunnerExecutionOptions | null,
        customRunCommand: string | null,
        runtimeEnvironmentVariables: Record<string, string> | null
    ) {
        const startupCommand =
            customRunCommand ?? runtimeRunnerOptions?.startupCommand
        const hasEnvironmentVariables =
            runtimeEnvironmentVariables !== null &&
            Object.keys(runtimeEnvironmentVariables).length > 0

        if (!startupCommand && !hasEnvironmentVariables) {
            return undefined
        }

        return {
            ...(startupCommand ? { startupCommand } : {}),
            ...(hasEnvironmentVariables
                ? {
                      environmentVariables: runtimeEnvironmentVariables,
                  }
                : {}),
        }
    }

    function resolveRuntimeEnvironmentVariables(
        result: Record<string, unknown> | undefined
    ): Record<string, string> | null {
        const raw = result?.runtimeEnvironmentVariables
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            return null
        }

        const sanitized = Object.entries(isRecord(raw) ? raw : {}).reduce<
            Record<string, string>
        >((accumulator, [key, value]) => {
            const normalizedKey = key.trim()
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(normalizedKey)) {
                return accumulator
            }

            if (typeof value !== 'string' || value.includes('\0')) {
                return accumulator
            }

            accumulator[normalizedKey] = value
            return accumulator
        }, {})

        return Object.keys(sanitized).length > 0 ? sanitized : null
    }

    function resolveConvergenceSource(
        runtimeOption: number | undefined
    ): RuntimeConvergenceSource {
        if (normalizePositiveInteger(runtimeOption) !== null) {
            return 'runtimeRunnerOptions'
        }
        return 'default'
    }

    function normalizePositiveInteger(
        value: number | null | undefined
    ): number | null {
        if (
            typeof value !== 'number' ||
            !Number.isInteger(value) ||
            value <= 0
        ) {
            return null
        }
        return value
    }

    function extractArtifactResult(
        result: Record<string, unknown> | undefined
    ): BuildArtifactResult {
        const containerImage = getResultString(result, 'containerImage')
        const containerName = getResultString(result, 'containerName')
        const artifactDigest = getResultString(result, 'artifactDigest')
        const buildLogsUrl = getResultString(result, 'buildLogsUrl')
        const artifactSizeBytes = getResultNumber(result, 'artifactSizeBytes')

        return {
            containerImage,
            containerName,
            artifactDigest,
            artifactSizeBytes,
            buildLogsUrl,
        }
    }

    function getResultString(
        result: Record<string, unknown> | undefined,
        key: string
    ): string | null {
        const value = result?.[key]
        return typeof value === 'string' && value.trim().length > 0
            ? value
            : null
    }

    function getResultNumber(
        result: Record<string, unknown> | undefined,
        key: string
    ): number | null {
        const value = result?.[key]
        return typeof value === 'number' && Number.isFinite(value)
            ? value
            : null
    }

    function getResultDate(
        result: Record<string, unknown> | undefined,
        key: string
    ): Date | undefined {
        const raw = getResultString(result, key)
        if (!raw) {
            return undefined
        }

        const parsed = new Date(raw)
        return Number.isNaN(parsed.getTime()) ? undefined : parsed
    }

    function sleep(delayMs: number): Promise<void> {
        return new Promise((resolve) => {
            setTimeout(resolve, delayMs)
        })
    }

    /**
     * A4: best-effort external probe of a deployed domain. Records the result
     * into the deployment metadata (`externalReachability`) and a log line.
     * Never blocks the deployment.
     */
    async function probeDeployedDomain(
        deploymentId: string,
        url: string,
        correlationId: string
    ): Promise<void> {
        try {
            const probeUrl = `${url.replace(/\/$/, '')}/health`
            const start = Date.now()
            // The domain is user-supplied: public targets only, no redirects, result stored in the logs.
            const resp = await host.runUnwrapped(
                egress.external({ url: probeUrl }, { timeoutMs: 10_000 })
            )
            const reachable = resp.status >= 200 && resp.status < 300
            const latencyMs = Date.now() - start
            const result = {
                url,
                statusCode: resp.status,
                reachable,
                latencyMs,
                probedAt: new Date().toISOString(),
            }

            // Merge (the repository overwrites metadata — preserve existing).
            const current = await getDeploymentById(deploymentId)
            await deploymentRepository.persistBuildArtifacts(deploymentId, {
                metadata: mergeMetadata(current.metadata, {
                    externalReachability: result,
                }),
            })
            await deploymentRepository.insertLog(deploymentId, {
                level: reachable ? 'info' : 'warn',
                message: reachable
                    ? 'Deployed domain is externally reachable'
                    : `Deployed domain returned HTTP ${String(resp.status)}`,
                phase: 'active',
                step: 'external_probe',
                stage: 'health',
                correlationId,
                metadata: {
                    url,
                    statusCode: resp.status,
                    latencyMs,
                    structured: true,
                },
            })
        } catch (error) {
            await deploymentRepository.insertLog(deploymentId, {
                level: 'warn',
                message: `External domain probe failed for ${url}: ${error instanceof Error ? error.message : String(error)}`,
                phase: 'active',
                step: 'external_probe',
                stage: 'health',
                correlationId,
                metadata: { url, structured: true },
            })
        }
    }

    function mergeMetadata(
        current: Record<string, unknown> | null,
        patch: Record<string, unknown>
    ): Record<string, unknown> {
        return {
            ...(current ?? {}),
            ...patch,
        }
    }

    async function getDeploymentById(deploymentId: string) {
        const deployment = await deploymentRepository.findById(deploymentId)
        if (!deployment) {
            throw new RuntimeNotFound({
                reason: `Deployment with id '${deploymentId}' not found`,
            })
        }
        return deployment
    }

    return lift({
        markBuildExecutionStarted,
        persistBuildExecutionResult,
        deployFromManifest,
        markRollbackExecutionStarted,
        executeRollbackDeployment,
        persistRollbackExecutionResult,
        persistRollbackExecutionFailure,
        persistDeploymentExecutionFailure,
        probeDeployedDomain,
    })
}

/**
 * The persistence and runtime steps of one deployment's execution (build started/finished, rollback started/finished/failed,
 * container lifecycle). Stateless over its ports, so a module provides the built shape under this tag.
 */
export type DeploymentExecutionWorkflowShape = ReturnType<
    typeof makeDeploymentExecutionWorkflow
>

export class DeploymentExecutionWorkflow extends Context.Service<
    DeploymentExecutionWorkflow,
    DeploymentExecutionWorkflowShape
>()('runtime/DeploymentExecutionWorkflow') {}
