import { join } from 'node:path'

import { Context, Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import type {
    DeploymentObservabilityContext,
    DeploymentPhase,
    DeploymentStatus,
    SecurityScanMetadata,
    SecurityScanPolicy,
    SecurityScanStatus,
} from '@deployer/contracts-entities'
import { runtimeRunnerOptionsSchema } from '@deployer/contracts-entities'
import { imageDigestFromReference } from '@deployer/docker'
import type { EffectHostShape } from '@deployer/nest-effect'
import type {
    DomainRoutingService,
    RouteSyncResult,
} from '@deployer/shared/core/modules/domain/services/domain-routing/domain-routing.service'
import type { EgressServiceShape } from '@deployer/shared/core/modules/egress/egress.service'
import type { OperatorWebhookNotifierShape } from '@deployer/shared/core/modules/notifications/operator-webhook/operator-webhook.notifier'

import { DatabasePreDeploySnapshotService } from '@/modules/database/services/database-pre-deploy-snapshot.service'
import type { PreDeployDatabaseSnapshot } from '@/modules/database/services/database-pre-deploy-snapshot.service'
import {
    DEFAULT_WORKLOAD_GID,
    DEFAULT_WORKLOAD_UID,
} from '@/modules/runners/base/workload-hardening'
import { NODE_AGENT_RUNTIME_SOCKET } from '@/modules/runners/node-agent-runtime.consts'
import type { RuntimeRunnerRegistryShape } from '@/modules/runners/runtime-runner-registry.service'
import type {
    BuildArtifactResult,
    HealthGateConfig,
    HealthGateMode,
    RuntimeConvergenceConfig,
    RuntimeRunnerExecutionOptions,
    RuntimeWorkloadNetworkSettings,
    ServiceHealthCheckConfig,
} from '@/modules/runners/runtime-runner.interface'

import { attempt } from '@deployer/shared/core/utils/effects'
import {
    RuntimeInvalid,
    RuntimeNotFound,
    RuntimeQuotaExceeded,
} from '../../../../core/runtime.errors'
import { projectQuotaFromSettings } from '../../../metering/quota.policy'
import {
    evaluateStorageQuota,
    serviceStorageLimitBytes,
} from '../../../runners/storage/storage-quota.policy'
import { redactSecrets } from '../../builders/build-output/build-output.log'
import {
    TERMINAL_DEPLOYMENT_STATUSES,
    deploymentClaimedBy,
} from '../../repositories/deployment.repository'
import {
    deploymentStorageBindingSchema,
    type DeploymentStorageBinding,
} from '../../storage/base/storage-provider.interface'

import { DeploymentCommand } from '../deployment-command/deployment-command.service'
import {
    applyDeploymentRuntimeDoor,
    resolveDeploymentRuntimeDoorTarget,
    summarizeDeploymentRuntimeDoorOutcome,
    type DeploymentRuntimeDoorApplyOutcome,
} from '../runtime-door-provisioning/deployment-runtime-door.lifecycle'
import {
    evaluateSecurityScan,
    resolveSecurityScanPolicy,
    skippedSecurityScan,
} from '../deployment-security-scan/deployment-security-scan.policy'
import {
    createDeploymentCredentialPlacementResolver,
    type DeploymentManifestPlacementRepository,
} from '../workload-token/deployment-credential-placement.resolver'
import {
    createDeploymentWorkloadCredentialLifecycleService,
    type IssueLifecycleWorkloadCredentialInput,
    type WorkloadCredentialLifecycleServiceShape,
} from '../workload-token/workload-credential-lifecycle.service'
import {
    planWorkloadTokenFileDelivery,
    WorkloadTokenFileService,
    workloadTokenHostDirectory,
} from '../workload-token/workload-token-file.service'
import {
    WorkloadCredentialTargetError,
    WorkloadTokenFileError,
} from '../workload-token/workload-credential-lifecycle.errors'
import { WorkloadCredentialSyncError } from '../workload-token/workload-token.errors'
import type { WorkloadTokenServiceShape } from '../workload-token/workload-token.service'

import type {
    DeploymentImageScanPortShape,
    DeploymentImageScanResult,
    DeploymentRepositoryPort,
} from '../../ports/deployment.ports'
import type { DeploymentEventService } from '../../events/deployment-event.service'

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

/** Workflow options for workload credential delivery (tests inject a temp host dir and current uid/gid). */
export type DeploymentExecutionWorkflowOptions = {
    readonly tokenFileBaseDir?: () => string
    readonly tokenFileUid?: number | null
    readonly tokenFileGid?: number | null
    readonly resolveCredentialPlacement?: (
        deploymentId: string
    ) => Promise<readonly string[] | null | undefined>
}

type WorkloadCredentialIssuer = {
    issueForDeployment(input: IssueLifecycleWorkloadCredentialInput): Promise<{
        readonly token: string
        readonly credential: { readonly generation: number }
    }>
}

function defaultWorkloadTokenBaseDir(): string {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime token host mount, not a build input
    const configured = process.env.DEPLOYER_RUNTIME_TOKEN_DIR?.trim()
    if (configured !== undefined && configured.length > 0) return configured
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- workspace mount fallback, not a build input
    const workspace = process.env.WORKSPACE_DIR?.trim()
    return workspace !== undefined && workspace.length > 0
        ? join(workspace, 'runtime-tokens')
        : '/var/lib/deployer/runtime-tokens'
}

function parseTokenFileOwner(
    value: number | null | undefined,
    envName: string,
    fallback: number
): number {
    if (value !== undefined) {
        if (value === null) return fallback
        if (!Number.isInteger(value) || value < 0) {
            throw new WorkloadTokenFileError({
                operation: 'configure',
                reason: `${envName} must be a non-negative integer`,
            })
        }
        return value
    }
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime token ownership, not a build input
    const raw = process.env[envName]?.trim()
    if (raw === undefined || raw.length === 0) return fallback
    if (!/^\d+$/.test(raw)) {
        throw new WorkloadTokenFileError({
            operation: 'configure',
            reason: `${envName}=${raw} must be a non-negative integer`,
        })
    }
    return Number(raw)
}

/** DEPLOY-054: the release phase resolved for one attempt; `null` commands are not configured. */
type ResolvedDeploymentLifecycleCommands = {
    preDeployCommand: string | null
    postDeployCommand: string | null
    timeoutSeconds: number
    /** Take a managed-database snapshot before the pre-deploy command runs. */
    preDeploySnapshot: boolean
    /** Refuse the attempt when no pre-deploy command (migration) is configured. */
    requirePreDeployMigration: boolean
}

/**
 * Default wall-clock budget per release-phase command: long enough for a real migration on a
 * busy database, short enough that a hung one fails the deploy instead of holding the queue.
 */
const DEFAULT_LIFECYCLE_COMMAND_TIMEOUT_SECONDS = 600

/** DEPLOY-071: one automatic restore per failed attempt; a second try would repeat the same decision. */
const AUTO_ROLLBACK_MAX_ATTEMPTS = 1

/**
 * DEPLOY-069: the DB defaults for a service's health check (`services.health_check_*`).
 * Used when an attempt was sealed before the field existed, so a deploy never falls
 * back to "no probe at all".
 */
const DEFAULT_HEALTH_CHECK_PATH = '/health'
const DEFAULT_HEALTH_CHECK_INTERVAL_SECONDS = 30
const DEFAULT_HEALTH_CHECK_TIMEOUT_SECONDS = 10
const DEFAULT_HEALTH_CHECK_RETRIES = 3
/** PROJ-047: probe host/scheme/method/start period when the service set none. */
const DEFAULT_HEALTH_CHECK_HOST = '127.0.0.1'
const DEFAULT_HEALTH_CHECK_START_PERIOD_SECONDS = 0

/**
 * How the container lifecycle records what it starts. `deploy` is a normal attempt: the row becomes
 * `success` and owns the new container. `restore` puts the previous healthy deployment's workload back
 * after a failed attempt — the container belongs to that row (already `success`), so this row's status,
 * artifact fields and timeline stay the failed attempt's own record.
 */
type ContainerLifecycleMode = {
    readonly kind: 'deploy' | 'restore'
    /** Restore only: the container name the previous deployment ran under. */
    readonly containerName?: string | null
}

/**
 * DEPLOY-019: the queue attempt that owns the deployment row. Stamped at claim and carried by the writes that
 * record the attempt's outcome, so a late write cannot land on a row a newer attempt (a retry) already owns.
 */
export type DeploymentExecutionClaim = {
    readonly jobId: string
    readonly lockToken: string
}

/**
 * The persistence and runtime steps of one deployment's execution (build started/finished, rollback
 * started/finished/failed, container lifecycle). Every body lives in this class; the module builds one
 * instance from its collaborators, and the public surface is the shape it implements.
 */
export class DeploymentExecutionWorkflowImpl {
    constructor(
        private readonly deploymentRepository: Context.Service.Shape<
            typeof DeploymentRepositoryPort
        >,
        private readonly runtimeRunnerRegistry: RuntimeRunnerRegistryShape,
        private readonly host: Pick<EffectHostShape, 'run' | 'runUnwrapped'>,
        private readonly deploymentEventService: DeploymentEventService,
        private readonly domainRoutingService: Context.Service.Shape<
            typeof DomainRoutingService
        >,
        private readonly egress: EgressServiceShape,
        private readonly deploymentCommand: Context.Service.Shape<
            typeof DeploymentCommand
        >,
        private readonly imageScan: DeploymentImageScanPortShape,
        private readonly operatorNotifier: OperatorWebhookNotifierShape | null = null,
        workloadTokenService?:
            WorkloadTokenServiceShape | WorkloadCredentialLifecycleServiceShape,
        private readonly workloadCredentialOptions: DeploymentExecutionWorkflowOptions = {}
    ) {
        const resolveCredentialPlacement =
            workloadCredentialOptions.resolveCredentialPlacement ??
            createDeploymentCredentialPlacementResolver({
                deploymentRepository: this
                    .deploymentRepository as DeploymentManifestPlacementRepository,
                host: this.host,
            })
        this.resolveCredentialPlacement = resolveCredentialPlacement
        this.workloadTokenService =
            workloadTokenService ??
            createDeploymentWorkloadCredentialLifecycleService(this.host, {
                resolvePlacement: resolveCredentialPlacement,
            })
    }

    private readonly resolveCredentialPlacement: (
        deploymentId: string
    ) => Promise<readonly string[] | null | undefined>

    /**
     * G05 F1: workload credential lifecycle port. Production default mints
     * multi-node tokens, persists transactionally in Postgres, pushes one
     * node-local projection snapshot per target node over its admin socket and
     * supports renewal/revocation; specs may inject a legacy fake.
     */
    private readonly workloadTokenService: WorkloadCredentialIssuer
    /**
     * Best-effort operator chat notice for a TERMINAL transition.
     *
     * The status write has already committed by the time `emitTransition` runs, so a slow
     * relay, a failed lookup or an unreachable chat never changes the deployment outcome.
     * `notify` itself never rejects; the guard here only protects the row lookup.
     */
    private notifyTerminal(deploymentId: string, status: DeploymentStatus) {
        const notifier = this.operatorNotifier
        if (notifier === null || (status !== 'success' && status !== 'failed'))
            return
        void (async () => {
            try {
                const deployment =
                    await this.deploymentRepository.findById(deploymentId)
                if (deployment === null) return
                await notifier.notify({
                    event:
                        status === 'success'
                            ? 'deployment.succeeded'
                            : 'deployment.failed',
                    serviceId: deployment.serviceId,
                    environment: deployment.environment,
                    deploymentId,
                    status,
                    message:
                        status === 'success'
                            ? 'Deployment succeeded'
                            : 'Deployment failed',
                    ...(deployment.domainUrl === null
                        ? {}
                        : { url: deployment.domainUrl }),
                })
            } catch {
                // The deployment row is the record; the chat notice is an extra.
            }
        })()
    }

    /**
     * DEPLOY-085: the workflow owns a deployment's live progress. Every write it makes is mirrored on the typed
     * bus, so an SSE/REST consumer sees build/deploy progress as it happens instead of only the queued and
     * terminal rows (replay keeps reading the DB).
     */
    private emitTransition(
        serviceId: string,
        deploymentId: string,
        previousStatus: DeploymentStatus | null,
        status: DeploymentStatus,
        phase: DeploymentPhase,
        progress: number,
        at: Date
    ) {
        const timestamp = at.toISOString()
        this.deploymentEventService.emit(
            'statusChanged',
            { deploymentId },
            { deploymentId, status, previousStatus, phase, timestamp }
        )
        // The service-scoped stream follows this event; without it a service watcher
        // only ever saw the queued/cancel/rollback rows (DEPLOY-085 follow-up).
        this.deploymentEventService.emit(
            'serviceStatusChanged',
            { serviceId },
            { serviceId, deploymentId, status, timestamp }
        )
        this.deploymentEventService.emit(
            'phaseUpdated',
            { deploymentId },
            { deploymentId, phase, progress, timestamp }
        )
        this.notifyTerminal(deploymentId, status)
    }

    /** Appends a log row and publishes it; the row is the record, the event is what a live viewer sees. */
    private async appendLog(
        deploymentId: string,
        entry: Parameters<typeof this.deploymentRepository.insertLog>[1]
    ) {
        const log = await this.deploymentRepository.insertLog(
            deploymentId,
            entry
        )
        this.deploymentEventService.emit('logAppended', { deploymentId }, log)
        return log
    }

    markBuildExecutionStarted(
        deploymentId: string,
        startedAt: Date,
        observability?: DeploymentObservabilityContext | null,
        /** DEPLOY-019: the queue attempt claiming the row; later writes of this attempt are CAS'd on it. */
        claim?: DeploymentExecutionClaim | null
    ) {
        return attempt(async () => {
            const deployment = await this.getDeploymentById(deploymentId)
            const metadata = this.mergeMetadata(deployment.metadata, {
                buildExecution: {
                    status: 'started',
                    startedAt: startedAt.toISOString(),
                },
                stage: 'building',
                ...(claim
                    ? {
                          queueClaim: {
                              jobId: claim.jobId,
                              lockToken: claim.lockToken,
                              claimedAt: startedAt.toISOString(),
                          },
                      }
                    : {}),
            })

            const persisted =
                await this.deploymentRepository.persistBuildArtifacts(
                    deploymentId,
                    {
                        buildStartedAt: startedAt,
                        status: 'building',
                        phase: 'building',
                        phaseProgress: 25,
                        metadata,
                    }
                )
            // A terminal row (cancelled or pruned while it sat queued) refuses the write; no event for a
            // transition that did not happen.
            if (persisted !== null) {
                this.emitTransition(
                    deployment.serviceId,
                    deploymentId,
                    deployment.status,
                    'building',
                    'building',
                    25,
                    startedAt
                )
            }

            await this.appendLog(deploymentId, {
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
        })
    }

    /**
     * FEAT-067: the policy SEALED with the release, plus why no scan runs when
     * it did not seal one.
     *
     * An absent `plan.securityScan` is NOT the same answer as an explicit
     * `enabled: false`: the first means the release predates the gate (or was
     * written by a path that did not seal it), the second means the operator
     * opted out. Both run no scan, but only the second may be reported as a
     * policy decision — the verdict records the difference in `skipReason`.
     */
    private sealedSecurityScanPolicy(deployment: {
        releaseManifest?: unknown
    }): { policy: SecurityScanPolicy; skipReason: string } {
        const manifest = isRecord(deployment.releaseManifest)
            ? deployment.releaseManifest
            : null
        const plan = isRecord(manifest?.plan) ? manifest.plan : null
        const sealedPolicy = plan?.securityScan
        const sealed = sealedPolicy !== undefined && sealedPolicy !== null
        const policy = resolveSecurityScanPolicy(sealedPolicy)
        return {
            policy,
            skipReason: sealed
                ? 'The sealed image-scan policy has the scan off for this release.'
                : 'This release did not seal an image-scan policy, so no scan ran; it predates the gate or was written by a path that did not seal one.',
        }
    }

    /**
     * FEAT-067: evaluate the image the build just produced.
     *
     * The scanner is resolved by the image reference (and its engine identity), so a
     * persisted scan for the same image is reused; only a missing one runs the scanners.
     * A scanner invocation that throws is a scanner failure, not a passed scan — the
     * policy decides whether that blocks or warns. Only severities/counts leave this
     * function; a description or a secret value is never read from the scan.
     */
    private async evaluateBuiltImageSecurityScan(
        deployment: {
            releaseManifest?: unknown
            containerImage?: string | null
        },
        artifact: BuildArtifactResult
    ): Promise<{
        status: SecurityScanStatus
        metadata: SecurityScanMetadata
        reason: string | null
    }> {
        const { policy, skipReason } = this.sealedSecurityScanPolicy(deployment)
        if (!policy.enabled) {
            return evaluateSecurityScan({
                policy,
                vulnerabilities: [],
                scanners: null,
                scannedAt: null,
                skipReason,
            })
        }

        const image =
            artifact.containerImage ?? deployment.containerImage ?? null
        if (image === null) {
            return evaluateSecurityScan({
                policy,
                vulnerabilities: [],
                scanners: null,
                scannedAt: null,
                invocationFailed: true,
            })
        }

        let scan: DeploymentImageScanResult
        try {
            scan = await this.imageScan.scanImage(image)
        } catch {
            return evaluateSecurityScan({
                policy,
                vulnerabilities: [],
                scanners: null,
                scannedAt: null,
                invocationFailed: true,
            })
        }

        return evaluateSecurityScan({
            policy,
            vulnerabilities: scan.vulnerabilities,
            scanners: scan.scanSummary?.scanners ?? null,
            scannedAt: scan.scanSummary?.scannedAt ?? new Date().toISOString(),
        })
    }

    /**
     * FEAT-067: re-evaluate the image a replay or promotion is about to run.
     *
     * A build scans the artifact it just produced; a replay used to inherit the
     * old row's verdict and run an image nobody had re-checked under the sealed
     * policy. This runs the same policy on the replayed image (the scanner reuses
     * a persisted scan for that image identity, so it is cheap when unchanged),
     * records the verdict on the replay row, and blocks before the runtime starts
     * a container when the policy says so.
     *
     * `blockOnVerdict: false` is only for the automatic restore of the previously
     * healthy release: keeping the service up outranks a scan, so a blocked
     * verdict is recorded and logged but does not stop the restore.
     */
    private async recordReplaySecurityScan(input: {
        deployment: {
            releaseManifest?: unknown
            containerImage?: string | null
            metadata?: Record<string, unknown> | null
        }
        deploymentId: string
        image: string
        observability?: DeploymentObservabilityContext | null
        blockOnVerdict: boolean
    }): Promise<void> {
        const scan = await this.evaluateBuiltImageSecurityScan(
            input.deployment,
            {
                containerImage: input.image,
                containerName: null,
                artifactDigest: null,
                artifactSizeBytes: null,
                buildLogsUrl: null,
            }
        )
        // The replay row may have been written since the caller read it (the
        // rollback path persists `rollbackExecution` first). Re-read before the
        // metadata write, or that fresh block would be replaced by the stale one.
        const current = await this.getDeploymentById(input.deploymentId)
        await this.deploymentRepository.updateMetadata(
            input.deploymentId,
            this.mergeMetadata(current.metadata ?? null, {
                securityScan: scan.metadata,
            })
        )
        const correlationId =
            input.observability?.correlationId ?? input.deploymentId
        const logMetadata = {
            threshold: scan.metadata.threshold,
            counts: scan.metadata.counts,
            totalFindings: scan.metadata.totalFindings,
            scanners: scan.metadata.scanners,
            ...(scan.metadata.skipReason === undefined ||
            scan.metadata.skipReason === null
                ? {}
                : { skipReason: scan.metadata.skipReason }),
            structured: true,
        }

        if (scan.status === 'disabled') {
            await this.appendLog(input.deploymentId, {
                level: 'info',
                message: `No image security scan ran for this replay: ${scan.metadata.skipReason ?? 'the policy is off'}`,
                phase: 'deploying',
                step: 'security_scan_skipped',
                stage: 'security_scan',
                correlationId,
                traceId: input.observability?.traceId,
                spanId: input.observability?.spanId,
                metadata: logMetadata,
            })
            return
        }
        if (scan.status === 'blocked') {
            await this.appendLog(input.deploymentId, {
                level: 'error',
                message:
                    scan.reason ??
                    'Image security scan blocked the replayed release',
                phase: 'deploying',
                step: 'security_scan_blocked',
                stage: 'security_scan',
                correlationId,
                traceId: input.observability?.traceId,
                spanId: input.observability?.spanId,
                metadata: logMetadata,
            })
            if (input.blockOnVerdict) {
                throw new RuntimeInvalid({
                    reason:
                        scan.reason ??
                        `Image security scan blocked deployment '${input.deploymentId}'`,
                })
            }
            return
        }
        if (scan.status === 'warning') {
            await this.appendLog(input.deploymentId, {
                level: 'warn',
                message:
                    scan.reason ??
                    'Image security scan did not complete; the policy allows the replay',
                phase: 'deploying',
                step: 'security_scan_warning',
                stage: 'security_scan',
                correlationId,
                traceId: input.observability?.traceId,
                spanId: input.observability?.spanId,
                metadata: logMetadata,
            })
            return
        }
        await this.appendLog(input.deploymentId, {
            level: 'info',
            message: `Image security scan passed for the replayed image: ${String(scan.metadata.totalFindings)} findings, none at or above '${scan.metadata.threshold}'`,
            phase: 'deploying',
            step: 'security_scan_passed',
            stage: 'security_scan',
            correlationId,
            traceId: input.observability?.traceId,
            spanId: input.observability?.spanId,
            metadata: logMetadata,
        })
    }

    persistBuildExecutionResult(
        deploymentId: string,
        result: Record<string, unknown> | undefined,
        observability?: DeploymentObservabilityContext | null,
        environment?: Record<string, string> | null
    ) {
        return attempt(() =>
            this.persistBuildExecutionResultRun(
                deploymentId,
                result,
                observability,
                environment
            )
        )
    }

    private async persistBuildExecutionResultRun(
        deploymentId: string,
        result: Record<string, unknown> | undefined,
        observability?: DeploymentObservabilityContext | null,
        environment?: Record<string, string> | null
    ) {
        const completedAt =
            this.getResultDate(result, 'buildCompletedAt') ?? new Date()
        const startedAt = this.getResultDate(result, 'buildStartedAt')
        const artifact = this.extractArtifactResult(result)
        const deployment = await this.getDeploymentById(deploymentId)
        // C07: storage is a runner preflight, before the security scan and the
        // rollout. A project/service over its ceiling is refused while the
        // previous version keeps serving.
        await this.assertStorageCapacity(deployment, artifact)
        // FEAT-067: the gate runs on the image the build produced, after the artifact is known
        // and before `applyContainerLifecycle` starts the rollout. A blocked verdict fails the
        // row here, so no container is ever created for an image the policy rejected.
        const securityScan = await this.evaluateBuiltImageSecurityScan(
            deployment,
            artifact
        )
        const buildDuration =
            startedAt !== undefined
                ? Math.max(0, completedAt.getTime() - startedAt.getTime())
                : undefined

        const metadata = this.mergeMetadata(deployment.metadata, {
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
            securityScan: securityScan.metadata,
            stage: 'deploying',
        })

        const persisted = await this.deploymentRepository.persistBuildArtifacts(
            deploymentId,
            {
                buildCompletedAt: completedAt,
                ...(startedAt ? { buildStartedAt: startedAt } : {}),
                containerImage: artifact.containerImage,
                containerName: artifact.containerName,
                ...(artifact.artifactDigest === null
                    ? {}
                    : { imageDigest: artifact.artifactDigest }),
                status: 'deploying',
                phase: 'copying_files',
                phaseProgress: 50,
                metadata,
            }
        )
        if (persisted !== null) {
            this.emitTransition(
                deployment.serviceId,
                deploymentId,
                deployment.status,
                'deploying',
                'copying_files',
                50,
                completedAt
            )
        }

        await this.appendLog(deploymentId, {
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

        if (securityScan.status === 'disabled') {
            await this.appendLog(deploymentId, {
                level: 'info',
                message: `No image security scan ran for this build: ${securityScan.metadata.skipReason ?? 'the policy is off'}`,
                phase: 'building',
                step: 'security_scan_skipped',
                stage: 'security_scan',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    threshold: securityScan.metadata.threshold,
                    ...(securityScan.metadata.skipReason === undefined ||
                    securityScan.metadata.skipReason === null
                        ? {}
                        : { skipReason: securityScan.metadata.skipReason }),
                    structured: true,
                },
            })
        } else {
            const logMetadata = {
                threshold: securityScan.metadata.threshold,
                counts: securityScan.metadata.counts,
                totalFindings: securityScan.metadata.totalFindings,
                scanners: securityScan.metadata.scanners,
                structured: true,
            }
            if (securityScan.status === 'blocked') {
                await this.appendLog(deploymentId, {
                    level: 'error',
                    message:
                        securityScan.reason ??
                        'Image security scan blocked the release',
                    phase: 'building',
                    step: 'security_scan_blocked',
                    stage: 'security_scan',
                    correlationId: observability?.correlationId ?? deploymentId,
                    traceId: observability?.traceId,
                    spanId: observability?.spanId,
                    metadata: logMetadata,
                })
            } else if (securityScan.status === 'warning') {
                await this.appendLog(deploymentId, {
                    level: 'warn',
                    message:
                        securityScan.reason ??
                        'Image security scan did not complete; continuing because the policy allows it',
                    phase: 'building',
                    step: 'security_scan_warning',
                    stage: 'security_scan',
                    correlationId: observability?.correlationId ?? deploymentId,
                    traceId: observability?.traceId,
                    spanId: observability?.spanId,
                    metadata: logMetadata,
                })
            } else {
                await this.appendLog(deploymentId, {
                    level: 'info',
                    message: `Image security scan passed: ${String(securityScan.metadata.totalFindings)} findings, none at or above '${securityScan.metadata.threshold}'; scanners: ${securityScan.metadata.scanners.join(', ') || 'none reported'}`,
                    phase: 'building',
                    step: 'security_scan_passed',
                    stage: 'security_scan',
                    correlationId: observability?.correlationId ?? deploymentId,
                    traceId: observability?.traceId,
                    spanId: observability?.spanId,
                    metadata: logMetadata,
                })
            }
        }

        if (securityScan.status === 'blocked') {
            const blockedAt = new Date()
            const blockedMetadata = this.mergeMetadata(metadata, {
                stage: 'failed',
            })
            const failed = await this.deploymentRepository.updateStatus(
                deploymentId,
                'failed',
                blockedMetadata,
                undefined,
                securityScan.reason ?? 'Image security scan blocked the release'
            )
            await this.deploymentRepository.updatePhase(
                deploymentId,
                'failed',
                100
            )
            if (failed !== null) {
                this.emitTransition(
                    deployment.serviceId,
                    deploymentId,
                    deployment.status,
                    'failed',
                    'failed',
                    100,
                    blockedAt
                )
            }
            throw new RuntimeInvalid({
                reason:
                    securityScan.reason ??
                    `Image security scan blocked deployment '${deploymentId}'`,
            })
        }

        await this.applyContainerLifecycle(
            deploymentId,
            artifact,
            result,
            observability,
            undefined,
            environment ?? null
        )
    }

    markRollbackExecutionStarted(
        rollbackDeploymentId: string,
        rollbackId: string | null,
        fromDeploymentId: string | null,
        observability?: DeploymentObservabilityContext | null
    ) {
        return attempt(async () => {
            const startedAt = new Date()
            const rollbackDeployment =
                await this.getDeploymentById(rollbackDeploymentId)
            const metadata = this.mergeMetadata(rollbackDeployment.metadata, {
                rollbackExecution: {
                    status: 'in_progress',
                    rollbackId,
                    startedAt: startedAt.toISOString(),
                },
                stage: 'rollback',
            })

            const persisted =
                await this.deploymentRepository.persistBuildArtifacts(
                    rollbackDeploymentId,
                    {
                        status: 'deploying',
                        phase: 'copying_files',
                        phaseProgress: 65,
                        metadata,
                    }
                )
            if (persisted !== null) {
                this.emitTransition(
                    rollbackDeployment.serviceId,
                    rollbackDeploymentId,
                    rollbackDeployment.status,
                    'deploying',
                    'copying_files',
                    65,
                    startedAt
                )
            }

            if (rollbackId) {
                await this.deploymentRepository.updateRollbackStatus(
                    rollbackId,
                    'in_progress',
                    {
                        startedAt,
                    }
                )
            }

            await this.appendLog(rollbackDeploymentId, {
                level: 'info',
                message: 'Rollback execution started',
                phase: 'deploying',
                stage: 'rollback',
                step: 'rollback_start',
                correlationId:
                    observability?.correlationId ?? rollbackDeploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    rollbackId,
                    fromDeploymentId,
                    startedAt: startedAt.toISOString(),
                    structured: true,
                },
            })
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
    executeRollbackDeployment(input: {
        rollbackDeploymentId: string
        targetDeploymentId: string
        /** The rollback job's context: carries the storage binding the target used. */
        context?: Record<string, unknown> | undefined
        /** DEPLOY-023: the values resolved at job start, never the ones a job row carries. */
        environment?: Record<string, string> | null | undefined
        observability?: DeploymentObservabilityContext | null
    }) {
        return attempt(() => this.executeRollbackDeploymentRun(input))
    }

    private async executeRollbackDeploymentRun(input: {
        rollbackDeploymentId: string
        targetDeploymentId: string
        /** The rollback job's context: carries the storage binding the target used. */
        context?: Record<string, unknown> | undefined
        /** DEPLOY-023: the values resolved at job start, never the ones a job row carries. */
        environment?: Record<string, string> | null | undefined
        observability?: DeploymentObservabilityContext | null
    }): Promise<{ containerImage: string }> {
        const [rollbackDeployment, targetDeployment] = await Promise.all([
            this.getDeploymentById(input.rollbackDeploymentId),
            this.getDeploymentById(input.targetDeploymentId),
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

        // DEPLOY-005: replay the RECORDED digest, not the mutable tag. The publisher wrote the
        // digest-pinned reference into the manifest after the push, so that is the most precise
        // answer; the row's `containerImage` (already the digest reference for a pushed build) is
        // the fallback, and the digest itself pins the row for audit/GC/rollback either way.
        const rowImage = targetDeployment.containerImage?.trim()
        if (!rowImage) {
            throw new RuntimeInvalid({
                reason:
                    `Deployment '${input.targetDeploymentId}' has no container image recorded, so there is nothing ` +
                    'to roll back to. Its image may have been pruned; rollback cannot rebuild it.',
            })
        }
        const recordedArtifact = isRecord(manifest.artifact)
            ? manifest.artifact
            : null
        const recordedImage =
            typeof recordedArtifact?.image === 'string' &&
            recordedArtifact.image.trim().length > 0
                ? recordedArtifact.image.trim()
                : rowImage
        const image =
            imageDigestFromReference(recordedImage) !== null
                ? recordedImage
                : rowImage
        const imageDigest =
            (typeof recordedArtifact?.digest === 'string'
                ? recordedArtifact.digest.trim()
                : null) ??
            targetDeployment.imageDigest?.trim() ??
            imageDigestFromReference(image)
        // DEPLOY-052: the image GC leaves this marker on the manifest; the image it names is gone.
        if (typeof manifest.imagePrunedAt === 'string') {
            throw new RuntimeInvalid({
                reason:
                    `Deployment '${input.targetDeploymentId}' image was pruned by image garbage collection on ` +
                    `${manifest.imagePrunedAt}; it is no longer retained for rollback. Deploy the service again ` +
                    'to build a fresh image.',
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
        const metadata = this.mergeMetadata(rollbackDeployment.metadata, {
            rollbackExecution: {
                status: 'in_progress',
                targetDeploymentId: input.targetDeploymentId,
                containerImage: image,
                ...(imageDigest === null ? {} : { imageDigest }),
                startedAt: startedAt.toISOString(),
            },
            stage: 'rollback',
        })

        // The runtime execution below reads the image and container name from the row.
        await this.deploymentRepository.persistBuildArtifacts(
            input.rollbackDeploymentId,
            {
                deployStartedAt: startedAt,
                containerImage: image,
                ...(imageDigest === null ? {} : { imageDigest }),
                containerName: targetDeployment.containerName,
                status: 'deploying',
                phase: 'copying_files',
                phaseProgress: 65,
                metadata,
            }
        )

        await this.appendLog(input.rollbackDeploymentId, {
            level: 'info',
            message: `Reverting to deployment ${input.targetDeploymentId} (image ${image}${imageDigest === null ? '' : `, digest ${imageDigest}`}) — no build`,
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
                ...(imageDigest === null ? {} : { imageDigest }),
                planHash: manifest.planHash ?? null,
                structured: true,
            },
        })

        // FEAT-067: the rollback row carries a COPY of the target's sealed
        // manifest, but the target's build-time verdict is not inherited. Run the
        // sealed policy on the image being restored and block before the runner
        // starts if it no longer passes.
        await this.recordReplaySecurityScan({
            deployment: rollbackDeployment,
            deploymentId: input.rollbackDeploymentId,
            image,
            observability: input.observability ?? null,
            blockOnVerdict: true,
        })

        const runtimeEnvironmentVariables =
            input.environment ??
            this.resolveRuntimeEnvironmentVariables(input.context)
        const storageBinding = this.resolveStorageBinding(input.context)

        await this.applyContainerLifecycle(
            input.rollbackDeploymentId,
            {
                containerImage: image,
                containerName: targetDeployment.containerName,
                artifactDigest: imageDigest,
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
     * DEPLOY-071: a failed attempt must not take the live service down with it.
     *
     * The previous successful deployment is the version that is serving: this restarts ITS recorded image
     * under ITS container name, so the route that already points there never has to move. Nothing is
     * rebuilt — the sealed manifest supplies the runner and options, the recorded image is the artifact.
     *
     * The failed row stays `failed` (it is the inspection record, not a version), the restore is written to
     * its timeline, and the restore itself is bounded to one attempt. A failing attempt that IS a rollback
     * is skipped: its target is the same previous success it would retry.
     */
    private async restorePreviousHealthyDeployment(
        failedDeploymentId: string,
        result: Record<string, unknown> | undefined,
        observability?: DeploymentObservabilityContext | null,
        environment?: Record<string, string> | null
    ): Promise<void> {
        const deployment = await this.getDeploymentById(failedDeploymentId)
        const correlationId = observability?.correlationId ?? failedDeploymentId

        const record = async (
            status: 'completed' | 'failed' | 'skipped',
            detail: {
                reason?: string
                targetDeploymentId?: string | null
                containerImage?: string | null
                containerName?: string | null
            }
        ) => {
            const current = await this.getDeploymentById(failedDeploymentId)
            await this.deploymentRepository.updateMetadata(
                failedDeploymentId,
                this.mergeMetadata(current.metadata, {
                    autoRollback: {
                        status,
                        attempts: AUTO_ROLLBACK_MAX_ATTEMPTS,
                        recordedAt: new Date().toISOString(),
                        ...detail,
                    },
                })
            )
        }

        const skip = async (reason: string, targetDeploymentId?: string) => {
            await record('skipped', {
                reason,
                ...(targetDeploymentId ? { targetDeploymentId } : {}),
            })
            await this.appendLog(failedDeploymentId, {
                level: 'warn',
                message: `Automatic rollback skipped: ${reason}`,
                phase: 'failed',
                stage: 'rollback',
                step: 'auto_rollback_skipped',
                correlationId,
                metadata: {
                    ...(targetDeploymentId ? { targetDeploymentId } : {}),
                    reason,
                    structured: true,
                },
            })
        }

        if (isRecord(deployment.metadata) && deployment.metadata.rollbackFrom) {
            await skip('this failed attempt is itself a rollback')
            return
        }

        const previous =
            await this.deploymentRepository.findLatestSuccessfulDeployment(
                deployment.serviceId
            )
        if (!previous || previous.id === failedDeploymentId) {
            await skip('no earlier successful deployment to restore')
            return
        }

        const previousManifest = isRecord(previous.releaseManifest)
            ? previous.releaseManifest
            : null
        const previousImage = previous.containerImage?.trim() ?? ''
        const previousContainerName = previous.containerName?.trim() ?? ''
        // DEPLOY-005: the restore records the same digest it replays.
        const previousImageDigest =
            previous.imageDigest?.trim() ??
            imageDigestFromReference(previousImage)
        if (
            !previousManifest ||
            previousImage === '' ||
            previousContainerName === ''
        ) {
            await skip(
                `previous deployment '${previous.id}' has no sealed manifest, recorded image or container name to restore`,
                previous.id
            )
            return
        }

        const plan = isRecord(previousManifest.plan)
            ? previousManifest.plan
            : null
        const runtimeRunner =
            typeof plan?.runner === 'string' && plan.runner.trim().length > 0
                ? plan.runner
                : 'docker'
        const parsedRuntimeRunnerOptions = runtimeRunnerOptionsSchema.safeParse(
            plan?.runtimeRunnerOptions
        )
        const runtimeEnvironmentVariables =
            environment ?? this.resolveRuntimeEnvironmentVariables(result)
        const storageBinding = this.resolveStorageBinding(result)

        await this.appendLog(failedDeploymentId, {
            level: 'warn',
            message: `Attempt failed; restoring deployment ${previous.id} (${previousImage}) automatically — no build, attempt 1 of ${String(AUTO_ROLLBACK_MAX_ATTEMPTS)}`,
            phase: 'failed',
            stage: 'rollback',
            step: 'auto_rollback_start',
            correlationId,
            traceId: observability?.traceId,
            spanId: observability?.spanId,
            metadata: {
                targetDeploymentId: previous.id,
                containerImage: previousImage,
                containerName: previousContainerName,
                runner: runtimeRunner,
                structured: true,
            },
        })
        this.deploymentEventService.emit(
            'rollbackStarted',
            { serviceId: deployment.serviceId },
            {
                serviceId: deployment.serviceId,
                fromDeploymentId: failedDeploymentId,
                toDeploymentId: previous.id,
                timestamp: new Date().toISOString(),
            }
        )

        // FEAT-067: the restore keeps availability first. Scanning the previous
        // image here could refuse the restore and leave the service down, so no
        // scan runs — and the row says so explicitly instead of looking scanned.
        const restoreScan = skippedSecurityScan(
            'Automatic restore of the previously running image: the scan is skipped so a failed release cannot keep the service down. The previous release page records the scan it was gated by.'
        )
        await this.deploymentRepository.updateMetadata(
            failedDeploymentId,
            this.mergeMetadata(deployment.metadata, {
                securityScan: restoreScan.metadata,
            })
        )
        await this.appendLog(failedDeploymentId, {
            level: 'info',
            message: `No image security scan ran for the automatic restore: ${restoreScan.metadata.skipReason ?? 'scan skipped'}`,
            phase: 'failed',
            stage: 'rollback',
            step: 'security_scan_skipped',
            correlationId,
            metadata: {
                structured: true,
                skipReason: restoreScan.metadata.skipReason,
            },
        })

        try {
            await this.applyContainerLifecycle(
                failedDeploymentId,
                {
                    containerImage: previousImage,
                    containerName: previousContainerName,
                    artifactDigest: previousImageDigest,
                    artifactSizeBytes: null,
                    buildLogsUrl: null,
                },
                {
                    runtimeRunner,
                    ...(parsedRuntimeRunnerOptions.success
                        ? {
                              runtimeRunnerOptions:
                                  parsedRuntimeRunnerOptions.data,
                          }
                        : {}),
                    ...(runtimeEnvironmentVariables
                        ? { runtimeEnvironmentVariables }
                        : {}),
                    ...(storageBinding ? { storageBinding } : {}),
                },
                observability ?? null,
                { kind: 'restore', containerName: previousContainerName }
            )
        } catch (error) {
            const errorMessage =
                error instanceof Error ? error.message : String(error)
            await record('failed', {
                reason: errorMessage,
                targetDeploymentId: previous.id,
                containerImage: previousImage,
                containerName: previousContainerName,
            })
            await this.appendLog(failedDeploymentId, {
                level: 'error',
                message: `Automatic rollback to deployment ${previous.id} failed: ${errorMessage}`,
                phase: 'failed',
                stage: 'rollback',
                step: 'auto_rollback_fail',
                correlationId,
                metadata: {
                    targetDeploymentId: previous.id,
                    errorMessage,
                    structured: true,
                },
            })
            this.deploymentEventService.emit(
                'rollbackCompleted',
                { serviceId: deployment.serviceId },
                {
                    serviceId: deployment.serviceId,
                    fromDeploymentId: failedDeploymentId,
                    toDeploymentId: previous.id,
                    success: false,
                    timestamp: new Date().toISOString(),
                }
            )
            return
        }

        await record('completed', {
            targetDeploymentId: previous.id,
            containerImage: previousImage,
            containerName: previousContainerName,
        })
        await this.appendLog(failedDeploymentId, {
            level: 'info',
            message: `Still serving deployment ${previous.id} (${previousImage}): it is restored and this failed attempt is kept for inspection`,
            phase: 'failed',
            stage: 'rollback',
            step: 'auto_rollback_complete',
            correlationId,
            traceId: observability?.traceId,
            spanId: observability?.spanId,
            metadata: {
                targetDeploymentId: previous.id,
                containerImage: previousImage,
                containerName: previousContainerName,
                structured: true,
            },
        })
        this.deploymentEventService.emit(
            'rollbackCompleted',
            { serviceId: deployment.serviceId },
            {
                serviceId: deployment.serviceId,
                fromDeploymentId: failedDeploymentId,
                toDeploymentId: previous.id,
                success: true,
                timestamp: new Date().toISOString(),
            }
        )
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
    deployFromManifest(input: {
        deploymentId: string
        mode: 'build' | 'replay'
        /** Rollback only: the deployment whose artifact is replayed. */
        targetDeploymentId?: string | null | undefined
        /** The worker's build result; only read for `build`. */
        result?: Record<string, unknown> | undefined
        /**
         * The job's context: the recorded storage binding a replay restores. DEPLOY-023: it carries
         * environment REFERENCES, so the values arrive separately.
         */
        context?: Record<string, unknown> | undefined
        /**
         * DEPLOY-023/DEPLOY-063: the values the workload is injected with, resolved when the job starts
         * from the encrypted store. Never persisted: it reaches this function in memory only.
         */
        environment?: Record<string, string> | null | undefined
        observability?: DeploymentObservabilityContext | null
    }) {
        return attempt(async () => {
            const deployment = await this.getDeploymentById(input.deploymentId)

            if (input.mode === 'build') {
                await this.persistBuildExecutionResultRun(
                    input.deploymentId,
                    input.result,
                    input.observability ?? null,
                    input.environment ?? null
                )
                return {
                    replayed: false,
                    containerImage: this.getResultString(
                        input.result,
                        'containerImage'
                    ),
                }
            }

            // A rollback replays the TARGET's sealed manifest; that is the row that owns the plan and the
            // recorded image, and `executeRollbackDeployment` validates both and refuses loudly when either
            // is gone. Requiring a manifest on the rollback row here would reject a legitimate revert.
            if (input.targetDeploymentId) {
                const replayed = await this.executeRollbackDeploymentRun({
                    rollbackDeploymentId: deployment.id,
                    targetDeploymentId: input.targetDeploymentId,
                    context: input.context,
                    environment: input.environment ?? null,
                    observability: input.observability ?? null,
                })
                return {
                    replayed: true,
                    containerImage: replayed.containerImage,
                }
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
            // DEPLOY-005: a replay carries the recorded digest, so the replayed row never loses what a
            // rollback/audit/GC pins on.
            const imageDigest =
                deployment.imageDigest?.trim() ??
                imageDigestFromReference(image)
            const planHashLabel =
                typeof manifest.planHash === 'string'
                    ? manifest.planHash
                    : typeof manifest.planHash === 'number' ||
                        typeof manifest.planHash === 'boolean'
                      ? String(manifest.planHash)
                      : deployment.id
            // DEPLOY-052: a pruned image makes a self-replay impossible too.
            if (typeof manifest.imagePrunedAt === 'string') {
                throw new RuntimeInvalid({
                    reason:
                        `Deployment '${deployment.id}' image was pruned by image garbage collection on ` +
                        `${manifest.imagePrunedAt}; there is nothing to replay. Deploy the service again.`,
                })
            }

            const plan = isRecord(manifest.plan) ? manifest.plan : null
            const runtimeRunner =
                typeof plan?.runner === 'string' &&
                plan.runner.trim().length > 0
                    ? plan.runner
                    : 'docker'
            const runtimeRunnerOptions = runtimeRunnerOptionsSchema.safeParse(
                plan?.runtimeRunnerOptions
            )
            const replayContext = input.context
            const runtimeEnvironmentVariables =
                input.environment ??
                this.resolveRuntimeEnvironmentVariables(replayContext)
            const storageBinding = this.resolveStorageBinding(replayContext)

            await this.appendLog(input.deploymentId, {
                level: 'info',
                message: `Replaying the sealed artifact ${image} from manifest ${planHashLabel} — no build`,
                phase: 'deploying',
                stage: 'replay',
                step: 'replay_redeploy',
                correlationId:
                    input.observability?.correlationId ?? deployment.id,
                metadata: {
                    image,
                    ...(imageDigest === null ? {} : { imageDigest }),
                    planHash: manifest.planHash ?? null,
                    structured: true,
                },
            })

            // FEAT-067: a replay runs an image that may have changed hands (a new
            // policy, a pruned tag re-pushed, a promotion into a stricter
            // environment). The build-time verdict is not inherited: re-evaluate
            // the sealed policy on the image that is about to run.
            await this.recordReplaySecurityScan({
                deployment,
                deploymentId: input.deploymentId,
                image,
                observability: input.observability ?? null,
                blockOnVerdict: true,
            })

            await this.applyContainerLifecycle(
                input.deploymentId,
                {
                    containerImage: image,
                    containerName: deployment.containerName,
                    artifactDigest: imageDigest,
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
        })
    }

    persistRollbackExecutionResult(
        rollbackDeploymentId: string,
        rollbackId: string | null,
        fromDeploymentId: string | null,
        observability?: DeploymentObservabilityContext | null,
        result?: Record<string, unknown>
    ) {
        return attempt(async () => {
            const completedAt =
                this.getResultDate(result, 'rollbackCompletedAt') ?? new Date()
            const rollbackDeployment =
                await this.getDeploymentById(rollbackDeploymentId)
            const metadata = this.mergeMetadata(rollbackDeployment.metadata, {
                rollbackExecution: {
                    status: 'completed',
                    rollbackId,
                    completedAt: completedAt.toISOString(),
                },
                stage: 'active',
            })

            const persisted =
                await this.deploymentRepository.persistBuildArtifacts(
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
                await this.deploymentRepository.updateMetadata(
                    rollbackDeploymentId,
                    metadata
                )
            } else {
                this.emitTransition(
                    rollbackDeployment.serviceId,
                    rollbackDeploymentId,
                    rollbackDeployment.status,
                    'success',
                    'active',
                    100,
                    completedAt
                )
            }

            if (rollbackId) {
                await this.deploymentRepository.updateRollbackStatus(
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

            await this.appendLog(rollbackDeploymentId, {
                level: 'info',
                message: 'Rollback execution completed',
                phase: 'active',
                stage: 'rollback',
                step: 'rollback_complete',
                correlationId:
                    observability?.correlationId ?? rollbackDeploymentId,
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
                this.deploymentEventService.emit(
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
        })
    }

    persistRollbackExecutionFailure(
        rollbackDeploymentId: string,
        rollbackId: string | null,
        fromDeploymentId: string | null,
        errorMessage: string
    ) {
        return attempt(async () => {
            const failedAt = new Date()
            const rollbackDeployment =
                await this.getDeploymentById(rollbackDeploymentId)
            const metadata = this.mergeMetadata(rollbackDeployment.metadata, {
                rollbackExecution: {
                    status: 'failed',
                    rollbackId,
                    failedAt: failedAt.toISOString(),
                    error: errorMessage,
                },
                stage: 'failed',
            })

            const failed = await this.deploymentRepository.updateStatus(
                rollbackDeploymentId,
                'failed',
                metadata
            )
            await this.deploymentRepository.updatePhase(
                rollbackDeploymentId,
                'failed',
                100
            )
            if (failed !== null) {
                this.emitTransition(
                    rollbackDeployment.serviceId,
                    rollbackDeploymentId,
                    rollbackDeployment.status,
                    'failed',
                    'failed',
                    100,
                    failedAt
                )
            }

            if (rollbackId) {
                await this.deploymentRepository.updateRollbackStatus(
                    rollbackId,
                    'failed',
                    {
                        failedAt,
                        errorMessage,
                    }
                )
            }

            await this.appendLog(rollbackDeploymentId, {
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
                this.deploymentEventService.emit(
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
        })
    }

    /**
     * W-Queue (Q4): persist a DEPLOY/RETRY queue-job failure onto the
     * deployment row. Previously only ROLLBACK failures were persisted
     * (`persistRollbackExecutionFailure`), leaving deploys stuck at
     * `status = "building"` after exhaust/dead-letter. Mirrors the rollback
     * path: status → failed, phase → failed (progress 100), error log, and
     * execution metadata stamped.
     */
    persistDeploymentExecutionFailure(
        deploymentId: string,
        errorMessage: string,
        claim?: DeploymentExecutionClaim | null
    ) {
        return attempt(async () => {
            const failedAt = new Date()
            const deployment = await this.getDeploymentById(deploymentId)
            const metadata = this.mergeMetadata(deployment.metadata, {
                buildExecution: {
                    status: 'failed',
                    failedAt: failedAt.toISOString(),
                    error: errorMessage,
                },
                stage: 'failed',
            })

            const failed = await this.deploymentRepository.updateStatus(
                deploymentId,
                'failed',
                metadata,
                claim ? deploymentClaimedBy(claim.lockToken) : undefined
            )
            if (failed === null) {
                // A retry already claimed the row (its `building` write is the current owner): this attempt's
                // failure is history, not the row's state (DEPLOY-019).
                await this.appendLog(deploymentId, {
                    level: 'warn',
                    message:
                        'Deployment failure superseded: a newer attempt owns this deployment',
                    phase: 'building',
                    stage: 'queue',
                    step: 'execution_fail_superseded',
                    metadata: {
                        jobId: claim?.jobId ?? null,
                        errorMessage,
                        supersededAt: failedAt.toISOString(),
                        structured: true,
                    },
                })
                return false
            }

            await this.deploymentRepository.updatePhase(
                deploymentId,
                'failed',
                100
            )
            this.emitTransition(
                deployment.serviceId,
                deploymentId,
                deployment.status,
                'failed',
                'failed',
                100,
                failedAt
            )

            await this.appendLog(deploymentId, {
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
            return true
        })
    }

    /**
     * DEPLOY-019: a RETRYABLE failure re-queues the same job, so the row is not terminal — it returns to the
     * queue for another attempt. Record that as `retrying` (the status stays live; the retry's own claim writes
     * `building`), CAS'd on the same claim so a stale attempt cannot overwrite the newer one.
     */
    persistDeploymentRetry(
        deploymentId: string,
        input: {
            error: string
            attempt: number
            maxAttempts: number
            retryAt: string
        },
        claim?: DeploymentExecutionClaim | null
    ) {
        return attempt(async () => {
            const deployment = await this.getDeploymentById(deploymentId)
            const metadata = this.mergeMetadata(deployment.metadata, {
                buildExecution: {
                    status: 'retrying',
                    error: input.error,
                    attempt: input.attempt,
                    maxAttempts: input.maxAttempts,
                    retryAt: input.retryAt,
                },
                stage: 'building',
            })

            await this.deploymentRepository.updateMetadata(
                deploymentId,
                metadata,
                claim ? deploymentClaimedBy(claim.lockToken) : undefined
            )

            await this.appendLog(deploymentId, {
                level: 'warn',
                message: `Build attempt ${String(input.attempt)}/${String(input.maxAttempts)} failed; retrying at ${input.retryAt}`,
                phase: 'building',
                stage: 'queue',
                step: 'execution_retry',
                metadata: {
                    errorMessage: input.error,
                    attempt: input.attempt,
                    maxAttempts: input.maxAttempts,
                    retryAt: input.retryAt,
                    structured: true,
                },
            })
        })
    }

    private async applyContainerLifecycle(
        deploymentId: string,
        artifact: BuildArtifactResult,
        result: Record<string, unknown> | undefined,
        observability?: DeploymentObservabilityContext | null,
        mode: ContainerLifecycleMode = { kind: 'deploy' },
        /** DEPLOY-023: the values resolved at job start; absent only for a legacy caller. */
        environment?: Record<string, string> | null
    ) {
        const deployment = await this.getDeploymentById(deploymentId)
        // A cancelled/pruned attempt must not start a container at all: the success write at the end of
        // this function is refused for a terminal row, so starting one would leave a routed container
        // that no deployment claims and that the orphan sweep cannot see (its row still exists).
        // A restore is the exception: its row is already `failed` (kept for inspection) and the container it
        // starts belongs to the previous, successful deployment.
        if (
            mode.kind === 'deploy' &&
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
        /**
         * DEPLOY-054: whether this attempt reached the rollout. A pre-deploy command that refuses
         * fails the attempt BEFORE anything was started or routed, so the live version was never
         * taken away and DEPLOY-071's restore has nothing to bring back — it would only stop and
         * restart a healthy service. A failure at or after the runner keeps restarting the restore.
         */
        let rolloutStarted = false

        try {
            await this.appendLog(deploymentId, {
                level: 'info',
                message: 'Container lifecycle cleanup started',
                phase: 'deploying',
                step: 'cleanup',
                stage: 'container_lifecycle',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    runner: this.resolveRuntimeRunnerKind(result),
                },
            })

            const storageBinding = this.resolveStorageBinding(result)
            const runtimeRunnerOptions =
                this.resolveRuntimeRunnerOptions(result)
            // DEPLOY-069: the health check the deploy is held to comes from the SAVED
            // service (sealed in the release manifest), not a hardcoded `/health`.
            const healthCheck = this.resolveServiceHealthCheck(deployment)
            const customRunCommand = this.getResultString(
                result,
                'customRunCommand'
            )
            const runtimeEnvironmentVariables =
                environment ?? this.resolveRuntimeEnvironmentVariables(result)
            const convergenceResolution =
                this.resolveRuntimeConvergenceConfig(runtimeRunnerOptions)
            const deployRetryPolicy = this.resolveDeployPhaseRetryPolicy(result)
            const lifecycleCommands = this.resolveLifecycleCommands(result)
            const projectId =
                await this.deploymentRepository.getServiceProjectId(
                    deployment.serviceId
                )

            await this.appendLog(deploymentId, {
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

            await this.appendLog(deploymentId, {
                level: 'info',
                message:
                    'Service health check resolved from the saved configuration',
                phase: 'deploying',
                step: 'health_check_resolved',
                stage: 'health',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    path: healthCheck.path,
                    port: healthCheck.port,
                    intervalSeconds: healthCheck.intervalSeconds,
                    timeoutSeconds: healthCheck.timeoutSeconds,
                    retries: healthCheck.retries,
                    structured: true,
                },
            })

            if (storageBinding) {
                await this.appendLog(deploymentId, {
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

            const runtimeRunnerKind = this.resolveRuntimeRunnerKind(result)
            await this.appendLog(deploymentId, {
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

            const resolvedExecutor = await this.resolveExecutorOptions(
                runtimeRunnerOptions,
                customRunCommand,
                runtimeEnvironmentVariables,
                this.resolveSwarmSecretRefs(deployment.releaseManifest),
                {
                    deploymentId,
                    serviceId: deployment.serviceId,
                    projectId,
                    environment: deployment.environment,
                    environmentId: deployment.environmentId ?? null,
                },
                result
            )
            const runtimeExecutionInput = {
                deployment: {
                    deploymentId,
                    serviceId: deployment.serviceId,
                    projectId,
                    environment: deployment.environment,
                    network: this.resolveWorkloadNetwork(
                        deployment.releaseManifest
                    ),
                    deploymentContainerName:
                        (mode.kind === 'restore' ? mode.containerName : null) ??
                        runtimeRunnerOptions?.containerName ??
                        deployment.containerName,
                    deploymentContainerImage: deployment.containerImage,
                    healthCheckUrl:
                        runtimeRunnerOptions?.healthCheckUrl ??
                        deployment.healthCheckUrl,
                    // The port Traefik must dial for a URL route target. The probe
                    // port is separate; the saved service port wins.
                    servicePort: this.resolveServicePort(deployment),
                    networkMode:
                        runtimeRunnerOptions?.networkMode ??
                        this.getResultString(result, 'networkMode') ??
                        undefined,
                    // DEPLOY-060: the desired replica count sealed into the release plan
                    // (resolved from the service config at trigger time).
                    replicas:
                        runtimeRunnerOptions?.replicas ??
                        this.getResultNumber(result, 'replicas') ??
                        undefined,
                    cpuShares:
                        runtimeRunnerOptions?.cpuShares ??
                        this.getResultNumber(result, 'cpuShares') ??
                        undefined,
                    memoryLimitBytes:
                        runtimeRunnerOptions?.memoryLimitBytes ??
                        this.getResultNumber(result, 'memoryLimitBytes') ??
                        undefined,
                    // PROJ-042: reservations and the restart policy come from the saved
                    // service only — a provider result has no opinion on them.
                    cpuReservationShares:
                        runtimeRunnerOptions?.cpuReservationShares,
                    memoryReservationBytes:
                        runtimeRunnerOptions?.memoryReservationBytes,
                    restartPolicy: runtimeRunnerOptions?.restartPolicy,
                    restartMaxAttempts:
                        runtimeRunnerOptions?.restartMaxAttempts,
                    restartDelaySeconds:
                        runtimeRunnerOptions?.restartDelaySeconds,
                    stopGraceSeconds: runtimeRunnerOptions?.stopGraceSeconds,
                    deploymentStrategy:
                        runtimeRunnerOptions?.deploymentStrategy,
                    updateParallelism: runtimeRunnerOptions?.updateParallelism,
                    updateDelayMs: runtimeRunnerOptions?.updateDelayMs,
                    updateOrder: runtimeRunnerOptions?.updateOrder,
                    updateFailureAction:
                        runtimeRunnerOptions?.updateFailureAction,
                    updateMonitorMs: runtimeRunnerOptions?.updateMonitorMs,
                    updateMaxFailureRatio:
                        runtimeRunnerOptions?.updateMaxFailureRatio,
                    ...(runtimeRunnerOptions?.mounts === undefined &&
                    resolvedExecutor.tokenFileMount === null
                        ? {}
                        : {
                              mounts: [
                                  ...(runtimeRunnerOptions?.mounts ?? []),
                                  ...(resolvedExecutor.tokenFileMount === null
                                      ? []
                                      : [resolvedExecutor.tokenFileMount]),
                              ],
                          }),
                    ...(runtimeRunnerOptions?.portMappings === undefined
                        ? {}
                        : { portMappings: runtimeRunnerOptions.portMappings }),
                    ...(runtimeRunnerOptions?.placement === undefined
                        ? {}
                        : { placement: runtimeRunnerOptions.placement }),
                },
                artifact,
                healthCheck,
                healthGateConfig: this.resolveHealthGateConfig(
                    result,
                    runtimeRunnerOptions,
                    healthCheck
                ),
                convergenceConfig: convergenceResolution.config,
                runtimeRunnerOptions: runtimeRunnerOptions ?? undefined,
                executorOptions: resolvedExecutor.executorOptions,
                storageBinding,
                observability,
            }

            // DEPLOY-054: the release phase. A mandatory-migration policy is
            // decided BEFORE the snapshot and before any route is touched: an
            // attempt that cannot run its migration must not reach routing.
            if (
                lifecycleCommands?.requirePreDeployMigration &&
                !lifecycleCommands.preDeployCommand
            ) {
                throw new RuntimeInvalid({
                    reason: `Deployment '${deploymentId}' requires a pre-deploy migration but the service configures no pre-deploy command; refusing to route an unmigrated release. Set the pre-deploy command or turn the requirement off.`,
                })
            }

            // The optional data-safety step: a durable backup of the managed
            // database attached to this service, before the migration runs. A
            // missing database or a failed backup aborts while the previous
            // version is still serving.
            let preDeploySnapshot: PreDeployDatabaseSnapshot | null = null
            if (lifecycleCommands?.preDeploySnapshot) {
                preDeploySnapshot = await this.host.run(
                    Effect.gen(function* () {
                        const snapshots =
                            yield* DatabasePreDeploySnapshotService
                        return yield* snapshots.snapshotBeforeDeploy(
                            deployment.serviceId
                        )
                    })
                )
                if (preDeploySnapshot === null) {
                    throw new RuntimeInvalid({
                        reason: `Deployment '${deploymentId}' requested a pre-deploy database snapshot, but service '${deployment.serviceId}' owns no managed database. Attach a database or turn the snapshot off.`,
                    })
                }
                await this.appendLog(deploymentId, {
                    level:
                        preDeploySnapshot.status === 'succeeded'
                            ? 'info'
                            : 'error',
                    message:
                        preDeploySnapshot.status === 'succeeded'
                            ? `Pre-deploy database snapshot ${preDeploySnapshot.executionId} taken`
                            : `Pre-deploy database snapshot ${preDeploySnapshot.executionId} failed: ${preDeploySnapshot.error ?? 'no reason recorded'}`,
                    phase:
                        preDeploySnapshot.status === 'succeeded'
                            ? 'deploying'
                            : 'failed',
                    step: 'pre_deploy_snapshot',
                    stage: 'release_phase',
                    correlationId: observability?.correlationId ?? deploymentId,
                    metadata: {
                        databaseId: preDeploySnapshot.databaseId,
                        executionId: preDeploySnapshot.executionId,
                        status: preDeploySnapshot.status,
                        sizeBytes: preDeploySnapshot.sizeBytes,
                        structured: true,
                    },
                })
                // The pointer is recorded even for the failure: it says which
                // artifact the attempt produced, and the abort below names the
                // reason. It is what an operator would restore if the shell of
                // a failed attempt had already moved data.
                await this.deploymentRepository.updateMetadata(
                    deploymentId,
                    this.mergeMetadata(deployment.metadata, {
                        preDeploySnapshot,
                    })
                )
                if (preDeploySnapshot.status === 'failed') {
                    throw new RuntimeInvalid({
                        reason: `Pre-deploy database snapshot failed: ${preDeploySnapshot.error ?? 'the runtime recorded no reason'}. Refusing to run the migration and route the release.`,
                    })
                }
            }

            // The migration runs in a one-shot container from the image being
            // released, BEFORE any route is touched or any new container exists.
            // A refusal here aborts the attempt with the previous version still
            // serving — that is the whole point of running it before the flip.
            if (lifecycleCommands?.preDeployCommand) {
                await this.runLifecycleCommand({
                    deploymentId,
                    phase: 'pre_deploy',
                    command: lifecycleCommands.preDeployCommand,
                    image: artifact.containerImage ?? deployment.containerImage,
                    networkMode: runtimeExecutionInput.deployment.networkMode,
                    environmentVariables: runtimeEnvironmentVariables,
                    timeoutSeconds: lifecycleCommands.timeoutSeconds,
                    observability,
                })
            }

            // The rollback plan is written before routing: a code rollback
            // replays the previous image, and a schema that moved must restore
            // the pre-deploy snapshot first. Recording it here means a failed
            // rollout can read the plan from the row it failed on.
            if (lifecycleCommands !== null) {
                const schemaMigrated =
                    lifecycleCommands.preDeployCommand !== null
                await this.deploymentRepository.updateMetadata(
                    deploymentId,
                    this.mergeMetadata(deployment.metadata, {
                        rollbackPlan: {
                            preparedAt: new Date().toISOString(),
                            schemaMigrated,
                            restoreStrategy: schemaMigrated
                                ? 'restore-pre-deploy-snapshot-then-redeploy'
                                : 'redeploy-previous-image',
                            databaseSnapshot:
                                preDeploySnapshot === null
                                    ? null
                                    : {
                                          databaseId:
                                              preDeploySnapshot.databaseId,
                                          executionId:
                                              preDeploySnapshot.executionId,
                                          checksum: preDeploySnapshot.checksum,
                                          restore: preDeploySnapshot.restore,
                                      },
                        },
                        ...(preDeploySnapshot === null
                            ? {}
                            : { preDeploySnapshot }),
                    })
                )
                await this.appendLog(deploymentId, {
                    level: 'info',
                    message: schemaMigrated
                        ? 'Rollback plan recorded: restore the database snapshot before replaying the previous image'
                        : 'Rollback plan recorded: redeploy the previous image',
                    phase: 'deploying',
                    step: 'rollback_plan',
                    stage: 'release_phase',
                    correlationId: observability?.correlationId ?? deploymentId,
                    metadata: {
                        schemaMigrated,
                        databaseSnapshot:
                            preDeploySnapshot?.executionId ?? null,
                        structured: true,
                    },
                })
            }

            // A1: derive the service's reachable URLs from its domain mappings
            // and upsert the Traefik routes BEFORE runtime execution, so the
            // runner finds a real config instead of bootstrapping `localhost`.
            // Pure data-driven (domain mappings) — never env vars.
            let routeSync: RouteSyncResult | null = null
            try {
                routeSync = await this.host.run(
                    this.domainRoutingService.syncServiceRoutes(
                        deployment.serviceId,
                        {
                            healthCheckPath: healthCheck.path,
                            ...(healthCheck.port !== null
                                ? { port: healthCheck.port }
                                : {}),
                        }
                    )
                )
            } catch (error) {
                // Non-fatal: deployment continues; the runner will fall back to
                // its default (localhost) routing when no mappings resolve.
                await this.appendLog(deploymentId, {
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
                tlsProvision = await this.host.run(
                    this.domainRoutingService.provisionTlsCertificate(
                        deployment.serviceId
                    )
                )
                if (
                    tlsProvision.provisioned &&
                    tlsProvision.reason !== 'already_provisioned'
                ) {
                    await this.appendLog(deploymentId, {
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
                await this.appendLog(deploymentId, {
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

            const runtimeDoorTarget =
                mode.kind === 'deploy'
                    ? resolveDeploymentRuntimeDoorTarget({
                          runnerKind: runtimeRunnerKind,
                          runtimeRunnerOptions: runtimeRunnerOptions ?? null,
                      })
                    : null
            let runtimeDoorOutcome: DeploymentRuntimeDoorApplyOutcome | null =
                null
            if (runtimeDoorTarget !== null) {
                runtimeDoorOutcome = await this.host.run(
                    applyDeploymentRuntimeDoor({
                        target: runtimeDoorTarget,
                        organizationId:
                            (deployment as { organizationId?: string | null })
                                .organizationId ?? null,
                        projectId: projectId ?? null,
                        serviceId: deployment.serviceId,
                        deploymentId,
                        environment: deployment.environment,
                        actorId:
                            typeof deployment.triggeredBy === 'string'
                                ? deployment.triggeredBy
                                : null,
                        image:
                            artifact.containerImage ??
                            runtimeExecutionInput.deployment
                                .deploymentContainerImage ??
                            deployment.containerImage ??
                            '',
                        replicas:
                            runtimeExecutionInput.deployment.replicas ??
                            runtimeRunnerOptions?.replicas ??
                            1,
                        servicePort:
                            runtimeExecutionInput.deployment.servicePort ??
                            runtimeExecutionInput.healthCheck?.port ??
                            null,
                        network:
                            runtimeExecutionInput.deployment.network ?? null,
                        deploymentName:
                            runtimeRunnerOptions?.runner === 'kubernetes'
                                ? (runtimeRunnerOptions.kubernetes
                                      ?.deploymentName ?? null)
                                : null,
                    })
                )
                const refusedDoor = [
                    runtimeDoorOutcome.runtimeDoorProvision,
                    runtimeDoorOutcome.runtimeDoorReconcile,
                ].find((result) => result !== null && !result.ok)
                if (refusedDoor !== undefined && refusedDoor !== null) {
                    await this.appendLog(deploymentId, {
                        level: 'warn',
                        message: `Runtime-door provisioning refused (${refusedDoor.refusalCode ?? 'refused'}): ${refusedDoor.reason ?? 'no reason recorded'}`,
                        phase: 'deploying',
                        step: 'runtime_door',
                        stage: 'container_lifecycle',
                        correlationId:
                            observability?.correlationId ?? deploymentId,
                        traceId: observability?.traceId,
                        spanId: observability?.spanId,
                        metadata: {
                            provider: runtimeDoorTarget.provider,
                            refusalCode: refusedDoor.refusalCode,
                            dependency: refusedDoor.dependency,
                            manualPath: refusedDoor.manualPath,
                            structured: true,
                        },
                    })
                }
            }
            rolloutStarted = true
            const runtimeResult =
                await this.executeRuntimeWithDeployRetryPolicy(
                    deploymentId,
                    runtimeRunnerKind,
                    runtimeExecutionInput,
                    deployRetryPolicy,
                    observability
                )

            // DEPLOY-070: a gate that did not pass must fail the deploy BEFORE the
            // success write, so no row can end `success` on an unverified workload.
            if (!runtimeResult.healthGate.passed) {
                await this.appendLog(deploymentId, {
                    level: 'error',
                    message: 'Readiness health gate failed',
                    phase: 'failed',
                    step: 'readiness_gate',
                    stage: 'health',
                    correlationId: observability?.correlationId ?? deploymentId,
                    metadata: {
                        ...runtimeResult.healthGate,
                        structured: true,
                    },
                })
                throw new RuntimeInvalid({
                    reason: `Readiness health gate did not pass for deployment '${deploymentId}' (mode=${runtimeResult.healthGate.mode})`,
                })
            }

            // DEPLOY-054: the release phase after the new version passed its health gate. A refusal
            // fails the deployment (the throw below marks the row failed) rather than being logged
            // and forgotten: a post-deploy step that did not run leaves the release incomplete.
            if (lifecycleCommands?.postDeployCommand) {
                await this.runLifecycleCommand({
                    deploymentId,
                    phase: 'post_deploy',
                    command: lifecycleCommands.postDeployCommand,
                    image: runtimeResult.containerImage,
                    networkMode: runtimeExecutionInput.deployment.networkMode,
                    environmentVariables: runtimeEnvironmentVariables,
                    timeoutSeconds: lifecycleCommands.timeoutSeconds,
                    observability,
                })
            }

            const deployCompletedAt = new Date()
            const deployDuration = Math.max(
                0,
                deployCompletedAt.getTime() - deployStartedAt.getTime()
            )
            // DEPLOY-005: what the row records is the digest that RAN — the builder's recorded digest
            // when it built one, else whatever the runner could establish for the image it started
            // (a prebuilt tag has no digest before its pull), else the reference's own digest.
            const imageDigest =
                artifact.artifactDigest ??
                runtimeResult.imageDigest ??
                imageDigestFromReference(runtimeResult.containerImage)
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

            const metadata = this.mergeMetadata(deployment.metadata, {
                reachableUrls,
                ...(domainUrl ? { deployedDomainUrl: domainUrl } : {}),
                containerLifecycle: {
                    status: 'started',
                    containerId: runtimeResult.containerId,
                    containerName: runtimeResult.containerName,
                    containerImage: runtimeResult.containerImage,
                    ...(imageDigest === null ? {} : { imageDigest }),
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
                ...(runtimeResult.routeTarget === undefined
                    ? {}
                    : { routeTarget: runtimeResult.routeTarget }),
                healthGate: runtimeResult.healthGate,
                ...(runtimeDoorOutcome === null
                    ? {}
                    : {
                          runtimeDoorProvisioning:
                              summarizeDeploymentRuntimeDoorOutcome(
                                  runtimeDoorOutcome
                              ),
                      }),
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

            // A restore reuses the PREVIOUS deployment's container (that row already owns it and is already
            // `success`); writing this row's status/artifact here would both resurrect the failed attempt and
            // overwrite the artifact it is being kept for.
            if (mode.kind === 'deploy') {
                const persisted =
                    await this.deploymentRepository.persistBuildArtifacts(
                        deploymentId,
                        {
                            deployStartedAt,
                            deployCompletedAt,
                            containerName: runtimeResult.containerName,
                            containerImage: runtimeResult.containerImage,
                            ...(imageDigest === null ? {} : { imageDigest }),
                            domainUrl,
                            healthCheckUrl:
                                runtimeResult.healthGate.healthCheckUrl,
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
                this.emitTransition(
                    deployment.serviceId,
                    deploymentId,
                    deployment.status,
                    'success',
                    'active',
                    100,
                    deployCompletedAt
                )
            }

            await this.appendLog(deploymentId, {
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

            await this.appendLog(deploymentId, {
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

            await this.appendLog(deploymentId, {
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
            // DEPLOY-070: say what the gate actually verified. A container-level or
            // task-level pass is NOT an endpoint pass, and claiming one is what made a
            // broken service look healthy.
            const healthGate = runtimeResult.healthGate
            const endpointVerified =
                healthGate.mode === 'http' ||
                healthGate.mode === 'container_healthcheck' ||
                ((healthGate.mode === 'swarm_task' ||
                    healthGate.mode === 'kubernetes_rollout' ||
                    healthGate.mode === 'nomad_allocation') &&
                    healthGate.healthCheckPath !== null)
            await this.appendLog(deploymentId, {
                level: endpointVerified ? 'info' : 'warn',
                message: endpointVerified
                    ? `Readiness health gate passed (${describeHealthGateMode(healthGate.mode)}${healthGate.healthCheckPath ? ` on ${healthGate.healthCheckPath}` : ''})`
                    : `Readiness health gate passed at ${describeHealthGateMode(healthGate.mode)}; no health check endpoint was probed (the service has no health check configured)`,
                phase: 'health_check',
                step: 'readiness_gate',
                stage: 'health',
                correlationId: observability?.correlationId ?? deploymentId,
                traceId: observability?.traceId,
                spanId: observability?.spanId,
                metadata: {
                    ...healthGate,
                    endpointVerified,
                    structured: true,
                },
            })
            // A4: non-blocking external probe of the deployed domain(s) — the
            // internal health gate proves the container is up; this proves the
            // public URL is actually reachable from the internet. Best-effort.
            if (domainUrl) {
                void this.probeDeployedDomainRun(
                    deploymentId,
                    domainUrl,
                    observability?.correlationId ?? deploymentId,
                    healthCheck.path
                )
            }
            if (mode.kind === 'deploy') {
                await this.appendLog(deploymentId, {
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
            }
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error)
            const metadata = this.mergeMetadata(deployment.metadata, {
                containerLifecycle: {
                    status: 'failed',
                    error: message,
                    failedAt: new Date().toISOString(),
                },
            })

            const failed = await this.deploymentRepository.updateStatus(
                deploymentId,
                'failed',
                metadata
            )
            // A restore or a cancelled attempt leaves the row terminal already; only a transition that
            // actually landed is published.
            if (failed !== null) {
                this.emitTransition(
                    deployment.serviceId,
                    deploymentId,
                    deployment.status,
                    'failed',
                    'failed',
                    100,
                    new Date()
                )
            }
            await this.appendLog(deploymentId, {
                level: 'error',
                // The cause belongs in the line a person reads, not only in metadata the screen drops.
                message: `Container lifecycle failed: ${message}`,
                phase: 'failed',
                step: 'container_lifecycle',
                stage: 'container_lifecycle',
                metadata: {
                    error: message,
                },
            })

            // DEPLOY-071: leave the service on the version that was already serving. The failed row is now
            // recorded as `failed`; restoring ITS previous success must not be blocked by that status, and a
            // restore never triggers a second restore.
            if (mode.kind === 'deploy' && rolloutStarted) {
                await this.restorePreviousHealthyDeployment(
                    deploymentId,
                    result,
                    observability,
                    environment ?? null
                )
            }

            // Workload credential issuance/sync/token-file failures keep their
            // typed error (after the failed row/log are persisted) so callers
            // can distinguish target/sync/file refusals from generic runtime
            // invalid input.
            if (
                error instanceof WorkloadCredentialTargetError ||
                error instanceof WorkloadCredentialSyncError ||
                error instanceof WorkloadTokenFileError
            ) {
                throw error
            }
            throw new RuntimeInvalid({
                reason: `Container lifecycle failed: ${message}`,
            })
        }
    }

    private async executeRuntimeWithDeployRetryPolicy(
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
                return await this.host.run(
                    this.runtimeRunnerRegistry.execute(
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
                await this.appendLog(deploymentId, {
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

                await this.sleep(policy.retryIntervalMs)
            }
        }

        throw lastError instanceof Error
            ? lastError
            : new Error('Deploy phase failed after retry policy exhausted')
    }

    private resolveHealthGateConfig(
        result: Record<string, unknown> | undefined,
        runtimeRunnerOptions?: RuntimeRunnerExecutionOptions | null,
        healthCheck?: ServiceHealthCheckConfig | null
    ): HealthGateConfig {
        const maxRetries =
            runtimeRunnerOptions?.healthCheckMaxRetries ??
            this.getResultNumber(result, 'healthCheckMaxRetries')
        const retryIntervalMs =
            runtimeRunnerOptions?.healthCheckRetryIntervalMs ??
            this.getResultNumber(result, 'healthCheckRetryIntervalMs')
        const resolvedRetryIntervalMs =
            typeof retryIntervalMs === 'number' &&
            Number.isInteger(retryIntervalMs) &&
            retryIntervalMs > 0
                ? retryIntervalMs
                : 2_000
        const configuredMaxRetries =
            typeof maxRetries === 'number' &&
            Number.isInteger(maxRetries) &&
            maxRetries > 0
                ? maxRetries
                : 10
        // DEPLOY-069/070: the service's own healthcheck needs `start period + interval ×
        // (retries + 1)` plus its timeout before it can call a workload unhealthy. Waiting
        // less made the gate pass on a workload whose probe had not even answered once. No
        // port and no command means no healthcheck is installed, so there is nothing extra
        // to wait for.
        const healthcheckAttempts =
            healthCheck !== undefined &&
            healthCheck !== null &&
            (healthCheck.port !== null ||
                (healthCheck.command?.trim().length ?? 0) > 0)
                ? Math.ceil(
                      ((healthCheck.startPeriodSeconds +
                          healthCheck.intervalSeconds *
                              (healthCheck.retries + 1) +
                          healthCheck.timeoutSeconds) *
                          1000) /
                          resolvedRetryIntervalMs
                  ) + 2
                : 0

        return {
            maxRetries: Math.max(configuredMaxRetries, healthcheckAttempts),
            retryIntervalMs: resolvedRetryIntervalMs,
        }
    }

    /**
     * DEPLOY-069/PROJ-047: the health check this deploy is held to. Read from the
     * sealed release manifest's effective config (`services.health_check_*`
     * resolved at plan time); the defaults are the DB defaults, so an attempt
     * sealed before a field existed still behaves like the pre-existing probe:
     * HTTP GET `/health` on 127.0.0.1, every 30s with a 10s timeout, 3 retries
     * and no start period.
     */
    /**
     * The service's published port from the sealed effective config. The probe
     * port is separate (`resolveServiceHealthCheck`); a Kubernetes/Nomad route
     * target must dial the service port.
     */
    private resolveServicePort(deployment: {
        releaseManifest?: unknown
    }): number | null {
        const manifest = isRecord(deployment.releaseManifest)
            ? deployment.releaseManifest
            : null
        const effectiveConfig = isRecord(manifest?.effectiveConfig)
            ? manifest.effectiveConfig
            : null
        return this.validPort(this.getResultNumber(effectiveConfig, 'port'))
    }

    private resolveServiceHealthCheck(deployment: {
        releaseManifest?: unknown
    }): ServiceHealthCheckConfig {
        const manifest = isRecord(deployment.releaseManifest)
            ? deployment.releaseManifest
            : null
        const effectiveConfig = isRecord(manifest?.effectiveConfig)
            ? manifest.effectiveConfig
            : null
        const saved = isRecord(effectiveConfig?.healthCheck)
            ? effectiveConfig.healthCheck
            : null
        const declaredPath = this.getResultString(saved, 'path')
        // No saved path means NO HTTP probe. The old default ('/') turned every TCP
        // service — redis, a database — into an HTTP probe of its own port, which can
        // only fail. A service that wants a probe saves the path.
        const path =
            declaredPath === null
                ? ''
                : declaredPath.startsWith('/')
                  ? declaredPath
                  : `/${declaredPath}`
        const declaredPort = this.getResultNumber(effectiveConfig, 'port')
        const declaredProbePort = this.getResultNumber(saved, 'port')
        const port =
            this.validPort(declaredProbePort) ?? this.validPort(declaredPort)
        const declaredMethod = this.getResultString(saved, 'method')
        const method =
            declaredMethod === 'HEAD' || declaredMethod === 'POST'
                ? declaredMethod
                : 'GET'
        const scheme =
            this.getResultString(saved, 'scheme') === 'https' ? 'https' : 'http'
        const declaredHost = this.getResultString(saved, 'host')
        const startPeriodSeconds = this.nonNegativeIntegerOrDefault(
            this.getResultNumber(saved, 'startPeriodSeconds'),
            DEFAULT_HEALTH_CHECK_START_PERIOD_SECONDS
        )
        const expectedStatus = this.getResultNumber(saved, 'expectedStatus')
        const expectedText = this.getResultString(saved, 'expectedText')
        const command = this.getResultString(saved, 'command')

        return {
            path,
            port,
            intervalSeconds: this.positiveIntegerOrDefault(
                this.getResultNumber(saved, 'intervalSeconds'),
                DEFAULT_HEALTH_CHECK_INTERVAL_SECONDS
            ),
            timeoutSeconds: this.positiveIntegerOrDefault(
                this.getResultNumber(saved, 'timeoutSeconds'),
                DEFAULT_HEALTH_CHECK_TIMEOUT_SECONDS
            ),
            retries: this.positiveIntegerOrDefault(
                this.getResultNumber(saved, 'retries'),
                DEFAULT_HEALTH_CHECK_RETRIES
            ),
            method,
            scheme,
            host: declaredHost?.trim() ?? DEFAULT_HEALTH_CHECK_HOST,
            startPeriodSeconds,
            expectedStatus:
                expectedStatus !== null &&
                Number.isInteger(expectedStatus) &&
                expectedStatus >= 100 &&
                expectedStatus <= 599
                    ? expectedStatus
                    : null,
            expectedText,
            command,
        }
    }

    private validPort(value: number | null): number | null {
        return value !== null &&
            Number.isInteger(value) &&
            value > 0 &&
            value <= 65_535
            ? value
            : null
    }

    private positiveIntegerOrDefault(
        value: number | null,
        fallback: number
    ): number {
        return typeof value === 'number' && Number.isInteger(value) && value > 0
            ? value
            : fallback
    }

    /** `0` is a real value (no start period), so only negative/non-integers fall back. */
    private nonNegativeIntegerOrDefault(
        value: number | null,
        fallback: number
    ): number {
        return typeof value === 'number' &&
            Number.isInteger(value) &&
            value >= 0
            ? value
            : fallback
    }

    private resolveDeployPhaseRetryPolicy(
        result: Record<string, unknown> | undefined
    ): DeployPhaseRetryPolicy {
        const maxRetries = this.getResultNumber(
            result,
            'deployHealthCheckMaxRetries'
        )
        const retryIntervalMs = this.getResultNumber(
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

    private resolveRuntimeRunnerKind(
        result: Record<string, unknown> | undefined
    ): string {
        const runtimeRunner = this.getResultString(result, 'runtimeRunner')
        const buildRunner = this.getResultString(result, 'buildRunner')
        return runtimeRunner ?? buildRunner ?? 'docker'
    }

    private resolveStorageBinding(
        result: Record<string, unknown> | undefined
    ): DeploymentStorageBinding | null {
        const parsedStorageBinding = deploymentStorageBindingSchema.safeParse(
            result?.storageBinding
        )
        return parsedStorageBinding.success ? parsedStorageBinding.data : null
    }

    /**
     * C10: the boundary network sealed into the release manifest at trigger time. A
     * hand-edited or legacy manifest without `effectiveConfig.network` keeps today's
     * platform defaults rather than inventing an egress mode.
     */
    private resolveWorkloadNetwork(
        releaseManifest: unknown
    ): RuntimeWorkloadNetworkSettings | null {
        const manifest = isRecord(releaseManifest) ? releaseManifest : null
        const config =
            manifest !== null && isRecord(manifest.effectiveConfig)
                ? manifest.effectiveConfig
                : null
        const raw = isRecord(config?.network) ? config.network : null
        const egress = isRecord(raw?.egress) ? raw.egress : null
        if (egress === null) return null
        const mode =
            egress.mode === 'static' || egress.mode === 'none'
                ? egress.mode
                : 'platform'
        const stringList = (value: unknown): string[] =>
            Array.isArray(value)
                ? value.filter(
                      (entry): entry is string =>
                          typeof entry === 'string' && entry.trim() !== ''
                  )
                : []
        return {
            egress: {
                mode,
                interfaceName:
                    typeof egress.interfaceName === 'string' &&
                    egress.interfaceName.trim() !== ''
                        ? egress.interfaceName
                        : 'eth0',
                subnet:
                    typeof egress.subnet === 'string' &&
                    egress.subnet.trim() !== ''
                        ? egress.subnet
                        : null,
                staticDestinations: stringList(egress.staticDestinations),
                dnsResolvers: stringList(egress.dnsResolvers),
            },
            range:
                typeof raw?.range === 'string' && raw.range.trim() !== ''
                    ? raw.range
                    : null,
            dnsSuffix:
                typeof raw?.dnsSuffix === 'string' &&
                raw.dnsSuffix.trim() !== ''
                    ? raw.dnsSuffix
                    : null,
        }
    }

    /**
     * DEPLOY-054: the release phase, read from the worker's plan payload. Absent for a rollback
     * or a replay — those do not run migrations, because the schema they target is the one the
     * recorded image already expects.
     */
    private resolveLifecycleCommands(
        result: Record<string, unknown> | undefined
    ): ResolvedDeploymentLifecycleCommands | null {
        const raw = isRecord(result?.lifecycleCommands)
            ? result.lifecycleCommands
            : null
        const preDeployCommand = this.getResultString(raw, 'preDeployCommand')
        const postDeployCommand = this.getResultString(raw, 'postDeployCommand')
        // A policy with no command is still a release phase: it decides whether
        // the attempt may continue and whether a snapshot has to be taken.
        const preDeploySnapshot = raw?.preDeploySnapshot === true
        const requirePreDeployMigration =
            raw?.requirePreDeployMigration === true
        if (
            !preDeployCommand &&
            !postDeployCommand &&
            !preDeploySnapshot &&
            !requirePreDeployMigration
        ) {
            return null
        }
        const timeoutSeconds = this.getResultNumber(raw, 'timeoutSeconds')

        return {
            preDeployCommand,
            postDeployCommand,
            timeoutSeconds:
                timeoutSeconds !== null &&
                Number.isInteger(timeoutSeconds) &&
                timeoutSeconds > 0
                    ? timeoutSeconds
                    : DEFAULT_LIFECYCLE_COMMAND_TIMEOUT_SECONDS,
            preDeploySnapshot,
            requirePreDeployMigration,
        }
    }

    /**
     * Runs ONE release-phase command in a one-shot container off the deployment's image, records
     * its output (redacted) and refuses the deployment when it does not succeed.
     *
     * The refusal is what makes this a release phase instead of a side effect: a pre-deploy failure
     * happens before any new container exists or any route is touched, so the previous version
     * keeps serving; a post-deploy failure fails the attempt after the new version came up.
     */
    private async runLifecycleCommand(input: {
        deploymentId: string
        phase: 'pre_deploy' | 'post_deploy'
        command: string
        image: string | null
        networkMode?: string | undefined
        environmentVariables: Record<string, string> | null
        timeoutSeconds: number
        observability?: DeploymentObservabilityContext | null
    }): Promise<void> {
        const phaseLabel =
            input.phase === 'pre_deploy' ? 'pre-deploy' : 'post-deploy'
        const secrets = Object.values(input.environmentVariables ?? {})
        const command = redactSecrets(input.command, secrets)
        const image = input.image?.trim()

        if (!image) {
            throw new RuntimeInvalid({
                reason: `Deployment '${input.deploymentId}' has a ${phaseLabel} command but no container image to run it in`,
            })
        }

        await this.appendLog(input.deploymentId, {
            level: 'info',
            message: `Running ${phaseLabel} command`,
            phase: input.phase,
            step: `${input.phase}_command_start`,
            stage: 'lifecycle_command',
            correlationId:
                input.observability?.correlationId ?? input.deploymentId,
            traceId: input.observability?.traceId,
            spanId: input.observability?.spanId,
            metadata: {
                command,
                image,
                timeoutSeconds: input.timeoutSeconds,
                structured: true,
            },
        })

        const result = await this.host.run(
            this.deploymentCommand.run({
                deploymentId: input.deploymentId,
                phase: input.phase,
                image,
                command: input.command,
                networkMode: input.networkMode,
                environmentVariables: input.environmentVariables ?? undefined,
                timeoutMs: input.timeoutSeconds * 1_000,
            })
        )

        const output = redactSecrets(result.logs, secrets).trim()
        await this.appendLog(input.deploymentId, {
            level: result.timedOut || result.exitCode !== 0 ? 'error' : 'info',
            message:
                output.length > 0
                    ? output
                    : `${phaseLabel} command produced no output`,
            phase: result.timedOut ? 'failed' : input.phase,
            step: `${input.phase}_command_output`,
            stage: 'lifecycle_command',
            correlationId:
                input.observability?.correlationId ?? input.deploymentId,
            traceId: input.observability?.traceId,
            spanId: input.observability?.spanId,
            metadata: {
                exitCode: result.exitCode,
                timedOut: result.timedOut,
                durationMs: result.durationMs,
                structured: true,
            },
        })

        if (result.timedOut) {
            throw new RuntimeInvalid({
                reason: `${phaseLabel} command timed out after ${String(input.timeoutSeconds)}s; refusing to continue the deployment. Its output is in the deployment logs.`,
            })
        }
        if (result.exitCode !== 0) {
            throw new RuntimeInvalid({
                reason: `${phaseLabel} command exited with code ${String(result.exitCode)}; refusing to continue the deployment. Its output is in the deployment logs.`,
            })
        }

        // DEPLOY-054: the release phase ran, so a manifest read by a rollback plan knows the
        // schema moved with this attempt (IDEA-055 reads this flag). Merged into the sealed
        // manifest the same way the artifact digest is (`recordReleaseArtifact`).
        if (input.phase === 'pre_deploy') {
            await this.deploymentRepository.recordSchemaMigration(
                input.deploymentId,
                {
                    command,
                    ranAt: new Date().toISOString(),
                    exitCode: result.exitCode,
                }
            )
        }
    }

    private resolveRuntimeRunnerOptions(
        result: Record<string, unknown> | undefined
    ): RuntimeRunnerExecutionOptions | null {
        const parsedRuntimeRunnerOptions = runtimeRunnerOptionsSchema.safeParse(
            result?.runtimeRunnerOptions
        )
        return parsedRuntimeRunnerOptions.success
            ? parsedRuntimeRunnerOptions.data
            : null
    }

    private resolveRuntimeConvergenceConfig(
        runtimeRunnerOptions?: RuntimeRunnerExecutionOptions | null
    ): RuntimeConvergenceConfigResolution {
        const optionTraefik = runtimeRunnerOptions?.traefikSyncMaxAttempts
        const optionDelay = runtimeRunnerOptions?.convergenceRetryBaseDelayMs

        const traefikSyncMaxAttempts =
            this.normalizePositiveInteger(optionTraefik) ?? 3
        const retryBaseDelayMs =
            this.normalizePositiveInteger(optionDelay) ?? 250

        return {
            config: {
                traefikSyncMaxAttempts,
                retryBaseDelayMs,
            },
            source: {
                traefikSyncMaxAttempts:
                    this.resolveConvergenceSource(optionTraefik),
                retryBaseDelayMs: this.resolveConvergenceSource(optionDelay),
            },
        }
    }

    /**
     * DEPLOY-063: a secret the operator created in swarm is mounted BY REFERENCE — the platform never
     * sees, stores or logs its value. The saved service's `secretRefs` names them; the swarm runner
     * mounts `/run/secrets/<name>` and fails loudly when one is missing (it used to receive nothing).
     */
    private resolveSwarmSecretRefs(releaseManifest: unknown): string[] | null {
        const manifest = isRecord(releaseManifest) ? releaseManifest : null
        const config =
            manifest !== null && isRecord(manifest.effectiveConfig)
                ? manifest.effectiveConfig
                : null
        const refs = config?.secretRefs
        if (!Array.isArray(refs)) return null
        const names = refs.filter(
            (ref): ref is string =>
                typeof ref === 'string' && ref.trim().length > 0
        )
        return names.length > 0 ? names : null
    }

    private resolveCredentialTargetNodeIds(
        result: Record<string, unknown> | undefined
    ): {
        targetNodeIds?: readonly string[]
        placementNodeIds?: readonly string[]
    } {
        const readIds = (key: string): readonly string[] | undefined => {
            const raw = result?.[key]
            if (!Array.isArray(raw)) return undefined
            return raw
                .filter(
                    (entry): entry is string =>
                        typeof entry === 'string' && entry.trim().length > 0
                )
                .map((entry) => entry.trim())
        }
        const targetNodeIds = readIds('targetNodeIds')
        const placementNodeIds = readIds('placementNodeIds')
        return {
            ...(targetNodeIds === undefined ? {} : { targetNodeIds }),
            ...(placementNodeIds === undefined ? {} : { placementNodeIds }),
        }
    }

    private async resolveExecutorOptions(
        runtimeRunnerOptions: RuntimeRunnerExecutionOptions | null,
        customRunCommand: string | null,
        runtimeEnvironmentVariables: Record<string, string> | null,
        secretRefs: readonly string[] | null = null,
        identity: {
            deploymentId: string
            serviceId: string
            projectId: string | null
            environment: string | null
            environmentId: string | null
        },
        result: Record<string, unknown> | undefined = undefined
    ) {
        const startupCommand =
            customRunCommand ?? runtimeRunnerOptions?.startupCommand
        const hasSecretRefs = secretRefs !== null && secretRefs.length > 0

        // The workload's runtime-door identity is issued HERE, on the
        // executorOptions copy only — the runner-only path. Issuance mints the
        // workload token, rotates any prior active credential for this workload
        // (retiring overlap <= 72h), persists the hash + claims projection
        // transactionally in Postgres and pushes one node-local projection
        // snapshot per resolved target node over its ADMIN socket. Missing
        // secret, unavailable DB, empty/unresolved target nodes or unavailable
        // sync all throw typed errors here: this attempt is inside the
        // lifecycle try, so it fails loudly instead of launching a workload
        // with no scoped runtime identity.
        const explicitTargets = this.resolveCredentialTargetNodeIds(result)
        let placementNodeIds = explicitTargets.placementNodeIds
        if (
            explicitTargets.targetNodeIds === undefined &&
            placementNodeIds === undefined
        ) {
            let persistedPlacement: readonly string[] | null | undefined
            try {
                persistedPlacement = await this.resolveCredentialPlacement(
                    identity.deploymentId
                )
            } catch (error) {
                if (
                    error instanceof WorkloadCredentialTargetError ||
                    error instanceof WorkloadCredentialSyncError
                ) {
                    throw error
                }
                throw new WorkloadCredentialSyncError({
                    reason: `could not resolve placement for deployment '${identity.deploymentId}': ${
                        error instanceof Error && error.message.length > 0
                            ? error.message
                            : 'the placement resolver is unavailable'
                    }`,
                })
            }
            if (
                persistedPlacement !== null &&
                persistedPlacement !== undefined
            ) {
                placementNodeIds = persistedPlacement
            }
        }
        const issued = await this.workloadTokenService.issueForDeployment({
            serviceId: identity.serviceId,
            deploymentId: identity.deploymentId,
            projectId: identity.projectId,
            environment: identity.environment ?? '',
            environmentId: identity.environmentId,
            ...(explicitTargets.targetNodeIds === undefined
                ? {}
                : { targetNodeIds: explicitTargets.targetNodeIds }),
            ...(placementNodeIds === undefined ? {} : { placementNodeIds }),
        })
        const token = issued.token

        // Token-file delivery: write the 0400 per-deployment token file into a
        // host directory mounted read-only at /run/deployer-runtime, preserving
        // the previous token for rotation overlap. A write failure is a typed
        // WorkloadTokenFileError and fails the deployment loudly (never
        // swallowed). The file is the ONLY delivery path: no raw token env is
        // injected, and any user-supplied DEPLOYER_RUNTIME_TOKEN is stripped.
        const baseDir = (
            this.workloadCredentialOptions.tokenFileBaseDir ??
            defaultWorkloadTokenBaseDir
        )()
        const tokenDir = workloadTokenHostDirectory({
            baseDir,
            deploymentId: identity.deploymentId,
            serviceId: identity.serviceId,
        })
        const uid = parseTokenFileOwner(
            this.workloadCredentialOptions.tokenFileUid,
            'NODE_AGENT_SOCKET_UID',
            DEFAULT_WORKLOAD_UID
        )
        const gid = parseTokenFileOwner(
            this.workloadCredentialOptions.tokenFileGid,
            'NODE_AGENT_SOCKET_GID',
            DEFAULT_WORKLOAD_GID
        )
        const tokenFile = new WorkloadTokenFileService({
            path: join(tokenDir, 'token'),
        })
        await tokenFile.write({
            token,
            generation: issued.credential.generation,
            rotatePrevious: true,
            uid,
            gid,
        })
        const delivery = planWorkloadTokenFileDelivery({
            sourceDir: tokenDir,
            uid,
            gid,
        })

        // ALWAYS mint, even when the workload configured no env/command/secret
        // refs of its own: the node-agent door is disabled by default, so an
        // unused scoped token is low-risk, while skipping the mint would leave
        // a workload that later enables the door holding no identity.
        //
        // Precedence: the injected DEPLOYER_* vars spread LAST over a COPY of
        // the user's env map, so they win over any user-supplied values for
        // the same keys in that base map (both runners receive this map as
        // their base user env). DEPLOYER_RUNTIME_TOKEN is never injected or
        // forwarded: the token file is the only delivery path. The shared
        // upstream map (`runtimeEnvironmentVariables`, also fed to the
        // pre/post-deploy lifecycle containers) is never mutated —
        // lifecycle/migration containers must not receive the workload token.
        const baseEnvironmentVariables: Record<string, string> = {
            ...(runtimeEnvironmentVariables ?? {}),
        }
        delete baseEnvironmentVariables.DEPLOYER_RUNTIME_TOKEN
        const environmentVariables: Record<string, string> = {
            ...baseEnvironmentVariables,
            ...delivery.env,
            DEPLOYER_RUNTIME_SOCKET: NODE_AGENT_RUNTIME_SOCKET,
            DEPLOYER_PLATFORM: 'deployer',
            DEPLOYER_RUNTIME_PROTOCOL: '1',
            DEPLOYER_SERVICE_ID: identity.serviceId,
            DEPLOYER_PROJECT_ID: identity.projectId ?? '',
            DEPLOYER_ENVIRONMENT: identity.environment ?? '',
        }

        return {
            executorOptions: {
                ...(startupCommand ? { startupCommand } : {}),
                environmentVariables,
                ...(hasSecretRefs ? { secretRefs: [...secretRefs] } : {}),
            },
            tokenFileMount: delivery.mount,
        }
    }

    private resolveRuntimeEnvironmentVariables(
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

    private resolveConvergenceSource(
        runtimeOption: number | undefined
    ): RuntimeConvergenceSource {
        if (this.normalizePositiveInteger(runtimeOption) !== null) {
            return 'runtimeRunnerOptions'
        }
        return 'default'
    }

    private normalizePositiveInteger(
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

    private extractArtifactResult(
        result: Record<string, unknown> | undefined
    ): BuildArtifactResult {
        const containerImage = this.getResultString(result, 'containerImage')
        const containerName = this.getResultString(result, 'containerName')
        const artifactDigest = this.getResultString(result, 'artifactDigest')
        const buildLogsUrl = this.getResultString(result, 'buildLogsUrl')
        const artifactSizeBytes = this.getResultNumber(
            result,
            'artifactSizeBytes'
        )

        return {
            containerImage,
            containerName,
            artifactDigest,
            artifactSizeBytes,
            buildLogsUrl,
        }
    }

    private getResultString(
        result: Record<string, unknown> | null | undefined,
        key: string
    ): string | null {
        const value = result?.[key]
        return typeof value === 'string' && value.trim().length > 0
            ? value
            : null
    }

    private getResultNumber(
        result: Record<string, unknown> | null | undefined,
        key: string
    ): number | null {
        const value = result?.[key]
        return typeof value === 'number' && Number.isFinite(value)
            ? value
            : null
    }

    private getResultDate(
        result: Record<string, unknown> | undefined,
        key: string
    ): Date | undefined {
        const raw = this.getResultString(result, key)
        if (!raw) {
            return undefined
        }

        const parsed = new Date(raw)
        return Number.isNaN(parsed.getTime()) ? undefined : parsed
    }

    private sleep(delayMs: number): Promise<void> {
        return new Promise((resolve) => {
            setTimeout(resolve, delayMs)
        })
    }

    /**
     * A4: best-effort external probe of a deployed domain. Records the result
     * into the deployment metadata (`externalReachability`) and a log line.
     * Never blocks the deployment.
     */
    probeDeployedDomain(
        deploymentId: string,
        url: string,
        correlationId: string,
        /** DEPLOY-069: the service's configured path, not a hardcoded `/health`. */
        healthCheckPath: string = DEFAULT_HEALTH_CHECK_PATH
    ) {
        return attempt(() =>
            this.probeDeployedDomainRun(
                deploymentId,
                url,
                correlationId,
                healthCheckPath
            )
        )
    }

    private async probeDeployedDomainRun(
        deploymentId: string,
        url: string,
        correlationId: string,
        /** DEPLOY-069: the service's configured path, not a hardcoded `/health`. */
        healthCheckPath: string = DEFAULT_HEALTH_CHECK_PATH
    ): Promise<void> {
        try {
            const probeUrl = `${url.replace(/\/$/, '')}${
                healthCheckPath.startsWith('/')
                    ? healthCheckPath
                    : `/${healthCheckPath}`
            }`
            const start = Date.now()
            // The domain is user-supplied: public targets only, no redirects, result stored in the logs.
            const resp = await this.host.runUnwrapped(
                this.egress.external({ url: probeUrl }, { timeoutMs: 10_000 })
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
            const current = await this.getDeploymentById(deploymentId)
            await this.deploymentRepository.persistBuildArtifacts(
                deploymentId,
                {
                    metadata: this.mergeMetadata(current.metadata, {
                        externalReachability: result,
                    }),
                }
            )
            await this.appendLog(deploymentId, {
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
            await this.appendLog(deploymentId, {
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

    private mergeMetadata(
        current: Record<string, unknown> | null,
        patch: Record<string, unknown>
    ): Record<string, unknown> {
        return {
            ...(current ?? {}),
            ...patch,
        }
    }

    /**
     * C07: refuse a rollout that would cross the project or service storage
     * ceiling. Runs after the artifact is known (its bytes are part of the
     * project's storage) and before the container is created.
     */
    private async assertStorageCapacity(
        deployment: { readonly serviceId: string },
        artifact: BuildArtifactResult
    ): Promise<void> {
        const seed =
            await this.deploymentRepository.getRuntimeConfigurationSeed(
                deployment.serviceId
            )
        if (seed === null) return
        const policy = projectQuotaFromSettings(
            seed.projectSettings,
            seed.plan?.entitlements ?? null
        )
        const serviceLimit = serviceStorageLimitBytes(seed.projectSettings)
        const projectUsed =
            policy.storageBytes !== null &&
            typeof this.deploymentRepository.getProjectStorageBytes ===
                'function'
                ? await this.deploymentRepository.getProjectStorageBytes(
                      seed.projectId
                  )
                : null
        const serviceUsed =
            typeof this.deploymentRepository.getServiceStorageBytes ===
            'function'
                ? await this.deploymentRepository.getServiceStorageBytes(
                      deployment.serviceId
                  )
                : null
        const builderConfig = isRecord(seed.service.builderConfig)
            ? seed.service.builderConfig
            : {}
        const hasVolumes =
            (Array.isArray(builderConfig.volumeMounts) &&
                builderConfig.volumeMounts.length > 0) ||
            (Array.isArray(builderConfig.volumes) &&
                builderConfig.volumes.length > 0)
        // A new volume has no measurement yet: reserve its configured service
        // cap so the first write cannot silently cross the ceiling.
        const newVolumeBytes =
            hasVolumes && serviceUsed === null ? serviceLimit : null
        const violation = evaluateStorageQuota({
            projectLimitBytes: policy.storageBytes,
            serviceLimitBytes: serviceLimit,
            projectUsedBytes: projectUsed,
            serviceUsedBytes: serviceUsed,
            artifactBytes: artifact.artifactSizeBytes,
            newVolumeBytes,
        })
        if (violation !== null) {
            throw new RuntimeQuotaExceeded({
                resource: 'storage',
                requested: violation.requested,
                limit: violation.limit,
                reason: violation.reason,
            })
        }
    }

    private async getDeploymentById(deploymentId: string) {
        const deployment =
            await this.deploymentRepository.findById(deploymentId)
        if (!deployment) {
            throw new RuntimeNotFound({
                reason: `Deployment with id '${deploymentId}' not found`,
            })
        }
        return deployment
    }
}

/**
 * The public surface of the implementation is the contract: every body lives in the class above, so the
 * shape cannot drift from it. Private helpers and fields are excluded by keyof.
 */
type PublicSurface<T> = { [K in keyof T]: T[K] }
export type DeploymentExecutionWorkflowShape =
    PublicSurface<DeploymentExecutionWorkflowImpl>

export class DeploymentExecutionWorkflow extends Context.Service<
    DeploymentExecutionWorkflow,
    DeploymentExecutionWorkflowShape
>()('runtime/DeploymentExecutionWorkflow') {
    static readonly live = DeploymentExecutionWorkflowImpl
}

/**
 * DEPLOY-070: the human half of a health gate result — the workflow log names what
 * ran instead of always saying "health gate passed".
 */
function describeHealthGateMode(mode: HealthGateMode): string {
    switch (mode) {
        case 'http':
            return 'HTTP probe'
        case 'container_healthcheck':
            return 'container healthcheck'
        case 'swarm_task':
            return 'task level'
        case 'kubernetes_rollout':
            return 'Kubernetes rollout'
        case 'nomad_allocation':
            return 'Nomad allocation'
        default:
            return 'container level'
    }
}
