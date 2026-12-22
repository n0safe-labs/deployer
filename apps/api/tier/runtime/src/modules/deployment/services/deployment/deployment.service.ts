import { createHash, randomUUID } from 'crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { Logger } from '@nestjs/common'
import { Context, Duration, Effect, Result, Stream } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import type { PlatformRole, ProjectRole } from '@deployer/auth'
import { roleGrants } from '@deployer/auth/authz'
import type {
    DeploymentStatus,
    DeploymentLog,
    DeploymentCompileRollbackEdgesInput,
    DeploymentCompiledPlan,
    DeploymentCompiledPlanSnapshot,
    DeploymentDeadLetterJob,
    DeploymentDeadLetterListInput,
    DeploymentDeadLetterListResult,
    DeploymentDeadLetterReplayInput,
    DeploymentDeadLetterReplayResult,
    DeploymentExecutionCancelInput,
    DeploymentExecutionCheckpoint,
    DeploymentExecutionResumeInput,
    DeploymentNodeLifecycleEvent,
    DeploymentNodeLifecycleEventEmitInput,
    DeploymentNodeLifecycleEventListInput,
    DeploymentPhaseTransition,
    DeploymentPhaseTransitionApplyInput,
    DeploymentPhaseTransitionValidationInput,
    DeploymentPhaseTransitionValidationResult,
    DeploymentPlanCompileInput,
    DeploymentQueueClaimInput,
    DeploymentQueueClaimResult,
    DeploymentQueueCompleteInput,
    DeploymentQueueEnqueueInput,
    DeploymentQueueEnqueueResult,
    DeploymentQueueFailInput,
    DeploymentQueueHeartbeatInput,
    DeploymentQueueHeartbeatResult,
    DeploymentQueueJob,
    DeploymentQueueListInput,
    DeploymentQueueListResult,
    DeploymentQueueTransitionResult,
    DeploymentRetryPolicy,
    DeploymentRetryPolicyListInput,
    DeploymentRetryPolicyResolveInput,
    DeploymentRetryPolicyUpdateInput,
    DeploymentTemplateProvenance,
    DeploymentTemplateProvenanceUpsertInput,
    DeploymentCreateCompiledPlanSnapshotInput,
    DeploymentStreamEventType,
    PromotionRole,
    SecurityScanStatus,
} from '@deployer/contracts-entities'
import { resolveNodeId } from '@deployer/env'
import type { EffectHostShape } from '@deployer/nest-effect'
import type {
    DeploymentApproval,
    DeploymentApprovalStatus,
} from '@deployer/runtime-contracts/modules/deployment/approval'
import type {
    DeploymentCanaryStatus,
    DeploymentCanaryWindow,
} from '@deployer/runtime-contracts/modules/deployment/canary'
import type { DeploymentTriggerInput } from '@deployer/runtime-contracts/modules/deployment/crud'
import type { DeploymentTriggerSource } from '@deployer/runtime-contracts/modules/deployment/crud'
import type {
    DeploymentDryRunInput,
    DeploymentDryRunResult,
} from '@deployer/runtime-contracts/modules/deployment/dry-run'
import type { DeploymentListInput } from '@deployer/runtime-contracts/modules/deployment/list'
import type {
    DeploymentProgressEvent,
    DeploymentQueryEvent,
    DeploymentStreamListInput,
    ServiceDeploymentEvent,
} from '@deployer/runtime-contracts/modules/deployment/stream'
import type { ApprovalGuardShape } from '@deployer/shared/core/modules/approval/approval.guard'
import type {
    RequestedEnvironment,
    ResolvedRuntimeConfiguration,
} from '@deployer/shared/core/modules/configuration/schemas/runtime-configuration.schema'
import type { RuntimeConfigurationAccessorServiceShape } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'
import type { DeploymentStateMachineScopeConfigInput } from '@deployer/shared/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service'
import type { DeploymentStateMachineShape } from '@deployer/shared/core/modules/deployment/services/deployment-provider-builder-runner-state-machine.service'
import type { PreviewEnvOverlayServiceShape } from '@deployer/shared/core/modules/deployment/services/preview-env-overlay.service'
import type { DomainRoutingService } from '@deployer/shared/core/modules/domain/services/domain-routing/domain-routing.service'
import type { CoreEventSyncServiceShape } from '@deployer/shared/core/modules/events/index'
import type { LocalEventOutboxRepositoryShape } from '@deployer/shared/core/modules/events/outbox/local-event-outbox.repository'
import {
    evaluateMaintenanceDeployment,
    maintenanceWindowDefinitionOf,
    type MaintenanceDeploymentDecision,
    type NotificationControlRepositoryShape,
} from '@deployer/shared/core/modules/notifications/index'
import type { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import type { TraefikConfigRefresherShape } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

import { attempt } from '@deployer/shared/core/utils/effects'
import {
    DeploymentRefused,
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
    RuntimeQuotaExceeded,
} from '../../../../core/runtime.errors'
import {
    evaluateDeploymentQuota,
    projectQuotaFromSettings,
} from '../../../metering/quota.policy'
import { DEFAULT_UPLOADS_DIR } from '../../../providers/code/upload/services/upload-bundle-registry.service'
import { deploymentTimeout } from '../../deployment-timeout.error'
import {
    buildDeploymentTimeline,
    compareDeploymentTimelines as compareDeploymentTimelinesPure,
} from '../deployment-timeline/deployment-timeline'
import { buildRedeploySourcePlan } from '../deployment-redeploy/deployment-redeploy'
import {
    clampLogText,
    formatLogLine,
    MAX_LOG_DOWNLOAD_BYTES,
} from '../../log-limits'
import {
    DEPLOYMENT_RETRY_POLICIES,
    deploymentRetryPolicyFor,
    deployTimeoutMsFromContext,
    resolveDeployTimeoutMs,
    resolveReleaseConcurrency,
} from '../../queue/deployment-queue-policy/deployment-queue-policy'
import { resolveProjectConcurrencyLimit } from '../../queue/deployment-queue-concurrency/deployment-queue-concurrency'
import { evaluateDeploymentAttemptPolicy } from '../../triggers/release-policy/release-policy.gate'

import {
    approvalLedgerState,
    recordApprovalVote,
} from '../deployment-approval/deployment-approval.ledger'
import {
    APPROVAL_JOB_HOLD_AVAILABLE_AT,
    approvalDecisionProblem,
    approvalExpiryFrom,
    approvalPolicyProblem,
    canDecideDeploymentApproval,
    canUseDeploymentBreakGlass,
    deploymentApprovalNotification,
    DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY,
    isApprovalExpired,
    isApprovalExpiringSoon,
    resolveDeploymentApprovalPolicy,
} from '../deployment-approval/deployment-approval.policy'
import {
    planDeploymentCascade,
    type CascadeDependencyEdge,
} from '../deployment-cascade/deployment-cascade.policy'
import { evaluateFreezePolicy } from '../deployment-freeze/deployment-freeze.policy'
import {
    evaluateDeploymentReleaseGuard,
    releaseGuardMetadata,
    type DeploymentReleaseGuard,
} from '../deployment-release-guard/deployment-release-guard.policy'
import {
    applyResolvedExecutionRules,
    buildReleaseManifest,
    copyReleaseManifestForRetry,
    copyReleaseManifestForRollback,
    hashEnvironmentVariables,
    resolveBuildInputs,
    resolveDeploymentRequest,
} from '../deployment-request-resolution/deployment-request-resolution'
import {
    buildDeploymentPassport,
    verifyDeploymentManifest,
    type DeploymentManifestVerification,
} from '../deployment-manifest/deployment-manifest'
import {
    DeploymentManifestForeign,
    DeploymentManifestMissing,
    DeploymentManifestTampered,
} from '../deployment-manifest/deployment-manifest.errors'
import {
    evaluateDeploymentTriggerPolicy,
    type DeploymentOrigin,
} from '../deployment-trigger/deployment-trigger.policy'
import { dynamicEnvironmentValues } from '../dynamic-environment/dynamic-environment'
import {
    maskDeadLetterForRead,
    maskQueueJobForRead,
    referencedQueueJobPayload,
} from '../environment-references/environment-references'
import {
    resolveBuiltinVariables,
    UnresolvedBuiltinVariable,
} from '../environment-url-references/environment-url-references'
import {
    assertDeploymentPreviewPolicyAllowed,
    assertPreviewForkAllowed,
    assertPreviewRunPolicy,
    previewEnvironmentOverlay,
    resolveDeploymentPreviewPolicy,
    resolvePreviewEnvironmentPolicy,
} from '../preview-environment/preview-environment.policy'
import {
    PreviewDatabaseService,
    type PreviewDatabaseResource,
} from '../preview-run/preview-run.database'
import {
    applyPreviewDependencyBindings,
    assertPreviewRunSafe,
    injectPreviewLinks,
    isOwnedPreviewMode,
    parsePreviewLinkReference,
    parsePreviewRunPlan,
    previewResourceName,
    type PreviewRunDependency,
    type PreviewRunPlan,
} from '../preview-run/preview-run.plan'
import { PreviewTeardownService } from '../preview-teardown/preview-teardown.service'
import {
    deleteDeploymentRuntimeDoor,
    resolveDeploymentRuntimeDoorTarget,
} from '../runtime-door-provisioning/deployment-runtime-door.lifecycle'
import { decidePromotion } from '../promotion-decision/promotion-decision'
import { resolveSecretEnvironment } from '../secret-environment/secret-environment'
import { resolveSecretReferencesInEnvironment } from '../secret-environment/secret-reference-resolution'
import {
    resolveDeploymentDryRun,
    type DeploymentDryRunLiveRelease,
} from '../settings-impact/settings-impact'
import { applySettingsToSavedService } from '../settings-to-service-config/settings-to-service-config'

import type { CodeProviderRegistryShape } from '../../../providers/code/shared/code-provider-registry.service'
import type { UploadBundleRegistryShape } from '../../../providers/code/upload/services/upload-bundle-registry.service'
import type { DeploymentRepositoryPort } from '../../ports/deployment.ports'
import type { DeploymentExecutionWorkflowShape } from '../deployment-execution-workflow/deployment-execution-workflow.service'
import type { DeploymentEventService } from '../../events/deployment-event.service'
import type { DeploymentQueueLifecycleShape } from '../../queue/deployment-queue-lifecycle/deployment-queue-lifecycle.service'
import type { DeploymentRunRepositoryShape } from '../../repositories/deployment-run.repository'
import type { StoragePolicyResolverRegistryShape } from '../../storage/policy/storage-policy-resolver-registry.service'
import type { StorageProviderRegistryShape } from '../../storage/storage-provider-registry.service'

const CANCELLABLE_STATUSES = [
    'pending',
    'awaiting_approval',
    'queued',
    'building',
    'deploying',
] as const

/** The environment a trigger resolved to (DEPLOY-007): a project row, never a bare name. */
type ResolvedEnvironment = {
    id: string
    name: string
    type: RequestedEnvironment
    kind: 'stable' | 'preview' | 'ephemeral'
    /** E04: the paused guard in `resolveDeploymentEnvironment` refuses `false`. */
    isActive: boolean
    requireApproval: boolean
    /** B05: `rules.trafficPolicy.allowCrossRegionFailover` is authoritative for the deploy. */
    rules: Record<string, unknown> | null
}

type StreamReplayInput = {
    replay: boolean
    replayLimit: number
}

type StreamEventWithMeta<T extends object> = T & {
    sequence: number
    cursor: string
    replayed: boolean
    emittedAt: Date
}

const BASE_PHASE_TRANSITIONS: DeploymentPhaseTransition[] = [
    {
        from: 'queued',
        to: 'pulling_source',
        allowed: true,
        guards: ['requiresNoCancellation'],
        reason: null,
    },
    {
        from: 'pulling_source',
        to: 'building',
        allowed: true,
        guards: ['requiresActiveLease'],
        reason: null,
    },
    {
        from: 'building',
        to: 'copying_files',
        allowed: true,
        guards: ['requiresCompiledPlan'],
        reason: null,
    },
    {
        from: 'copying_files',
        to: 'creating_symlinks',
        allowed: true,
        guards: ['requiresCompiledPlan'],
        reason: null,
    },
    {
        from: 'creating_symlinks',
        to: 'updating_routes',
        allowed: true,
        guards: ['requiresRouteSync'],
        reason: null,
    },
    {
        from: 'updating_routes',
        to: 'health_check',
        allowed: true,
        guards: ['requiresRouteSync'],
        reason: null,
    },
    {
        from: 'health_check',
        to: 'active',
        allowed: true,
        guards: ['requiresHealthyDependencies'],
        reason: null,
    },
    { from: 'queued', to: 'failed', allowed: true, guards: [], reason: null },
    {
        from: 'pulling_source',
        to: 'failed',
        allowed: true,
        guards: [],
        reason: null,
    },
    { from: 'building', to: 'failed', allowed: true, guards: [], reason: null },
    {
        from: 'copying_files',
        to: 'failed',
        allowed: true,
        guards: [],
        reason: null,
    },
    {
        from: 'creating_symlinks',
        to: 'failed',
        allowed: true,
        guards: [],
        reason: null,
    },
    {
        from: 'updating_routes',
        to: 'failed',
        allowed: true,
        guards: [],
        reason: null,
    },
    {
        from: 'health_check',
        to: 'failed',
        allowed: true,
        guards: [],
        reason: null,
    },
]

const BASE_RETRY_POLICIES: readonly DeploymentRetryPolicy[] =
    DEPLOYMENT_RETRY_POLICIES

/** The persisted policy cap for a job type, with the built-in seed as read-failure fallback. */
async function retryMaxAttemptsOf(
    host: Pick<EffectHostShape, 'runUnwrapped'>,
    queue: DeploymentQueueLifecycleShape,
    jobType: string
): Promise<number> {
    try {
        const policy = await host.runUnwrapped(
            queue.resolveRetryPolicy(jobType)
        )
        return policy.maxAttempts
    } catch {
        return deploymentRetryPolicyFor(jobType).maxAttempts
    }
}

const DEPLOYMENT_MUTATION_PLATFORM_ROLES: readonly PlatformRole[] = [
    'superAdmin',
    'admin',
    'operator',
]

const READ_PROJECT_ROLES: readonly ProjectRole[] = [
    'owner',
    'maintainer',
    'deployer',
    'member',
]

type DeploymentRunMember = {
    /** The plan key (`db`, `api`, `web`); for a cascade this is the service id. */
    key: string
    serviceId: string
    deploymentId: string
    mode: string
    owned: boolean
    resourceId: string | null
    isRequired: boolean
}

type DeploymentRunWave = {
    index: number
    members: DeploymentRunMember[]
}

type DeploymentRunPlan = {
    runId: string
    kind: 'cascade' | 'preview'
    rootKey: string
    waves: DeploymentRunWave[]
    /** The prepared enqueue input per deployment, so a later wave survives a restart. */
    queue: Record<string, DeploymentQueueEnqueueInput>
    links: Record<string, Record<string, string>>
}

/** The Dockerfile a service named, from its saved provider config (`docker/Dockerfile.web`). */
function dockerfilePathOf(config: unknown): string | null {
    if (typeof config !== 'object' || config === null) return null
    const value = (config as { dockerfilePath?: unknown }).dockerfilePath
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null
}

/**
 * A live subscription must never replay what the caller already asked us to replay.
 *
 * `subscribe$` replays its journal by default: persisted rows AND the in-memory buffer, both
 * bounded by `replayLimit`. The deployment streams replay from the DATABASE (the source of
 * truth for the log window and the deployment row), so a live subscriber with either replay
 * on received every recent event twice. `includePersisted: false` removes the persisted half;
 * `replayLimit: 0` removes the in-memory half. The explicit replay is the only replay.
 */
const LIVE_EVENTS_ONLY = {
    includePersisted: false,
    replayLimit: 0,
} as const

/**
 * How many event identities one stream remembers.
 *
 * A query stream can subscribe to the same deployment through `statusChanged` (by
 * deployment id) and `serviceStatusChanged` (by service), so one transition can arrive on
 * two channels. The widest replay the contract allows is 500 events; 2 000 leaves room for
 * a live tail without the set growing with the stream's lifetime.
 */
const STREAM_DEDUPE_LIMIT = 2_000

/** The per-deployment terminal progress event, from the persisted row. */
function terminalProgressEventFor(deployment: {
    status: DeploymentStatus
    errorMessage?: string | null
    metadata?: Record<string, unknown> | null
}): DeploymentProgressEvent | null {
    if (deployment.status === 'success') {
        return { type: 'completed' }
    }
    if (deployment.status === 'failed') {
        return {
            type: 'failed',
            ...(deployment.errorMessage
                ? { errorMessage: deployment.errorMessage }
                : {}),
        }
    }
    if (deployment.status === 'cancelled') {
        const reason = deployment.metadata?.cancelReason
        return {
            type: 'cancelled',
            ...(typeof reason === 'string' ? { reason } : {}),
        }
    }
    return null
}

/** The terminal event a live status transition announces (cancel has its own event). */
function terminalProgressEventForStatus(
    status: DeploymentStatus
): DeploymentProgressEvent | null {
    if (status === 'success') return { type: 'completed' }
    if (status === 'failed') return { type: 'failed' }
    return null
}

/** The service-scoped terminal event a live status transition announces. */
function terminalServiceEventForStatus(
    deploymentId: string,
    status: DeploymentStatus
): ServiceDeploymentEvent | null {
    if (status === 'success') {
        return { type: 'deploymentCompleted', deploymentId }
    }
    if (status === 'failed') {
        return { type: 'deploymentFailed', deploymentId }
    }
    return null
}

type DeploymentRecord = NonNullable<
    Awaited<
        ReturnType<
            Context.Service.Shape<typeof DeploymentRepositoryPort>['findById']
        >
    >
>
type CreatedDeployment = Awaited<
    ReturnType<Context.Service.Shape<typeof DeploymentRepositoryPort>['create']>
>

/** The approval rules sealed on the deployment when it was parked. */
function approvalPolicyMetadata(input: {
    allowList: readonly string[]
    delegations: Readonly<Record<string, readonly string[]>>
}): Record<string, unknown> {
    return {
        approvalPolicy: {
            allowList: [...input.allowList],
            delegations: Object.fromEntries(
                Object.entries(input.delegations).map(([delegate, ids]) => [
                    delegate,
                    [...ids],
                ])
            ),
        },
    }
}

/**
 * C02: a failed manifest verification becomes the typed refusal the caller sees.
 * The `reason` already starts with the code (`manifest_tampered: …`), so the client
 * can switch on `code` and the log line is still greppable.
 */
function manifestRefusalOf(
    verification: Extract<DeploymentManifestVerification, { ok: false }>
):
    | DeploymentManifestMissing
    | DeploymentManifestTampered
    | DeploymentManifestForeign {
    switch (verification.code) {
        case 'manifest_missing':
            return new DeploymentManifestMissing({
                reason: verification.reason,
            })
        case 'manifest_foreign':
            return new DeploymentManifestForeign({
                reason: verification.reason,
            })
        case 'manifest_tampered':
            return new DeploymentManifestTampered({
                reason: verification.reason,
            })
    }
}

/** The approval rules sealed on the deployment when it was parked. */
function approvalRulesFromMetadata(
    metadata: Record<string, unknown> | null | undefined
): {
    allowList: readonly string[]
    delegations: Readonly<Record<string, readonly string[]>>
} {
    const policy = isRecord(metadata?.approvalPolicy)
        ? metadata.approvalPolicy
        : null
    const allowList = Array.isArray(policy?.allowList)
        ? [
              ...new Set(
                  policy.allowList.filter(
                      (id): id is string =>
                          typeof id === 'string' && id.length > 0
                  )
              ),
          ]
        : []
    const delegations: Record<string, string[]> = {}
    if (isRecord(policy?.delegations)) {
        for (const [delegate, raw] of Object.entries(policy.delegations)) {
            const ids = Array.isArray(raw)
                ? raw.filter(
                      (id): id is string =>
                          typeof id === 'string' && id.length > 0
                  )
                : typeof raw === 'string' && raw.length > 0
                  ? [raw]
                  : []
            if (ids.length > 0) delegations[delegate] = [...new Set(ids)]
        }
    }
    return { allowList, delegations }
}

/** The canary window the runner persisted, or null when no ramp is running. */
function canaryWindowOf(
    metadata: Record<string, unknown> | null | undefined
): DeploymentCanaryWindow | null {
    const value = metadata?.canary
    if (!isRecord(value)) return null
    const oldContainerName = value.oldContainerName
    const newContainerName = value.newContainerName
    const oldWeight = value.oldWeight
    const newWeight = value.newWeight
    const until = value.until
    if (
        typeof oldContainerName !== 'string' ||
        typeof newContainerName !== 'string' ||
        typeof oldWeight !== 'number' ||
        typeof newWeight !== 'number' ||
        typeof until !== 'string'
    ) {
        return null
    }
    return {
        oldContainerName,
        newContainerName,
        oldWeight,
        newWeight,
        until,
        ...(typeof value.step === 'number' ? { step: value.step } : {}),
        ...(typeof value.totalSteps === 'number'
            ? { totalSteps: value.totalSteps }
            : {}),
        ...(typeof value.requestedWeight === 'number'
            ? { requestedWeight: value.requestedWeight }
            : {}),
        ...(value.state === 'ramping' ||
        value.state === 'promoted' ||
        value.state === 'aborted'
            ? { state: value.state }
            : {}),
        ...(typeof value.startedAt === 'string'
            ? { startedAt: value.startedAt }
            : {}),
        ...(typeof value.updatedAt === 'string'
            ? { updatedAt: value.updatedAt }
            : {}),
    }
}

/**
 * The dynamic source a dry-run names. The trigger contract carries a dynamic
 * ref per provider, not a flat branch/commit, so the same ref is wrapped in the
 * saved provider's shape. An image/upload service has no repository ref here.
 */
function dryRunSourceInput(
    service: {
        providerId: string | null
        providerConfig: Record<string, unknown> | null
    },
    input: {
        branch?: string | undefined
        commitSha?: string | undefined
        tag?: string | undefined
    }
): DeploymentTriggerSource | undefined {
    const branch = input.branch ?? input.tag
    const commitSha = input.commitSha
    if (branch === undefined && commitSha === undefined) return undefined
    const repositoryUrl =
        typeof service.providerConfig?.sourceUrl === 'string'
            ? service.providerConfig.sourceUrl
            : ''
    const refs = {
        ...(branch === undefined ? {} : { branch }),
        ...(commitSha === undefined ? {} : { commitSha }),
    }
    switch (service.providerId) {
        case 'github':
            return { sourceType: 'github', repositoryUrl, ...refs }
        case 'gitlab':
            return { sourceType: 'gitlab', repositoryUrl, ...refs }
        case 'gitea':
            return { sourceType: 'gitea', repositoryUrl, ...refs }
        case 'bitbucket':
            return { sourceType: 'bitbucket', repositoryUrl, ...refs }
        default:
            return undefined
    }
}

/**
 * E04: the trigger source a redeploy re-runs — the recorded source with its
 * commit pinned to the sha the original attempt built, so the branch head
 * moving since then cannot change what gets deployed. Without a coerced
 * recorded source there is nothing to pin, and the trigger path resolves the
 * saved service's source as it does for any source-less trigger.
 */
function redeployTriggerSourceOf(
    recorded: DeploymentTriggerSource | null,
    commitSha: string | null
): DeploymentTriggerSource | undefined {
    if (recorded === null) return undefined
    switch (recorded.sourceType) {
        case 'github':
        case 'gitlab':
        case 'gitea':
        case 'bitbucket':
            return commitSha === null ? recorded : { ...recorded, commitSha }
        default:
            return recorded
    }
}

/**
 * The image-scan verdict the target environment's live release recorded, if any.
 *
 * A dry-run has not scanned the image it would run, so it may not claim a fresh
 * verdict. Showing the last recorded one (and its timestamp) is the honest
 * answer: the user can see whether this image was ever scanned and when.
 */
function lastScanVerdict(
    deployment: { metadata?: Record<string, unknown> | null } | null
): {
    status: SecurityScanStatus
    scannedAt: string | null
    totalFindings: number
    skipReason: string | null
} | null {
    const metadata = deployment?.metadata
    if (!isRecord(metadata) || !isRecord(metadata.securityScan)) return null
    const scan = metadata.securityScan
    const status = scan.status
    if (
        status !== 'blocked' &&
        status !== 'warning' &&
        status !== 'passed' &&
        status !== 'disabled'
    ) {
        return null
    }
    return {
        status,
        scannedAt: typeof scan.scannedAt === 'string' ? scan.scannedAt : null,
        totalFindings:
            typeof scan.totalFindings === 'number' ? scan.totalFindings : 0,
        skipReason:
            typeof scan.skipReason === 'string' ? scan.skipReason : null,
    }
}

/**
 * The deployment core: triggers, cancels, rollbacks and retries, the queue's claim/heartbeat/complete/fail, the
 * compiled plans and execution checkpoints, and the progress streams.
 *
 * The shape includes synchronous stream members (`streamDeploymentEvents` and its siblings): a controller calls
 * them directly, outside an Effect generator, so they cannot yield a tag. The class therefore carries its
 * collaborators as construction dependencies (the module builds it once, as it already does for
 * `DeploymentQueueLifecycle`), and every body lives in this class. There is no ports record, no shape factory and
 * no forwarding: the in-memory provenance/snapshot/checkpoint state is per instance.
 */
export class DeploymentServiceImpl {
    constructor(
        private readonly deploymentRepository: Context.Service.Shape<
            typeof DeploymentRepositoryPort
        >,
        private readonly deploymentEventService: DeploymentEventService,
        private readonly coreEventSyncService: CoreEventSyncServiceShape,
        private readonly codeProviders: CodeProviderRegistryShape,
        private readonly storageProviders: StorageProviderRegistryShape,
        private readonly storagePolicies: StoragePolicyResolverRegistryShape,
        private readonly workflow: DeploymentExecutionWorkflowShape,
        private readonly queue: DeploymentQueueLifecycleShape,
        private readonly deploymentRuns: DeploymentRunRepositoryShape,
        private readonly deploymentStateMachineService: DeploymentStateMachineShape,
        private readonly uploadBundles: UploadBundleRegistryShape,
        private readonly projectAccessService: ProjectAccessService['Service'],
        private readonly domainRoutingService: Context.Service.Shape<
            typeof DomainRoutingService
        >,
        private readonly runtimeConfigurationAccessor: RuntimeConfigurationAccessorServiceShape,
        private readonly previewEnvOverlay: PreviewEnvOverlayServiceShape,
        private readonly ingressRefresher: TraefikConfigRefresherShape,
        private readonly host: Pick<EffectHostShape, 'runUnwrapped'>,
        private readonly approvalGuard: ApprovalGuardShape,
        /**
         * The shared notification outbox. Optional so the service can be built
         * without the notifications module (specs, a stripped runtime); an absent
         * outbox means approvals are recorded but no chat notification is emitted.
         */
        private readonly approvalOutbox?: Pick<
            LocalEventOutboxRepositoryShape,
            'enqueue'
        >,
        /**
         * The operator's maintenance windows, read for the release guard. Optional
         * for the same reason as the outbox: a stripped runtime keeps the freeze
         * calendar and records that no maintenance store was consulted.
         */
        private readonly maintenanceWindows?: Pick<
            NotificationControlRepositoryShape,
            'listMaintenanceWindows'
        >
    ) {}

    private readonly templateProvenanceByDeployment = new Map<
        string,
        DeploymentTemplateProvenance
    >()
    private readonly templateProvenanceByRun = new Map<
        string,
        DeploymentTemplateProvenance[]
    >()
    private readonly compiledSnapshotsById = new Map<
        string,
        DeploymentCompiledPlanSnapshot
    >()
    private readonly compiledSnapshotsByDeployment = new Map<
        string,
        DeploymentCompiledPlanSnapshot[]
    >()
    private readonly compiledSnapshotsByRun = new Map<
        string,
        DeploymentCompiledPlanSnapshot
    >()
    private readonly executionCheckpointsByDeployment = new Map<
        string,
        DeploymentExecutionCheckpoint
    >()
    private readonly executionCheckpointsByRun = new Map<
        string,
        DeploymentExecutionCheckpoint
    >()
    private readonly nodeLifecycleByRun = new Map<
        string,
        DeploymentNodeLifecycleEvent[]
    >()
    /** Provisioner for the databases an owned preview dependency creates. */
    private readonly previewDatabases = new PreviewDatabaseService.live()

    private readonly logger = new Logger('DeploymentService')

    /** Registers the deployment namespace on the shared event sync; it needs nothing to stop. */
    private registerEventNamespace(): void {
        this.coreEventSyncService.registerNamespaceAdapter(
            'deployment',
            ({ definition, replay, replayLimit }) =>
                this.toCoreAdapterStream(definition, replay, replayLimit)
        )
    }

    onModuleInit(): Effect.Effect<void> {
        return Effect.sync(() => {
            this.registerEventNamespace()
        })
    }

    uploadBundle(
        input: { file: File; fileName?: string; serviceId?: string },
        requesterId?: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            // DEPLOY-032: an upload that names its target service is authorised against that
            // service's deploy role. Without a target there is no project to check, so the
            // authenticated session from `requireAuth()` remains the whole gate.
            if (input.serviceId !== undefined && requesterId !== undefined) {
                await this.assertDeploymentServiceAccess(
                    input.serviceId,
                    requesterId,
                    ['owner', 'maintainer', 'deployer'],
                    actorPlatformRole
                )
            }

            const preferredFileName =
                typeof input.fileName === 'string' &&
                input.fileName.trim().length > 0
                    ? input.fileName.trim()
                    : input.file.name
            const normalizedFileName = path.basename(preferredFileName)
            const extension = path.extname(normalizedFileName).toLowerCase()
            const allowedExtensions = new Set(['.zip', '.tar', '.tgz', '.gz'])

            if (!allowedExtensions.has(extension)) {
                throw new RuntimeInvalid({
                    reason: 'Unsupported archive format. Allowed formats are: .zip, .tar, .tgz, .gz',
                })
            }

            const maxBytes = Number(
                // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime upload cap, not a build variable
                process.env.DEPLOYER_MAX_UPLOAD_BYTES ?? 512 * 1024 * 1024
            )
            if (input.file.size > maxBytes) {
                throw new RuntimeInvalid({
                    reason: `Archive is too large (${String(input.file.size)} bytes). Maximum allowed is ${String(maxBytes)} bytes.`,
                })
            }

            const uploadId = randomUUID()
            // The durable uploads volume the compose/swarm spec mounts. The file name is
            // server-generated: the client's name is metadata only, never a path component.
            const uploadsDir =
                // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime volume path, not a build variable
                process.env.DEPLOYER_UPLOADS_DIR ?? DEFAULT_UPLOADS_DIR
            const targetPath = path.join(uploadsDir, `${uploadId}${extension}`)

            await mkdir(uploadsDir, { recursive: true })
            const bytes = Buffer.from(await input.file.arrayBuffer())
            await writeFile(targetPath, bytes)

            await this.host.runUnwrapped(
                this.uploadBundles.register({
                    uploadId,
                    uploadPath: targetPath,
                    fileName: normalizedFileName,
                    fileSize: bytes.byteLength,
                    mimeType: input.file.type || 'application/octet-stream',
                })
            )

            return {
                uploadId,
                uploadPath: targetPath,
                fileName: normalizedFileName,
                fileSize: bytes.byteLength,
                mimeType: input.file.type || 'application/octet-stream',
            }
        })
    }

    listDeployments(input: DeploymentListInput = {} as DeploymentListInput) {
        return attempt(async () => {
            return this.deploymentRepository.findMany(input)
        })
    }

    /**
     * List preview environments for a service from the `preview_environments`
     * table (populated by PreviewProvisioningService). Read-only projection.
     */
    listServicePreviews(serviceId: string) {
        return attempt(async () => {
            const rows =
                await this.deploymentRepository.findPreviewsByServiceId(
                    serviceId
                )
            return {
                previews: rows.map((r) => ({
                    id: r.id,
                    subdomain: r.subdomain,
                    fullDomain: r.fullDomain,
                    sslEnabled: r.sslEnabled,
                    isActive: r.isActive,
                    webhookTriggered: r.webhookTriggered,
                    expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
                    deploymentId: r.deploymentId,
                    metadata: r.metadata
                        ? {
                              pullRequestUrl: r.metadata.pullRequestUrl ?? null,
                              branchName: r.metadata.branchName ?? null,
                              lastAccessedAt: r.metadata.lastAccessedAt ?? null,
                              accessCount: r.metadata.accessCount ?? null,
                          }
                        : null,
                    createdAt: r.createdAt.toISOString(),
                    updatedAt: r.updatedAt.toISOString(),
                })),
            }
        })
    }

    getDeploymentById(id: string) {
        return attempt(() => this.getDeploymentByIdRun(id))
    }

    private async getDeploymentByIdRun(id: string) {
        const deployment = await this.deploymentRepository.findById(id)
        if (!deployment) {
            throw new RuntimeNotFound({
                reason: `Deployment with id '${id}' not found`,
            })
        }
        return deployment
    }

    /**
     * B5: promote a preview environment to a stable domain mapping. Requires
     * owner/maintainer/deployer access on the service, and the service's
     * `promotion.*` policy must allow this actor to target a stable environment.
     * Delegates to DomainRoutingService.promotePreviewToStable (idempotent).
     */
    promoteServicePreview(
        serviceId: string,
        previewName: string,
        requesterId: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            await this.assertDeploymentServiceAccess(
                serviceId,
                requesterId,
                ['owner', 'maintainer', 'deployer'],
                actorPlatformRole
            )

            const seed =
                await this.deploymentRepository.getRuntimeConfigurationSeed(
                    serviceId
                )
            if (!seed) {
                throw new RuntimeNotFound({
                    reason: `Service '${serviceId}' not found`,
                })
            }
            const decision = decidePromotion({
                settings: seed.settings ?? {},
                role: await this.resolveProjectRole(
                    serviceId,
                    requesterId,
                    actorPlatformRole
                ),
                target: { name: previewName, kind: 'stable' },
            })
            if (!decision.allowed) {
                throw new RuntimeForbidden({ reason: decision.reason })
            }

            const result = await this.host.runUnwrapped(
                this.domainRoutingService.promotePreviewToStable(
                    serviceId,
                    previewName
                )
            )
            if (!result.promoted) {
                throw new RuntimeInvalid({
                    reason:
                        result.reason === 'subdomain_already_stable'
                            ? `Preview '${previewName}' is already promoted to a stable domain`
                            : result.reason === 'no_domain_mapping'
                              ? 'Service has no configured domain to promote the preview under'
                              : `Preview promotion failed: ${result.reason ?? 'unknown'}`,
                })
            }

            return {
                promoted: true,
                host: result.host,
                reason: null,
                mappingId: result.mappingId ?? null,
            }
        })
    }

    private async assertDeploymentServiceAccess(
        serviceId: string,
        requesterId: string,
        allowedRoles: readonly ProjectRole[],
        requesterPlatformRole: PlatformRole | null = null
    ): Promise<void> {
        const projectId =
            await this.deploymentRepository.getServiceProjectId(serviceId)
        if (!projectId) {
            throw new RuntimeNotFound({
                reason: `Service '${serviceId}' not found`,
            })
        }
        const project = await this.host.runUnwrapped(
            this.projectAccessService.findProjectById(projectId)
        )
        if (!project) {
            throw new RuntimeNotFound({
                reason: `Project '${projectId}' not found`,
            })
        }

        // E02: an archived project refuses new work. This check runs BEFORE
        // the owner/platform-operator bypass on purpose: the owner and an
        // operator are exactly the callers who would otherwise deploy into an
        // archived project. Reads keep working; deploys and scale do not.
        if (project.archivedAt != null) {
            throw new RuntimeConflict({
                reason: 'PROJECT_ARCHIVED: this project is archived. Restore it before deploying or scaling.',
            })
        }

        if (
            requesterPlatformRole !== null &&
            DEPLOYMENT_MUTATION_PLATFORM_ROLES.includes(requesterPlatformRole)
        ) {
            return
        }
        if (project.ownerId === requesterId) {
            return
        }
        const collaborator = await this.host.runUnwrapped(
            this.projectAccessService.findCollaboratorByUserAndProject(
                requesterId,
                projectId
            )
        )
        if (!collaborator || !allowedRoles.includes(collaborator.role)) {
            throw new RuntimeForbidden({
                reason: 'You do not have permission to perform this action',
            })
        }
    }

    /**
     * The caller's project role, named the way the promotion policy names roles.
     *
     * A platform operator resolves to `owner`: the operator already passed the mutation
     * access check with owner-equivalent authority, but naming a role (rather than
     * skipping the gate) keeps the promotion policy enforced — `promotion.enabled`,
     * `allowedRoles` and `targetKinds` still apply.
     *
     * `null` means no role could be resolved; the evaluator turns that into a denial.
     * The lookup mirrors `assertDeploymentServiceAccess` (project owner column, then a
     * collaborator row) without changing its 404/403 contract.
     */
    private async resolveProjectRole(
        serviceId: string,
        requesterId: string,
        requesterPlatformRole: PlatformRole | null
    ): Promise<PromotionRole | null> {
        if (this.isPlatformOperator(requesterPlatformRole)) return 'owner'

        const projectId =
            await this.deploymentRepository.getServiceProjectId(serviceId)
        if (!projectId) return null

        const project = await this.host.runUnwrapped(
            this.projectAccessService.findProjectById(projectId)
        )
        if (!project) return null
        if (project.ownerId === requesterId) return 'owner'

        const collaborator = await this.host.runUnwrapped(
            this.projectAccessService.findCollaboratorByUserAndProject(
                requesterId,
                projectId
            )
        )
        return collaborator?.role ?? null
    }

    private isPlatformOperator(
        requesterPlatformRole: PlatformRole | null
    ): boolean {
        return (
            requesterPlatformRole !== null &&
            DEPLOYMENT_MUTATION_PLATFORM_ROLES.includes(requesterPlatformRole)
        )
    }

    private async assertProjectReadAccess(
        projectId: string,
        requesterId: string,
        requesterPlatformRole: PlatformRole | null
    ): Promise<void> {
        if (this.isPlatformOperator(requesterPlatformRole)) return

        const project = await this.host.runUnwrapped(
            this.projectAccessService.findProjectById(projectId)
        )
        if (!project) {
            throw new RuntimeNotFound({
                reason: `Project '${projectId}' not found`,
            })
        }
        if (project.ownerId === requesterId) return

        const collaborator = await this.host.runUnwrapped(
            this.projectAccessService.findCollaboratorByUserAndProject(
                requesterId,
                projectId
            )
        )
        if (!collaborator || !READ_PROJECT_ROLES.includes(collaborator.role)) {
            throw new RuntimeForbidden({
                reason: 'You do not have permission to perform this action',
            })
        }
    }

    private async assertServiceReadAccess(
        serviceId: string,
        requesterId: string,
        requesterPlatformRole: PlatformRole | null
    ): Promise<void> {
        if (this.isPlatformOperator(requesterPlatformRole)) return
        const projectId =
            await this.deploymentRepository.getServiceProjectId(serviceId)
        if (!projectId) {
            throw new RuntimeNotFound({
                reason: `Service '${serviceId}' not found`,
            })
        }
        await this.assertProjectReadAccess(
            projectId,
            requesterId,
            requesterPlatformRole
        )
    }

    /**
     * Mutation access to a service: owner/maintainer/deployer (or a platform
     * operator). Shared by the scale procedure; the deployment mutations above
     * resolve the same roles through `assertDeploymentServiceAccess`.
     */
    assertServiceWriteAccess(
        serviceId: string,
        requesterId: string,
        requesterPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            await this.assertDeploymentServiceAccess(
                serviceId,
                requesterId,
                ['owner', 'maintainer', 'deployer'],
                requesterPlatformRole
            )
        })
    }

    /**
     * Project membership + role for every deployment read, stream, queue and
     * plan endpoint. One resolution ladder because callers know the resource by
     * different ids; a missing scope is refused rather than answered globally.
     */
    assertReadAccess(
        scope: {
            deploymentId?: string
            serviceId?: string
            serviceIds?: readonly string[]
            projectId?: string
            runId?: string
            jobId?: string
            deadLetterJobId?: string
            streamId?: string
            snapshotId?: string
        },
        requesterId: string,
        requesterPlatformRole: PlatformRole | null
    ) {
        return attempt(() =>
            this.assertReadAccessRun(scope, requesterId, requesterPlatformRole)
        )
    }

    private async assertReadAccessRun(
        scope: {
            deploymentId?: string
            serviceId?: string
            serviceIds?: readonly string[]
            projectId?: string
            runId?: string
            jobId?: string
            deadLetterJobId?: string
            streamId?: string
            snapshotId?: string
        },
        requesterId: string,
        requesterPlatformRole: PlatformRole | null
    ): Promise<void> {
        if (this.isPlatformOperator(requesterPlatformRole)) return

        // Every scope the caller named must pass: a caller who belongs to
        // project A must not reach service B by ALSO passing project A.
        let resolved = false
        if (scope.projectId) {
            await this.assertProjectReadAccess(
                scope.projectId,
                requesterId,
                requesterPlatformRole
            )
            resolved = true
        }
        if (scope.serviceId) {
            await this.assertServiceReadAccess(
                scope.serviceId,
                requesterId,
                requesterPlatformRole
            )
            resolved = true
        }
        if (scope.serviceIds !== undefined) {
            // One page can name a whole page of services; each must pass, and the
            // key's presence is the scope (an empty list matches nothing).
            for (const serviceId of scope.serviceIds) {
                await this.assertServiceReadAccess(
                    serviceId,
                    requesterId,
                    requesterPlatformRole
                )
            }
            resolved = true
        }
        if (scope.deploymentId) {
            const deployment = await this.getDeploymentByIdRun(
                scope.deploymentId
            )
            await this.assertServiceReadAccess(
                deployment.serviceId,
                requesterId,
                requesterPlatformRole
            )
            resolved = true
        }
        if (resolved) return
        if (scope.jobId) {
            const job = await this.host.runUnwrapped(
                this.queue.findQueueJobById(scope.jobId)
            )
            await this.assertReadAccessRun(
                {
                    projectId: job?.payload.projectId,
                    serviceId: job?.payload.serviceId,
                    deploymentId: job?.payload.deploymentId,
                },
                requesterId,
                requesterPlatformRole
            )
            return
        }
        if (scope.deadLetterJobId) {
            const job = await this.host.runUnwrapped(
                this.queue.findDeadLetterJobById(scope.deadLetterJobId)
            )
            await this.assertReadAccessRun(
                {
                    projectId: job?.payload.projectId,
                    serviceId: job?.payload.serviceId,
                    deploymentId: job?.payload.deploymentId,
                },
                requesterId,
                requesterPlatformRole
            )
            return
        }
        if (scope.streamId) {
            const stream = await this.deploymentRepository.findStreamById(
                scope.streamId
            )
            if (!stream) return
            await this.assertReadAccessRun(
                {
                    projectId: stream.projectId ?? undefined,
                    serviceId: stream.serviceId ?? undefined,
                    deploymentId: stream.deploymentId ?? undefined,
                },
                requesterId,
                requesterPlatformRole
            )
            return
        }
        if (scope.snapshotId) {
            const snapshot = this.compiledSnapshotsById.get(scope.snapshotId)
            // Nothing recorded: there is no data to disclose.
            if (!snapshot) return
            const deployment = await this.getDeploymentByIdRun(
                snapshot.deploymentId
            )
            await this.assertServiceReadAccess(
                deployment.serviceId,
                requesterId,
                requesterPlatformRole
            )
            return
        }
        if (scope.runId) {
            const deploymentId =
                this.executionCheckpointsByRun.get(scope.runId)?.deploymentId ??
                this.compiledSnapshotsByRun.get(scope.runId)?.deploymentId ??
                this.templateProvenanceByRun.get(scope.runId)?.[0]
                    ?.deploymentId ??
                this.nodeLifecycleByRun.get(scope.runId)?.[0]?.deploymentId
            // Nothing has been recorded for this run yet: there is no data to
            // disclose, so the read answers empty.
            if (!deploymentId) return
            const deployment = await this.getDeploymentByIdRun(deploymentId)
            await this.assertServiceReadAccess(
                deployment.serviceId,
                requesterId,
                requesterPlatformRole
            )
            return
        }

        throw new RuntimeForbidden({
            reason: 'A project, service or deployment scope is required',
        })
    }

    /**
     * DEPLOY-007: the environment a trigger names. The picker sends the row id;
     * webhooks and legacy callers send a slug or free-form name. The id is the
     * unambiguous reference, so it wins when both are supplied.
     *
     * `null` means the caller named no environment. It is never replaced with a
     * default: the trigger paths reject it before anything is written.
     */
    private environmentReferenceOf(
        input: DeploymentTriggerInput
    ): string | null {
        return input.environmentId ?? input.environment ?? null
    }

    /**
     * The reference a trigger MUST have named. Absent is a typed 400, not
     * "production": this is the only place that answer is spelled out.
     */
    private requireEnvironmentReferenceOf(
        input: DeploymentTriggerInput
    ): string {
        const reference = this.environmentReferenceOf(input)
        if (reference === null) {
            throw new RuntimeInvalid({
                reason: 'Choose an environment for this deployment; an environment is never assumed.',
            })
        }
        return reference
    }

    /**
     * DEPLOY-007: resolve the environment a trigger names (project environment
     * id, slug or free-form name) to its row. An unknown name is a typed
     * not-found — never a silent fallback to `production`.
     */
    private async resolveDeploymentEnvironment(
        serviceId: string,
        reference: string
    ): Promise<ResolvedEnvironment> {
        const environment = await this.deploymentRepository.resolveEnvironment(
            serviceId,
            reference
        )
        if (!environment) {
            throw new RuntimeNotFound({
                reason: `Environment '${reference}' not found in this service's project`,
            })
        }
        // E03 owns pause semantics; today `isActive === false` is the paused state.
        if (!environment.isActive) {
            throw new RuntimeConflict({
                reason: `Environment '${environment.name}' is paused; resume it in the project's environments before deploying.`,
            })
        }
        return environment
    }

    triggerDeployment(
        input: DeploymentTriggerInput,
        userId: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            await this.assertDeploymentServiceAccess(
                input.serviceId,
                userId,
                ['owner', 'maintainer', 'deployer'],
                actorPlatformRole
            )

            // DEPLOY-007: the environment is a project row referenced by id, slug or
            // free-form name. Resolve it ONCE here, before the approval gate, so an
            // unknown environment is a typed 404 and never reaches the queue. A
            // trigger that names no environment is rejected here, before any write.
            const reference = this.requireEnvironmentReferenceOf(input)
            const environment = await this.resolveDeploymentEnvironment(
                input.serviceId,
                reference
            )

            // Deploying to PRODUCTION is a protected action: whoever lacks `deployment:create` needs an approval for THIS
            // service, consumed before anything is queued. Staging and previews keep their normal flow. A custom stable
            // environment takes its legacy `type`, so naming an env `prod-eu` without the production type is not silently
            // promoted into the protected set.
            if (
                this.legacyEnvironmentOf(environment, reference) ===
                'production'
            ) {
                await this.host.runUnwrapped(
                    this.approvalGuard.require(
                        userId,
                        'deployment:create',
                        'deployment.create',
                        [input.serviceId]
                    )
                )
            }

            return this.queueTriggeredDeployment(
                input,
                userId,
                null,
                environment,
                undefined,
                actorPlatformRole
            )
        })
    }

    /**
     * Trigger a deployment on behalf of the SYSTEM (a webhook, a schedule): nobody is
     * logged in, so there is no membership to check and no user to attribute it to.
     *
     * The caller must already have established the right to act — the controller only
     * reaches this with a verified system-actor claim. Everything else (runtime constraints,
     * state machine, storage) still runs, because it lives in `queueTriggeredDeployment`.
     * `triggeredBy` is stored as null (the column is a foreign key to `user`); the verified
     * `system:<source>` identity is recorded on the sealed release manifest instead.
     */
    triggerDeploymentAsSystem(
        input: DeploymentTriggerInput,
        systemActor: string
    ) {
        return attempt(async () => {
            // The claim's `source` names the component (`github-push`); the recorded identity says WHAT it
            // is, so the row and the manifest can never be read as a user id.
            const normalized = systemActor.startsWith('system:')
                ? systemActor
                : `system:${systemActor}`
            return this.queueTriggeredDeployment(input, null, normalized)
        })
    }

    /**
     * FEAT-069: queue an image auto-update through the NORMAL deployment path.
     *
     * The update is not a rollback/replay: a replay would skip the build phase
     * and therefore the image scan gate. A fresh attempt resolves the saved
     * image source again (the same tag the updater checked), executes the
     * `external` builder without a build, and is scanned like every release.
     *
     * The origin is `auto-update`: it respects the environment's automatic-
     * deployment switch but not the git webhook/auto-sync toggles, which do
     * not describe a registry image.
     */
    triggerDeploymentForAutoUpdate(input: DeploymentTriggerInput) {
        return attempt(async () => {
            return this.queueTriggeredDeployment(
                input,
                null,
                'system:image-auto-update',
                undefined,
                'auto-update'
            )
        })
    }

    private async queueTriggeredDeployment(
        input: DeploymentTriggerInput,
        triggeredBy: string | null,
        systemActor: string | null = null,
        environment?: ResolvedEnvironment,
        policyOrigin?: DeploymentOrigin,
        actorPlatformRole: PlatformRole | null = null
    ) {
        const { deployment, enqueue } = await this.resolveDeploymentAttempt(
            input,
            { triggeredBy, systemActor },
            environment,
            false,
            policyOrigin,
            actorPlatformRole
        )
        await this.enqueueApprovalAware(enqueue)
        return deployment
    }

    /**
     * PROJ-089: enqueue ONE resolved attempt, honouring a pending production approval.
     *
     * A parked attempt's job is written immediately (so the plan survives a restart) but
     * with a `availableAt` sentinel the claimant never satisfies. Approval rewrites that
     * to "now"; a denial or expiry cancels the row. A cascade re-checks the approval when
     * its wave is reached, so an approval granted while a dependency was building queues
     * the member normally instead of waiting for a release that already happened.
     */
    private async enqueueApprovalAware(
        enqueue: DeploymentQueueEnqueueInput
    ): Promise<DeploymentQueueEnqueueResult | null> {
        // A freeze window and an approval are independent holds on the same job.
        // When the deploy is not (or no longer) approval-parked, the job may only
        // become claimable at the freeze window's end; the approval release path
        // passes the same instant as `notBefore`.
        const freezeUntil =
            typeof enqueue.metadata?.freezeUntil === 'string'
                ? enqueue.metadata.freezeUntil
                : null
        const releasedAt =
            freezeUntil === null
                ? undefined
                : new Date(
                      Math.max(Date.now(), Date.parse(freezeUntil))
                  ).toISOString()
        if (enqueue.metadata?.approvalPending !== true) {
            return this.enqueueQueueJobRun(
                releasedAt === undefined
                    ? enqueue
                    : { ...enqueue, availableAt: releasedAt }
            )
        }
        const deploymentId = enqueue.payload.deploymentId
        const approval =
            deploymentId === undefined
                ? null
                : await this.deploymentRepository.findApproval(deploymentId)
        if (approval === null || approval.status === 'approved') {
            return this.enqueueQueueJobRun(
                releasedAt === undefined
                    ? enqueue
                    : { ...enqueue, availableAt: releasedAt }
            )
        }
        // Rejected or expired: the attempt is settled, its job must never run.
        if (approval.status !== 'pending') return null
        return this.enqueueQueueJobRun({
            ...enqueue,
            availableAt: APPROVAL_JOB_HOLD_AVAILABLE_AT,
        })
    }

    // ─── PROJ-089: production approval gate ─────────────────────────────────

    private approvalPhase(
        status: DeploymentApprovalStatus
    ): 'queued' | 'failed' {
        return status === 'rejected' || status === 'expired'
            ? 'failed'
            : 'queued'
    }

    private approvalLogMessage(approval: DeploymentApproval): string {
        switch (approval.status) {
            case 'pending':
                return `Production deployment is waiting for approval (expires ${approval.expiresAt})`
            case 'approved':
                return `Production deployment approved${approval.decidedBy ? ` by ${approval.decidedBy}` : ''}`
            case 'rejected':
                return `Production deployment rejected${approval.comment ? `: ${approval.comment}` : ''}`
            case 'expired':
                return 'Production approval expired without a decision'
        }
    }

    /** The stream event + timeline row every approval transition leaves behind. */
    private async recordApprovalEvent(
        serviceId: string,
        deploymentId: string,
        approval: DeploymentApproval
    ): Promise<void> {
        this.deploymentEventService.emit(
            'approvalUpdated',
            { deploymentId },
            {
                deploymentId,
                serviceId,
                approvalId: approval.id,
                status: approval.status,
                decidedBy: approval.decidedBy,
                comment: approval.comment,
                expiresAt: approval.expiresAt,
                timestamp: approval.decidedAt ?? approval.updatedAt,
            }
        )
        await this.deploymentRepository.insertLog(deploymentId, {
            level: approval.status === 'rejected' ? 'warn' : 'info',
            message: this.approvalLogMessage(approval),
            phase: this.approvalPhase(approval.status),
            step: 'approval',
            stage: 'approval',
            correlationId: deploymentId,
            metadata: {
                structured: true,
                approvalId: approval.id,
                approvalStatus: approval.status,
                expiresAt: approval.expiresAt,
                ...(approval.comment ? { comment: approval.comment } : {}),
            },
        })
    }

    /**
     * Emit the approval's domain notification through the shared outbox.
     *
     * The notifications catalogue owns delivery; the deployment gate owns the
     * fact. A failure to enqueue must never fail the deploy — the approval row is
     * already committed and the inbox is the durable surface — so it is ignored.
     */
    private emitApprovalNotification(
        eventType: 'approval.requested' | 'approval.expiring',
        approval: DeploymentApproval,
        deployment: { serviceId: string; environment: string }
    ): void {
        const outbox = this.approvalOutbox
        if (outbox === undefined) return
        const envelope = deploymentApprovalNotification({
            eventType,
            approval,
            serviceId: deployment.serviceId,
            environment: deployment.environment,
        })
        void this.host
            .runUnwrapped(
                outbox.enqueue({
                    topic: envelope.eventType,
                    nodeId: resolveNodeId(),
                    payload: {
                        eventId: randomUUID(),
                        aggregateType: envelope.aggregateType,
                        aggregateId: envelope.aggregateId,
                        eventType: envelope.eventType,
                        version: '1',
                        occurredAt: envelope.occurredAt,
                        payload: envelope.payload,
                        metadata: { source: 'deployment.service' },
                    },
                })
            )
            .catch(() => {
                // Notification delivery is best effort; the approval row is the record.
            })
    }

    private emitApprovalStatusChanged(
        deployment: { id: string; serviceId: string },
        previousStatus: DeploymentStatus,
        status: DeploymentStatus
    ): void {
        const timestamp = new Date().toISOString()
        this.deploymentEventService.emit(
            'statusChanged',
            { deploymentId: deployment.id },
            {
                deploymentId: deployment.id,
                status,
                previousStatus,
                timestamp,
            }
        )
        this.deploymentEventService.emit(
            'serviceStatusChanged',
            { serviceId: deployment.serviceId },
            {
                serviceId: deployment.serviceId,
                deploymentId: deployment.id,
                status,
                timestamp,
            }
        )
    }

    /**
     * Settle every request whose deadline passed. There is no cron for approvals: the
     * inbox, the deployment's approval read and every decision call this first, so an
     * expired request can never be approved later and a stale one never blocks forever.
     */
    private async expireOverdueApprovals(): Promise<void> {
        const expired = await this.deploymentRepository.expireOverdueApprovals()
        for (const approval of expired) {
            const deployment = await this.deploymentRepository.findById(
                approval.deploymentId
            )
            if (deployment === null) continue
            const settled = await this.deploymentRepository.updateStatus(
                deployment.id,
                'failed',
                {
                    ...(deployment.metadata ?? {}),
                    approvalStatus: 'expired',
                    approvalExpiredAt: new Date().toISOString(),
                },
                undefined,
                'Production approval expired without a decision'
            )
            if (settled === null) continue
            await this.host.runUnwrapped(
                this.queue.cancelJobsForDeployment(
                    deployment.id,
                    'approval_expired'
                )
            )
            await this.recordApprovalEvent(
                deployment.serviceId,
                deployment.id,
                approval
            )
            this.emitApprovalStatusChanged(
                deployment,
                'awaiting_approval',
                'failed'
            )
        }
    }

    /**
     * The explicit break-glass capability: the authz catalogue grants
     * `deployment:break-glass` to project owners only, while a platform operator
     * keeps the existing control-role override. Nothing here grants break glass
     * from a role by name: the question is always the capability.
     */
    private async breakGlassCapabilityFor(
        userId: string | null,
        actorPlatformRole: PlatformRole | null,
        projectId: string
    ): Promise<string | null> {
        if (this.isPlatformOperator(actorPlatformRole)) {
            return DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY
        }
        if (userId === null) return null
        const project = await this.host.runUnwrapped(
            this.projectAccessService.findProjectById(projectId)
        )
        if (project === null) return null
        const role: ProjectRole | null =
            project.ownerId === userId
                ? 'owner'
                : ((
                      await this.host.runUnwrapped(
                          this.projectAccessService.findCollaboratorByUserAndProject(
                              userId,
                              projectId
                          )
                      )
                  )?.role ?? null)
        return role !== null && roleGrants(role, 'deployment:break-glass')
            ? DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY
            : null
    }

    /**
     * The maintenance half of the release guard.
     *
     * A node-scoped window is NOT matched: this attempt names no node until the
     * scheduler places it, so the window cannot honestly hold the trigger. A
     * store that is configured but fails is not silently "allow": the read throws
     * and the attempt is refused, because the runtime cannot prove the window is
     * closed.
     */
    private async maintenanceDeploymentDecision(input: {
        projectId: string | null
        serviceId: string
        at: Date
    }): Promise<MaintenanceDeploymentDecision | null> {
        if (this.maintenanceWindows === undefined) return null
        const rows = await this.host.runUnwrapped(
            this.maintenanceWindows.listMaintenanceWindows()
        )
        return evaluateMaintenanceDeployment(
            rows.map(maintenanceWindowDefinitionOf),
            {
                projectId: input.projectId,
                serviceId: input.serviceId,
                nodeId: null,
                at: input.at,
            }
        )
    }

    /**
     * Evaluate both release holds for one attempt: the release calendar and the
     * maintenance windows, merged by the shared guard (block beats queue; the
     * latest close wins among equal actions). Break glass is applied to the freeze
     * decision before the merge, so a bypassed calendar cannot re-block here; a
     * maintenance window is work that makes a deploy unsafe and has no bypass.
     */
    private async evaluateReleaseGuardForAttempt(input: {
        settings: Readonly<Record<string, unknown>>
        projectId: string | null
        serviceId: string
        now: Date
        deploymentId: string | null
        actorId: string | null
        breakGlassCapability: string | null
    }): Promise<DeploymentReleaseGuard> {
        const freezeInput = {
            value: input.settings['releases.freezeWindows'],
            now: input.now,
            deploymentId: input.deploymentId,
            actorId: input.actorId,
        }
        let freeze = evaluateFreezePolicy(freezeInput)
        if (
            freeze.decision !== 'allow' &&
            input.breakGlassCapability !== null
        ) {
            freeze = evaluateFreezePolicy({
                ...freezeInput,
                breakGlassCapability: input.breakGlassCapability,
            })
        }
        const maintenance = await this.maintenanceDeploymentDecision({
            projectId: input.projectId,
            serviceId: input.serviceId,
            at: input.now,
        })
        return evaluateDeploymentReleaseGuard({ freeze, maintenance })
    }

    /**
     * Resolve when an attempt needs approval and who may decide it.
     *
     * The policy is the single place the environment flag, the group setting and
     * the legacy production flag are combined. The number of people who can
     * actually decide is checked HERE, before a row is parked: a 3-of-2 policy
     * would otherwise wait 24 hours for a vote that can never arrive.
     *
     * The break-glass capability is resolved with the policy so the freeze gate
     * can use the same answer; a freeze window is not an approval, but the same
     * explicit capability bypasses both.
     */
    private async approvalGateFor(input: {
        projectId: string
        requesterId: string | null
        actorPlatformRole: PlatformRole | null
        environmentName: string
        isProduction: boolean
        environmentRequireApproval: boolean | null | undefined
        projectRequireApprovalForProduction: boolean | undefined
        settings: Readonly<Record<string, unknown>>
    }): Promise<{
        required: boolean
        approvers: number
        requiredRole: 'owner' | 'maintainer'
        breakGlassCapability: string | null
        allowList: readonly string[]
        delegations: Readonly<Record<string, readonly string[]>>
    }> {
        const policy = resolveDeploymentApprovalPolicy({
            environmentName: input.environmentName,
            isProduction: input.isProduction,
            environmentRequireApproval: input.environmentRequireApproval,
            projectRequireApprovalForProduction:
                input.projectRequireApprovalForProduction,
            approvalSetting: input.settings['releases.approvals'],
            approversSetting: input.settings['releases.approvers'],
            environmentApproversSetting:
                input.settings['releases.environmentApprovers'],
            delegationsSetting: input.settings['releases.approvalDelegations'],
        })
        const soleProjectMember =
            input.requesterId !== null
                ? await this.deploymentRepository.isSoleProjectMember(
                      input.projectId,
                      input.requesterId
                  )
                : false
        const eligibleApprovers = policy.required
            ? policy.allowList.length > 0
                ? policy.allowList.filter(
                      (id) =>
                          !(
                              input.requesterId !== null &&
                              !soleProjectMember &&
                              id === input.requesterId
                          )
                  ).length
                : await this.deploymentRepository.countEligibleApprovers(
                      input.projectId,
                      soleProjectMember ? null : input.requesterId
                  )
            : 0
        const problem = approvalPolicyProblem({
            approvers: policy.approvers,
            eligibleApprovers,
            soleProjectMember,
        })
        if (problem !== null) {
            throw new DeploymentRefused({
                code: 'approval_policy_unsatisfiable',
                reason: problem,
            })
        }
        return {
            required: policy.required,
            approvers: policy.approvers,
            requiredRole: policy.requiredRole,
            breakGlassCapability: await this.breakGlassCapabilityFor(
                input.requesterId,
                input.actorPlatformRole,
                input.projectId
            ),
            allowList: policy.allowList,
            delegations: policy.delegations,
        }
    }

    /**
     * The approver rule. Owners and maintainers decide; the requester cannot approve
     * their own attempt unless they are the project's only member, and a platform
     * admin/operator may decide any project's request (but still not their own).
     *
     * Votes are append-only, so a second click is refused here with the same answer
     * the repository's unique index would give, but before any write is attempted.
     */
    private async assertApprovalDecisionAccess(
        deployment: {
            serviceId: string
            metadata?: Record<string, unknown> | null
        },
        approval: DeploymentApproval,
        userId: string,
        actorPlatformRole: PlatformRole | null
    ): Promise<{ role: ProjectRole | null; soleProjectMember: boolean }> {
        const isRequester = approval.requestedBy === userId
        const projectId = await this.deploymentRepository.getServiceProjectId(
            deployment.serviceId
        )
        if (projectId === null) {
            throw new RuntimeNotFound({
                reason: `Service '${deployment.serviceId}' not found`,
            })
        }
        const project = await this.host.runUnwrapped(
            this.projectAccessService.findProjectById(projectId)
        )
        if (project === null) {
            throw new RuntimeNotFound({
                reason: `Project '${projectId}' not found`,
            })
        }
        const votes = await this.deploymentRepository.listApprovalVotes(
            approval.deploymentId
        )
        if (votes.some((vote) => vote.userId === userId)) {
            throw new RuntimeConflict({
                reason: 'You have already voted on this approval request',
            })
        }
        const soleProjectMember = isRequester
            ? await this.deploymentRepository.isSoleProjectMember(
                  projectId,
                  userId
              )
            : false
        // A platform operator does not need a membership row, but the second-person
        // rule still applies to them. Naming the override role `owner` keeps that
        // rule in the shared policy instead of re-implementing it here.
        const role: ProjectRole | null = this.isPlatformOperator(
            actorPlatformRole
        )
            ? 'owner'
            : project.ownerId === userId
              ? 'owner'
              : await this.host
                    .runUnwrapped(
                        this.projectAccessService.findCollaboratorByUserAndProject(
                            userId,
                            projectId
                        )
                    )
                    .then((collaborator) => collaborator?.role ?? null)
        const alreadyDecided = approval.status !== 'pending'
        const { allowList, delegations } = approvalRulesFromMetadata(
            deployment.metadata
        )
        const problem = approvalDecisionProblem({
            role,
            soleProjectMember,
            isRequester,
            alreadyDecided,
            allowList,
            delegations,
            userId,
        })
        if (problem !== null) {
            if (alreadyDecided) {
                throw new RuntimeConflict({ reason: problem })
            }
            throw new RuntimeForbidden({ reason: problem })
        }
        return { role, soleProjectMember }
    }

    /**
     * Decide the request that parked a deployment.
     *
     * An approval is a VOTE, not a settlement: the request is satisfied only when
     * the resolved count of DISTINCT eligible people has approved. A rejection
     * settles it immediately. Break glass is an explicit capability (owner or
     * platform operator) and satisfies the count for that attempt; the repository
     * writes its audit event in the same transaction as the vote.
     *
     * On settlement the deployment flips back to `queued` and its held queue job is
     * released — at the freeze window's end when the attempt was also queued by a
     * freeze, never before it.
     */
    private async decideDeploymentApproval(
        deploymentId: string,
        userId: string,
        actorPlatformRole: PlatformRole | null,
        decision: 'approved' | 'rejected' | 'break_glass',
        note: string | null
    ): Promise<{
        deployment: DeploymentRecord
        approval: DeploymentApproval
    }> {
        await this.expireOverdueApprovals()
        const deployment = await this.getDeploymentByIdRun(deploymentId)
        if (deployment.status !== 'awaiting_approval') {
            throw new RuntimeConflict({
                reason: `Deployment '${deploymentId}' is not awaiting approval (status '${deployment.status}')`,
            })
        }
        const pending =
            await this.deploymentRepository.findApproval(deploymentId)
        if (pending?.status !== 'pending') {
            throw new RuntimeConflict({
                reason: `Deployment '${deploymentId}' has no pending approval request`,
            })
        }
        if (isApprovalExpired(pending)) {
            // The lazy expiry above already settled it; this is the race where the
            // deadline passed between the read and here.
            throw new RuntimeConflict({
                reason: 'The production approval request has expired',
            })
        }
        const access = await this.assertApprovalDecisionAccess(
            deployment,
            pending,
            userId,
            actorPlatformRole
        )
        if (decision === 'break_glass') {
            const projectId =
                await this.deploymentRepository.getServiceProjectId(
                    deployment.serviceId
                )
            const capability =
                projectId === null
                    ? null
                    : await this.breakGlassCapabilityFor(
                          userId,
                          actorPlatformRole,
                          projectId
                      )
            if (
                !canUseDeploymentBreakGlass({
                    capability,
                    role: access.role,
                })
            ) {
                throw new RuntimeForbidden({
                    reason: 'Break glass needs the deployment:break-glass capability (owner) or a platform operator role',
                })
            }
        }

        const existingVotes =
            await this.deploymentRepository.listApprovalVotes(deploymentId)
        const decidedAt = new Date().toISOString()
        const recorded = recordApprovalVote(
            existingVotes,
            { userId, decision, comment: note, decidedAt },
            {
                requesterId: pending.requestedBy ?? '',
                soleProjectMember: access.soleProjectMember,
            }
        )
        if (recorded.problem !== null) {
            throw new RuntimeConflict({ reason: recorded.problem })
        }
        const vote = await this.deploymentRepository.insertApprovalVote({
            deploymentId,
            userId,
            decision,
            comment: note,
            decidedAt,
            ...(decision === 'break_glass'
                ? {
                      audit: {
                          serviceId: deployment.serviceId,
                          scope: 'approval' as const,
                          reason: note ?? 'Break glass approval',
                      },
                  }
                : {}),
        })
        if (vote === null) {
            throw new RuntimeConflict({
                reason: 'You have already voted on this approval request',
            })
        }

        const ledger = approvalLedgerState({
            votes: recorded.votes,
            requiredApprovals: pending.requiredApprovals,
            requesterId: pending.requestedBy ?? '',
            soleProjectMember: access.soleProjectMember,
            breakGlassApplied: decision === 'break_glass',
        })
        const annotated: DeploymentApproval = {
            ...pending,
            approvals: ledger.approvals,
            rejected: ledger.rejected,
            votes: recorded.votes.map((entry) => ({
                userId: entry.userId,
                decision: entry.decision,
                comment: entry.comment ?? null,
                decidedAt: entry.decidedAt,
            })),
        }

        // Still short of the required count: the request stays pending and the
        // held queue job keeps its sentinel. The next eligible person may vote.
        if (!ledger.satisfied && !ledger.rejected) {
            await this.recordApprovalEvent(
                deployment.serviceId,
                deploymentId,
                annotated
            )
            await this.deploymentRepository.insertLog(deploymentId, {
                level: 'info',
                message: `Approval ${String(ledger.approvals)} of ${String(pending.requiredApprovals)} recorded; ${String(ledger.remaining)} more needed`,
                phase: 'queued',
                step: 'approval',
                stage: 'approval',
                correlationId: deploymentId,
                metadata: {
                    structured: true,
                    approvalId: pending.id,
                    approvals: ledger.approvals,
                    requiredApprovals: pending.requiredApprovals,
                },
            })
            return { deployment, approval: annotated }
        }

        if (ledger.rejected) {
            const approval = await this.deploymentRepository.settleApproval(
                deploymentId,
                {
                    status: 'rejected',
                    decidedBy: userId,
                    comment: note,
                }
            )
            if (approval === null) {
                throw new RuntimeConflict({
                    reason: 'The production approval request was already decided',
                })
            }
            const rejected = await this.deploymentRepository.updateStatus(
                deploymentId,
                'failed',
                {
                    ...(deployment.metadata ?? {}),
                    approvalStatus: 'rejected',
                    approvalDecidedBy: userId,
                    approvalDecidedAt: decidedAt,
                },
                undefined,
                `Production deployment rejected${note ? `: ${note}` : ''}`
            )
            if (rejected === null) {
                throw new RuntimeConflict({
                    reason: `Deployment '${deploymentId}' changed state before the rejection was applied`,
                })
            }
            await this.host.runUnwrapped(
                this.queue.cancelJobsForDeployment(
                    deploymentId,
                    'approval_rejected'
                )
            )
            await this.recordApprovalEvent(
                deployment.serviceId,
                deploymentId,
                approval
            )
            this.emitApprovalStatusChanged(
                deployment,
                'awaiting_approval',
                'failed'
            )
            return { deployment: rejected, approval }
        }

        const approval = await this.deploymentRepository.settleApproval(
            deploymentId,
            {
                status: 'approved',
                decidedBy: userId,
                comment: note,
            }
        )
        if (approval === null) {
            throw new RuntimeConflict({
                reason: 'The production approval request was already decided',
            })
        }
        const queued = await this.deploymentRepository.updateStatus(
            deploymentId,
            'queued',
            {
                ...(deployment.metadata ?? {}),
                approvalStatus: 'approved',
                approvalDecidedBy: userId,
                approvalDecidedAt: decidedAt,
                ...(decision === 'break_glass'
                    ? {
                          approvalBreakGlass: true,
                          approvalBreakGlassReason: note,
                      }
                    : {}),
            }
        )
        if (queued === null) {
            throw new RuntimeConflict({
                reason: `Deployment '${deploymentId}' changed state before the approval was applied`,
            })
        }
        await this.host.runUnwrapped(
            this.queue.releaseQueueJobHold(
                deploymentId,
                typeof deployment.metadata?.freezeUntil === 'string'
                    ? deployment.metadata.freezeUntil
                    : undefined
            )
        )
        await this.recordApprovalEvent(
            deployment.serviceId,
            deploymentId,
            approval
        )
        this.emitApprovalStatusChanged(
            deployment,
            'awaiting_approval',
            'queued'
        )
        return { deployment: queued, approval }
    }

    approveDeployment(
        deploymentId: string,
        userId: string,
        actorPlatformRole: PlatformRole | null,
        comment?: string
    ) {
        return attempt(async () => {
            return this.decideDeploymentApproval(
                deploymentId,
                userId,
                actorPlatformRole,
                'approved',
                comment ?? null
            )
        })
    }

    rejectDeployment(
        deploymentId: string,
        userId: string,
        actorPlatformRole: PlatformRole | null,
        reason: string
    ) {
        return attempt(async () => {
            return this.decideDeploymentApproval(
                deploymentId,
                userId,
                actorPlatformRole,
                'rejected',
                reason
            )
        })
    }

    /**
     * Release a parked deployment with the explicit break-glass capability. The vote
     * is recorded as `break_glass`, never as an `approved` vote, so the audit trail
     * says what happened even though the outcome is the same.
     */
    breakGlassDeployment(
        deploymentId: string,
        userId: string,
        actorPlatformRole: PlatformRole | null,
        reason: string
    ) {
        return attempt(async () => {
            return this.decideDeploymentApproval(
                deploymentId,
                userId,
                actorPlatformRole,
                'break_glass',
                reason
            )
        })
    }

    /**
     * Mark and emit the one warning before a pending request expires.
     *
     * There is no scheduler for approvals; the inbox/detail read is the sweep.
     * The metadata flag is what keeps a page refresh from reminding everyone on
     * every poll, and it is written only when the notification actually fires.
     */
    private async notifyApprovalExpiring(
        approval: DeploymentApproval,
        deployment:
            | {
                  id: string
                  serviceId: string
                  environment: string
                  metadata: Record<string, unknown> | null
              }
            | null
            | undefined
    ): Promise<void> {
        if (deployment === null || deployment === undefined) return
        if (!isApprovalExpiringSoon(approval)) return
        if (typeof deployment.metadata?.approvalExpiryNotifiedAt === 'string') {
            return
        }
        try {
            await this.deploymentRepository.mergeMetadata(deployment.id, {
                approvalExpiryNotifiedAt: new Date().toISOString(),
            })
        } catch {
            // The notification is best effort; a failed marker only risks a repeat.
        }
        this.emitApprovalNotification('approval.expiring', approval, deployment)
    }

    /**
     * Whether THIS caller may approve one request right now: the same role,
     * allow-list, delegation and sole-member rules the write path enforces,
     * plus pending status and no recorded vote. Caller-specific, never stored.
     */
    private async canApproveDeploymentApproval(input: {
        projectId: string
        approval: Pick<DeploymentApproval, 'status' | 'requestedBy' | 'votes'>
        userId: string
        actorPlatformRole: PlatformRole | null
        allowList: readonly string[]
        delegations: Readonly<Record<string, readonly string[]>>
        project?: { ownerId: string } | null
    }): Promise<boolean> {
        if (input.approval.status !== 'pending') return false
        if (input.approval.votes.some((vote) => vote.userId === input.userId)) {
            return false
        }
        let project: { ownerId: string } | null | undefined = input.project
        if (project === undefined) {
            try {
                project =
                    (await this.host.runUnwrapped(
                        this.projectAccessService.findProjectById(
                            input.projectId
                        )
                    )) ?? null
            } catch {
                project = null
            }
        }
        if (project === null || project === undefined) return false
        let role: ProjectRole | null = null
        if (this.isPlatformOperator(input.actorPlatformRole)) {
            role = 'owner'
        } else if (project.ownerId === input.userId) {
            role = 'owner'
        } else {
            try {
                role =
                    (
                        await this.host.runUnwrapped(
                            this.projectAccessService.findCollaboratorByUserAndProject(
                                input.userId,
                                input.projectId
                            )
                        )
                    )?.role ?? null
            } catch {
                role = null
            }
        }
        const isRequester = input.approval.requestedBy === input.userId
        const soleProjectMember = isRequester
            ? await this.deploymentRepository.isSoleProjectMember(
                  input.projectId,
                  input.userId
              )
            : false
        return canDecideDeploymentApproval({
            role,
            soleProjectMember,
            isRequester,
            allowList: input.allowList,
            delegations: input.delegations,
            userId: input.userId,
        })
    }

    getDeploymentApproval(
        deploymentId: string,
        requesterId: string,
        actorPlatformRole: PlatformRole | null
    ) {
        return attempt(async () => {
            await this.assertReadAccessRun(
                { deploymentId },
                requesterId,
                actorPlatformRole
            )
            await this.expireOverdueApprovals()
            const approval =
                await this.deploymentRepository.findApproval(deploymentId)
            if (approval === null) return null
            const deployment = await this.getDeploymentByIdRun(deploymentId)
            await this.notifyApprovalExpiring(approval, deployment)
            const projectId =
                await this.deploymentRepository.getServiceProjectId(
                    deployment.serviceId
                )
            const breakGlassAllowed =
                projectId !== null &&
                (await this.breakGlassCapabilityFor(
                    requesterId,
                    actorPlatformRole,
                    projectId
                )) !== null
            const rules = approvalRulesFromMetadata(deployment.metadata)
            const canApprove =
                projectId !== null &&
                (await this.canApproveDeploymentApproval({
                    projectId,
                    approval,
                    userId: requesterId,
                    actorPlatformRole,
                    allowList: rules.allowList,
                    delegations: rules.delegations,
                }))
            return { ...approval, breakGlassAllowed, canApprove }
        })
    }

    /** The approval inbox: pending requests for one project or one service. */
    listPendingApprovals(
        input: { projectId?: string; serviceId?: string },
        requesterId: string,
        actorPlatformRole: PlatformRole | null
    ) {
        return attempt(() =>
            this.listPendingApprovalsRun(input, requesterId, actorPlatformRole)
        )
    }

    private async listPendingApprovalsRun(
        input: { projectId?: string; serviceId?: string },
        requesterId: string,
        actorPlatformRole: PlatformRole | null
    ) {
        if (input.projectId === undefined && input.serviceId === undefined) {
            throw new RuntimeInvalid({
                reason: 'An approval inbox is scoped to a project or a service',
            })
        }
        await this.assertReadAccessRun(
            {
                ...(input.projectId ? { projectId: input.projectId } : {}),
                ...(input.serviceId ? { serviceId: input.serviceId } : {}),
            },
            requesterId,
            actorPlatformRole
        )
        await this.expireOverdueApprovals()
        const items =
            await this.deploymentRepository.listPendingApprovals(input)
        await Promise.all(
            items
                .filter((item) => isApprovalExpiringSoon(item))
                .map(async (item) => {
                    const deployment = await this.deploymentRepository.findById(
                        item.deploymentId
                    )
                    await this.notifyApprovalExpiring(item, deployment)
                })
        )
        // Annotate each request with whether THIS caller may approve it. The rules
        // sealed on the deployment when it was parked are the same ones the write
        // path reads, so the inbox never enables a button the runtime would refuse.
        const projectByService = new Map<string, string | null>()
        const projectFacts = new Map<string, { ownerId: string } | null>()
        const annotated: (Omit<(typeof items)[number], 'deploymentMetadata'> & {
            readonly canApprove: boolean
        })[] = []
        for (const item of items) {
            const { deploymentMetadata, ...approval } = item
            let projectId = projectByService.get(item.serviceId)
            if (projectId === undefined) {
                projectId = await this.deploymentRepository.getServiceProjectId(
                    item.serviceId
                )
                projectByService.set(item.serviceId, projectId)
            }
            let project =
                projectId === null ? null : projectFacts.get(projectId)
            if (project === undefined && projectId !== null) {
                try {
                    project =
                        (await this.host.runUnwrapped(
                            this.projectAccessService.findProjectById(projectId)
                        )) ?? null
                } catch {
                    project = null
                }
                projectFacts.set(projectId, project)
            }
            const rules = approvalRulesFromMetadata(deploymentMetadata)
            const canApprove =
                projectId !== null &&
                (await this.canApproveDeploymentApproval({
                    projectId,
                    approval,
                    userId: requesterId,
                    actorPlatformRole,
                    allowList: rules.allowList,
                    delegations: rules.delegations,
                    project,
                }))
            annotated.push({ ...approval, canApprove })
        }
        return { items: annotated, total: items.length }
    }

    /**
     * DEPLOY-006/DEPLOY-080: resolve, persist and prepare ONE attempt, without enqueueing it.
     *
     * A fresh trigger enqueues it immediately; a cascade persists every wave up front and enqueues a
     * wave only when the previous one succeeded. The manifest, the row and the exact queue job are
     * produced together, so a wave member is complete before anything is claimed.
     */
    private async resolveDeploymentAttempt(
        input: DeploymentTriggerInput,
        actor: {
            triggeredBy: string | null
            systemActor: string | null
            parentDeploymentId?: string | null
        },
        resolvedEnvironment?: ResolvedEnvironment,
        /** DEPLOY-106: the PR head is a fork; the preview-run relay knows it, a saved source may too. */
        pullRequestIsFork = false,
        /** FEAT-069: an auto-update is automatic but not a provider event. */
        policyOrigin?: DeploymentOrigin,
        /** The caller's platform role, so break glass keeps its control-role override. */
        actorPlatformRole: PlatformRole | null = null
    ): Promise<{
        deployment: CreatedDeployment
        enqueue: DeploymentQueueEnqueueInput
    }> {
        const { triggeredBy, systemActor } = actor

        // DEPLOY-007: every path (manual trigger, webhook, cascade) resolves the
        // environment row here. A trigger that names none is rejected before the
        // row, the manifest or a queue job exists — nothing is assumed. The legacy
        // name is what the configuration resolver, the state machine and the
        // preview gate understand.
        const reference = this.requireEnvironmentReferenceOf(input)
        const environment =
            resolvedEnvironment ??
            (await this.resolveDeploymentEnvironment(
                input.serviceId,
                reference
            ))
        const requestedEnvironment = this.legacyEnvironmentOf(
            environment,
            reference
        )

        // The environment kind selects the settings overlay. A preview inherits the base
        // (`null`) because its overrides are per baseline, not per "preview".
        const overlayKind =
            environment.kind === 'preview' ? null : environment.type
        const runtimeConfigurationSeed =
            await this.deploymentRepository.getRuntimeConfigurationSeed(
                input.serviceId,
                overlayKind
            )

        if (!runtimeConfigurationSeed) {
            throw new RuntimeNotFound({
                reason: `Service '${input.serviceId}' not found`,
            })
        }

        const serviceDependencies =
            await this.deploymentRepository.getServiceDependencies(
                input.serviceId
            )
        const crossProjectDependency = serviceDependencies.find(
            (dependency) =>
                dependency.dependsOnProjectId !==
                runtimeConfigurationSeed.projectId
        )

        if (crossProjectDependency) {
            throw new RuntimeInvalid({
                reason: `Service dependency '${crossProjectDependency.dependsOnServiceId}' belongs to a different project and cannot be deployed together`,
            })
        }

        // DEPLOY-002: resolve the whole request from the SAVED service. The client's
        // `source` may only name a dynamic ref; `execution` is ignored from here on.
        // The registry values are the operator's last word over the legacy columns; applying
        // them here is what makes a saved setting reach an actual deployment.
        const storedSettings = runtimeConfigurationSeed.settings ?? {}
        const storedService =
            Object.keys(storedSettings).length === 0
                ? runtimeConfigurationSeed.service
                : applySettingsToSavedService(
                      runtimeConfigurationSeed.service,
                      {
                          set: storedSettings,
                          unset: [],
                      }
                  )
        let settings = resolveDeploymentRequest({
            service: storedService,
            source: input.source,
            environment: requestedEnvironment,
        })

        // B05: the environment's traffic policy is authoritative for cross-region
        // failover. A service or group setting can name regions, but only the
        // environment can allow copies to spread across them. Applied before the
        // plan is sealed so the queued runner options carry the decision.
        const rules =
            environment.rules !== null && typeof environment.rules === 'object'
                ? environment.rules
                : null
        const trafficPolicy =
            rules !== null && typeof rules.trafficPolicy === 'object'
                ? (rules.trafficPolicy as Record<string, unknown>)
                : null
        const allowCrossRegionFailover =
            trafficPolicy?.allowCrossRegionFailover === true
        if (
            allowCrossRegionFailover &&
            settings.runtimeRunnerOptions?.placement !== undefined
        ) {
            settings = {
                ...settings,
                runtimeRunnerOptions: {
                    ...settings.runtimeRunnerOptions,
                    placement: {
                        ...settings.runtimeRunnerOptions.placement,
                        allowCrossRegionFailover: true,
                    },
                },
            }
        }

        // The saved release policy is a control surface, not a label: mode,
        // branch/tag/rule/image/webhook/schedule origin and the automatic path
        // must agree before any deployment row or queue job is created. Windows
        // and approvals are mirrored into the existing gates below/above.
        const triggerSourceId =
            systemActor?.startsWith('schedule:') === true
                ? 'schedule'
                : policyOrigin === 'auto-update'
                  ? 'image'
                  : systemActor !== null
                    ? (input.source?.sourceType ?? 'event')
                    : null
        const releasePolicyDecision = evaluateDeploymentAttemptPolicy({
            origin: policyOrigin ?? (systemActor === null ? 'manual' : 'event'),
            providerConfig: storedService.providerConfig,
            settings: storedSettings,
            sourceId: triggerSourceId,
        })
        if (!releasePolicyDecision.allowed) {
            throw new DeploymentRefused({
                // The core error union has no release code yet; keep the exact
                // code in the reason so an operator can act on it.
                code: 'deployment_policy_invalid',
                reason: `${releasePolicyDecision.reason} (${releasePolicyDecision.code})`,
            })
        }

        // DEPLOY-106: an untrusted fork's preview builds only when the project opted in.
        // The provenance comes from the verified webhook (the PR trigger source records it,
        // or the preview-run relay names it); a user session cannot fabricate it.
        const previewPolicy = resolvePreviewEnvironmentPolicy(
            runtimeConfigurationSeed.projectSettings
        )
        const sourceIsFork =
            settings.source.sourceType === 'github' &&
            settings.source.isFork === true
        // F05: enforce the canonical group `previews.*` policy (enabled,
        // production write/secrets refusal, malformed documents) before anything
        // is resolved or created; non-preview environments are a no-op.
        const deploymentPreviewPolicy = resolveDeploymentPreviewPolicy({
            settings: runtimeConfigurationSeed.settings ?? null,
            projectSettings: runtimeConfigurationSeed.projectSettings ?? null,
        })
        assertDeploymentPreviewPolicyAllowed({
            policy: deploymentPreviewPolicy,
            environment: requestedEnvironment,
            isFork: pullRequestIsFork || sourceIsFork,
            rawSettings: runtimeConfigurationSeed.settings ?? null,
        })
        assertPreviewForkAllowed({
            policy: previewPolicy,
            environment: requestedEnvironment,
            isFork: pullRequestIsFork || sourceIsFork,
        })

        // DEPLOY-008/DEPLOY-096: the saved configuration decides whether this deploy may run at
        // all. An inactive environment, a disabled service↔environment link or a link override is
        // a typed refusal — never a deployment the UI reported as off and the queue ran anyway.
        // A SYSTEM actor means a provider event (push, PR) caused this attempt, and only then do
        // the automatic-deploy / webhook / auto-sync / tracked-branch rules apply; a person may
        // always deploy by hand. The link overrides the plan consumes are merged into the
        // effective config, so the sealed manifest records what was applied.
        const enforcement =
            await this.deploymentRepository.getDeploymentEnforcementSeed(
                input.serviceId,
                environment.id
            )
        const triggerDecision = evaluateDeploymentTriggerPolicy({
            origin: policyOrigin ?? (systemActor === null ? 'manual' : 'event'),
            environmentName: environment.name,
            environment: enforcement.environment,
            link: enforcement.link,
            providerConfig: runtimeConfigurationSeed.service.providerConfig,
            branch:
                settings.source.sourceType === 'github' ||
                settings.source.sourceType === 'gitlab' ||
                settings.source.sourceType === 'gitea' ||
                settings.source.sourceType === 'bitbucket'
                    ? (settings.source.branch ?? null)
                    : null,
        })

        if (!triggerDecision.allowed) {
            throw new DeploymentRefused({
                code: triggerDecision.code,
                reason: triggerDecision.reason,
            })
        }

        if (Object.keys(triggerDecision.overrides).length > 0) {
            settings = {
                ...settings,
                effectiveConfig: {
                    ...settings.effectiveConfig,
                    ...triggerDecision.overrides,
                },
            }
        }

        let resolvedRuntimeConfiguration = await this.host.runUnwrapped(
            this.runtimeConfigurationAccessor.resolveForDeployment({
                serviceId: input.serviceId,
                projectId: runtimeConfigurationSeed.projectId,
                environment: requestedEnvironment,
                sourceType: settings.source.sourceType,
                projectSettings: runtimeConfigurationSeed.projectSettings,
                serviceRecord: runtimeConfigurationSeed.service,
            })
        )

        if (requestedEnvironment === 'preview') {
            // DEPLOY-105: the preview environment's OWN variables (encrypted at rest) are
            // the overlay. A fork preview replaces the base with nothing, so no production
            // value (secret or not) reaches untrusted code.
            // F05: preview-scoped secret bindings resolve from literals or the
            // service's effective environment; an unavailable binding refuses the
            // deploy instead of injecting a blank value.
            const previewIsFork = pullRequestIsFork || sourceIsFork
            const bindingValues: Record<string, string> = {}
            if (!previewIsFork) {
                const previewSecretRows =
                    typeof this.deploymentRepository
                        .getPreviewSecretBindings === 'function'
                        ? await this.deploymentRepository.getPreviewSecretBindings(
                              input.serviceId
                          )
                        : []
                for (const binding of previewSecretRows) {
                    if (binding.source === 'literal') {
                        if (binding.value === null || binding.value === '') {
                            if (binding.required) {
                                throw new RuntimeForbidden({
                                    reason: `preview secret config (literal binding '${binding.key}') has no stored value`,
                                })
                            }
                            continue
                        }
                        bindingValues[binding.key] = binding.value
                        continue
                    }
                    if (binding.source === 'environment-variable') {
                        const ref = binding.secretRef
                        const value =
                            ref === null || ref === ''
                                ? undefined
                                : resolvedRuntimeConfiguration.effective
                                      .environment[ref]
                        if (value === undefined || value === '') {
                            if (binding.required) {
                                throw new RuntimeForbidden({
                                    reason: `preview secret config (environment variable '${ref ?? ''}' for preview binding '${binding.key}') is unavailable`,
                                })
                            }
                            continue
                        }
                        bindingValues[binding.key] = value
                        continue
                    }
                    throw new RuntimeForbidden({
                        reason: `platform secret store (source platform-secret for preview binding '${binding.key}') is unavailable; use a literal or environment-variable binding`,
                    })
                }
            }
            const applied = previewEnvironmentOverlay({
                base: resolvedRuntimeConfiguration.effective.environment,
                overlay: dynamicEnvironmentValues(
                    await this.deploymentRepository.getEnvironmentVariableRows(
                        environment.id,
                        input.serviceId
                    )
                ),
                isFork: previewIsFork,
                secretsPolicy: deploymentPreviewPolicy.secrets,
                bindingValues,
            })
            const overlaidEnvironment: Record<string, string> =
                await this.host.runUnwrapped(
                    this.previewEnvOverlay.applyOverlay(
                        applied.base,
                        applied.overlay,
                        applied.strategy
                    )
                )
            resolvedRuntimeConfiguration = {
                ...resolvedRuntimeConfiguration,
                effective: {
                    ...resolvedRuntimeConfiguration.effective,
                    environment: overlaidEnvironment,
                },
            }
        }
        const stateMachineScopeConfig = this.buildStateMachineScopeConfig(
            resolvedRuntimeConfiguration
        )
        // DEPLOY-048: resolved before anything is created; a missing build secret fails the
        // trigger with a reason instead of producing an image without it. PROJ-025: the same
        // call splits the map, so a `build`-scoped key never reaches the workload.
        //
        // `declaredEnvironment` keeps the full map: the manifest records a ref + hash of every
        // declared key (never a value), including build inputs, so changing one flips the
        // redeploy-needed badge and a restore replays exactly what was declared.
        // The environment's own variables (the Variables tab) are part of the map.
        // Only the service-level column was read before, so a value saved for an
        // environment never reached the workload it was saved for. The service-level
        // map still wins a key, which is the documented precedence.
        //
        // A dynamic row is consumed HERE from the status the project tier persisted:
        // `dynamicEnvironmentValues` contributes a resolved row's value and throws
        // `RuntimeInvalid` for an unresolved one — the deployment is refused before a
        // row, a manifest or a queue job exists, never started with a blank or an
        // unexpanded template. The service id scopes the read, so a sibling's row
        // cannot leak in.
        const environmentScopedVariables = dynamicEnvironmentValues(
            await this.deploymentRepository.getEnvironmentVariableRows(
                environment.id,
                input.serviceId
            )
        )
        if (Object.keys(environmentScopedVariables).length > 0) {
            resolvedRuntimeConfiguration = {
                ...resolvedRuntimeConfiguration,
                effective: {
                    ...resolvedRuntimeConfiguration.effective,
                    environment: {
                        ...environmentScopedVariables,
                        ...resolvedRuntimeConfiguration.effective.environment,
                    },
                },
            }
        }
        // Builtin variables are completed here for a stable deploy: the deployment's own
        // public URL, its address on the platform network, its identity, and the same
        // for every sibling service. A preview keeps its references for the preview
        // link resolver, which points them at the preview instance, not at production.
        if (environment.kind !== 'preview') {
            // Siblings are the project's services, not only declared dependencies: a
            // `services.<name>.INTERNAL_URL` must reach the API sitting next to the web.
            const projectServices =
                await this.deploymentRepository.getProjectServices(
                    runtimeConfigurationSeed.projectId
                )
            const siblingUrls = new Map<string, string | null>()
            for (const sibling of projectServices) {
                siblingUrls.set(
                    sibling.id,
                    await this.host.runUnwrapped(
                        this.domainRoutingService.resolvePrimaryUrl(sibling.id)
                    )
                )
            }
            const selfPublicUrl = await this.host.runUnwrapped(
                this.domainRoutingService.resolvePrimaryUrl(input.serviceId)
            )
            const sourceFacts = settings.source as Record<string, unknown>
            const text = (value: unknown): string | null =>
                typeof value === 'string' && value.trim() !== ''
                    ? value.trim()
                    : null
            let resolvedEnvironment: Record<string, string>
            try {
                resolvedEnvironment = resolveBuiltinVariables(
                    resolvedRuntimeConfiguration.effective.environment,
                    {
                        self: {
                            name: runtimeConfigurationSeed.service.name,
                            serviceId: input.serviceId,
                            projectName: runtimeConfigurationSeed.projectName,
                            projectId: runtimeConfigurationSeed.projectId,
                            groupName:
                                runtimeConfigurationSeed.groupName ?? null,
                            groupId: runtimeConfigurationSeed.groupId ?? null,
                            environment: environment.name,
                            environmentId: environment.id,
                            environmentKind:
                                environment.type === 'preview' ||
                                environment.kind === 'ephemeral'
                                    ? 'preview'
                                    : 'stable',
                            previewName: null,
                            publicUrl: selfPublicUrl,
                            port: runtimeConfigurationSeed.service.port ?? null,
                            healthPath:
                                runtimeConfigurationSeed.service
                                    .healthCheckPath ?? null,
                            source: {
                                type: text(sourceFacts.sourceType),
                                url: text(sourceFacts.repositoryUrl),
                                branch: text(sourceFacts.branch),
                                tag: text(sourceFacts.tag),
                                ref: text(sourceFacts.ref),
                                commit: text(sourceFacts.commitSha),
                                image: text(
                                    runtimeConfigurationSeed.service
                                        .providerConfig?.image
                                ),
                            },
                        },
                        siblings: new Map(
                            projectServices.map((sibling) => [
                                sibling.name,
                                {
                                    name: sibling.name,
                                    serviceId: sibling.id,
                                    port: sibling.port,
                                    publicUrl:
                                        siblingUrls.get(sibling.id) ?? null,
                                },
                            ])
                        ),
                    }
                )
            } catch (error) {
                throw new RuntimeInvalid({
                    reason:
                        error instanceof UnresolvedBuiltinVariable
                            ? error.message
                            : `Environment builtin variables could not be resolved: ${
                                  error instanceof Error
                                      ? error.message
                                      : String(error)
                              }`,
                })
            }
            resolvedRuntimeConfiguration = {
                ...resolvedRuntimeConfiguration,
                effective: {
                    ...resolvedRuntimeConfiguration.effective,
                    environment: resolvedEnvironment,
                },
            }
        }
        const declaredEnvironment =
            resolvedRuntimeConfiguration.effective.environment
        const buildInputs = resolveBuildInputs({
            builderConfig: runtimeConfigurationSeed.service.builderConfig,
            environment: declaredEnvironment,
            scopes: runtimeConfigurationSeed.service.environmentVariableScopes,
            secretKeys:
                runtimeConfigurationSeed.service.secretEnvironmentVariables,
        })
        // FEAT-143: a build secret may be an external reference. It is resolved
        // HERE, before the job payload is sealed, because the builder needs the
        // value and the worker must never receive a literal `vault://…`. The
        // runtime environment is resolved later, at workload start, from the same
        // provider documents.
        // E07: registry references (`${{secrets.NAME}}`, whole-value) are
        // deliberately NOT resolved into this build-secrets map — they are a
        // runtime-only grammar, substituted at workload start in
        // `resolveJobEnvironment`. A build-scoped key holding one stays the
        // literal reference for the builder; that is unsupported on purpose.
        const resolvedBuildSecrets = await resolveSecretEnvironment(
            buildInputs.buildSecrets
        )
        resolvedRuntimeConfiguration = {
            ...resolvedRuntimeConfiguration,
            effective: {
                ...resolvedRuntimeConfiguration.effective,
                environment: buildInputs.runtimeEnvironment,
            },
        }

        if (
            !resolvedRuntimeConfiguration.effective.constraints
                .canDeployToRequestedEnvironment
        ) {
            throw new RuntimeInvalid({
                reason:
                    resolvedRuntimeConfiguration.effective.constraints.reason ??
                    'Deployment is blocked by runtime configuration',
            })
        }

        if (
            !resolvedRuntimeConfiguration.effective.constraints.providerAllowed
        ) {
            throw new RuntimeInvalid({
                reason: 'Deployment source provider is not allowed by runtime configuration',
            })
        }

        if (!resolvedRuntimeConfiguration.effective.constraints.runnerAllowed) {
            throw new RuntimeInvalid({
                reason: 'Deployment runner is not allowed by runtime configuration',
            })
        }

        // DEPLOY-060/061: an impossible request is refused here, with the numbers it
        // violated, instead of being clamped (or handed to the engine to fail obscurely).
        const resolvedEffective = resolvedRuntimeConfiguration.effective

        // Metering quota: the explicit project quota is checked before the
        // resolver's legacy defaults, so the refusal names the operator's
        // limit rather than a generic constraint. Storage is checked only when
        // a measurement exists; null is "not measured", never "empty".
        const quotaPolicy = projectQuotaFromSettings(
            runtimeConfigurationSeed.projectSettings,
            runtimeConfigurationSeed.plan?.entitlements ?? null
        )
        const measuredStorageBytes =
            quotaPolicy.storageBytes !== null &&
            typeof this.deploymentRepository.getProjectStorageBytes ===
                'function'
                ? await this.deploymentRepository.getProjectStorageBytes(
                      runtimeConfigurationSeed.projectId
                  )
                : null
        const now = new Date()
        const monthStart = new Date(
            Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
        )
        const deploysThisMonth =
            quotaPolicy.deploysPerMonth !== null &&
            typeof this.deploymentRepository.countProjectDeploymentsSince ===
                'function'
                ? await this.deploymentRepository.countProjectDeploymentsSince(
                      runtimeConfigurationSeed.projectId,
                      monthStart
                  )
                : null
        const quotaViolation = evaluateDeploymentQuota(quotaPolicy, {
            cpuMillicores: resolvedEffective.resources.cpuMillicores,
            memoryMb: resolvedEffective.resources.memoryMb,
            replicas: resolvedEffective.replicas.desired,
            measuredStorageBytes,
            deploysThisMonth,
        })
        if (quotaViolation !== null) {
            throw new RuntimeQuotaExceeded(quotaViolation)
        }

        if (!resolvedEffective.constraints.replicasWithinLimits) {
            throw new RuntimeInvalid({
                reason:
                    `Service '${input.serviceId}' requests ${String(resolvedEffective.replicas.desired)} replica(s), ` +
                    `outside the allowed range ${String(resolvedEffective.replicas.min)}–${String(resolvedEffective.replicas.max)}`,
            })
        }

        if (!resolvedEffective.constraints.resourcesWithinProjectLimits) {
            throw new RuntimeInvalid({
                reason:
                    `Service '${input.serviceId}' requests ${String(resolvedEffective.resources.cpuMillicores)}m CPU / ` +
                    `${String(resolvedEffective.resources.memoryMb)} MB memory, above the project limit`,
            })
        }

        // DEPLOY-061 / PROJ-082: the project's stored `defaultCpuLimit`/`defaultMemoryLimit`
        // are a real default only when the project declares them; the resolver's own
        // fallback numbers are not a cap the operator asked for, so they never reach the
        // container. Both keys are FLAT in `projects.settings`.
        const projectSettings = runtimeConfigurationSeed.projectSettings
        const declaresProjectLimits =
            typeof projectSettings?.defaultCpuLimit === 'string' ||
            typeof projectSettings?.defaultMemoryLimit === 'string'

        settings = applyResolvedExecutionRules(settings, {
            replicas: resolvedEffective.replicas,
            resources: declaresProjectLimits
                ? resolvedEffective.resources
                : null,
        })

        if (environment.kind === 'preview') {
            const previewTransition =
                this.deploymentStateMachineService.evaluatePreviewTransition(
                    {
                        operation: 'create',
                        environment: requestedEnvironment,
                        resolvedPreviewEnabled:
                            resolvedRuntimeConfiguration.effective.deployment
                                .previewEnabled,
                    },
                    stateMachineScopeConfig
                )

            if (!previewTransition.canProceed) {
                throw new RuntimeInvalid({
                    reason: previewTransition.violations
                        .map((violation) => violation.message)
                        .join(' '),
                })
            }
        }

        const sourceCheckout = await this.host.runUnwrapped(
            this.codeProviders.resolveSourceCheckout({
                ...input,
                source: settings.source,
            })
        )
        const serviceStorageConfig = await this.host.runUnwrapped(
            this.storagePolicies.resolveServiceStorageConfig({
                serviceId: input.serviceId,
                serviceMetadata: resolvedRuntimeConfiguration.service.metadata,
                source: settings.source,
                runtimeConfiguration: resolvedRuntimeConfiguration,
            })
        )
        const storageBinding = await this.host.runUnwrapped(
            this.storageProviders.resolveStorageBinding(
                // The provider sees the RESOLVED name, not the raw reference: a
                // trigger may name the environment by id only, and a volume name
                // must never fall back to an assumed environment.
                {
                    ...input,
                    environment: environment.name,
                    source: settings.source,
                },
                serviceStorageConfig
            )
        )

        const requestedContainerImage =
            sourceCheckout && 'containerImage' in sourceCheckout
                ? sourceCheckout.containerImage
                : null
        const requestedRunnerForStateMachine = settings.runner
        const stateMachine = this.deploymentStateMachineService.evaluate(
            {
                provider:
                    sourceCheckout?.provider ?? settings.source.sourceType,
                builder: settings.builder,
                runner: requestedRunnerForStateMachine,
                hasContainerImage: Boolean(requestedContainerImage?.trim()),
                hasCustomBuildCommand: false,
                hasCustomRunCommand: false,
            },
            stateMachineScopeConfig
        )

        if (!stateMachine.canProceed) {
            throw new RuntimeInvalid({
                reason: stateMachine.violations
                    .map((violation) => violation.message)
                    .join(' '),
            })
        }

        const resolvedBuilder = stateMachine.normalizedBuilder
        const resolvedRuntimeRunner = stateMachine.normalizedRunner

        if (
            resolvedRuntimeRunner === 'dockerfile' &&
            (!requestedContainerImage ||
                requestedContainerImage.trim().length === 0) &&
            !resolvedBuilder
        ) {
            const sourceProvider =
                sourceCheckout?.provider ?? settings.source.sourceType
            throw new RuntimeInvalid({
                reason: `${sourceProvider} source with runtimeRunner 'dockerfile' requires either an explicit containerImage or compatible builder in the saved service`,
            })
        }

        const correlationId = randomUUID()
        const deploymentId = randomUUID()
        const environmentId = environment.id
        // PROJ-089/DEPLOY-009: one resolved policy decides whether this attempt
        // parks. Every source (environment flag, group setting, legacy production
        // flag) is combined before anything is written, and an unsatisfiable N-of-M
        // count is refused here rather than parked for a vote that can never arrive.
        const approvalGate = await this.approvalGateFor({
            projectId: runtimeConfigurationSeed.projectId,
            requesterId: triggeredBy,
            actorPlatformRole,
            environmentName: environment.name,
            isProduction: requestedEnvironment === 'production',
            environmentRequireApproval: environment.requireApproval,
            projectRequireApprovalForProduction:
                resolvedRuntimeConfiguration.effective.deployment
                    .requireApprovalForProduction,
            settings: storedSettings,
        })
        // Release holds gate every attempt, approved or not: a `block` window
        // refuses, a `queue` window parks the job until it closes. The release
        // calendar and the operator's maintenance windows are merged here, so a
        // deploy cannot slip through a maintenance window the calendar knew
        // nothing about. Break glass is the same explicit capability the approval
        // gate uses, and it applies to the freeze calendar only.
        const guard = await this.evaluateReleaseGuardForAttempt({
            settings: storedSettings,
            projectId: runtimeConfigurationSeed.projectId,
            serviceId: input.serviceId,
            now: new Date(),
            deploymentId,
            actorId: triggeredBy,
            breakGlassCapability: approvalGate.breakGlassCapability,
        })
        if (guard.decision === 'block') {
            throw new DeploymentRefused({
                code: guard.code,
                reason:
                    guard.reason ?? 'Deployment is blocked by a release hold',
            })
        }
        const freezeUntil = guard.decision === 'queue' ? guard.until : null
        const guardWindow = guard.label ?? guard.source ?? 'release hold'
        const guardNoun =
            guard.source === 'maintenance'
                ? 'maintenance window'
                : 'release freeze window'
        const requiresApproval = approvalGate.required
        // DEPLOY-003: the manifest is built and stored ON the row before the job is
        // enqueued, so a restart between trigger and execution keeps the plan, the
        // effective config and the env snapshot refs.
        const releaseManifest = buildReleaseManifest({
            deploymentId,
            serviceId: input.serviceId,
            environment: environment.name,
            environmentId,
            actorUserId: triggeredBy,
            actorSystemId: systemActor,
            parentDeploymentId: actor.parentDeploymentId ?? null,
            settings,
            environmentVariables: declaredEnvironment,
        })

        await this.assertProjectDeploymentCapacity(
            runtimeConfigurationSeed.projectId,
            input.serviceId
        )

        const deployment = await this.deploymentRepository.create({
            id: deploymentId,
            serviceId: input.serviceId,
            triggeredBy,
            environment: environment.name,
            environmentId,
            sourceType: settings.source.sourceType,
            sourceConfig: settings.source,
            releaseManifest,
            status: requiresApproval ? 'awaiting_approval' : 'queued',
            metadata: {
                ...(freezeUntil !== null ? { freezeUntil } : {}),
                ...releaseGuardMetadata(guard),
                ...(requiresApproval
                    ? approvalPolicyMetadata({
                          allowList: approvalGate.allowList,
                          delegations: approvalGate.delegations,
                      })
                    : {}),
            },
            ...(guard.auditEvent
                ? {
                      auditEvents: [
                          {
                              scope: 'freeze' as const,
                              reason: guard.auditEvent.reason,
                              actorId: guard.auditEvent.actorId,
                          },
                      ],
                  }
                : {}),
        })

        if (freezeUntil !== null) {
            await this.deploymentRepository.insertLog(deployment.id, {
                level: 'info',
                message: `Deployment queued by ${guardNoun} '${guardWindow}' until ${freezeUntil}`,
                phase: 'queued',
                step:
                    guard.source === 'maintenance'
                        ? 'maintenance_window'
                        : 'freeze_window',
                stage: 'approval',
                correlationId,
                metadata: {
                    structured: true,
                    releaseGuardWindow: guard.label,
                    releaseGuardSource: guard.source,
                    freezeUntil,
                },
            })
        }

        await this.deploymentRepository.insertLog(deployment.id, {
            level: 'info',
            message: 'Deployment request resolved from saved service',
            phase: 'queued',
            step: 'checkout_resolved',
            stage: 'provider',
            correlationId,
            metadata: {
                provider:
                    sourceCheckout?.provider ?? settings.source.sourceType,
                resolvedBuilder,
                resolvedRuntimeRunner,
                planHash: releaseManifest.planHash,
                hasStorageBinding: Boolean(storageBinding),
                ...(systemActor ? { systemActor } : {}),
                structured: true,
            },
        })

        await this.emitLifecycleQueued(
            deployment,
            null,
            requiresApproval
                ? 'Deployment awaiting production approval'
                : freezeUntil !== null
                  ? `Deployment queued until the ${guardNoun} ends (${freezeUntil})`
                  : 'Deployment queued'
        )

        if (requiresApproval) {
            const approval = await this.deploymentRepository.createApproval({
                deploymentId: deployment.id,
                requestedBy: triggeredBy,
                requestedBySystem: systemActor,
                requiredRole: approvalGate.requiredRole,
                requiredApprovals: approvalGate.approvers,
                expiresAt: approvalExpiryFrom(),
            })
            if (approval === null) {
                throw new RuntimeConflict({
                    reason: `Deployment '${deployment.id}' already has an approval request`,
                })
            }
            await this.recordApprovalEvent(
                deployment.serviceId,
                deployment.id,
                approval
            )
            this.emitApprovalNotification('approval.requested', approval, {
                serviceId: deployment.serviceId,
                environment: deployment.environment,
            })
        }

        return {
            deployment,
            enqueue: {
                type: 'deploy',
                idempotencyKey: `deploy:${deployment.id}:trigger`,
                payload: {
                    deploymentId: deployment.id,
                    serviceId: deployment.serviceId,
                    projectId: runtimeConfigurationSeed.projectId,
                    environment: deployment.environment,
                    observability: {
                        correlationId,
                        source: 'deployment.trigger',
                    },
                    context: {
                        sourceType: deployment.sourceType,
                        triggeredBy,
                        correlationId,
                        releaseConcurrency:
                            resolveReleaseConcurrency(storedSettings),
                        executionPlan: {
                            builder: resolvedBuilder,
                            runner: resolvedRuntimeRunner,
                            // The Dockerfile the service named (`docker/Dockerfile.web`). Without it the
                            // builder looked for a root Dockerfile and refused a valid repository.
                            dockerfilePath: dockerfilePathOf(
                                runtimeConfigurationSeed.service.providerConfig
                            ),
                            runtimeRunnerOptions: settings.runtimeRunnerOptions,
                            customCommands: null,
                            // FEAT-046: the overlays travel with the job so a
                            // retry applies exactly the bytes the plan sealed.
                            patches:
                                settings.patches.length > 0
                                    ? [...settings.patches]
                                    : null,
                            buildArgs:
                                Object.keys(buildInputs.buildArgs).length > 0
                                    ? buildInputs.buildArgs
                                    : null,
                            buildSecrets:
                                Object.keys(resolvedBuildSecrets).length > 0
                                    ? resolvedBuildSecrets
                                    : null,
                            ...(settings.buildResources === null
                                ? {}
                                : { buildResources: settings.buildResources }),
                            healthChecks: null,
                            // DEPLOY-054: the release phase travels with the job, so the executor
                            // runs exactly what the sealed plan resolved (a retry re-reads it).
                            lifecycleCommands: settings.lifecycleCommands,
                        },
                        ...(sourceCheckout ? { sourceCheckout } : {}),
                        storageBinding,
                        dependencyGraph: {
                            serviceId: input.serviceId,
                            dependencies: serviceDependencies.map(
                                (dependency) => ({
                                    dependsOnServiceId:
                                        dependency.dependsOnServiceId,
                                    isRequired: dependency.isRequired,
                                    // PROJ-164: the per-edge share/isolate policy
                                    // travels with the graph so the plan/preview
                                    // can act on it instead of rediscovering it.
                                    targetConfig: dependency.targetConfig,
                                })
                            ),
                            requiredServiceIds: serviceDependencies
                                .filter((dependency) => dependency.isRequired)
                                .map(
                                    (dependency) =>
                                        dependency.dependsOnServiceId
                                ),
                        },
                        runtimeConfiguration: referencedQueueJobPayload(
                            resolvedRuntimeConfiguration.effective
                        ),
                        // DEPLOY-021: the saved `deploymentTimeout` is read HERE, at trigger time,
                        // and travels with the job so the executor bounds the number the operator
                        // had when they pressed Deploy.
                        timeouts: {
                            deployMs: resolveDeployTimeoutMs(
                                runtimeConfigurationSeed.projectSettings
                            ),
                        },
                    },
                },
                // DEPLOY-020: the persisted deploy policy owns the attempt budget; the
                // queue applies the same policy's backoff when it re-queues a transient
                // failure.
                maxAttempts: await this.retryMaxAttemptsFor('deploy'),
                metadata: {
                    reason: 'deployment_trigger',
                    source: 'deployment.trigger',
                    ...(requiresApproval ? { approvalPending: true } : {}),
                    ...(freezeUntil !== null ? { freezeUntil } : {}),
                    ...(actor.parentDeploymentId
                        ? { parentDeploymentId: actor.parentDeploymentId }
                        : {}),
                },
                ...(!requiresApproval && freezeUntil !== null
                    ? { availableAt: freezeUntil }
                    : {}),
            },
        }
    }

    // ── DEPLOY-080 / PROJ-164: dependency-ordered RUNS ──────────────────────
    // A run owns waves of deployments. The per-deployment work stays in the one executor
    // (`this.workflow.deployFromManifest`); a run only decides what to create, in what order, with which
    // links, and what it owns for teardown.

    /** Defensive read of our own persisted row: a truncated run plan must fail, not half-run. */
    private readRunPlan(
        plan: Record<string, unknown>
    ): DeploymentRunPlan | null {
        const { waves, queue, links } = plan
        if (!Array.isArray(waves) || !isRecord(queue)) return null
        const parsedWaves: DeploymentRunWave[] = []
        for (const wave of waves) {
            if (!isRecord(wave) || !Array.isArray(wave.members)) return null
            const members: DeploymentRunMember[] = []
            for (const member of wave.members) {
                if (
                    !isRecord(member) ||
                    typeof member.key !== 'string' ||
                    typeof member.serviceId !== 'string' ||
                    typeof member.deploymentId !== 'string'
                ) {
                    return null
                }
                members.push({
                    key: member.key,
                    serviceId: member.serviceId,
                    deploymentId: member.deploymentId,
                    mode:
                        typeof member.mode === 'string'
                            ? member.mode
                            : 'deploy',
                    owned: member.owned === true,
                    resourceId:
                        typeof member.resourceId === 'string'
                            ? member.resourceId
                            : null,
                    isRequired: member.isRequired !== false,
                })
            }
            parsedWaves.push({
                index:
                    typeof wave.index === 'number'
                        ? wave.index
                        : parsedWaves.length,
                members,
            })
        }
        return {
            runId: typeof plan.runId === 'string' ? plan.runId : '',
            kind: plan.kind === 'preview' ? 'preview' : 'cascade',
            rootKey: typeof plan.rootKey === 'string' ? plan.rootKey : '',
            waves: parsedWaves.sort((a, b) => a.index - b.index),
            queue: queue as Record<string, DeploymentQueueEnqueueInput>,
            links: isRecord(links)
                ? (links as Record<string, Record<string, string>>)
                : {},
        }
    }

    private runMetaOf(
        metadata: Record<string, unknown> | null | undefined
    ): { runId: string; waveIndex: number; key: string } | null {
        const run = isRecord(metadata) ? metadata.run : null
        if (
            !isRecord(run) ||
            typeof run.runId !== 'string' ||
            typeof run.waveIndex !== 'number' ||
            typeof run.key !== 'string'
        ) {
            return null
        }
        return { runId: run.runId, waveIndex: run.waveIndex, key: run.key }
    }

    /** A deployment row's metadata is typed; a run marker is additive bookkeeping, never a rule. */
    private runMetadata(patch: Record<string, unknown>): never {
        return patch as never
    }

    /**
     * A run's bookkeeping must never mask the error that failed it: mark the rows, release nothing,
     * and keep the original failure as the one the caller sees.
     */
    private async bestEffort(
        action: () => Promise<unknown> | undefined
    ): Promise<void> {
        try {
            await action()
        } catch {
            // The run is already failing; a second write failing changes nothing for the operator.
        }
    }

    /**
     * Every dependency edge reachable from `rootServiceId` in the PERSISTED graph. A cross-project edge
     * is refused (DEC-DEPLOY-6), loudly, before anything is created.
     */
    private async collectCascadeEdges(
        rootServiceId: string,
        projectId: string
    ): Promise<CascadeDependencyEdge[]> {
        const edges: CascadeDependencyEdge[] = []
        const seen = new Set<string>([rootServiceId])
        const pending = [rootServiceId]
        while (pending.length > 0) {
            const current = pending.shift()
            if (current === undefined) continue
            for (const dependency of await this.deploymentRepository.getServiceDependencies(
                current
            )) {
                if (dependency.dependsOnProjectId !== projectId) {
                    throw new RuntimeInvalid({
                        reason: `Service '${current}' depends on '${dependency.dependsOnServiceId}' in another project; a cascade cannot deploy across project boundaries`,
                    })
                }
                // PROJ-164 / PROJ-091: the persisted per-edge policy says whether the target is
                // deployed by this cascade or reused/linked. A reused target is never ordered.
                const targetConfig = isRecord(dependency.targetConfig)
                    ? dependency.targetConfig
                    : null
                const mode =
                    typeof targetConfig?.mode === 'string'
                        ? targetConfig.mode
                        : null
                const deployable =
                    mode === null || mode === 'isolated' || mode === 'ephemeral'
                edges.push({
                    serviceId: current,
                    dependsOnServiceId: dependency.dependsOnServiceId,
                    isRequired: dependency.isRequired && deployable,
                    deployable,
                })
                if (!seen.has(dependency.dependsOnServiceId)) {
                    seen.add(dependency.dependsOnServiceId)
                    pending.push(dependency.dependsOnServiceId)
                }
            }
        }
        return edges
    }

    private async markRunRowsFailed(
        runId: string,
        reason: string
    ): Promise<void> {
        const run = await this.host.runUnwrapped(
            this.deploymentRuns.findRun(runId)
        )
        const plan = run ? this.readRunPlan(run.plan) : null
        if (!plan) return
        for (const wave of plan.waves) {
            for (const member of wave.members) {
                await this.bestEffort(() =>
                    this.deploymentRepository.updateStatus(
                        member.deploymentId,
                        'failed',
                        this.runMetadata({
                            failedAt: new Date().toISOString(),
                            runId,
                            runBlockedReason: reason,
                        })
                    )
                )
                await this.bestEffort(() =>
                    this.deploymentRepository.insertLog(member.deploymentId, {
                        level: 'error',
                        message: reason,
                        phase: 'failed',
                        step: 'run_failed',
                        stage: 'dependency',
                        correlationId: member.deploymentId,
                        metadata: { structured: true, runId },
                    })
                )
            }
        }
    }

    /**
     * DEPLOY-080: deploy a service AND its dependencies, dependency-first.
     *
     * The order comes from `service_dependencies` (the persisted graph); the waves are recorded on a
     * durable run row before anything is enqueued, and only the first wave is queued. Each completed
     * wave enqueues the next. A failed REQUIRED dependency fails the rest of the run with a reason —
     * the stack can never deploy on a broken prerequisite.
     */
    deployCascade(
        input: DeploymentTriggerInput,
        userId: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            await this.assertDeploymentServiceAccess(
                input.serviceId,
                userId,
                ['owner', 'maintainer', 'deployer'],
                actorPlatformRole
            )
            // DEPLOY-007: resolve the target environment once for the whole run — the
            // members share the project (a cross-project dependency is refused later).
            // A cascade with no named environment is rejected before the run row exists.
            const reference = this.requireEnvironmentReferenceOf(input)
            const environment = await this.resolveDeploymentEnvironment(
                input.serviceId,
                reference
            )
            if (
                this.legacyEnvironmentOf(environment, reference) ===
                'production'
            ) {
                await this.host.runUnwrapped(
                    this.approvalGuard.require(
                        userId,
                        'deployment:create',
                        'deployment.create',
                        [input.serviceId]
                    )
                )
            }

            const projectId =
                await this.deploymentRepository.getServiceProjectId(
                    input.serviceId
                )
            if (!projectId) {
                throw new RuntimeNotFound({
                    reason: `Service '${input.serviceId}' not found`,
                })
            }
            const edges = await this.collectCascadeEdges(
                input.serviceId,
                projectId
            )
            const plan = planDeploymentCascade({
                rootServiceId: input.serviceId,
                edges,
            })

            if (plan.waves.length === 0) {
                // Nothing depends on anything: a cascade of one is the normal trigger.
                const deployment = await this.queueTriggeredDeployment(
                    input,
                    userId,
                    null,
                    environment,
                    undefined,
                    actorPlatformRole
                )
                return {
                    runId: deployment.id,
                    waves: [
                        {
                            index: 0,
                            deployments: [
                                {
                                    serviceId: input.serviceId,
                                    deploymentId: deployment.id,
                                },
                            ],
                        },
                    ],
                }
            }

            const runId = randomUUID()
            await this.host.runUnwrapped(
                this.deploymentRuns.createRun({
                    id: runId,
                    kind: 'cascade',
                    rootServiceId: input.serviceId,
                    environment: environment.name,
                    plan: {},
                    actor: { userId },
                })
            )

            const waves: DeploymentRunWave[] = []
            const queueInputs: Record<string, DeploymentQueueEnqueueInput> = {}
            try {
                const claim = async (
                    key: string,
                    serviceId: string,
                    deploymentId: string,
                    isRequired: boolean
                ) => {
                    const resourceId = `run-${runId}-${key}`
                    const claimed = await this.host.runUnwrapped(
                        this.deploymentRuns.claimResource({
                            runId,
                            dependencyKey: key,
                            mode: 'cascade',
                            owned: true,
                            resourceId,
                            deploymentId,
                        })
                    )
                    if (claimed === null) {
                        throw new RuntimeInvalid({
                            reason: `Run '${runId}' could not claim '${resourceId}': another live run owns it`,
                        })
                    }
                    return { resourceId, serviceId, deploymentId, isRequired }
                }

                for (const [waveIndex, wave] of plan.waves.entries()) {
                    const members: DeploymentRunMember[] = []
                    for (const node of wave) {
                        const attempt = await this.resolveDeploymentAttempt(
                            {
                                serviceId: node.serviceId,
                                environment: input.environment,
                                ...(input.environmentId === undefined
                                    ? {}
                                    : { environmentId: input.environmentId }),
                            },
                            { triggeredBy: userId, systemActor: null },
                            environment,
                            false,
                            undefined,
                            actorPlatformRole
                        )
                        const claimed = await claim(
                            node.serviceId,
                            node.serviceId,
                            attempt.deployment.id,
                            node.isRequired
                        )
                        queueInputs[attempt.deployment.id] = attempt.enqueue
                        members.push({
                            key: node.serviceId,
                            serviceId: node.serviceId,
                            deploymentId: attempt.deployment.id,
                            mode: 'deploy',
                            owned: true,
                            resourceId: claimed.resourceId,
                            isRequired: node.isRequired,
                        })
                    }
                    waves.push({ index: waveIndex, members })
                }

                const rootAttempt = await this.resolveDeploymentAttempt(
                    input,
                    {
                        triggeredBy: userId,
                        systemActor: null,
                    },
                    environment,
                    false,
                    undefined,
                    actorPlatformRole
                )
                const rootClaim = await claim(
                    input.serviceId,
                    input.serviceId,
                    rootAttempt.deployment.id,
                    true
                )
                queueInputs[rootAttempt.deployment.id] = rootAttempt.enqueue
                waves.push({
                    index: waves.length,
                    members: [
                        {
                            key: input.serviceId,
                            serviceId: input.serviceId,
                            deploymentId: rootAttempt.deployment.id,
                            mode: 'deploy',
                            owned: true,
                            resourceId: rootClaim.resourceId,
                            isRequired: true,
                        },
                    ],
                })

                const runPlan: DeploymentRunPlan = {
                    runId,
                    kind: 'cascade',
                    rootKey: input.serviceId,
                    waves,
                    queue: queueInputs,
                    links: {},
                }
                await this.host.runUnwrapped(
                    this.deploymentRuns.updateRun(runId, {
                        plan: runPlan,
                    })
                )
                await this.enqueueRunWave(runPlan, 0)
            } catch (error) {
                const reason =
                    error instanceof Error ? error.message : String(error)
                await this.bestEffort(() =>
                    this.host.runUnwrapped(
                        this.deploymentRuns.updateRun(runId, {
                            status: 'failed',
                            error: reason,
                        })
                    )
                )
                throw error
            }

            return {
                runId,
                waves: waves.map((wave) => ({
                    index: wave.index,
                    deployments: wave.members.map((member) => ({
                        serviceId: member.serviceId,
                        deploymentId: member.deploymentId,
                    })),
                })),
            }
        })
    }

    /**
     * PROJ-164: a PREVIEW RUN over a multi-service graph, from the plan the preview resolver produced.
     *
     * Per dependency: `shared`/`staging`/`external` are LINKED, never created or mutated;
     * `isolated`/`ephemeral` are created by this run and recorded as owned. Each deployment gets the
     * plan's links for the keys it depends on, the waves follow the graph, and only the first wave is
     * queued. The ledger is written BEFORE the first wave, so teardown (and a restart) always knows
     * what the run owns.
     */
    deployPreviewRun(
        input: { plan: unknown; isFork?: boolean },
        userId: string,
        actorPlatformRole: PlatformRole | null = null,
        /**
         * A verified system actor (fleet relaying a webhook): it has no project
         * membership and no user row, so it is recorded AS the system and acts with
         * platform authority — the signed claim already proved it holds the secret.
         */
        systemActor: string | null = null
    ) {
        return attempt(async () => {
            let plan = parsePreviewRunPlan(input.plan)
            // F05: bind stored dependency overrides and enforce the preview policy
            // before anything is created. The policy comes from the root service's
            // effective settings (group settings already merged).
            const policyRoot = plan.dependencies.find(
                (dependency) => dependency.key === plan.rootKey
            )
            if (policyRoot?.serviceId) {
                const seed =
                    await this.deploymentRepository.getRuntimeConfigurationSeed(
                        policyRoot.serviceId
                    )
                if (seed) {
                    const previewPolicy = resolveDeploymentPreviewPolicy({
                        settings: seed.settings ?? null,
                        projectSettings: seed.projectSettings ?? null,
                    })
                    assertDeploymentPreviewPolicyAllowed({
                        policy: previewPolicy,
                        environment: 'preview',
                        isFork: input.isFork === true,
                        rawSettings: seed.settings ?? null,
                    })
                    const bindings =
                        typeof this.deploymentRepository
                            .getPreviewDependencyBindings === 'function'
                            ? await this.deploymentRepository.getPreviewDependencyBindings(
                                  policyRoot.serviceId
                              )
                            : []
                    plan = applyPreviewDependencyBindings(plan, bindings)
                    // Backward compatibility: only an explicit group previews.*
                    // policy enforces dependency access; projects without one keep
                    // their pre-F05 preview runs.
                    if (previewPolicy.source === 'group') {
                        const dependencyProvides: Array<{
                            serviceId: string | null
                            provides: Record<string, unknown> | null
                        }> = []
                        for (const dependency of plan.dependencies) {
                            if (!dependency.serviceId) continue
                            const settings =
                                typeof this.deploymentRepository
                                    .getPreviewSettingsForService === 'function'
                                    ? await this.deploymentRepository.getPreviewSettingsForService(
                                          dependency.serviceId
                                      )
                                    : {}
                            const raw = settings['previews.provides']
                            let provides: Record<string, unknown> | null = null
                            if (
                                raw !== undefined &&
                                raw !== null &&
                                raw !== ''
                            ) {
                                try {
                                    const parsed: unknown =
                                        typeof raw === 'string'
                                            ? JSON.parse(raw)
                                            : raw
                                    provides =
                                        parsed !== null &&
                                        typeof parsed === 'object' &&
                                        !Array.isArray(parsed)
                                            ? (parsed as Record<
                                                  string,
                                                  unknown
                                              >)
                                            : { invalid: true }
                                } catch {
                                    provides = { invalid: true }
                                }
                            }
                            dependencyProvides.push({
                                serviceId: dependency.serviceId,
                                provides,
                            })
                        }
                        assertPreviewRunPolicy({
                            policy: previewPolicy,
                            plan,
                            dependencyProvides,
                        })
                    }
                }
            }
            assertPreviewRunSafe(plan)
            const system =
                systemActor === null
                    ? null
                    : systemActor.startsWith('system:')
                      ? systemActor
                      : `system:${systemActor}`
            const accessRole: PlatformRole | null =
                system === null ? actorPlatformRole : 'operator'
            const attribution = {
                triggeredBy: system === null ? userId : null,
                systemActor: system,
            }
            // The run's links, as the plan carries them. Built ONCE: the same map is
            // injected into every deployment and persisted on the run, so a restart
            // re-queues the values the run was planned with. A link that names a URL
            // reference is completed just before the run is recorded, once every owned
            // database has produced its own values (see `resolvePreviewLinkReferences`).
            const links = this.previewRunLinks(plan)
            this.assertPreviewLinksResolvable(links)
            const dependencyByKey = new Map(
                plan.dependencies.map((dependency) => [
                    dependency.key,
                    dependency,
                ])
            )
            const root = dependencyByKey.get(plan.rootKey)
            if (!root?.serviceId || !isOwnedPreviewMode(root.mode)) {
                throw new RuntimeInvalid({
                    reason: `Preview run root '${plan.rootKey}' must name a serviceId and an owned mode (isolated or ephemeral)`,
                })
            }
            await this.assertDeploymentServiceAccess(
                root.serviceId,
                userId,
                ['owner', 'maintainer', 'deployer'],
                accessRole
            )

            const edges = plan.dependencies.flatMap((dependency) =>
                dependency.dependsOn.map((dependsOnKey) => ({
                    serviceId: dependency.key,
                    dependsOnServiceId: dependsOnKey,
                    // The preview plan does not encode required/optional: every edge of an owned
                    // dependency is required for the preview to be meaningful.
                    isRequired: true,
                }))
            )
            const graphPlan = planDeploymentCascade({
                rootServiceId: plan.rootKey,
                edges,
            })

            const runId = randomUUID()
            const createdDeployments: string[] = []
            // Databases this run created; a failure drops exactly these, never a reused one.
            const createdDatabases: PreviewDatabaseResource[] = []
            try {
                await this.host.runUnwrapped(
                    this.deploymentRuns.createRun({
                        id: runId,
                        kind: 'preview',
                        rootServiceId: root.serviceId,
                        environment: 'preview',
                        plan: {},
                        actor: system === null ? { userId } : { system },
                    })
                )

                const waves: DeploymentRunWave[] = []
                const queueInputs: Record<string, DeploymentQueueEnqueueInput> =
                    {}
                // The plan's links plus the URLs of databases this run creates.
                const runLinks: Record<string, Record<string, string>> = {
                    ...links,
                }

                const deployDependency = async (
                    dependency: PreviewRunDependency,
                    waveIndex: number
                ) => {
                    const serviceId = dependency.serviceId
                    if (!serviceId) {
                        throw new RuntimeInvalid({
                            reason: `Preview dependency '${dependency.key}' is '${dependency.mode}' but names no serviceId`,
                        })
                    }
                    await this.assertDeploymentServiceAccess(
                        serviceId,
                        userId,
                        ['owner', 'maintainer', 'deployer'],
                        accessRole
                    )
                    // Only an owned database creates anything; shared/staging/external return `null`
                    // and keep the plan's link untouched.
                    const database = await this.host.runUnwrapped(
                        this.previewDatabases.provision({
                            runId,
                            projectId: plan.projectId,
                            dependency,
                        })
                    )
                    if (database) {
                        createdDatabases.push(database.resource)
                        runLinks[dependency.key] = {
                            ...(runLinks[dependency.key] ?? {}),
                            ...database.link,
                        }
                    }
                    const attempt = await this.resolveDeploymentAttempt(
                        { serviceId, environment: 'preview' },
                        attribution,
                        undefined,
                        input.isFork === true
                    )
                    createdDeployments.push(attempt.deployment.id)
                    const resourceId =
                        database?.resource.resourceId ??
                        dependency.resourceId ??
                        previewResourceName(runId, dependency.key)
                    const claimed = await this.host.runUnwrapped(
                        this.deploymentRuns.claimResource({
                            runId,
                            dependencyKey: dependency.key,
                            mode: dependency.mode,
                            owned: true,
                            resourceId,
                            deploymentId: attempt.deployment.id,
                        })
                    )
                    if (claimed === null) {
                        throw new RuntimeInvalid({
                            reason: `Preview resource '${resourceId}' is already owned by another live run; refusing to route two previews to one resource`,
                        })
                    }
                    queueInputs[attempt.deployment.id] = this.withPreviewLinks(
                        attempt.enqueue,
                        {
                            runId,
                            resourceId,
                            dependsOnKeys: dependency.dependsOn,
                        }
                    )
                    const wave = waves.find(
                        (entry) => entry.index === waveIndex
                    )
                    const member: DeploymentRunMember = {
                        key: dependency.key,
                        serviceId,
                        deploymentId: attempt.deployment.id,
                        mode: dependency.mode,
                        owned: true,
                        resourceId,
                        isRequired: true,
                    }
                    if (wave) wave.members.push(member)
                    else waves.push({ index: waveIndex, members: [member] })
                }

                for (const [waveIndex, wave] of graphPlan.waves.entries()) {
                    for (const node of wave) {
                        const dependency = dependencyByKey.get(node.serviceId)
                        if (!dependency) continue
                        if (isOwnedPreviewMode(dependency.mode)) {
                            await deployDependency(dependency, waveIndex)
                            continue
                        }
                        // Reused: recorded so teardown can see it, never claimed as owned.
                        await this.host.runUnwrapped(
                            this.deploymentRuns.claimResource({
                                runId,
                                dependencyKey: dependency.key,
                                mode: dependency.mode,
                                owned: false,
                                resourceId:
                                    dependency.externalUrl ??
                                    dependency.serviceId ??
                                    null,
                                deploymentId: null,
                            })
                        )
                    }
                }
                await deployDependency(root, graphPlan.waves.length)

                const runPlan: DeploymentRunPlan = {
                    runId,
                    kind: 'preview',
                    rootKey: plan.rootKey,
                    waves: waves.sort((a, b) => a.index - b.index),
                    queue: queueInputs,
                    links: await this.resolvePreviewLinkReferences(
                        runLinks,
                        dependencyByKey
                    ),
                }
                await this.host.runUnwrapped(
                    this.deploymentRuns.updateRun(runId, {
                        plan: runPlan,
                    })
                )
                await this.enqueueRunWave(runPlan, runPlan.waves[0]?.index ?? 0)

                return {
                    runId,
                    waves: runPlan.waves.map((wave) => ({
                        index: wave.index,
                        deployments: wave.members.map((member) => ({
                            key: member.key,
                            mode: member.mode,
                            deploymentId: member.deploymentId,
                        })),
                    })),
                }
            } catch (error) {
                const reason =
                    error instanceof Error ? error.message : String(error)
                await this.bestEffort(() =>
                    this.host.runUnwrapped(
                        this.deploymentRuns.updateRun(runId, {
                            status: 'failed',
                            error: reason,
                        })
                    )
                )
                for (const deploymentId of createdDeployments) {
                    await this.bestEffort(() =>
                        this.deploymentRepository.updateStatus(
                            deploymentId,
                            'failed',
                            this.runMetadata({
                                failedAt: new Date().toISOString(),
                                runId,
                                runBlockedReason: reason,
                            })
                        )
                    )
                }
                // Only the databases this run created are dropped; a reused staging/shared one is not.
                await this.bestEffort(() =>
                    this.host.runUnwrapped(
                        this.previewDatabases.release(createdDatabases)
                    )
                )
                throw error
            }
        })
    }

    /**
     * The links a preview run injects, as the plan states them.
     *
     * An `external` hop names an endpoint (`externalUrl`); every other value the
     * preview resolver produced is concrete, or a whole-value reference
     * (`${{api.url}}`) completed by {@link resolvePreviewLinkReferences} once the
     * run knows what it created.
     */
    private previewRunLinks(
        plan: PreviewRunPlan
    ): Record<string, Record<string, string>> {
        const externalUrls = new Map(
            plan.dependencies.flatMap((dependency) =>
                dependency.mode === 'external' && dependency.externalUrl
                    ? [[dependency.key, dependency.externalUrl] as const]
                    : []
            )
        )
        const links: Record<string, Record<string, string>> = {}
        for (const [key, values] of Object.entries(plan.links)) {
            const resolved: Record<string, string> = {}
            for (const [name, value] of Object.entries(values)) {
                resolved[name] = value.includes('${{')
                    ? (externalUrls.get(key) ?? value)
                    : value
            }
            links[key] = resolved
        }
        return links
    }

    /**
     * PROJ-070: refuse, before anything is created, a link the run can never complete.
     *
     * A `url` reference is completed from the target's mapping at the end of the
     * run; any OTHER reference names an environment VALUE the run was never given
     * (a secret, a custom key), and there is no point creating resources first.
     */
    private assertPreviewLinksResolvable(
        links: Record<string, Record<string, string>>
    ): void {
        for (const [key, values] of Object.entries(links)) {
            for (const [name, value] of Object.entries(values)) {
                if (!value.includes('${{')) continue
                if (parsePreviewLinkReference(value)?.field === 'url') continue
                throw new RuntimeInvalid({
                    reason:
                        `Preview link '${key}.${name}' is unresolved ('${value}'); ` +
                        "only a target URL reference ('${{<service>.url}}') can be completed, " +
                        'and the runtime never injects an environment value it was not given',
                })
            }
        }
    }

    /**
     * PROJ-070: complete a reused hop's link from its target's domain mapping.
     *
     * A `staging`/`shared` dependency is the instance the project already runs, so
     * its reachable URL is the address of that instance — the deployment needs the
     * URL itself, not `${{api.url}}` as literal text, and substituting the release
     * value would point the preview at an environment it must not touch.
     *
     * Runs once every owned database has produced its own values, so a link a
     * created resource supplied is already concrete and is left untouched.
     */
    private async resolvePreviewLinkReferences(
        links: Record<string, Record<string, string>>,
        dependencyByKey: ReadonlyMap<string, PreviewRunDependency>
    ): Promise<Record<string, Record<string, string>>> {
        const resolved: Record<string, Record<string, string>> = {}
        for (const [key, values] of Object.entries(links)) {
            const next: Record<string, string> = {}
            for (const [name, value] of Object.entries(values)) {
                const reference = value.includes('${{')
                    ? parsePreviewLinkReference(value)
                    : null
                if (reference === null) {
                    next[name] = value
                    continue
                }
                const dependency = dependencyByKey.get(key)
                if (reference.field !== 'url' || !dependency?.serviceId) {
                    // `assertPreviewLinksResolvable` already refused every other
                    // reference; a `url` reference still needs a service to look up.
                    throw new RuntimeInvalid({
                        reason: `Preview link '${key}.${name}' points at a URL but the hop names no serviceId`,
                    })
                }
                const url = await this.host.runUnwrapped(
                    this.domainRoutingService.resolvePrimaryUrl(
                        dependency.serviceId
                    )
                )
                if (url === null) {
                    throw new RuntimeInvalid({
                        reason:
                            `Preview link '${key}.${name}' points at the URL of '${dependency.serviceId}', ` +
                            'which has no domain mapping to link',
                    })
                }
                next[name] = url
            }
            resolved[key] = next
        }
        return resolved
    }

    /**
     * Records what a preview run's job needs: the run it belongs to, the resource it owns and the
     * dependencies whose links it receives. Original versions of this function merged the link
     * VALUES into the job (database URLs, credentials); DEPLOY-023 keeps them out of the row — the
     * executor resolves them from the run plan when the workload starts.
     */
    private withPreviewLinks(
        enqueue: DeploymentQueueEnqueueInput,
        input: {
            runId: string
            resourceId: string
            dependsOnKeys: readonly string[]
        }
    ): DeploymentQueueEnqueueInput {
        const context = isRecord(enqueue.payload.context)
            ? enqueue.payload.context
            : {}
        return {
            ...enqueue,
            payload: {
                ...enqueue.payload,
                runId: input.runId,
                context: {
                    ...context,
                    previewRunId: input.runId,
                    previewResourceId: input.resourceId,
                    previewDependsOnKeys: [...input.dependsOnKeys],
                },
            },
        }
    }

    /** Queues ONE wave. A wave with no owned member is skipped: the next wave starts immediately. */
    private async enqueueRunWave(
        plan: DeploymentRunPlan,
        waveIndex: number
    ): Promise<void> {
        let index = waveIndex
        for (;;) {
            const wave = plan.waves.find((entry) => entry.index === index)
            if (!wave) return
            const runnable = wave.members.filter(
                (member) => member.owned && plan.queue[member.deploymentId]
            )
            if (runnable.length === 0) {
                index++
                continue
            }
            for (const member of runnable) {
                const enqueue = plan.queue[member.deploymentId]
                if (!enqueue) continue
                await this.enqueueApprovalAware({
                    ...enqueue,
                    payload: { ...enqueue.payload, runId: plan.runId },
                    metadata: {
                        ...(enqueue.metadata ?? {}),
                        run: {
                            runId: plan.runId,
                            waveIndex: index,
                            key: member.key,
                        },
                    },
                })
            }
            return
        }
    }

    /**
     * A wave member finished. When every member of its wave succeeded, the next wave is queued; after
     * the last wave the run is `succeeded`. Anything still live means "wait"; a failure is handled by
     * `blockRunAfterFailure`.
     */
    private async advanceRun(job: DeploymentQueueJob): Promise<void> {
        const meta = this.runMetaOf(job.metadata)
        if (!meta) return
        const run = await this.host.runUnwrapped(
            this.deploymentRuns.findRun(meta.runId)
        )
        if (run?.status !== 'running') return
        const plan = this.readRunPlan(run.plan)
        if (!plan) {
            await this.host.runUnwrapped(
                this.deploymentRuns.updateRun(meta.runId, {
                    status: 'failed',
                    error: 'Run plan is unreadable; the run cannot advance',
                })
            )
            return
        }
        const wave = plan.waves.find((entry) => entry.index === meta.waveIndex)
        if (!wave) return

        for (const member of wave.members) {
            if (!member.owned) continue
            const jobs = await this.host.runUnwrapped(
                this.queue.listQueueJobs({
                    deploymentId: member.deploymentId,
                    limit: 1,
                    offset: 0,
                })
            )
            const status = jobs.items[0]?.status
            if (status === 'failed' || status === 'cancelled') return
            if (status !== 'succeeded') return
        }

        const lastIndex = plan.waves.at(-1)?.index ?? meta.waveIndex
        if (meta.waveIndex >= lastIndex) {
            await this.host.runUnwrapped(
                this.deploymentRuns.updateRun(meta.runId, {
                    status: 'succeeded',
                })
            )
            return
        }
        await this.enqueueRunWave(plan, meta.waveIndex + 1)
    }

    /**
     * A wave member failed or was cancelled. A required member stops the rest of the run LOUDLY: every
     * later deployment row is failed with a reason naming the prerequisite, and the run is failed. The
     * stack never deploys on a broken dependency.
     */
    private async blockRunAfterFailure(
        job: DeploymentQueueJob,
        error: string
    ): Promise<void> {
        const meta = this.runMetaOf(job.metadata)
        if (!meta) return
        const run = await this.host.runUnwrapped(
            this.deploymentRuns.findRun(meta.runId)
        )
        if (run?.status !== 'running') return
        const plan = this.readRunPlan(run.plan)
        if (!plan) return
        const wave = plan.waves.find((entry) => entry.index === meta.waveIndex)
        const member = wave?.members.find((entry) => entry.key === meta.key)
        if (member && !member.isRequired) {
            // Optional: the run does not inherit the failure, it advances when the wave settles.
            await this.advanceRun(job)
            return
        }
        const reason =
            `Blocked by required dependency '${member?.serviceId ?? meta.key}' ` +
            `(deployment ${job.payload.deploymentId ?? 'unknown'}): ${error}`
        await this.bestEffort(() =>
            this.host.runUnwrapped(
                this.deploymentRuns.updateRun(plan.runId, {
                    status: 'failed',
                    error: reason,
                })
            )
        )
        await this.markRunRowsFailed(plan.runId, reason)
        for (const laterWave of plan.waves) {
            if (laterWave.index <= meta.waveIndex) continue
            for (const later of laterWave.members) {
                if (!later.owned) continue
                await this.bestEffort(() =>
                    this.host.runUnwrapped(
                        this.queue.cancelJobsForDeployment(
                            later.deploymentId,
                            reason
                        )
                    )
                )
            }
        }
    }

    /**
     * PROJ-164 teardown: release ONLY the resources this run created, and stop work that is still
     * running. Idempotent — a second call releases nothing. Reused (`shared`/`staging`/`external`)
     * resources are never touched.
     */
    teardownRun(
        runId: string,
        userId: string,
        actorPlatformRole: PlatformRole | null = null,
        /** A verified system actor (fleet on PR close / TTL sweep): recorded and authorised as the system. */
        systemActor: string | null = null
    ) {
        return attempt(async () => {
            const run = await this.host.runUnwrapped(
                this.deploymentRuns.findRun(runId)
            )
            if (!run) {
                throw new RuntimeNotFound({
                    reason: `Run '${runId}' not found`,
                })
            }
            // Same rule as the deploy side: a system actor has no project membership to check.
            const accessRole: PlatformRole | null =
                systemActor === null ? actorPlatformRole : 'operator'
            await this.assertDeploymentServiceAccess(
                run.rootServiceId,
                userId,
                ['owner', 'maintainer', 'deployer'],
                accessRole
            )
            if (run.status === 'torn_down') {
                return { runId, alreadyTornDown: true, released: [] }
            }
            const released = await this.host.runUnwrapped(
                this.deploymentRuns.releaseOwnedResources(runId)
            )
            for (const resource of released) {
                const deploymentId = resource.deploymentId
                if (!deploymentId) continue
                const deployment = await this.deploymentRepository
                    .findById(deploymentId)
                    .catch(() => null)
                if (
                    deployment &&
                    CANCELLABLE_STATUSES.includes(
                        deployment.status as (typeof CANCELLABLE_STATUSES)[number]
                    )
                ) {
                    await this.bestEffort(() =>
                        this.cancelDeploymentRun(
                            deploymentId,
                            userId,
                            `preview teardown of run ${runId}`,
                            accessRole
                        )
                    )
                }
                await this.bestEffort(() =>
                    this.deploymentRepository.insertLog(deploymentId, {
                        level: 'info',
                        message: `Run ${runId} torn down: released '${resource.resourceId ?? resource.dependencyKey}'`,
                        phase: 'active',
                        step: 'teardown',
                        stage: 'run',
                        correlationId: deploymentId,
                        metadata: {
                            structured: true,
                            runId,
                            resourceId: resource.resourceId,
                        },
                    })
                )
            }
            await this.host.runUnwrapped(
                this.deploymentRuns.updateRun(runId, { status: 'torn_down' })
            )
            return {
                runId,
                alreadyTornDown: false,
                released: released.map((resource) => ({
                    key: resource.dependencyKey,
                    resourceId: resource.resourceId,
                    deploymentId: resource.deploymentId,
                })),
            }
        })
    }

    /**
     * Read-only release resolution: what a deploy WOULD do, without writing a row,
     * starting a container or pulling an image. The same policy/resolution functions
     * the trigger uses are called here, so the answer cannot drift from a real run.
     */
    dryRunDeployment(
        input: DeploymentDryRunInput,
        requesterId: string,
        actorPlatformRole: PlatformRole | null
    ) {
        return attempt(async (): Promise<DeploymentDryRunResult> => {
            await this.assertReadAccessRun(
                { serviceId: input.serviceId },
                requesterId,
                actorPlatformRole
            )
            const environment = await this.resolveDeploymentEnvironment(
                input.serviceId,
                input.environmentId ?? 'production'
            )
            const overlayKind =
                environment.kind === 'preview' ? null : environment.type
            const seed =
                await this.deploymentRepository.getRuntimeConfigurationSeed(
                    input.serviceId,
                    overlayKind
                )
            if (seed === null) {
                throw new RuntimeNotFound({
                    reason: `Service '${input.serviceId}' not found`,
                })
            }
            const storedSettings = seed.settings ?? {}
            const storedService =
                Object.keys(storedSettings).length === 0
                    ? seed.service
                    : applySettingsToSavedService(seed.service, {
                          set: storedSettings,
                          unset: [],
                      })
            const source = dryRunSourceInput(storedService, input)
            const settings = resolveDeploymentRequest({
                service: storedService,
                ...(source === undefined ? {} : { source }),
                environment: environment.type,
            })
            const resolvedRuntimeConfiguration = await this.host.runUnwrapped(
                this.runtimeConfigurationAccessor.resolveForDeployment({
                    serviceId: input.serviceId,
                    projectId: seed.projectId,
                    environment: environment.type,
                    sourceType: settings.source.sourceType,
                    projectSettings: seed.projectSettings,
                    serviceRecord: seed.service,
                })
            )
            const policy = resolveDeploymentApprovalPolicy({
                environmentName: environment.name,
                isProduction:
                    this.legacyEnvironmentOf(environment, environment.name) ===
                    'production',
                environmentRequireApproval: environment.requireApproval,
                projectRequireApprovalForProduction:
                    seed.projectSettings?.[
                        'deployment.requireApprovalForProduction'
                    ] === true,
                approvalSetting: storedSettings['releases.approvals'],
                approversSetting: storedSettings['releases.approvers'],
                environmentApproversSetting:
                    storedSettings['releases.environmentApprovers'],
                delegationsSetting:
                    storedSettings['releases.approvalDelegations'],
            })
            const soleProjectMember =
                await this.deploymentRepository.isSoleProjectMember(
                    seed.projectId,
                    requesterId
                )
            const eligibleApprovers = policy.required
                ? policy.allowList.length > 0
                    ? policy.allowList.filter(
                          (id) => !(!soleProjectMember && id === requesterId)
                      ).length
                    : await this.deploymentRepository.countEligibleApprovers(
                          seed.projectId,
                          soleProjectMember ? null : requesterId
                      )
                : 0
            const approvalProblem = approvalPolicyProblem({
                approvers: policy.approvers,
                eligibleApprovers,
                soleProjectMember,
            })
            const guard = await this.evaluateReleaseGuardForAttempt({
                settings: storedSettings,
                projectId: seed.projectId,
                serviceId: input.serviceId,
                now: new Date(),
                deploymentId: null,
                actorId: requesterId,
                breakGlassCapability: null,
            })
            const live =
                await this.deploymentRepository.findLatestSuccessfulDeployment(
                    input.serviceId,
                    { id: environment.id, name: environment.name }
                )
            const manifest = isRecord(live?.releaseManifest)
                ? live.releaseManifest
                : {}
            const manifestEnvironment = isRecord(manifest.environmentVariables)
                ? Object.fromEntries(
                      Object.entries(manifest.environmentVariables).filter(
                          (entry): entry is [string, { hash: string }] =>
                              isRecord(entry[1]) &&
                              typeof entry[1].hash === 'string'
                      )
                  )
                : {}
            const liveRelease: DeploymentDryRunLiveRelease | null =
                live === null
                    ? null
                    : {
                          id: live.id,
                          containerImage: live.containerImage,
                          imageDigest: live.imageDigest,
                          effectiveConfig: isRecord(manifest.effectiveConfig)
                              ? manifest.effectiveConfig
                              : {},
                          environmentVariables: manifestEnvironment,
                      }
            let routes: {
                host: string
                basePath: string | null
                primary: boolean
                ssl: boolean
            }[] = []
            try {
                const urls = await this.host.runUnwrapped(
                    this.domainRoutingService.resolveServiceUrls(
                        input.serviceId
                    )
                )
                routes = urls.map((url) => ({
                    host: url.host,
                    basePath: url.basePath,
                    primary: url.isPrimary,
                    ssl: url.sslEnabled,
                }))
            } catch {
                // A dry-run must still answer when the domain read is down.
            }
            const scan = settings.securityScan
            return resolveDeploymentDryRun({
                serviceId: input.serviceId,
                service: storedService,
                settings,
                environment: {
                    id: environment.id,
                    name: environment.name,
                    type: environment.type,
                    kind: environment.kind,
                },
                effectiveEnvironment:
                    resolvedRuntimeConfiguration.effective.environment,
                live: liveRelease,
                routes,
                verdicts: {
                    approval: {
                        required: policy.required,
                        approvers: policy.approvers,
                        satisfiable: approvalProblem === null,
                        problem: approvalProblem,
                        sources: policy.sources,
                        allowList: policy.allowList,
                    },
                    freeze: {
                        decision: guard.decision,
                        source: guard.source,
                        window: guard.label,
                        reason: guard.reason,
                        until: guard.until,
                    },
                    scan: {
                        enabled: scan.enabled,
                        threshold: scan.severityThreshold,
                        failOnScannerError: scan.failOnScannerError,
                        // A dry-run has not scanned anything: it reports the policy's
                        // answer and what the last release recorded, never a passed scan.
                        verdict: scan.enabled ? 'block' : 'disabled',
                        reason: scan.enabled
                            ? 'The policy blocks a release whose image has a finding at or above the threshold; this release has not been built or scanned yet.'
                            : 'The image security scan policy is off, so this release will not be scanned.',
                        lastScan: lastScanVerdict(live),
                    },
                },
            })
        })
    }

    /** The canary state a release page renders, or null when no ramp is running. */
    getDeploymentCanary(deployment: {
        id: string
        status: DeploymentStatus
        metadata: Record<string, unknown> | null
    }): DeploymentCanaryStatus | null {
        const window = canaryWindowOf(deployment.metadata)
        if (window === null) return null
        const active =
            deployment.status === 'deploying' &&
            window.state !== 'aborted' &&
            Date.parse(window.until) > Date.now()
        const state = window.state ?? (active ? 'ramping' : 'promoted')
        const step = window.step ?? 0
        const totalSteps = window.totalSteps ?? 1
        return {
            deploymentId: deployment.id,
            state,
            step,
            totalSteps,
            weight: window.newWeight,
            oldWeight: window.oldWeight,
            oldContainerName: window.oldContainerName,
            newContainerName: window.newContainerName,
            startedAt: window.startedAt ?? null,
            updatedAt: window.updatedAt ?? null,
            until: window.until,
            canPromote: active && window.newWeight < 100,
            canAbort: active,
        }
    }

    /** Tell a running ramp to advance now, or stop and leave the old version serving. */
    setDeploymentCanary(
        deploymentId: string,
        action: 'promote' | 'abort',
        requesterId: string,
        actorPlatformRole: PlatformRole | null,
        reason?: string
    ) {
        return attempt(async () => {
            const deployment = await this.getDeploymentByIdRun(deploymentId)
            await this.assertDeploymentServiceAccess(
                deployment.serviceId,
                requesterId,
                ['owner', 'maintainer', 'deployer'],
                actorPlatformRole
            )
            if (deployment.status !== 'deploying') {
                throw new RuntimeConflict({
                    reason: `Deployment '${deploymentId}' is not deploying (status '${deployment.status}')`,
                })
            }
            const window = canaryWindowOf(deployment.metadata)
            const status = this.getDeploymentCanary(deployment)
            if (window === null || status?.canAbort !== true) {
                throw new RuntimeConflict({
                    reason: `Deployment '${deploymentId}' has no canary ramp to ${action}`,
                })
            }
            if (action === 'promote' && !status.canPromote) {
                throw new RuntimeConflict({
                    reason: 'The canary is already at its final step',
                })
            }
            await this.deploymentRepository.mergeMetadata(deploymentId, {
                canaryControl: {
                    action,
                    requestedAt: new Date().toISOString(),
                    requestedBy: requesterId,
                    ...(reason === undefined ? {} : { reason }),
                },
            })
            await this.deploymentRepository.insertLog(deploymentId, {
                level: 'info',
                message:
                    action === 'promote'
                        ? `Canary promoted by ${requesterId}${reason ? `: ${reason}` : ''}`
                        : `Canary aborted by ${requesterId}; the previous version keeps serving${reason ? `: ${reason}` : ''}`,
                phase: 'updating_routes',
                step: 'canary',
                stage: 'runner',
                correlationId: deploymentId,
                metadata: {
                    structured: true,
                    canaryAction: action,
                    requestedBy: requesterId,
                },
            })
            return {
                deploymentId,
                action,
                state: {
                    ...status,
                    canAbort: false,
                    canPromote: false,
                },
            }
        })
    }

    cancelDeployment(
        id: string,
        requesterId: string,
        reason?: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(() =>
            this.cancelDeploymentRun(id, requesterId, reason, actorPlatformRole)
        )
    }

    private async cancelDeploymentRun(
        id: string,
        requesterId: string,
        reason?: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        const deployment = await this.getDeploymentByIdRun(id)
        await this.assertDeploymentServiceAccess(
            deployment.serviceId,
            requesterId,
            ['owner', 'maintainer', 'deployer'],
            actorPlatformRole
        )
        if (
            !CANCELLABLE_STATUSES.includes(
                deployment.status as (typeof CANCELLABLE_STATUSES)[number]
            )
        ) {
            throw new RuntimeConflict({
                reason:
                    `Cannot cancel deployment with status '${deployment.status}'. ` +
                    `Only ${CANCELLABLE_STATUSES.join(', ')} deployments can be cancelled.`,
            })
        }
        const cancelledAt = new Date()
        // PROJ-089: withdrawing a parked production deploy closes its request too, so
        // the inbox never offers an approval for a row that is already terminal.
        if (deployment.status === 'awaiting_approval') {
            await this.deploymentRepository.settleApproval(id, {
                status: 'rejected',
                decidedBy: requesterId,
                comment: reason ?? 'Deployment cancelled by its requester',
            })
        }
        const cancelled = await this.deploymentRepository.updateStatus(
            id,
            'cancelled',
            {
                // `updateStatus` replaces `metadata`; merge so the build/artifact/container facts the deploy wrote
                // survive a cancel (every other path merges for the same reason).
                ...(deployment.metadata ?? {}),
                cancelReason: reason ?? 'user_requested',
                cancelledAt,
            }
        )
        // DEPLOY-018: the guarded write returns null when the run reached a terminal state
        // between the read above and this write. The caller asked to cancel a run that already
        // finished, so nothing was cancelled and no event may claim otherwise.
        if (cancelled === null) {
            throw new RuntimeConflict({
                reason: `Deployment ${id} finished before it could be cancelled.`,
            })
        }
        // Stop the work, not just the label: the queued job is cancelled and the worker interrupts the fiber that
        // is building it (killing its child processes).
        await this.host.runUnwrapped(
            this.queue.cancelJobsForDeployment(id, reason ?? 'user_requested')
        )
        // A rollback deployment's ledger follows its run: cancelling the run must not leave the
        // `deployment_rollbacks` row pending/in_progress forever.
        if (
            isRecord(deployment.metadata) &&
            typeof deployment.metadata.rollbackFrom === 'string'
        ) {
            const ledger =
                await this.deploymentRepository.findRollbackByToDeploymentId(id)
            if (ledger !== null) {
                await this.deploymentRepository.updateRollbackStatus(
                    ledger.id,
                    'cancelled',
                    {
                        failedAt: cancelledAt,
                        errorMessage:
                            reason ?? 'Deployment cancelled by its requester',
                    }
                )
            }
        }
        const cancelLog = await this.deploymentRepository.insertLog(id, {
            level: 'warn',
            message: 'Deployment cancelled',
            phase: 'failed',
            stage: 'cancel',
            metadata: { reason: reason ?? 'user_requested' },
        })
        this.deploymentEventService.emit(
            'statusChanged',
            { deploymentId: id },
            {
                deploymentId: id,
                status: 'cancelled',
                previousStatus: deployment.status,
                timestamp: cancelledAt.toISOString(),
            }
        )
        this.deploymentEventService.emit(
            'serviceStatusChanged',
            { serviceId: deployment.serviceId },
            {
                serviceId: deployment.serviceId,
                deploymentId: id,
                status: 'cancelled',
                timestamp: cancelledAt.toISOString(),
            }
        )
        this.deploymentEventService.emit(
            'deploymentCancelled',
            { serviceId: deployment.serviceId },
            {
                serviceId: deployment.serviceId,
                deploymentId: id,
                reason: reason,
                timestamp: cancelledAt.toISOString(),
            }
        )
        this.deploymentEventService.emit(
            'logAppended',
            { deploymentId: id },
            cancelLog
        )
        return { deploymentId: id, cancelledAt }
    }

    rollbackDeployment(
        fromDeploymentId: string,
        targetDeploymentId: string,
        userId: string | null,
        reason?: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            const [fromDeployment, targetDeployment] = await Promise.all([
                this.getDeploymentByIdRun(fromDeploymentId),
                this.getDeploymentByIdRun(targetDeploymentId),
            ])

            await this.assertDeploymentServiceAccess(
                fromDeployment.serviceId,
                // A public wake has no session. The signed wake token is its
                // authorization; the access check still runs as a platform actor so
                // the replay is attributed to no user (`triggeredBy: null`).
                userId ?? 'system:preview-wake',
                ['owner', 'maintainer', 'deployer'],
                actorPlatformRole
            )

            if (fromDeployment.serviceId !== targetDeployment.serviceId) {
                throw new RuntimeInvalid({
                    reason: 'Both deployments must belong to the same service',
                })
            }
            if (targetDeployment.status !== 'success') {
                throw new RuntimeConflict({
                    reason: `Target deployment status is '${targetDeployment.status}', must be 'success' to roll back to`,
                })
            }

            // DEPLOY-074: a revert is manifest-driven. Without the sealed plan or the recorded image there is
            // nothing deterministic to restore, and creating a row that cannot succeed is how rollback used to lie.
            const targetManifest = isRecord(targetDeployment.releaseManifest)
                ? targetDeployment.releaseManifest
                : null
            if (!targetManifest) {
                throw new RuntimeConflict({
                    reason: `Deployment '${targetDeploymentId}' has no sealed release manifest; it predates the manifest and cannot be rolled back to`,
                })
            }
            // DEPLOY-052: image GC records the prune on the manifest, so this fails with the
            // reason instead of queueing a rollback the runner could never start.
            if (typeof targetManifest.imagePrunedAt === 'string') {
                throw new RuntimeConflict({
                    reason: `Deployment '${targetDeploymentId}' image was pruned by image garbage collection on ${targetManifest.imagePrunedAt}; it is no longer retained for rollback. Deploy the service again to build a fresh image.`,
                })
            }
            if (!targetDeployment.containerImage?.trim()) {
                throw new RuntimeConflict({
                    reason: `Deployment '${targetDeploymentId}' has no recorded container image (it may have been pruned); rollback cannot rebuild it`,
                })
            }

            const runtimeConfigurationSeed =
                await this.deploymentRepository.getRuntimeConfigurationSeed(
                    fromDeployment.serviceId
                )
            if (!runtimeConfigurationSeed) {
                throw new RuntimeNotFound({
                    reason: `Service '${fromDeployment.serviceId}' not found`,
                })
            }
            // DEPLOY-007: a deployment's `environment` is a free-form name, but the config
            // resolver and the rollback state machine only speak the legacy names. Resolve
            // the row; a deployment whose environment was deleted falls back by name.
            const sourceEnvironment =
                (fromDeployment.environmentId
                    ? await this.deploymentRepository.resolveEnvironment(
                          fromDeployment.serviceId,
                          fromDeployment.environmentId
                      )
                    : await this.deploymentRepository.resolveEnvironment(
                          fromDeployment.serviceId,
                          fromDeployment.environment
                      )) ?? null
            const targetEnvironment =
                (targetDeployment.environmentId
                    ? await this.deploymentRepository.resolveEnvironment(
                          targetDeployment.serviceId,
                          targetDeployment.environmentId
                      )
                    : await this.deploymentRepository.resolveEnvironment(
                          targetDeployment.serviceId,
                          targetDeployment.environment
                      )) ?? null
            const sourceLegacyEnvironment = this.legacyEnvironmentOf(
                sourceEnvironment,
                fromDeployment.environment
            )
            const targetLegacyEnvironment = this.legacyEnvironmentOf(
                targetEnvironment,
                targetDeployment.environment
            )
            const resolvedRuntimeConfiguration = await this.host.runUnwrapped(
                this.runtimeConfigurationAccessor.resolveForDeployment({
                    serviceId: fromDeployment.serviceId,
                    projectId: runtimeConfigurationSeed.projectId,
                    environment: sourceLegacyEnvironment,
                    sourceType: targetDeployment.sourceType,
                    projectSettings: runtimeConfigurationSeed.projectSettings,
                    serviceRecord: runtimeConfigurationSeed.service,
                })
            )
            const rollbackTransition =
                this.deploymentStateMachineService.evaluateRollbackTransition(
                    {
                        sourceStatus: fromDeployment.status,
                        targetStatus: targetDeployment.status,
                        sourceEnvironment: sourceLegacyEnvironment,
                        targetEnvironment: targetLegacyEnvironment,
                    },
                    this.buildStateMachineScopeConfig(
                        resolvedRuntimeConfiguration
                    )
                )
            if (!rollbackTransition.canProceed) {
                throw new RuntimeConflict({
                    reason: rollbackTransition.violations
                        .map((violation) => violation.message)
                        .join(' '),
                })
            }

            // The target's persisted job names the storage binding the failed run used. DEPLOY-023: its
            // environment is NOT copied — it was stored as references, and the executor resolves the values
            // when the rollback's workload starts, from the service's encrypted store.
            const targetJob = (
                await this.host.runUnwrapped(
                    this.queue.listQueueJobs({
                        deploymentId: targetDeploymentId,
                        limit: 1,
                        offset: 0,
                    })
                )
            ).items[0]
            const targetContext = targetJob?.payload.context
            const storageBinding =
                isRecord(targetContext) &&
                isRecord(targetContext.storageBinding)
                    ? targetContext.storageBinding
                    : null

            // PROJ-089/DEPLOY-009: a rollback replays an earlier release, but it is
            // still a new attempt, so it passes the same approval and release-freeze
            // gates as a fresh deploy before any row or job is written.
            const rollbackDeploymentId = randomUUID()
            const rollbackSettings = runtimeConfigurationSeed.settings ?? {}
            const approvalGate = await this.approvalGateFor({
                projectId: runtimeConfigurationSeed.projectId,
                requesterId: userId,
                actorPlatformRole,
                environmentName:
                    sourceEnvironment?.name ?? fromDeployment.environment,
                isProduction: sourceLegacyEnvironment === 'production',
                environmentRequireApproval:
                    sourceEnvironment?.requireApproval ?? null,
                projectRequireApprovalForProduction:
                    resolvedRuntimeConfiguration.effective.deployment
                        .requireApprovalForProduction,
                settings: rollbackSettings,
            })
            const guard = await this.evaluateReleaseGuardForAttempt({
                settings: rollbackSettings,
                projectId: runtimeConfigurationSeed.projectId,
                serviceId: fromDeployment.serviceId,
                now: new Date(),
                deploymentId: rollbackDeploymentId,
                actorId: userId,
                breakGlassCapability: approvalGate.breakGlassCapability,
            })
            if (guard.decision === 'block') {
                throw new DeploymentRefused({
                    code: guard.code,
                    reason:
                        guard.reason ?? 'Rollback is blocked by a release hold',
                })
            }
            const freezeUntil = guard.decision === 'queue' ? guard.until : null
            const guardWindow = guard.label ?? guard.source ?? 'release hold'
            const guardNoun =
                guard.source === 'maintenance'
                    ? 'maintenance window'
                    : 'release freeze window'
            const rollbackRequiresApproval = approvalGate.required

            await this.assertProjectDeploymentCapacity(
                runtimeConfigurationSeed.projectId,
                fromDeployment.serviceId
            )

            const rollbackRecordId = randomUUID()
            const projectId =
                await this.deploymentRepository.getServiceProjectId(
                    fromDeployment.serviceId
                )
            // Apply-env writes the service's environment BEFORE it asks for this
            // replay, so copying the target's sealed hashes would freeze the
            // pre-apply values. Hash the environment the replay will actually
            // receive, so `redeployStatus` compares like with like and the badge
            // clears once the rollback succeeds.
            const rollbackManifest = {
                ...copyReleaseManifestForRollback({
                    manifest: targetManifest,
                    deploymentId: rollbackDeploymentId,
                    parentDeploymentId: fromDeploymentId,
                }),
                environmentVariables: hashEnvironmentVariables(
                    resolvedRuntimeConfiguration.effective.environment
                ),
            }
            const created =
                await this.deploymentRepository.createRollbackAttempt({
                    deployment: {
                        id: rollbackDeploymentId,
                        serviceId: fromDeployment.serviceId,
                        triggeredBy: userId,
                        environment: fromDeployment.environment,
                        environmentId: fromDeployment.environmentId,
                        sourceType: targetDeployment.sourceType,
                        sourceConfig:
                            targetDeployment.sourceConfig ?? undefined,
                        releaseManifest: rollbackManifest,
                        status: rollbackRequiresApproval
                            ? 'awaiting_approval'
                            : 'queued',
                        metadata: {
                            rollbackFrom: fromDeploymentId,
                            targetDeploymentId,
                            ...(reason ? { rollbackReason: reason } : {}),
                            ...(freezeUntil !== null ? { freezeUntil } : {}),
                            ...releaseGuardMetadata(guard),
                            ...(rollbackRequiresApproval
                                ? {
                                      approvalRequired: true,
                                      ...approvalPolicyMetadata({
                                          allowList: approvalGate.allowList,
                                          delegations: approvalGate.delegations,
                                      }),
                                  }
                                : {}),
                        },
                        ...(guard.auditEvent
                            ? {
                                  auditEvents: [
                                      {
                                          scope: 'freeze' as const,
                                          reason: guard.auditEvent.reason,
                                          actorId: guard.auditEvent.actorId,
                                      },
                                  ],
                              }
                            : {}),
                    },
                    rollback: {
                        id: rollbackRecordId,
                        fromDeploymentId,
                        toDeploymentId: rollbackDeploymentId,
                        triggeredBy: userId,
                        reason: reason ?? null,
                        metadata: { targetDeploymentId },
                    },
                    job: {
                        idempotencyKey: `rollback:${rollbackRecordId}`,
                        payload: referencedQueueJobPayload({
                            deploymentId: rollbackDeploymentId,
                            serviceId: fromDeployment.serviceId,
                            projectId:
                                targetJob?.payload.projectId ??
                                projectId ??
                                undefined,
                            environment: fromDeployment.environment,
                            observability: {
                                correlationId: randomUUID(),
                                source: 'deployment.rollback',
                            },
                            context: {
                                rollbackId: rollbackRecordId,
                                fromDeploymentId,
                                targetDeploymentId,
                                planHash: targetManifest.planHash ?? null,
                                ...(isRecord(targetContext) &&
                                targetContext.timeouts
                                    ? { timeouts: targetContext.timeouts }
                                    : {}),
                                ...(isRecord(targetContext) &&
                                typeof targetContext.releaseConcurrency ===
                                    'string'
                                    ? {
                                          releaseConcurrency:
                                              targetContext.releaseConcurrency,
                                      }
                                    : {}),
                                ...(storageBinding ? { storageBinding } : {}),
                            },
                        }),
                        maxAttempts: await this.retryMaxAttemptsFor('rollback'),
                        ...(rollbackRequiresApproval
                            ? {
                                  availableAt: new Date(
                                      APPROVAL_JOB_HOLD_AVAILABLE_AT
                                  ),
                              }
                            : freezeUntil !== null
                              ? { availableAt: new Date(freezeUntil) }
                              : {}),
                        metadata: {
                            reason: 'deployment_rollback',
                            source: 'deployment.rollback',
                        },
                    },
                })
            const rollback = created.deployment
            const rollbackRecord = created.rollback
            const rollbackJob = created.job

            if (freezeUntil !== null) {
                await this.deploymentRepository.insertLog(rollback.id, {
                    level: 'info',
                    message: `Rollback queued by ${guardNoun} '${guardWindow}' until ${freezeUntil}`,
                    phase: 'queued',
                    step:
                        guard.source === 'maintenance'
                            ? 'maintenance_window'
                            : 'freeze_window',
                    stage: 'approval',
                    correlationId: rollbackDeploymentId,
                    metadata: {
                        structured: true,
                        releaseGuardWindow: guard.label,
                        releaseGuardSource: guard.source,
                        freezeUntil,
                    },
                })
            }

            await this.emitLifecycleQueued(
                rollback,
                fromDeployment.status,
                rollbackRequiresApproval
                    ? 'Rollback deployment awaiting approval'
                    : freezeUntil !== null
                      ? `Rollback deployment queued until the ${guardNoun} ends (${freezeUntil})`
                      : 'Rollback deployment queued'
            )

            if (rollbackRequiresApproval) {
                const approval = await this.deploymentRepository.createApproval(
                    {
                        deploymentId: rollback.id,
                        requestedBy: userId,
                        requestedBySystem:
                            userId === null ? 'system:preview-wake' : null,
                        requiredRole: approvalGate.requiredRole,
                        requiredApprovals: approvalGate.approvers,
                        expiresAt: approvalExpiryFrom(),
                    }
                )
                if (approval === null) {
                    throw new RuntimeConflict({
                        reason: `Deployment '${rollback.id}' already has an approval request`,
                    })
                }
                await this.recordApprovalEvent(
                    rollback.serviceId,
                    rollback.id,
                    approval
                )
                this.emitApprovalNotification('approval.requested', approval, {
                    serviceId: rollback.serviceId,
                    environment: rollback.environment,
                })
            }

            // The row and its job were written by ONE transaction; the lifecycle only announces it.
            await this.host.runUnwrapped(
                this.queue.announceStoredJob(rollbackJob)
            )

            await this.deploymentRepository.insertLog(rollback.id, {
                level: 'info',
                message: 'Rollback deployment queued',
                phase: 'queued',
                stage: 'rollback',
                metadata: {
                    rollbackId: rollbackRecord.id,
                    rollbackFrom: fromDeploymentId,
                    targetDeploymentId,
                    ...(reason ? { reason } : {}),
                },
            })
            const now = new Date().toISOString()
            this.deploymentEventService.emit(
                'deploymentTriggered',
                { serviceId: rollback.serviceId },
                {
                    serviceId: rollback.serviceId,
                    deployment: rollback,
                    timestamp: now,
                }
            )
            this.deploymentEventService.emit(
                'rollbackStarted',
                { serviceId: fromDeployment.serviceId },
                {
                    serviceId: fromDeployment.serviceId,
                    fromDeploymentId,
                    toDeploymentId: rollback.id,
                    timestamp: now,
                }
            )
            this.deploymentEventService.emit(
                'serviceStatusChanged',
                { serviceId: rollback.serviceId },
                {
                    serviceId: rollback.serviceId,
                    deploymentId: rollback.id,
                    status: rollback.status,
                    timestamp: now,
                }
            )

            return rollback
        })
    }

    /**
     * Record the promotion in the `environment_promotions` ledger. The ledger is the
     * audit trail, not the promotion itself: a write failure must never fail a promotion
     * that already created its deployment, so it is logged and swallowed. A legacy source
     * deployment without an environment id has no source row to point at, so it is skipped.
     */
    private async recordPromotionLedgerQuietly(input: {
        sourceEnvironmentId: string | null
        targetEnvironmentId: string
        serviceId: string
        promotedBy: string
        sourceDeploymentId: string
        targetDeploymentId: string
        requiresApproval: boolean
        reason?: string
    }): Promise<void> {
        if (input.sourceEnvironmentId === null) {
            this.logger.warn(
                `Skipping the promotion ledger for '${input.sourceDeploymentId}': the source deployment has no environment id`
            )
            return
        }
        try {
            await this.deploymentRepository.recordEnvironmentPromotion({
                sourceEnvironmentId: input.sourceEnvironmentId,
                targetEnvironmentId: input.targetEnvironmentId,
                serviceId: input.serviceId,
                status: input.requiresApproval ? 'pending' : 'success',
                promotedBy: input.promotedBy,
                sourceDeploymentId: input.sourceDeploymentId,
                targetDeploymentId: input.targetDeploymentId,
                metadata: {
                    reason: input.reason,
                    approvalRequired: input.requiresApproval,
                },
            })
        } catch (error) {
            this.logger.warn(
                `Failed to record the promotion ledger for '${input.sourceDeploymentId}' -> '${input.targetDeploymentId}': ${
                    error instanceof Error ? error.message : String(error)
                }`
            )
        }
    }

    /**
     * Promote a successful deployment into another environment of the same service by replaying
     * its sealed artifact. Nothing is rebuilt: the target environment runs the exact image and
     * digest the source environment already validated, which is what makes a promotion auditable.
     * A production target with `requireApprovalForProduction` parks like any other production
     * attempt, and the approval releases the held job.
     */
    promoteDeployment(
        sourceDeploymentId: string,
        targetEnvironmentId: string,
        userId: string,
        reason?: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            const source = await this.getDeploymentByIdRun(sourceDeploymentId)
            await this.assertDeploymentServiceAccess(
                source.serviceId,
                userId,
                ['owner', 'maintainer', 'deployer'],
                actorPlatformRole
            )
            if (source.status !== 'success') {
                throw new RuntimeConflict({
                    reason: `Deployment '${sourceDeploymentId}' status is '${source.status}', must be 'success' to promote`,
                })
            }
            const sourceManifest = isRecord(source.releaseManifest)
                ? source.releaseManifest
                : null
            if (!sourceManifest) {
                throw new RuntimeConflict({
                    reason: `Deployment '${sourceDeploymentId}' has no sealed release manifest; deploy it once with the current runtime before promoting`,
                })
            }
            if (typeof sourceManifest.imagePrunedAt === 'string') {
                throw new RuntimeConflict({
                    reason: `Deployment '${sourceDeploymentId}' image was pruned on ${sourceManifest.imagePrunedAt}; it cannot be promoted`,
                })
            }
            if (!source.containerImage?.trim()) {
                throw new RuntimeConflict({
                    reason: `Deployment '${sourceDeploymentId}' has no recorded container image to promote`,
                })
            }

            const target = await this.deploymentRepository.resolveEnvironment(
                source.serviceId,
                targetEnvironmentId
            )
            if (target === null) {
                throw new RuntimeNotFound({
                    reason: `Environment '${targetEnvironmentId}' not found in this service's project`,
                })
            }
            if (target.id === source.environmentId) {
                throw new RuntimeConflict({
                    reason: `Deployment '${sourceDeploymentId}' already targets '${target.name}'`,
                })
            }

            const seed =
                await this.deploymentRepository.getRuntimeConfigurationSeed(
                    source.serviceId
                )
            if (!seed) {
                throw new RuntimeNotFound({
                    reason: `Service '${source.serviceId}' not found`,
                })
            }
            // The runtime is the promotion authority: `promotion.enabled`, the role list
            // and the target-kind list are enforced here, before any deployment exists.
            const decision = decidePromotion({
                settings: seed.settings ?? {},
                role: await this.resolveProjectRole(
                    source.serviceId,
                    userId,
                    actorPlatformRole
                ),
                target: { name: target.name, kind: target.kind },
            })
            if (!decision.allowed) {
                throw new RuntimeForbidden({ reason: decision.reason })
            }
            const targetLegacyEnvironment = this.legacyEnvironmentOf(
                target,
                target.name
            )
            const resolved = await this.host.runUnwrapped(
                this.runtimeConfigurationAccessor.resolveForDeployment({
                    serviceId: source.serviceId,
                    projectId: seed.projectId,
                    environment: targetLegacyEnvironment,
                    sourceType: source.sourceType,
                    projectSettings: seed.projectSettings,
                    serviceRecord: seed.service,
                })
            )
            const approvalGate = await this.approvalGateFor({
                projectId: seed.projectId,
                requesterId: userId,
                actorPlatformRole,
                environmentName: target.name,
                isProduction: targetLegacyEnvironment === 'production',
                environmentRequireApproval: target.requireApproval,
                projectRequireApprovalForProduction:
                    resolved.effective.deployment.requireApprovalForProduction,
                settings: seed.settings ?? {},
            })
            const deploymentId = randomUUID()
            const freezeSettings = seed.settings ?? {}
            const guard = await this.evaluateReleaseGuardForAttempt({
                settings: freezeSettings,
                projectId: seed.projectId,
                serviceId: source.serviceId,
                now: new Date(),
                deploymentId,
                actorId: userId,
                breakGlassCapability: approvalGate.breakGlassCapability,
            })
            if (guard.decision === 'block') {
                throw new DeploymentRefused({
                    code: guard.code,
                    reason:
                        guard.reason ??
                        'Deployment is blocked by a release hold',
                })
            }
            const freezeUntil = guard.decision === 'queue' ? guard.until : null
            const guardWindow = guard.label ?? guard.source ?? 'release hold'
            const guardNoun =
                guard.source === 'maintenance'
                    ? 'maintenance window'
                    : 'release freeze window'
            const requiresApproval = approvalGate.required

            await this.assertProjectDeploymentCapacity(
                seed.projectId,
                source.serviceId
            )

            const promoted = await this.deploymentRepository.create({
                id: deploymentId,
                serviceId: source.serviceId,
                triggeredBy: userId,
                environment: target.name,
                environmentId: target.id,
                sourceType: source.sourceType,
                sourceConfig: source.sourceConfig ?? undefined,
                releaseManifest: copyReleaseManifestForRollback({
                    manifest: sourceManifest,
                    deploymentId,
                    parentDeploymentId: sourceDeploymentId,
                }),
                status: requiresApproval ? 'awaiting_approval' : 'queued',
                metadata: {
                    promotedFrom: sourceDeploymentId,
                    promotedFromEnvironment: source.environment,
                    ...(reason ? { promotionReason: reason } : {}),
                    ...(freezeUntil !== null ? { freezeUntil } : {}),
                    ...releaseGuardMetadata(guard),
                    ...(requiresApproval
                        ? approvalPolicyMetadata({
                              allowList: approvalGate.allowList,
                              delegations: approvalGate.delegations,
                          })
                        : {}),
                },
                ...(guard.auditEvent
                    ? {
                          auditEvents: [
                              {
                                  scope: 'freeze' as const,
                                  reason: guard.auditEvent.reason,
                                  actorId: guard.auditEvent.actorId,
                              },
                          ],
                      }
                    : {}),
            })

            const projectId =
                await this.deploymentRepository.getServiceProjectId(
                    promoted.serviceId
                )

            await this.emitLifecycleQueued(
                promoted,
                source.status,
                requiresApproval
                    ? 'Promotion awaiting production approval'
                    : freezeUntil !== null
                      ? `Promotion queued until the ${guardNoun} ends (${freezeUntil})`
                      : 'Promotion queued'
            )
            if (freezeUntil !== null) {
                await this.deploymentRepository.insertLog(promoted.id, {
                    level: 'info',
                    message: `Promotion queued by ${guardNoun} '${guardWindow}' until ${freezeUntil}`,
                    phase: 'queued',
                    step:
                        guard.source === 'maintenance'
                            ? 'maintenance_window'
                            : 'freeze_window',
                    stage: 'approval',
                    metadata: {
                        structured: true,
                        releaseGuardWindow: guard.label,
                        releaseGuardSource: guard.source,
                        freezeUntil,
                    },
                })
            }
            await this.deploymentRepository.insertLog(promoted.id, {
                level: 'info',
                message: `Promoting deployment ${sourceDeploymentId} (${source.containerImage}) from ${source.environment} to ${target.name} — no build`,
                phase: 'queued',
                stage: 'promotion',
                metadata: {
                    promotedFrom: sourceDeploymentId,
                    image: source.containerImage,
                    ...(reason ? { reason } : {}),
                },
            })

            if (requiresApproval) {
                const approval = await this.deploymentRepository.createApproval(
                    {
                        deploymentId: promoted.id,
                        requestedBy: userId,
                        requestedBySystem: null,
                        requiredRole: approvalGate.requiredRole,
                        requiredApprovals: approvalGate.approvers,
                        expiresAt: approvalExpiryFrom(),
                    }
                )
                if (approval === null) {
                    throw new RuntimeConflict({
                        reason: `Deployment '${promoted.id}' already has an approval request`,
                    })
                }
                await this.recordApprovalEvent(
                    promoted.serviceId,
                    promoted.id,
                    approval
                )
                this.emitApprovalNotification('approval.requested', approval, {
                    serviceId: promoted.serviceId,
                    environment: promoted.environment,
                })
            }

            await this.recordPromotionLedgerQuietly({
                sourceEnvironmentId: source.environmentId,
                targetEnvironmentId: target.id,
                serviceId: source.serviceId,
                promotedBy: userId,
                sourceDeploymentId: source.id,
                targetDeploymentId: promoted.id,
                requiresApproval,
                reason,
            })

            await this.enqueueApprovalAware({
                type: 'rollback',
                idempotencyKey: `promote:${promoted.id}`,
                payload: {
                    deploymentId: promoted.id,
                    serviceId: promoted.serviceId,
                    ...(projectId === null ? {} : { projectId }),
                    environment: promoted.environment,
                    observability: {
                        correlationId: randomUUID(),
                        source: 'deployment.promote',
                    },
                    context: {
                        fromDeploymentId: sourceDeploymentId,
                        targetDeploymentId: sourceDeploymentId,
                        planHash: sourceManifest.planHash ?? null,
                    },
                },
                maxAttempts: await this.retryMaxAttemptsFor('rollback'),
                metadata: {
                    reason: 'deployment_promotion',
                    source: 'deployment.promote',
                    approvalPending: requiresApproval,
                    ...(freezeUntil !== null ? { freezeUntil } : {}),
                },
            })

            const now = new Date().toISOString()
            this.deploymentEventService.emit(
                'deploymentTriggered',
                { serviceId: promoted.serviceId },
                {
                    serviceId: promoted.serviceId,
                    deployment: promoted,
                    timestamp: now,
                }
            )
            this.deploymentEventService.emit(
                'serviceStatusChanged',
                { serviceId: promoted.serviceId },
                {
                    serviceId: promoted.serviceId,
                    deploymentId: promoted.id,
                    status: promoted.status,
                    timestamp: now,
                }
            )

            return promoted
        })
    }

    getDeploymentLogs(
        deploymentId: string,
        limit: number,
        offset: number,
        filters?: {
            level?: DeploymentLog['level']
            phase?: string
            step?: string
        },
        options?: {
            includeRetrySummary?: boolean
            /** Return the NEWEST `limit` lines; `offset` is ignored. */
            tail?: boolean
        }
    ) {
        return attempt(async () => {
            await this.getDeploymentByIdRun(deploymentId) // verify exists
            // `tail` picks the window from the row count, so the count has to land
            // first in that mode. A plain page keeps the two reads in one round trip.
            const cachedTotal = options?.tail
                ? await this.deploymentRepository.countLogs(
                      deploymentId,
                      filters
                  )
                : null
            const windowOffset =
                cachedTotal === null ? offset : Math.max(cachedTotal - limit, 0)
            const [logs, total, buildRetryEvents, deployRetryEvents] =
                await Promise.all([
                    this.deploymentRepository.findLogs(
                        deploymentId,
                        limit,
                        windowOffset,
                        filters
                    ),
                    cachedTotal === null
                        ? this.deploymentRepository.countLogs(
                              deploymentId,
                              filters
                          )
                        : Promise.resolve(cachedTotal),
                    options?.includeRetrySummary
                        ? this.deploymentRepository.countLogs(deploymentId, {
                              step: 'build_retry',
                          })
                        : Promise.resolve(null),
                    options?.includeRetrySummary
                        ? this.deploymentRepository.countLogs(deploymentId, {
                              step: 'deploy_retry',
                          })
                        : Promise.resolve(null),
                ])

            const retrySummary =
                options?.includeRetrySummary &&
                buildRetryEvents !== null &&
                deployRetryEvents !== null
                    ? {
                          scope: 'deployment' as const,
                          build: {
                              retryEvents: buildRetryEvents,
                          },
                          deploy: {
                              retryEvents: deployRetryEvents,
                          },
                          totalRetryEvents:
                              buildRetryEvents + deployRetryEvents,
                      }
                    : undefined

            return {
                logs,
                total,
                hasMore: windowOffset + limit < total,
                ...(retrySummary ? { retrySummary } : {}),
            }
        })
    }

    /**
     * DEPLOY-055: the log as one file, bounded by `MAX_LOG_DOWNLOAD_BYTES`.
     *
     * Pages are read until the budget is spent, so a long build is not loaded into memory just to
     * be cut. `truncated` (and the marker line inside `content`) says the file is incomplete.
     */
    downloadDeploymentLogs(
        deploymentId: string,
        filters?: {
            level?: DeploymentLog['level']
            phase?: string
            step?: string
        }
    ) {
        return attempt(async () => {
            await this.getDeploymentByIdRun(deploymentId) // 404 when unknown

            const pageSize = 500
            const lines: string[] = []
            let bytes = 0
            let offset = 0
            const total = await this.deploymentRepository.countLogs(
                deploymentId,
                filters
            )

            while (offset < total) {
                const page = await this.deploymentRepository.findLogs(
                    deploymentId,
                    pageSize,
                    offset,
                    filters
                )
                if (page.length === 0) break
                for (const log of page) {
                    const line = formatLogLine(log)
                    lines.push(line)
                    bytes += Buffer.byteLength(line, 'utf8') + 1
                }
                offset += page.length
                if (bytes > MAX_LOG_DOWNLOAD_BYTES) break
            }

            const { text, truncated } = clampLogText(lines)

            return {
                filename: `deployment-${deploymentId}.log`,
                contentType: 'text/plain; charset=utf-8' as const,
                content: text,
                truncated,
            }
        })
    }

    deleteDeployment(
        id: string,
        requesterId: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            const deployment = await this.getDeploymentByIdRun(id)
            await this.assertDeploymentServiceAccess(
                deployment.serviceId,
                requesterId,
                ['owner', 'maintainer'],
                actorPlatformRole
            )
            // DEPLOY-077: a live run still owns a container/service. Deleting its row
            // would orphan that workload and strand the worker writing to a missing
            // row, so the caller cancels first (409, as the contract documents).
            if (
                (CANCELLABLE_STATUSES as readonly string[]).includes(
                    deployment.status
                )
            ) {
                throw new RuntimeConflict({
                    reason: `Cannot delete deployment with status '${deployment.status}'. Cancel it first, then delete.`,
                })
            }
            // DEPLOY-077: tear down what the run left behind (swarm service or
            // container, plus the image when retention marks artifacts disposable)
            // BEFORE dropping the row: once the row is gone the resource is
            // indistinguishable from a zombie. Logs go with the row (FK cascade).
            await this.host.runUnwrapped(
                Effect.gen(function* () {
                    const teardown = yield* PreviewTeardownService
                    return yield* teardown.teardownResources(id)
                })
            )
            const runtimeDoorTarget = resolveDeploymentRuntimeDoorTarget({
                releaseManifest: isRecord(deployment.releaseManifest)
                    ? deployment.releaseManifest
                    : null,
            })
            if (runtimeDoorTarget !== null) {
                const projectId =
                    await this.deploymentRepository.getServiceProjectId(
                        deployment.serviceId
                    )
                await this.host.runUnwrapped(
                    deleteDeploymentRuntimeDoor({
                        target: runtimeDoorTarget,
                        organizationId:
                            (
                                deployment as {
                                    organizationId?: string | null
                                }
                            ).organizationId ?? null,
                        projectId,
                        serviceId: deployment.serviceId,
                        deploymentId: id,
                        environment: deployment.environment,
                        actorId: requesterId,
                    })
                )
            }
            await this.deploymentRepository.delete(id)
        })
    }

    retryDeployment(
        id: string,
        userId: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            const deployment = await this.getDeploymentByIdRun(id)
            await this.assertDeploymentServiceAccess(
                deployment.serviceId,
                userId,
                ['owner', 'maintainer', 'deployer'],
                actorPlatformRole
            )
            const RETRYABLE_STATUSES = ['failed', 'cancelled'] as const
            if (
                !RETRYABLE_STATUSES.includes(
                    deployment.status as (typeof RETRYABLE_STATUSES)[number]
                )
            ) {
                throw new RuntimeConflict({
                    reason: `Cannot retry deployment with status '${deployment.status}'. Only failed or cancelled deployments can be retried.`,
                })
            }
            const retryId = randomUUID()
            const retryManifest = deployment.releaseManifest
                ? copyReleaseManifestForRetry({
                      manifest: deployment.releaseManifest,
                      deploymentId: retryId,
                      parentDeploymentId: id,
                  })
                : undefined
            // PROJ-089/DEPLOY-009: a retry re-runs the rollout, so it resolves the
            // same policy a fresh trigger does (environment flag, group settings and
            // the legacy production flag): a production retry asks for its people
            // again rather than inheriting a stale approval from the failed attempt.
            const retrySeed =
                await this.deploymentRepository.getRuntimeConfigurationSeed(
                    deployment.serviceId
                )
            const retryGateProjectId =
                retrySeed?.projectId ??
                (await this.deploymentRepository.getServiceProjectId(
                    deployment.serviceId
                ))
            if (retryGateProjectId === null) {
                throw new RuntimeNotFound({
                    reason: `Service '${deployment.serviceId}' not found`,
                })
            }
            const retrySettings = retrySeed?.settings ?? {}
            const approvalGate = await this.approvalGateFor({
                projectId: retryGateProjectId,
                requesterId: userId,
                actorPlatformRole,
                environmentName: deployment.environment,
                isProduction: deployment.environment === 'production',
                environmentRequireApproval: deployment.environmentId
                    ? await this.deploymentRepository.getEnvironmentRequireApproval(
                          deployment.environmentId
                      )
                    : null,
                projectRequireApprovalForProduction:
                    retrySeed?.projectSettings?.requireApprovalForProduction ===
                    true,
                settings: retrySettings,
            })
            const guard = await this.evaluateReleaseGuardForAttempt({
                settings: retrySettings,
                projectId: retryGateProjectId,
                serviceId: deployment.serviceId,
                now: new Date(),
                deploymentId: retryId,
                actorId: userId,
                breakGlassCapability: approvalGate.breakGlassCapability,
            })
            if (guard.decision === 'block') {
                throw new DeploymentRefused({
                    code: guard.code,
                    reason:
                        guard.reason ??
                        'Deployment is blocked by a release hold',
                })
            }
            const freezeUntil = guard.decision === 'queue' ? guard.until : null
            const guardWindow = guard.label ?? guard.source ?? 'release hold'
            const guardNoun =
                guard.source === 'maintenance'
                    ? 'maintenance window'
                    : 'release freeze window'
            const retryRequiresApproval = approvalGate.required
            await this.assertProjectDeploymentCapacity(
                retrySeed?.projectId,
                deployment.serviceId
            )
            const retry = await this.deploymentRepository.create({
                id: retryId,
                serviceId: deployment.serviceId,
                triggeredBy: userId,
                environment: deployment.environment,
                environmentId: deployment.environmentId,
                sourceType: deployment.sourceType,
                sourceConfig: deployment.sourceConfig ?? undefined,
                releaseManifest: retryManifest,
                status: retryRequiresApproval ? 'awaiting_approval' : 'queued',
                metadata: {
                    ...(freezeUntil !== null ? { freezeUntil } : {}),
                    ...releaseGuardMetadata(guard),
                    ...(retryRequiresApproval
                        ? approvalPolicyMetadata({
                              allowList: approvalGate.allowList,
                              delegations: approvalGate.delegations,
                          })
                        : {}),
                },
                ...(guard.auditEvent
                    ? {
                          auditEvents: [
                              {
                                  scope: 'freeze' as const,
                                  reason: guard.auditEvent.reason,
                                  actorId: guard.auditEvent.actorId,
                              },
                          ],
                      }
                    : {}),
            })
            await this.emitLifecycleQueued(
                retry,
                null,
                retryRequiresApproval
                    ? 'Retry deployment awaiting production approval'
                    : freezeUntil !== null
                      ? `Retry deployment queued until the ${guardNoun} ends (${freezeUntil})`
                      : 'Retry deployment queued'
            )
            if (freezeUntil !== null) {
                await this.deploymentRepository.insertLog(retry.id, {
                    level: 'info',
                    message: `Retry deployment queued by ${guardNoun} '${guardWindow}' until ${freezeUntil}`,
                    phase: 'queued',
                    step:
                        guard.source === 'maintenance'
                            ? 'maintenance_window'
                            : 'freeze_window',
                    stage: 'approval',
                    metadata: {
                        structured: true,
                        releaseGuardWindow: guard.label,
                        releaseGuardSource: guard.source,
                        freezeUntil,
                    },
                })
            }
            if (retryRequiresApproval) {
                const approval = await this.deploymentRepository.createApproval(
                    {
                        deploymentId: retry.id,
                        requestedBy: userId,
                        requestedBySystem: null,
                        requiredRole: approvalGate.requiredRole,
                        requiredApprovals: approvalGate.approvers,
                        expiresAt: approvalExpiryFrom(),
                    }
                )
                if (approval === null) {
                    throw new RuntimeConflict({
                        reason: `Deployment '${retry.id}' already has an approval request`,
                    })
                }
                await this.recordApprovalEvent(
                    retry.serviceId,
                    retry.id,
                    approval
                )
                this.emitApprovalNotification('approval.requested', approval, {
                    serviceId: retry.serviceId,
                    environment: retry.environment,
                })
            }

            // W10: enqueue the retry into the REAL queue (was a documented no-op).
            // The job runs through the same claim → build → complete flow as a
            // fresh deploy; its context carries the original deployment's source
            // (re-resolved to a checkout so the builder can rebuild without
            // re-triggering provider discovery).
            //
            // DEPLOY-004: the ORIGINAL job's persisted context is the durable
            // plan — executionPlan, runtimeConfiguration (env), storageBinding,
            // dependencyGraph and its checkout. Without it a retry rebuilt with
            // no builder and no env. The freshly resolved checkout overrides the
            // persisted one; everything else is copied verbatim.
            const projectId =
                await this.deploymentRepository.getServiceProjectId(
                    deployment.serviceId
                )
            const originalJob = (
                await this.host.runUnwrapped(
                    this.queue.listQueueJobs({
                        deploymentId: id,
                        limit: 1,
                        offset: 0,
                    })
                )
            ).items[0]
            // DEPLOY-023: a legacy row may still hold plaintext values; a retry persists references only.
            const persistedContext = referencedQueueJobPayload(
                originalJob?.payload.context ?? {}
            )
            const correlationId = randomUUID()

            const retrySource = deployment.sourceConfig
            const sourceCheckout =
                retrySource && 'sourceType' in retrySource
                    ? await this.host.runUnwrapped(
                          this.codeProviders.resolveSourceCheckout({
                              serviceId: deployment.serviceId,
                              environment: deployment.environment,
                              source: retrySource,
                          })
                      )
                    : null

            await this.enqueueApprovalAware({
                type: 'retry',
                metadata: {
                    ...(retryRequiresApproval ? { approvalPending: true } : {}),
                    ...(freezeUntil !== null ? { freezeUntil } : {}),
                },
                idempotencyKey: `retry:${retry.id}`,
                payload: {
                    deploymentId: retry.id,
                    serviceId: deployment.serviceId,
                    projectId:
                        originalJob?.payload.projectId ??
                        projectId ??
                        undefined,
                    environment: deployment.environment,
                    observability: {
                        correlationId,
                        source: 'deployment.retry',
                    },
                    context: {
                        ...persistedContext,
                        sourceType: deployment.sourceType,
                        sourceConfig: deployment.sourceConfig ?? null,
                        retryOf: id,
                        triggeredBy: userId,
                        correlationId,
                        ...(sourceCheckout ? { sourceCheckout } : {}),
                        ...(sourceCheckout &&
                        'runtimeRunner' in sourceCheckout &&
                        sourceCheckout.runtimeRunner
                            ? { runtimeRunner: sourceCheckout.runtimeRunner }
                            : {}),
                    },
                },
                maxAttempts: await this.retryMaxAttemptsFor('retry'),
            })
            return retry
        })
    }

    /**
     * C02 — replay a SUCCESSFUL attempt from its sealed manifest.
     *
     * Nothing is rebuilt. The sealed row is opened and verified (missing/tampered/
     * foreign is a typed refusal, never a rebuild), the deployment's working manifest
     * must equal it, and the copied manifest is queued as a NEW attempt behind the same
     * release-policy/approval/freeze/capacity gates a retry passes. The job says
     * `context.replay = true`; the executor runs the recorded image, and the queue
     * worker skips the build for that flag.
     */
    replayDeployment(
        id: string,
        userId: string,
        reason?: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            const deployment = await this.getDeploymentByIdRun(id)
            await this.assertDeploymentServiceAccess(
                deployment.serviceId,
                userId,
                ['owner', 'maintainer', 'deployer'],
                actorPlatformRole
            )
            if (deployment.status !== 'success') {
                throw new RuntimeConflict({
                    reason: `Cannot replay deployment with status '${deployment.status}'. Only successful deployments can be replayed.`,
                })
            }

            // A replay NEVER rebuilds: the sealed row is the only plan it may run.
            const sealed =
                await this.deploymentRepository.findDeploymentManifest(id)
            if (sealed === null) {
                throw new DeploymentManifestMissing({
                    reason: `manifest_missing: deployment '${id}' has no sealed release manifest, so there is nothing to replay. Deploy the service once with the current runtime.`,
                })
            }
            const verification = verifyDeploymentManifest(sealed, deployment)
            if (!verification.ok) {
                throw manifestRefusalOf(verification)
            }

            const image = deployment.containerImage?.trim()
            if (!image) {
                throw new RuntimeConflict({
                    reason: `Deployment '${id}' has no recorded container image, so there is nothing to replay. Its image may have been pruned; a replay never rebuilds.`,
                })
            }
            if (typeof sealed.manifest.imagePrunedAt === 'string') {
                throw new RuntimeConflict({
                    reason: `Deployment '${id}' image was pruned by image garbage collection on ${sealed.manifest.imagePrunedAt}; it is no longer replayable. Deploy the service again.`,
                })
            }

            const replayId = randomUUID()
            const replayManifest = copyReleaseManifestForRetry({
                manifest: sealed.manifest,
                deploymentId: replayId,
                parentDeploymentId: id,
            })

            // PROJ-089/DEPLOY-009: the replay is a new attempt, so it resolves the
            // same approval, freeze and capacity gates a fresh trigger/retry does.
            const replaySeed =
                await this.deploymentRepository.getRuntimeConfigurationSeed(
                    deployment.serviceId
                )
            const replayProjectId =
                replaySeed?.projectId ??
                (await this.deploymentRepository.getServiceProjectId(
                    deployment.serviceId
                ))
            if (replayProjectId === null) {
                throw new RuntimeNotFound({
                    reason: `Service '${deployment.serviceId}' not found`,
                })
            }
            const replaySettings = replaySeed?.settings ?? {}
            const approvalGate = await this.approvalGateFor({
                projectId: replayProjectId,
                requesterId: userId,
                actorPlatformRole,
                environmentName: deployment.environment,
                isProduction: deployment.environment === 'production',
                environmentRequireApproval: deployment.environmentId
                    ? await this.deploymentRepository.getEnvironmentRequireApproval(
                          deployment.environmentId
                      )
                    : null,
                projectRequireApprovalForProduction:
                    replaySeed?.projectSettings
                        ?.requireApprovalForProduction === true,
                settings: replaySettings,
            })
            const guard = await this.evaluateReleaseGuardForAttempt({
                settings: replaySettings,
                projectId: replayProjectId,
                serviceId: deployment.serviceId,
                now: new Date(),
                deploymentId: replayId,
                actorId: userId,
                breakGlassCapability: approvalGate.breakGlassCapability,
            })
            if (guard.decision === 'block') {
                throw new DeploymentRefused({
                    code: guard.code,
                    reason:
                        guard.reason ?? 'Replay is blocked by a release hold',
                })
            }
            const freezeUntil = guard.decision === 'queue' ? guard.until : null
            const guardWindow = guard.label ?? guard.source ?? 'release hold'
            const guardNoun =
                guard.source === 'maintenance'
                    ? 'maintenance window'
                    : 'release freeze window'
            const replayRequiresApproval = approvalGate.required

            await this.assertProjectDeploymentCapacity(
                replaySeed?.projectId,
                deployment.serviceId
            )

            const replay = await this.deploymentRepository.create({
                id: replayId,
                serviceId: deployment.serviceId,
                triggeredBy: userId,
                environment: deployment.environment,
                environmentId: deployment.environmentId,
                sourceType: deployment.sourceType,
                sourceConfig: deployment.sourceConfig ?? undefined,
                releaseManifest: replayManifest,
                // The executor reads these from the ROW for a replay; they are the
                // exact artifact the verified manifest names.
                containerImage: image,
                imageDigest:
                    sealed.imageDigest ?? deployment.imageDigest ?? null,
                status: replayRequiresApproval ? 'awaiting_approval' : 'queued',
                metadata: {
                    replayOf: id,
                    ...(reason ? { replayReason: reason } : {}),
                    ...(freezeUntil !== null ? { freezeUntil } : {}),
                    ...releaseGuardMetadata(guard),
                    ...(replayRequiresApproval
                        ? approvalPolicyMetadata({
                              allowList: approvalGate.allowList,
                              delegations: approvalGate.delegations,
                          })
                        : {}),
                },
                ...(guard.auditEvent
                    ? {
                          auditEvents: [
                              {
                                  scope: 'freeze' as const,
                                  reason: guard.auditEvent.reason,
                                  actorId: guard.auditEvent.actorId,
                              },
                          ],
                      }
                    : {}),
            })

            await this.emitLifecycleQueued(
                replay,
                null,
                replayRequiresApproval
                    ? 'Replay deployment awaiting production approval'
                    : freezeUntil !== null
                      ? `Replay deployment queued until the ${guardNoun} ends (${freezeUntil})`
                      : 'Replay deployment queued'
            )
            if (freezeUntil !== null) {
                await this.deploymentRepository.insertLog(replay.id, {
                    level: 'info',
                    message: `Replay deployment queued by ${guardNoun} '${guardWindow}' until ${freezeUntil}`,
                    phase: 'queued',
                    step:
                        guard.source === 'maintenance'
                            ? 'maintenance_window'
                            : 'freeze_window',
                    stage: 'approval',
                    metadata: {
                        structured: true,
                        replayOf: id,
                        releaseGuardWindow: guard.label,
                        releaseGuardSource: guard.source,
                        freezeUntil,
                    },
                })
            }
            if (replayRequiresApproval) {
                const approval = await this.deploymentRepository.createApproval(
                    {
                        deploymentId: replay.id,
                        requestedBy: userId,
                        requestedBySystem: null,
                        requiredRole: approvalGate.requiredRole,
                        requiredApprovals: approvalGate.approvers,
                        expiresAt: approvalExpiryFrom(),
                    }
                )
                if (approval === null) {
                    throw new RuntimeConflict({
                        reason: `Deployment '${replay.id}' already has an approval request`,
                    })
                }
                await this.recordApprovalEvent(
                    replay.serviceId,
                    replay.id,
                    approval
                )
                this.emitApprovalNotification('approval.requested', approval, {
                    serviceId: replay.serviceId,
                    environment: replay.environment,
                })
            }

            const originalJob = (
                await this.host.runUnwrapped(
                    this.queue.listQueueJobs({
                        deploymentId: id,
                        limit: 1,
                        offset: 0,
                    })
                )
            ).items[0]
            // DEPLOY-023: the original job's context already stores environment
            // REFERENCES; only refs may travel into the replay job.
            const persistedContext = referencedQueueJobPayload(
                originalJob?.payload.context ?? {}
            )
            const correlationId = randomUUID()

            await this.enqueueApprovalAware({
                type: 'deploy',
                metadata: {
                    ...(replayRequiresApproval
                        ? { approvalPending: true }
                        : {}),
                    ...(freezeUntil !== null ? { freezeUntil } : {}),
                },
                idempotencyKey: `replay:${replay.id}`,
                payload: {
                    deploymentId: replay.id,
                    serviceId: deployment.serviceId,
                    projectId:
                        originalJob?.payload.projectId ??
                        replaySeed?.projectId ??
                        replayProjectId,
                    environment: deployment.environment,
                    observability: {
                        correlationId,
                        source: 'deployment.replay',
                    },
                    context: {
                        ...persistedContext,
                        replay: true,
                        replayOf: id,
                        sourceType: deployment.sourceType,
                        triggeredBy: userId,
                        correlationId,
                    },
                },
                maxAttempts: await this.retryMaxAttemptsFor('deploy'),
            })

            await this.deploymentRepository.insertLog(replay.id, {
                level: 'info',
                message: `Replay of successful deployment '${id}' queued from its sealed manifest`,
                phase: 'queued',
                step: 'replay',
                stage: 'replay',
                correlationId,
                metadata: {
                    structured: true,
                    replayOf: id,
                    ...(reason ? { reason } : {}),
                },
            })

            return {
                deploymentId: replay.id,
                message: replayRequiresApproval
                    ? 'Replay deployment is waiting for production approval'
                    : 'Replay deployment queued successfully',
            }
        })
    }

    /**
     * C02 — roll back to the release a specific SEALED manifest recorded.
     *
     * The manifest must belong to a successful deployment of the same service and the
     * target's working manifest must equal it. The revert itself is delegated to
     * `rollbackDeployment`, so B02's policy, schedule and approval gates stay in force;
     * a missing/tampered/foreign manifest is a typed 409.
     */
    rollbackFromManifest(
        fromDeploymentId: string,
        manifestId: string,
        userId: string,
        reason?: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            const from = await this.getDeploymentByIdRun(fromDeploymentId)
            await this.assertDeploymentServiceAccess(
                from.serviceId,
                userId,
                ['owner', 'maintainer', 'deployer'],
                actorPlatformRole
            )

            const sealed =
                await this.deploymentRepository.findDeploymentManifestById(
                    manifestId
                )
            if (sealed === null) {
                throw new DeploymentManifestMissing({
                    reason: `manifest_missing: no sealed release manifest '${manifestId}' exists`,
                })
            }
            if (sealed.serviceId !== from.serviceId) {
                throw new DeploymentManifestForeign({
                    reason: `manifest_foreign: sealed manifest '${manifestId}' belongs to service '${sealed.serviceId}', not '${from.serviceId}'`,
                })
            }

            const target = await this.deploymentRepository.findById(
                sealed.deploymentId
            )
            if (target === null) {
                throw new DeploymentManifestMissing({
                    reason: `manifest_missing: sealed manifest '${manifestId}' names deployment '${sealed.deploymentId}', which no longer exists`,
                })
            }
            const verification = verifyDeploymentManifest(sealed, target)
            if (!verification.ok) {
                throw manifestRefusalOf(verification)
            }
            if (target.status !== 'success') {
                throw new RuntimeConflict({
                    reason: `Target deployment status is '${target.status}', must be 'success' to roll back to`,
                })
            }
            if (!target.containerImage?.trim()) {
                throw new RuntimeConflict({
                    reason: `Deployment '${sealed.deploymentId}' has no recorded container image; rollback cannot replay it`,
                })
            }

            return await this.host.runUnwrapped(
                this.rollbackDeployment(
                    fromDeploymentId,
                    sealed.deploymentId,
                    userId,
                    reason,
                    actorPlatformRole
                )
            )
        })
    }

    /**
     * C02 — the deployment passport: actor, outcome, sealed manifest, plan, approvals,
     * scan, attempts and a deterministic timeline.
     *
     * A missing/tampered/foreign manifest is a `manifestRefusal` on the read model, NOT
     * a thrown error: the screen still explains what happened. Only an unknown
     * deployment is a 404 (the caller asserts read access first).
     */
    getDeploymentPassport(deploymentId: string) {
        return attempt(async () => {
            const deployment = await this.getDeploymentByIdRun(deploymentId)
            const [manifest, jobs, approval, votes, logs] = await Promise.all([
                this.deploymentRepository.findDeploymentManifest(deploymentId),
                this.host.runUnwrapped(
                    this.queue.listQueueJobs({
                        deploymentId,
                        limit: 20,
                        offset: 0,
                    })
                ),
                this.deploymentRepository.findApproval(deploymentId),
                this.deploymentRepository.listApprovalVotes(deploymentId),
                this.deploymentRepository.findLogs(deploymentId, 200, 0),
            ])
            return buildDeploymentPassport({
                deployment,
                manifest,
                jobs: jobs.items,
                approval,
                votes,
                logs,
            })
        })
    }

    /**
     * E04 — the node-step timeline of one attempt: queued, source pulled, built,
     * scheduled, started, health checked, promoted. Only what the rows prove is
     * recorded; the rest is named `not_recorded` by the pure builder.
     */
    getDeploymentTimeline(deploymentId: string) {
        return attempt(() => this.buildDeploymentTimelineRun(deploymentId))
    }

    private async buildDeploymentTimelineRun(deploymentId: string) {
        const deployment = await this.getDeploymentByIdRun(deploymentId)
        const [logs, queueJobs, buildAttempts, promotion] = await Promise.all([
            this.deploymentRepository.findLogs(deploymentId, 500, 0),
            this.deploymentRepository.findDeploymentQueueAttempts(deploymentId),
            this.deploymentRepository.findDeploymentBuildAttempts(deploymentId),
            this.deploymentRepository.findDeploymentPromotionForTarget(
                deploymentId
            ),
        ])
        return buildDeploymentTimeline({
            deployment,
            queueJobs,
            buildAttempts,
            logs,
            promotion,
        })
    }

    /**
     * E04 — two attempts of ONE service, stage by stage. Attempts of different
     * services answer different questions, so the comparison refuses them
     * instead of subtracting one service's timings from another's.
     */
    compareDeploymentTimelines(leftId: string, rightId: string) {
        return attempt(async () => {
            const [left, right] = await Promise.all([
                this.buildDeploymentTimelineRun(leftId),
                this.buildDeploymentTimelineRun(rightId),
            ])
            if (left.serviceId !== right.serviceId) {
                throw new RuntimeInvalid({
                    reason: `Deployments '${leftId}' and '${rightId}' belong to different services; only two attempts of the same service can be compared.`,
                })
            }
            return compareDeploymentTimelinesPure(left, right)
        })
    }

    /**
     * E04 — what a redeploy from the recorded source would reuse and rebuild,
     * or why it refuses. Read access is asserted here (the controller asserts
     * the same scope, exactly like the passport read).
     */
    getRedeploySourcePlan(
        id: string,
        userId: string,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            await this.assertReadAccessRun(
                { deploymentId: id },
                userId,
                actorPlatformRole
            )
            const deployment = await this.getDeploymentByIdRun(id)
            const plan = buildRedeploySourcePlan({ deployment })
            return {
                deploymentId: deployment.id,
                serviceId: deployment.serviceId,
                environment: deployment.environment,
                environmentId: deployment.environmentId,
                commit: plan.commit,
                blocked: plan.blocked,
                reused: plan.reused,
                rebuilt: plan.rebuilt,
                generatedAt: new Date().toISOString(),
            }
        })
    }

    /**
     * E04 — queue a fresh attempt from the recorded source: the pinned commit
     * for a git source, the stored upload for an upload source. The saved
     * service configuration is reused through the normal trigger path (with its
     * approval/freeze/capacity gates); only the image and release plan rebuild.
     * The target environment is re-resolved, so a paused environment refuses
     * here exactly as it refuses a fresh trigger.
     *
     * `_reason` is accepted for contract symmetry with the other deployment
     * actions; the trigger path records the actor and source on the new row,
     * and the result message names the source that was re-run.
     */
    redeployFromSource(
        id: string,
        userId: string,
        _reason: string | undefined,
        actorPlatformRole: PlatformRole | null = null
    ) {
        return attempt(async () => {
            const deployment = await this.getDeploymentByIdRun(id)
            await this.assertDeploymentServiceAccess(
                deployment.serviceId,
                userId,
                ['owner', 'maintainer', 'deployer'],
                actorPlatformRole
            )
            const plan = buildRedeploySourcePlan({ deployment })
            if (plan.blocked !== null) {
                if (plan.blocked.code === 'status_running') {
                    throw new RuntimeConflict({
                        reason: plan.blocked.reason,
                    })
                }
                throw new RuntimeInvalid({ reason: plan.blocked.reason })
            }

            const environment = await this.resolveDeploymentEnvironment(
                deployment.serviceId,
                deployment.environmentId ?? deployment.environment
            )
            const source = redeployTriggerSourceOf(
                deployment.sourceConfig,
                plan.commit?.sha ?? null
            )
            const created = await this.queueTriggeredDeployment(
                source === undefined
                    ? {
                          serviceId: deployment.serviceId,
                          environmentId: environment.id,
                      }
                    : {
                          serviceId: deployment.serviceId,
                          environmentId: environment.id,
                          source,
                      },
                userId,
                null,
                environment,
                undefined,
                actorPlatformRole
            )

            const label =
                plan.commit !== null
                    ? plan.commit.sha.slice(0, 12)
                    : deployment.sourceConfig?.sourceType === 'upload'
                      ? (deployment.sourceConfig.fileName ??
                        deployment.sourceConfig.uploadId)
                      : id
            return {
                deploymentId: created.id,
                status: created.status,
                message: `Redeploy from ${label} queued`,
                sourceDeploymentId: id,
                commit: plan.commit,
                reused: plan.reused,
                rebuilt: plan.rebuilt,
            }
        })
    }

    getRollbackHistory(deploymentId: string) {
        return attempt(async () => {
            await this.getDeploymentByIdRun(deploymentId) // verify exists
            const rollbacks =
                await this.deploymentRepository.findRollbacks(deploymentId)
            return { rollbacks }
        })
    }

    getDeploymentReplayEvents(deploymentId: string, replayLimit: number) {
        return attempt(() =>
            this.getDeploymentReplayEventsRun(deploymentId, replayLimit)
        )
    }

    private async getDeploymentReplayEventsRun(
        deploymentId: string,
        replayLimit: number
    ): Promise<DeploymentProgressEvent[]> {
        const deployment = await this.getDeploymentByIdRun(deploymentId)
        // `findLogs` pages from the START of the log. Replay is the newest window (the
        // failure is at the end), so the offset comes from the row count.
        const total = await this.deploymentRepository.countLogs(deploymentId)
        const logs = await this.deploymentRepository.findLogs(
            deploymentId,
            replayLimit,
            Math.max(total - replayLimit, 0)
        )
        const terminal = terminalProgressEventFor(deployment)

        return [
            {
                type: 'statusChanged',
                status: deployment.status,
                ...(deployment.phase ? { phase: deployment.phase } : {}),
                ...(typeof deployment.phaseProgress === 'number'
                    ? { phaseProgress: deployment.phaseProgress }
                    : {}),
            },
            ...(deployment.phase
                ? [
                      {
                          type: 'phaseUpdated' as const,
                          phase: deployment.phase,
                          phaseProgress: deployment.phaseProgress ?? 0,
                      },
                  ]
                : []),
            ...logs.map((log) => ({
                type: 'logAppended' as const,
                log,
            })),
            // The terminal event closes the replay: a reconnecting client is told how the
            // run ended even when the live bus has already moved on.
            ...(terminal ? [terminal] : []),
        ]
    }

    getServiceReplayEvents(serviceId: string, replayLimit: number) {
        return attempt(() =>
            this.getServiceReplayEventsRun(serviceId, replayLimit)
        )
    }

    private async getServiceReplayEventsRun(
        serviceId: string,
        replayLimit: number
    ): Promise<ServiceDeploymentEvent[]> {
        const deployments =
            await this.deploymentRepository.findRecentDeployments(
                { serviceId },
                replayLimit
            )

        const events: ServiceDeploymentEvent[] = []

        // The repository returns newest first (it selects the recent window). A replay is a
        // sequence, so it is emitted oldest → newest and the live tail continues from there.
        for (const item of [...deployments].reverse()) {
            const deployment = item.deployment
            events.push({ type: 'deploymentTriggered', deployment })
            events.push({
                type: 'statusChanged',
                deploymentId: deployment.id,
                status: deployment.status,
            })

            const terminal = terminalServiceEventForStatus(
                deployment.id,
                deployment.status
            )
            if (terminal?.type === 'deploymentFailed') {
                events.push({
                    ...terminal,
                    ...(deployment.errorMessage
                        ? { errorMessage: deployment.errorMessage }
                        : {}),
                })
            } else if (terminal) {
                events.push(terminal)
            } else if (deployment.status === 'cancelled') {
                events.push({
                    type: 'deploymentCancelled',
                    deploymentId: deployment.id,
                    ...(typeof deployment.metadata?.cancelReason === 'string'
                        ? { reason: deployment.metadata.cancelReason }
                        : {}),
                })
            }
        }

        return events
    }

    getFilteredReplayEvents(
        filters: {
            deploymentId?: string
            serviceId?: string
            projectId?: string
            aggregateId?: string
            eventType?: DeploymentStreamEventType
            since?: string
        },
        replayLimit: number
    ) {
        return attempt(() =>
            this.getFilteredReplayEventsRun(filters, replayLimit)
        )
    }

    private async getFilteredReplayEventsRun(
        filters: {
            deploymentId?: string
            serviceId?: string
            projectId?: string
            aggregateId?: string
            eventType?: DeploymentStreamEventType
            since?: string
        },
        replayLimit: number
    ): Promise<DeploymentQueryEvent[]> {
        const [deployments, logs] = await Promise.all([
            this.deploymentRepository.findRecentDeployments(
                filters,
                replayLimit
            ),
            this.deploymentRepository.findRecentLogs(filters, replayLimit),
        ])

        const events: DeploymentQueryEvent[] = []

        // Both reads return the NEWEST window; a replay is emitted oldest → newest so the
        // sequence the client numbers matches the order the events happened in.
        for (const item of [...deployments].reverse()) {
            const deployment = item.deployment
            events.push({
                type: 'deploymentTriggered',
                deployment,
                emittedAt: this.toDate(deployment.createdAt),
            })
            events.push({
                type: 'statusChanged',
                deploymentId: deployment.id,
                serviceId: deployment.serviceId,
                ...(item.projectId ? { projectId: item.projectId } : {}),
                status: deployment.status,
                environment: deployment.environment,
                emittedAt: this.toDate(deployment.updatedAt),
            })

            if (deployment.phase) {
                events.push({
                    type: 'phaseUpdated',
                    deploymentId: deployment.id,
                    phase: deployment.phase,
                    phaseProgress: deployment.phaseProgress ?? 0,
                    emittedAt: this.toDate(deployment.updatedAt),
                })
            }

            if (deployment.status === 'cancelled') {
                events.push({
                    type: 'deploymentCancelled',
                    deploymentId: deployment.id,
                    ...(typeof deployment.metadata?.cancelReason === 'string'
                        ? { reason: deployment.metadata.cancelReason }
                        : {}),
                    emittedAt: this.toDate(deployment.updatedAt),
                })
            }

            if (deployment.metadata?.rollbackFrom) {
                events.push({
                    type: 'rollbackStarted',
                    fromDeploymentId: deployment.metadata.rollbackFrom,
                    rollbackDeploymentId: deployment.id,
                    emittedAt: this.toDate(deployment.updatedAt),
                })
            }
        }

        for (const item of [...logs].reverse()) {
            events.push({
                type: 'logAppended',
                log: item.log,
                emittedAt: this.toDate(item.log.timestamp),
            })
        }

        return events.filter((event) =>
            this.matchesStreamQueryFilters(event, filters)
        )
    }

    getProjectServiceIds(projectId: string) {
        return attempt(() => this.getProjectServiceIdsRun(projectId))
    }

    private async getProjectServiceIdsRun(projectId: string) {
        return this.deploymentRepository.findServiceIdsByProject(projectId)
    }

    listStreamDefinitions(input: DeploymentStreamListInput | undefined) {
        return attempt(async () => {
            return this.deploymentRepository.findStreamMany(input)
        })
    }

    getStreamDefinitionById(id: string) {
        return attempt(async () => {
            const stream = await this.deploymentRepository.findStreamById(id)
            if (!stream) {
                throw new RuntimeNotFound({
                    reason: `Deployment stream definition with id '${id}' not found`,
                })
            }
            return stream
        })
    }

    getTemplateProvenance(deploymentId: string) {
        return Effect.try({
            try: () => {
                return (
                    this.templateProvenanceByDeployment.get(deploymentId) ??
                    null
                )
            },
            catch: (cause) => cause,
        })
    }

    upsertTemplateProvenance(
        deploymentId: string,
        input: DeploymentTemplateProvenanceUpsertInput
    ) {
        return attempt(async () => {
            const now = new Date().toISOString()
            const existing =
                this.templateProvenanceByDeployment.get(deploymentId)
            const record: DeploymentTemplateProvenance = {
                id: existing?.id ?? randomUUID(),
                deploymentId,
                runId: input.runId ?? null,
                planHash: input.planHash ?? null,
                templates: input.templates,
                metadata: input.metadata ?? null,
                capturedAt: now,
                createdAt: existing?.createdAt ?? now,
                updatedAt: now,
            }

            this.templateProvenanceByDeployment.set(deploymentId, record)
            if (record.runId) {
                const records =
                    this.templateProvenanceByRun.get(record.runId) ?? []
                const next = [
                    ...records.filter((item) => item.id !== record.id),
                    record,
                ]
                this.templateProvenanceByRun.set(record.runId, next)
            }

            return Promise.resolve({ persisted: true, provenance: record })
        })
    }

    getTemplateProvenanceByRun(runId: string) {
        return Effect.try({
            try: () => {
                return {
                    runId,
                    records: this.templateProvenanceByRun.get(runId) ?? [],
                }
            },
            catch: (cause) => cause,
        })
    }

    createCompiledPlanSnapshot(
        deploymentId: string,
        input: DeploymentCreateCompiledPlanSnapshotInput
    ) {
        return Effect.try({
            try: () => {
                const snapshot: DeploymentCompiledPlanSnapshot = {
                    id: randomUUID(),
                    deploymentId,
                    runId: input.runId,
                    planHash: input.planHash,
                    compilerVersion: input.compilerVersion,
                    immutable: true,
                    context: input.context ?? null,
                    nodes: input.nodes,
                    edges: input.edges,
                    metadata: input.metadata ?? null,
                    createdAt: new Date().toISOString(),
                }

                this.compiledSnapshotsById.set(snapshot.id, snapshot)
                this.compiledSnapshotsByRun.set(snapshot.runId, snapshot)
                const existing =
                    this.compiledSnapshotsByDeployment.get(deploymentId) ?? []
                this.compiledSnapshotsByDeployment.set(deploymentId, [
                    ...existing,
                    snapshot,
                ])

                return { persisted: true, snapshot }
            },
            catch: (cause) => cause,
        })
    }

    listCompiledPlanSnapshots(deploymentId: string) {
        return Effect.try({
            try: () => {
                return {
                    deploymentId,
                    snapshots:
                        this.compiledSnapshotsByDeployment.get(deploymentId) ??
                        [],
                }
            },
            catch: (cause) => cause,
        })
    }

    getCompiledPlanSnapshot(snapshotId: string) {
        return Effect.try({
            try: () => {
                return this.compiledSnapshotsById.get(snapshotId) ?? null
            },
            catch: (cause) => cause,
        })
    }

    getCompiledPlanSnapshotByRun(runId: string) {
        return Effect.try({
            try: () => {
                return {
                    runId,
                    snapshot: this.compiledSnapshotsByRun.get(runId) ?? null,
                }
            },
            catch: (cause) => cause,
        })
    }

    compilePlan(input: DeploymentPlanCompileInput) {
        return Effect.try({
            try: () => {
                const isPreview = input.environment === 'preview'
                const previewTemplateId =
                    input.templateRefs.previewTemplateId ?? null

                // --- Base DAG nodes ---
                const nodes: DeploymentCompiledPlan['nodes'] = [
                    {
                        id: 'source',
                        type: 'source',
                        label: 'Fetch source',
                        dependsOn: [],
                        metadata: null,
                    },
                ]
                const edges: DeploymentCompiledPlan['edges'] = []

                // T030: inject preview_name node before build when compiling for a preview environment
                if (isPreview) {
                    nodes.push({
                        id: 'preview_name',
                        type: 'preview_name',
                        label: 'Resolve preview environment name',
                        dependsOn: ['source'],
                        metadata: previewTemplateId
                            ? { previewTemplateId }
                            : null,
                    })
                    nodes.push({
                        id: 'build',
                        type: 'build',
                        label: 'Build artifact',
                        dependsOn: ['preview_name'],
                        metadata: null,
                    })
                    edges.push({
                        from: 'source',
                        to: 'preview_name',
                        kind: 'dependency',
                        metadata: null,
                    })
                    edges.push({
                        from: 'preview_name',
                        to: 'build',
                        kind: 'dependency',
                        metadata: null,
                    })
                } else {
                    nodes.push({
                        id: 'build',
                        type: 'build',
                        label: 'Build artifact',
                        dependsOn: ['source'],
                        metadata: null,
                    })
                    edges.push({
                        from: 'source',
                        to: 'build',
                        kind: 'dependency',
                        metadata: null,
                    })
                }

                nodes.push({
                    id: 'deploy',
                    type: 'deploy',
                    label: 'Deploy artifact',
                    dependsOn: ['build'],
                    metadata: null,
                })
                edges.push({
                    from: 'build',
                    to: 'deploy',
                    kind: 'dependency',
                    metadata: null,
                })

                // T034: inject route_provision + tls_provision nodes for preview environments (DNS/routing + TLS lifecycle)
                if (isPreview) {
                    nodes.push({
                        id: 'route_provision',
                        type: 'route_provision',
                        label: 'Provision preview route and DNS',
                        dependsOn: ['deploy'],
                        metadata: previewTemplateId
                            ? { previewTemplateId }
                            : null,
                    })
                    nodes.push({
                        id: 'tls_provision',
                        type: 'tls_provision',
                        label: 'Provision TLS certificate for preview domain',
                        dependsOn: ['route_provision'],
                        metadata: previewTemplateId
                            ? { previewTemplateId }
                            : null,
                    })
                    nodes.push({
                        id: 'health',
                        type: 'health',
                        label: 'Run health check',
                        dependsOn: ['tls_provision'],
                        metadata: null,
                    })
                    edges.push({
                        from: 'deploy',
                        to: 'route_provision',
                        kind: 'dependency',
                        metadata: null,
                    })
                    edges.push({
                        from: 'route_provision',
                        to: 'tls_provision',
                        kind: 'dependency',
                        metadata: null,
                    })
                    edges.push({
                        from: 'tls_provision',
                        to: 'health',
                        kind: 'dependency',
                        metadata: null,
                    })
                } else {
                    nodes.push({
                        id: 'health',
                        type: 'health',
                        label: 'Run health check',
                        dependsOn: ['deploy'],
                        metadata: null,
                    })
                    edges.push({
                        from: 'deploy',
                        to: 'health',
                        kind: 'dependency',
                        metadata: null,
                    })
                }

                if (input.includeRollbackEdges) {
                    edges.push({
                        from: 'health',
                        to: 'deploy',
                        kind: 'rollback',
                        metadata: { trigger: 'health_gate_failure' },
                    })
                }

                // Plan-level metadata carries preview context for inspectability
                const planMetadata: Record<string, unknown> | null = isPreview
                    ? {
                          preview: {
                              enabled: true,
                              previewTemplateId,
                          },
                      }
                    : null

                const hashInput = JSON.stringify({
                    serviceId: input.serviceId,
                    projectId: input.projectId,
                    environment: input.environment,
                    nodes,
                    edges,
                    seed: input.deterministicSeed ?? null,
                })
                const planHash = createHash('sha256')
                    .update(hashInput)
                    .digest('hex')

                return {
                    compiled: true,
                    plan: {
                        planHash,
                        compilerVersion: 'v3.contract-runtime.1',
                        deterministic: true,
                        nodes,
                        edges,
                        progress: null,
                        metadata: planMetadata,
                    },
                    observability: input.observability,
                    issues: [],
                }
            },
            catch: (cause) => cause,
        })
    }

    compileRollbackEdges(input: DeploymentCompileRollbackEdgesInput) {
        return Effect.try({
            try: () => {
                const rollbackEdges = input.plan.edges
                    .filter((edge) => edge.kind === 'rollback')
                    .map((edge) => ({
                        from: edge.from,
                        to: edge.to,
                        kind: 'rollback' as const,
                        trigger: 'policy' as const,
                        compensationNodeId: undefined,
                        metadata: edge.metadata ?? null,
                    }))

                return {
                    compiled: true,
                    graph: {
                        planHash: input.plan.planHash,
                        rollbackEdges,
                        rollbackCoverage: {
                            totalNodes: input.plan.nodes.length,
                            protectedNodes: new Set(
                                rollbackEdges.map((e) => e.from)
                            ).size,
                            uncoveredNodes: Math.max(
                                0,
                                input.plan.nodes.length -
                                    new Set(rollbackEdges.map((e) => e.from))
                                        .size
                            ),
                        },
                        issues: [],
                    },
                }
            },
            catch: (cause) => cause,
        })
    }

    private retryMaxAttemptsFor(jobType: string): Promise<number> {
        return retryMaxAttemptsOf(this.host, this.queue, jobType)
    }

    /**
     * The project's saved deployment concurrency limit (`projects.settings.maxConcurrentDeployments`
     * capped by the plan entitlement), resolved for the worker's per-project semaphore.
     */
    getProjectConcurrencyLimit(serviceId: string): Effect.Effect<number> {
        const fallback = resolveProjectConcurrencyLimit(undefined)
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const seed =
                    await this.deploymentRepository.getRuntimeConfigurationSeed(
                        serviceId
                    )
                signal.throwIfAborted()
                if (!seed) return fallback
                const planLimit = seed.plan?.entitlements.concurrency
                const resolved = resolveProjectConcurrencyLimit(
                    seed.projectSettings,
                    process.env,
                    planLimit
                )
                return planLimit === undefined
                    ? resolved
                    : Math.min(resolved, planLimit)
            },
            catch: (cause) => cause,
        }).pipe(Effect.catchCause(() => Effect.succeed(fallback)))
    }

    /**
     * The job is a row in `deployment_queue_jobs`; the lifecycle service announces it on the typed channel
     * (`onJobQueued`) once it is stored, and the worker claims and executes it. It survives a restart.
     */
    enqueueQueueJob(input: DeploymentQueueEnqueueInput) {
        return attempt(() => this.enqueueQueueJobRun(input))
    }

    /**
     * The pre-create capacity gate: refuse BEFORE a deployment row exists, so an over-limit
     * project never leaves an orphaned deployment (and never reaches the queue's own enqueue gate).
     * A deployment with no project id (a legacy fixture) is not gated.
     */
    private async assertProjectDeploymentCapacity(
        projectId: string | null | undefined,
        serviceId: string
    ): Promise<void> {
        if (projectId === null || projectId === undefined || projectId === '') {
            return
        }
        await this.host.runUnwrapped(
            this.queue.assertProjectCapacity({ projectId, serviceId })
        )
    }

    private enqueueQueueJobRun(
        input: DeploymentQueueEnqueueInput
    ): Promise<DeploymentQueueEnqueueResult> {
        return this.host.runUnwrapped(
            this.queue.enqueueQueueJob(input).pipe(
                Effect.map((result) => ({
                    ...result,
                    job: maskQueueJobForRead(result.job),
                }))
            )
        )
    }

    claimQueueJobs(input: DeploymentQueueClaimInput) {
        return attempt(() => this.claimQueueJobsRun(input))
    }

    private async claimQueueJobsRun(
        input: DeploymentQueueClaimInput
    ): Promise<DeploymentQueueClaimResult> {
        const now = Date.now()
        const claimResult = await this.host.runUnwrapped(
            this.queue.claimQueueJobs(input)
        )
        for (const job of claimResult.claimed) {
            await this.handleClaimedQueueJob(job, now)
        }

        // DEPLOY-023: the response is an API answer; the payload it carries is masked.
        return { claimed: claimResult.claimed.map(maskQueueJobForRead) }
    }

    claimQueueJobByIdempotencyKey(
        idempotencyKey: string,
        input: DeploymentQueueClaimInput
    ) {
        return attempt(() =>
            this.claimQueueJobByIdempotencyKeyRun(idempotencyKey, input)
        )
    }

    private async claimQueueJobByIdempotencyKeyRun(
        idempotencyKey: string,
        input: DeploymentQueueClaimInput
    ): Promise<DeploymentQueueJob | null> {
        const now = Date.now()
        const claimed = await this.host.runUnwrapped(
            this.queue.claimQueueJobByIdempotencyKey(idempotencyKey, input)
        )

        if (!claimed) {
            return null
        }

        await this.handleClaimedQueueJob(claimed, now)
        return maskQueueJobForRead(claimed)
    }

    heartbeatQueueJob(jobId: string, input: DeploymentQueueHeartbeatInput) {
        return attempt(() => this.heartbeatQueueJobRun(jobId, input))
    }

    private async heartbeatQueueJobRun(
        jobId: string,
        input: DeploymentQueueHeartbeatInput
    ): Promise<DeploymentQueueHeartbeatResult> {
        const heartbeat = await this.host.runUnwrapped(
            this.queue.heartbeatQueueJob(jobId, input)
        )
        if (!heartbeat) {
            return {
                acknowledged: false,
                leaseExpiresAt: null,
                lastHeartbeatAt: null,
                observedConnectivityStatus: null,
                observedAt: new Date().toISOString(),
            }
        }
        return heartbeat
    }

    /** The deployment environment the resolver knows; a job row carries a free-string environment. */
    private toRequestedEnvironment(
        value: string | undefined
    ): RequestedEnvironment {
        return value === 'staging' ||
            value === 'preview' ||
            value === 'development'
            ? value
            : 'production'
    }

    /**
     * DEPLOY-007: map a resolved environment row to the legacy name the state
     * machine and the configuration resolver speak. `kind` decides preview (a
     * custom preview env is still a preview); `type` is the seeded legacy name of
     * a stable custom env. Without a row (a deployment whose environment was
     * deleted) the stored name is all there is.
     */
    private legacyEnvironmentOf(
        environment: ResolvedEnvironment | null,
        reference: string
    ): RequestedEnvironment {
        if (!environment) return this.toRequestedEnvironment(reference)
        return environment.kind === 'preview' ? 'preview' : environment.type
    }

    /** The link values a preview run injects into one of its deployments, read from the run plan. */
    private async resolvePreviewLinkValues(
        payload: DeploymentQueueJob['payload'],
        base: Record<string, string>
    ): Promise<Record<string, string>> {
        const context = isRecord(payload.context) ? payload.context : {}
        const runId =
            typeof context.previewRunId === 'string'
                ? context.previewRunId
                : null
        const dependsOnKeys = Array.isArray(context.previewDependsOnKeys)
            ? context.previewDependsOnKeys.filter(
                  (key): key is string => typeof key === 'string'
              )
            : []
        if (!runId || dependsOnKeys.length === 0) return base

        const run = await this.host.runUnwrapped(
            this.deploymentRuns.findRun(runId)
        )
        const plan = run !== null && isRecord(run.plan) ? run.plan : null
        const links = plan !== null && isRecord(plan.links) ? plan.links : null
        if (links === null) return base

        const selected: Record<string, Record<string, string>> = {}
        for (const key of dependsOnKeys) {
            const values = links[key]
            if (!isRecord(values)) continue
            selected[key] = Object.fromEntries(
                Object.entries(values).filter(
                    (entry): entry is [string, string] =>
                        typeof entry[1] === 'string'
                )
            )
        }
        return injectPreviewLinks({ base, links: selected, dependsOnKeys })
    }

    /**
     * DEPLOY-023/DEPLOY-063: the job row carries `env:<KEY>` references, so the values a workload gets
     * are resolved HERE — when it starts — from the service's encrypted environment store (PROJ-020) and,
     * for a preview, from the run plan. They are handed to the executor in memory and never written back
     * to a job row, a result or a log.
     */
    private async resolveJobEnvironment(
        payload: DeploymentQueueJob['payload']
    ): Promise<Record<string, string> | null> {
        const serviceId = payload.serviceId
        if (!serviceId) return null
        // A job is queued with the deployment row's environment. If the name is
        // absent (a job written before the row carried one), the run is rejected
        // rather than resolving its variables against an invented environment.
        const environmentName = payload.environment
        if (environmentName === undefined || environmentName.trim() === '') {
            throw new RuntimeInvalid({
                reason: 'Choose an environment for this deployment; an environment is never assumed.',
            })
        }
        const seed =
            await this.deploymentRepository.getRuntimeConfigurationSeed(
                serviceId
            )
        if (!seed) {
            throw new RuntimeNotFound({
                reason: `Service '${serviceId}' not found; its environment cannot be resolved for the job`,
            })
        }

        const context = isRecord(payload.context) ? payload.context : {}
        const resolved = await this.host.runUnwrapped(
            this.runtimeConfigurationAccessor.resolveForDeployment({
                serviceId,
                projectId: seed.projectId,
                environment: this.toRequestedEnvironment(environmentName),
                sourceType:
                    typeof context.sourceType === 'string'
                        ? context.sourceType
                        : 'custom',
                projectSettings: seed.projectSettings,
                serviceRecord: seed.service,
            })
        )
        // The environment's OWN variables are part of what the job runs with. They
        // live in `environment_variables`, encrypted, and were never read here: the
        // release manifest recorded `env:<KEY>` refs the executor could not complete,
        // so a value saved on the Variables screen never entered the container.
        const environmentRow =
            await this.deploymentRepository.resolveEnvironment(
                serviceId,
                environmentName
            )
        const scopedEnvironment =
            environmentRow === null
                ? {}
                : dynamicEnvironmentValues(
                      await this.deploymentRepository.getEnvironmentVariableRows(
                          environmentRow.id,
                          serviceId
                      )
                  )
        const withScoped =
            Object.keys(scopedEnvironment).length === 0
                ? resolved.effective.environment
                : {
                      ...scopedEnvironment,
                      ...resolved.effective.environment,
                  }
        const environment = await this.resolvePreviewLinkValues(
            payload,
            withScoped
        )
        // PROJ-025: the store still holds build-only values (the builder needs
        // them), so the runtime env is split out here too — the workload never
        // starts with a key meant for the build. No builder config: nothing is
        // built on this path (replay/rollback included), so a declared build
        // secret that was deleted must not fail a restore.
        const { runtimeEnvironment } = resolveBuildInputs({
            builderConfig: null,
            environment,
            scopes: seed.service.environmentVariableScopes,
            secretKeys: seed.service.secretEnvironmentVariables,
        })
        // External secrets (`secret://<provider>/<key>[#<version>]`) are resolved HERE, at the
        // moment the map is assembled for the runner: the ref is decrypted like any other stored
        // value above, and only a resolved value ever reaches the workload. A missing ref fails
        // the deployment naming the provider and the key; an empty string is never substituted.
        const resolvedEnvironment =
            await resolveSecretEnvironment(runtimeEnvironment)
        // E07: whole-value registry references (`${{secrets.NAME}}`) on FIXED
        // rows are substituted LAST, after the external pass, so a bound
        // plaintext is never reinterpreted as another reference grammar. The
        // lookup is scoped to this service's project and runs here — the one
        // place the runtime map is assembled for the runner — never on a read.
        // A missing or empty binding refuses with SECRET_REFERENCE_UNRESOLVED.
        const environmentWithSecretReferences = await this.host.runUnwrapped(
            resolveSecretReferencesInEnvironment(
                resolvedEnvironment,
                seed.projectId
            )
        )
        return Object.keys(environmentWithSecretReferences).length > 0
            ? environmentWithSecretReferences
            : null
    }

    completeQueueJob(jobId: string, input: DeploymentQueueCompleteInput) {
        return attempt(() => this.completeQueueJobRun(jobId, input))
    }

    private async completeQueueJobRun(
        jobId: string,
        input: DeploymentQueueCompleteInput
    ): Promise<DeploymentQueueTransitionResult> {
        const existing = await this.host.runUnwrapped(
            this.queue.findQueueJobById(jobId)
        )
        if (
            existing?.workerId !== input.workerId ||
            existing.lockToken !== input.lockToken
        ) {
            throw new RuntimeInvalid({
                reason: 'Invalid worker/lock token for queue completion',
            })
        }

        if (existing.payload.deploymentId) {
            const deploymentId = existing.payload.deploymentId
            const deployTimeoutMs = deployTimeoutMsFromContext(
                existing.payload.context
            )
            const isRollback = existing.type === 'rollback'
            // C02: a queued replay already carries the sealed artifact; the worker
            // skips the build for this flag and the executor must replay, not build.
            const isReplay = existing.payload.context.replay === true
            const targetDeploymentId = isRollback
                ? this.getResultString(
                      existing.payload.context,
                      'targetDeploymentId'
                  )
                : null
            if (isRollback && !targetDeploymentId) {
                throw new RuntimeInvalid({
                    reason: `Rollback job '${existing.id}' has no targetDeploymentId in its context — cannot determine what to roll back to`,
                })
            }
            // DEPLOY-006: ONE executor for trigger, retry and rollback. A deploy/retry records the
            // artifact the worker built; a rollback replays the sealed manifest and its recorded image
            // and never builds. A failed execution throws HERE, before the terminal write, so the job
            // fails and the row is failed — it can never be reported as a success that did not happen.
            await this.host.runUnwrapped(
                this.workflow
                    .deployFromManifest({
                        deploymentId,
                        mode: isRollback || isReplay ? 'replay' : 'build',
                        ...(targetDeploymentId ? { targetDeploymentId } : {}),
                        result: input.result,
                        context: existing.payload.context,
                        // DEPLOY-023: resolved now, once, from the store — not read out of the job row.
                        environment: await this.resolveJobEnvironment(
                            existing.payload
                        ),
                        observability: existing.payload.observability ?? null,
                    })
                    // DEPLOY-021: the deploy phase may not hang forever. The timeout interrupts the
                    // workflow's own scope, so the rollout it was running stops with it, and the job
                    // fails with a typed `DeploymentTimeout` the queue classifies and retries.
                    .pipe(
                        Effect.timeoutOrElse({
                            duration: Duration.millis(deployTimeoutMs),
                            orElse: () =>
                                Effect.fail(
                                    deploymentTimeout({
                                        phase: 'deploy',
                                        deploymentId,
                                        timeoutMs: deployTimeoutMs,
                                    })
                                ),
                        })
                    )
            )
            if (isRollback) {
                await this.host.runUnwrapped(
                    this.workflow.persistRollbackExecutionResult(
                        deploymentId,
                        this.getResultString(
                            existing.payload.context,
                            'rollbackId'
                        ),
                        this.getResultString(
                            existing.payload.context,
                            'fromDeploymentId'
                        ),
                        existing.payload.observability ?? null,
                        input.result
                    )
                )
            }
        }

        const completion = await this.host.runUnwrapped(
            this.queue.completeQueueJob(
                jobId,
                input.workerId,
                input.lockToken,
                input.result
            )
        )
        if (!completion) {
            throw new RuntimeInvalid({
                reason: 'Invalid worker/lock token for queue completion',
            })
        }
        // The job is durably `succeeded` at this point. Post-completion bookkeeping must never turn that
        // into an error: a throwing refresh or wave advance made the worker try to FAIL an
        // already-succeeded job. It is recorded on the deployment instead, because a stalled wave needs an
        // operator to see it — nothing sweeps runs that stopped advancing.
        try {
            // A deploy, retry, or rollback finished → its container/domain routing
            // may have changed → the ingress must publish the new Host rules.
            if (
                existing.type === 'deploy' ||
                existing.type === 'rollback' ||
                existing.type === 'retry'
            ) {
                this.ingressRefresher.refresh()
            }
            // DEPLOY-080: a cascade/preview wave advances only after this job is durably succeeded.
            if (this.runMetaOf(existing.metadata) !== null) {
                await this.advanceRun(existing)
            }
        } catch (error) {
            const deploymentId = existing.payload.deploymentId
            if (deploymentId) {
                await this.bestEffort(() =>
                    this.deploymentRepository.insertLog(deploymentId, {
                        level: 'error',
                        message: `Post-completion bookkeeping failed for job ${jobId}: ${error instanceof Error ? error.message : String(error)}`,
                        phase: 'deploying',
                        step: 'post_completion',
                        stage: 'queue',
                        correlationId: deploymentId,
                        metadata: { structured: true, jobId },
                    })
                )
            }
        }
        return {
            ...completion,
            job: maskQueueJobForRead(completion.job),
        }
    }

    private getResultString(
        result: Record<string, unknown> | undefined,
        key: string
    ): string | null {
        const value = result?.[key]
        return typeof value === 'string' && value.trim().length > 0
            ? value
            : null
    }

    private async handleClaimedQueueJob(
        job: DeploymentQueueJob,
        claimedAtMs: number
    ): Promise<void> {
        if (
            (job.type !== 'deploy' && job.type !== 'retry') ||
            !job.payload.deploymentId
        ) {
            if (job.type === 'rollback' && job.payload.deploymentId) {
                await this.host.runUnwrapped(
                    this.workflow.markRollbackExecutionStarted(
                        job.payload.deploymentId,
                        this.getResultString(job.payload.context, 'rollbackId'),
                        this.getResultString(
                            job.payload.context,
                            'fromDeploymentId'
                        ),
                        job.payload.observability ?? null
                    )
                )
            }
            return
        }

        await this.host.runUnwrapped(
            this.workflow.markBuildExecutionStarted(
                job.payload.deploymentId,
                new Date(claimedAtMs),
                job.payload.observability ?? null,
                // DEPLOY-019: stamp the owning attempt, so this attempt's failure write is CAS'd on it and a
                // retry that claims the row first cannot be overwritten by the attempt it replaced.
                job.lockToken
                    ? { jobId: job.id, lockToken: job.lockToken }
                    : null
            )
        )
    }

    failQueueJob(jobId: string, input: DeploymentQueueFailInput) {
        return attempt(() => this.failQueueJobRun(jobId, input))
    }

    private async failQueueJobRun(
        jobId: string,
        input: DeploymentQueueFailInput
    ): Promise<DeploymentQueueTransitionResult> {
        const failure = await this.host.runUnwrapped(
            this.queue.failQueueJob(jobId, input)
        )
        if (!failure) {
            throw new RuntimeInvalid({
                reason: 'Invalid worker/lock token for queue failure',
            })
        }

        const jobFailed = failure.transition.job.status === 'failed'
        const failedDeploymentId = failure.failedJob.payload.deploymentId
        // DEPLOY-019: the attempt's own claim identity. Every write below is CAS'd on it, so a failure that
        // arrives after a retry re-claimed the row can never overwrite that retry's `building`.
        const claim = {
            jobId: failure.failedJob.id,
            lockToken: input.lockToken,
        }
        if (
            jobFailed &&
            failure.failedJob.type === 'rollback' &&
            failedDeploymentId
        ) {
            // Awaited: a detached write left the row non-terminal ("deploying") after the job was already
            // failed, and its rejection was unhandled. The queue transition is durable; this is bookkeeping,
            // so a pruned row is logged away rather than turned into an RPC error.
            await this.bestEffort(() =>
                this.host.runUnwrapped(
                    this.workflow.persistRollbackExecutionFailure(
                        failedDeploymentId,
                        this.getResultString(
                            failure.failedJob.payload.context,
                            'rollbackId'
                        ),
                        this.getResultString(
                            failure.failedJob.payload.context,
                            'fromDeploymentId'
                        ),
                        input.error
                    )
                )
            )
        } else if (jobFailed && failedDeploymentId) {
            // W-Queue (Q4): deploy/retry failures now persist to the deployment
            // row (previously only rollback was persisted, leaving deploys stuck
            // at "building" after queue exhaust). A RETRYABLE failure re-queues the
            // same job, so it is not terminal: writing `failed` here made the row
            // terminal while the retry was still coming, and the terminal guard then
            // silently refused that retry's `building`/`success` writes.
            await this.bestEffort(() =>
                this.host.runUnwrapped(
                    this.workflow.persistDeploymentExecutionFailure(
                        failedDeploymentId,
                        input.error,
                        claim
                    )
                )
            )
        } else if (!jobFailed && failedDeploymentId) {
            // DEPLOY-019: the job went back to the queue for another attempt. Say so on the row (the status
            // stays live) instead of leaving it everywhere indistinguishably `building`.
            await this.bestEffort(() =>
                this.host.runUnwrapped(
                    this.workflow.persistDeploymentRetry(
                        failedDeploymentId,
                        {
                            error: input.error,
                            attempt: failure.transition.job.attempts,
                            maxAttempts: failure.transition.job.maxAttempts,
                            retryAt: failure.transition.job.availableAt,
                        },
                        claim
                    )
                )
            )
        }

        // DEPLOY-080: a terminal failure of a wave member stops the run when it is required.
        if (jobFailed) {
            await this.blockRunAfterFailure(failure.failedJob, input.error)
        }

        return {
            ...failure.transition,
            job: maskQueueJobForRead(failure.transition.job),
        }
    }

    findQueueJobById(jobId: string) {
        return attempt(() => this.findQueueJobByIdRun(jobId))
    }

    private findQueueJobByIdRun(
        jobId: string
    ): Promise<DeploymentQueueJob | null> {
        return this.host.runUnwrapped(
            this.queue
                .findQueueJobById(jobId)
                .pipe(
                    Effect.map((job) =>
                        job === null ? null : maskQueueJobForRead(job)
                    )
                )
        )
    }

    listQueueJobs(input: DeploymentQueueListInput) {
        return attempt(() => this.listQueueJobsRun(input))
    }

    private listQueueJobsRun(
        input: DeploymentQueueListInput
    ): Promise<DeploymentQueueListResult> {
        return this.host.runUnwrapped(
            this.queue.listQueueJobs(input).pipe(
                Effect.map((page) => ({
                    ...page,
                    items: page.items.map(maskQueueJobForRead),
                }))
            )
        )
    }

    listDeadLetterJobs(input: DeploymentDeadLetterListInput) {
        return attempt(() => this.listDeadLetterJobsRun(input))
    }

    private listDeadLetterJobsRun(
        input: DeploymentDeadLetterListInput
    ): Promise<DeploymentDeadLetterListResult> {
        return this.host.runUnwrapped(
            this.queue.listDeadLetterJobs(input).pipe(
                Effect.map((page) => ({
                    ...page,
                    items: page.items.map(maskDeadLetterForRead),
                }))
            )
        )
    }

    findDeadLetterJobById(deadLetterJobId: string) {
        return attempt(() => this.findDeadLetterJobByIdRun(deadLetterJobId))
    }

    private findDeadLetterJobByIdRun(
        deadLetterJobId: string
    ): Promise<DeploymentDeadLetterJob | null> {
        return this.host.runUnwrapped(
            this.queue
                .findDeadLetterJobById(deadLetterJobId)
                .pipe(
                    Effect.map((job) =>
                        job === null ? null : maskDeadLetterForRead(job)
                    )
                )
        )
    }

    replayDeadLetterJob(input: DeploymentDeadLetterReplayInput) {
        return attempt(() => this.replayDeadLetterJobRun(input))
    }

    private replayDeadLetterJobRun(
        input: DeploymentDeadLetterReplayInput
    ): Promise<DeploymentDeadLetterReplayResult> {
        return this.host.runUnwrapped(this.queue.replayDeadLetterJob(input))
    }

    private retryPolicyCatalog(): Effect.Effect<
        readonly DeploymentRetryPolicy[],
        unknown
    > {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const records = await this.host.runUnwrapped(
                    this.queue.listRetryPolicies()
                )
                signal.throwIfAborted()
                return records.length === 0
                    ? BASE_RETRY_POLICIES
                    : records.map((record) => record.policy)
            },
            catch: (cause) => cause,
        })
    }

    listRetryPolicies(input: DeploymentRetryPolicyListInput) {
        return this.retryPolicyCatalog().pipe(
            Effect.map((policies) => ({
                policies: [...policies].filter(
                    (policy) =>
                        (!input.jobType || policy.jobType === input.jobType) &&
                        (!input.nodeType ||
                            policy.nodeType === input.nodeType) &&
                        (!input.taskType ||
                            policy.taskType === input.taskType) &&
                        (!input.enabledOnly || policy.enabled)
                ),
            }))
        )
    }

    updateRetryPolicy(
        id: string,
        input: DeploymentRetryPolicyUpdateInput,
        updatedBy: string | null = null
    ) {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const record = await this.host.runUnwrapped(
                    this.queue.updateRetryPolicy(id, input, updatedBy)
                )
                signal.throwIfAborted()
                return record.policy
            },
            catch: (cause) => cause,
        })
    }

    resolveRetryPolicy(input: DeploymentRetryPolicyResolveInput) {
        return this.retryPolicyCatalog().pipe(
            Effect.map((policies) => {
                const matched = policies.find(
                    (policy) =>
                        (!policy.jobType || policy.jobType === input.jobType) &&
                        (!policy.nodeType ||
                            policy.nodeType === input.nodeType) &&
                        (!policy.taskType ||
                            policy.taskType === input.taskType) &&
                        policy.enabled
                )

                if (!matched) {
                    return {
                        matched: false,
                        policy: null,
                        retryAllowed: false,
                        remainingAttempts: 0,
                        backoffMs: null,
                        nextRetryAt: null,
                        reason: 'No matching retry policy',
                    }
                }

                if (
                    input.errorCode &&
                    matched.nonRetryableErrorCodes.includes(input.errorCode)
                ) {
                    return {
                        matched: true,
                        policy: matched,
                        retryAllowed: false,
                        remainingAttempts: 0,
                        backoffMs: null,
                        nextRetryAt: null,
                        reason: `Error code '${input.errorCode}' is non-retryable`,
                    }
                }

                const retryAllowed = input.attempt < matched.maxAttempts
                const remainingAttempts = Math.max(
                    0,
                    matched.maxAttempts - input.attempt
                )
                const rawBackoff =
                    matched.strategy === 'fixed'
                        ? matched.initialBackoffMs
                        : matched.strategy === 'linear'
                          ? matched.initialBackoffMs * input.attempt
                          : matched.initialBackoffMs *
                            Math.pow(
                                matched.multiplier,
                                Math.max(0, input.attempt - 1)
                            )
                const backoffMs = retryAllowed
                    ? Math.min(rawBackoff, matched.maxBackoffMs)
                    : null
                const now = input.at ? new Date(input.at) : new Date()
                const nextRetryAt =
                    backoffMs !== null
                        ? new Date(now.getTime() + backoffMs).toISOString()
                        : null

                return {
                    matched: true,
                    policy: matched,
                    retryAllowed,
                    remainingAttempts,
                    backoffMs,
                    nextRetryAt,
                    reason: retryAllowed ? null : 'Max attempts reached',
                }
            })
        )
    }

    cancelExecution(
        deploymentId: string,
        input: DeploymentExecutionCancelInput
    ) {
        return Effect.try({
            try: () => {
                const now = new Date().toISOString()
                const existing =
                    this.executionCheckpointsByDeployment.get(deploymentId)
                const runId = existing?.runId ?? randomUUID()

                const checkpoint: DeploymentExecutionCheckpoint = {
                    id: existing?.id ?? randomUUID(),
                    deploymentId,
                    runId,
                    planHash: existing?.planHash ?? null,
                    state: 'cancellation_requested',
                    currentNodeId: existing?.currentNodeId ?? null,
                    completedNodeIds: existing?.completedNodeIds ?? [],
                    pendingNodeIds: existing?.pendingNodeIds ?? [],
                    failedNodeIds: existing?.failedNodeIds ?? [],
                    cancellationRequestedAt: now,
                    cancelledAt: input.force ? now : null,
                    resumedFromRunId: existing?.resumedFromRunId ?? null,
                    observability: input.observability ?? null,
                    progress: existing?.progress ?? null,
                    metadata: {
                        ...(existing?.metadata ?? {}),
                        reason: input.reason,
                        requestedBy: input.requestedBy,
                        gracefulTimeoutSec: input.gracefulTimeoutSec,
                    },
                    createdAt: existing?.createdAt ?? now,
                    updatedAt: now,
                }

                this.executionCheckpointsByDeployment.set(
                    deploymentId,
                    checkpoint
                )
                this.executionCheckpointsByRun.set(runId, checkpoint)

                return {
                    accepted: true,
                    deploymentId,
                    runId,
                    state: checkpoint.state,
                    checkpoint,
                    message: 'Execution cancellation accepted',
                }
            },
            catch: (cause) => cause,
        })
    }

    resumeExecution(
        deploymentId: string,
        input: DeploymentExecutionResumeInput
    ) {
        return Effect.try({
            try: () => {
                const previous =
                    this.executionCheckpointsByDeployment.get(deploymentId)
                const now = new Date().toISOString()
                const runId = randomUUID()

                const checkpoint: DeploymentExecutionCheckpoint = {
                    id: randomUUID(),
                    deploymentId,
                    runId,
                    planHash: previous?.planHash ?? null,
                    state: 'resuming',
                    currentNodeId:
                        input.resumeFromNodeId ??
                        previous?.currentNodeId ??
                        null,
                    completedNodeIds: previous?.completedNodeIds ?? [],
                    pendingNodeIds: previous?.pendingNodeIds ?? [],
                    failedNodeIds:
                        input.strategy === 'restart_failed_branch'
                            ? []
                            : (previous?.failedNodeIds ?? []),
                    cancellationRequestedAt: null,
                    cancelledAt: null,
                    resumedFromRunId:
                        input.resumeFromRunId ?? previous?.runId ?? null,
                    observability:
                        input.observability ?? previous?.observability ?? null,
                    progress: previous?.progress ?? null,
                    metadata: {
                        ...(previous?.metadata ?? {}),
                        strategy: input.strategy,
                        reason: input.reason,
                        requestedBy: input.requestedBy,
                    },
                    createdAt: now,
                    updatedAt: now,
                }

                this.executionCheckpointsByDeployment.set(
                    deploymentId,
                    checkpoint
                )
                this.executionCheckpointsByRun.set(runId, checkpoint)

                return {
                    resumed: true,
                    deploymentId,
                    previousRunId: previous?.runId ?? null,
                    runId,
                    state: checkpoint.state,
                    checkpoint,
                    message: 'Execution resumed',
                }
            },
            catch: (cause) => cause,
        })
    }

    getExecutionCheckpoint(deploymentId: string) {
        return Effect.try({
            try: () => {
                return (
                    this.executionCheckpointsByDeployment.get(deploymentId) ??
                    null
                )
            },
            catch: (cause) => cause,
        })
    }

    getExecutionCheckpointByRun(runId: string) {
        return Effect.try({
            try: () => {
                return {
                    runId,
                    checkpoint:
                        this.executionCheckpointsByRun.get(runId) ?? null,
                }
            },
            catch: (cause) => cause,
        })
    }

    emitNodeLifecycleEvent(
        runId: string,
        input: DeploymentNodeLifecycleEventEmitInput
    ) {
        return Effect.try({
            try: () => {
                const event: DeploymentNodeLifecycleEvent = {
                    id: randomUUID(),
                    deploymentId: input.deploymentId,
                    runId,
                    nodeId: input.nodeId,
                    nodeType: input.nodeType,
                    type: input.type,
                    sequence: input.sequence,
                    attempt: input.attempt,
                    maxAttempts: input.maxAttempts,
                    state: input.state,
                    phase: input.phase,
                    progress: input.progress ?? null,
                    observability: input.observability ?? null,
                    connectivityStatus: input.connectivityStatus ?? null,
                    errorCode: input.errorCode ?? null,
                    errorMessage: input.errorMessage ?? null,
                    rollbackToNodeId: input.rollbackToNodeId ?? null,
                    durationMs: input.durationMs ?? null,
                    metadata: input.metadata ?? null,
                    emittedAt: input.emittedAt ?? new Date().toISOString(),
                }

                const events = this.nodeLifecycleByRun.get(runId) ?? []
                const next = [...events, event].sort(
                    (a, b) => a.sequence - b.sequence
                )
                this.nodeLifecycleByRun.set(runId, next)
                // The map is the replay scratch; the bus is what a live subscriber follows.
                this.deploymentEventService.emit(
                    'nodeLifecycleEvent',
                    { runId },
                    event
                )

                return { emitted: true, event }
            },
            catch: (cause) => cause,
        })
    }

    listNodeLifecycleEvents(
        runId: string,
        input: Omit<DeploymentNodeLifecycleEventListInput, 'runId'>
    ) {
        return Effect.try({
            try: () => {
                const events = (this.nodeLifecycleByRun.get(runId) ?? [])
                    .filter(
                        (event) =>
                            !input.deploymentId ||
                            event.deploymentId === input.deploymentId
                    )
                    .filter(
                        (event) =>
                            !input.nodeId || event.nodeId === input.nodeId
                    )
                    .filter((event) => !input.type || event.type === input.type)
                    .filter(
                        (event) =>
                            input.fromSequence === undefined ||
                            event.sequence >= input.fromSequence
                    )
                    .sort((a, b) => a.sequence - b.sequence)

                const sliced = events.slice(0, input.limit)
                const hasMore = events.length > sliced.length
                const lastEvent = sliced.at(-1)
                const lastSequence = lastEvent ? lastEvent.sequence : null
                return {
                    events: sliced,
                    hasMore,
                    nextFromSequence:
                        hasMore && lastSequence !== null
                            ? lastSequence + 1
                            : null,
                }
            },
            catch: (cause) => cause,
        })
    }

    streamNodeLifecycleEvents(input: {
        runId: string
        fromSequence?: number
        replay: boolean
        replayLimit: number
    }): Stream.Stream<DeploymentNodeLifecycleEvent> {
        const events = (this.nodeLifecycleByRun.get(input.runId) ?? [])
            .filter(
                (event) =>
                    input.fromSequence === undefined ||
                    event.sequence >= input.fromSequence
            )
            .sort((a, b) => a.sequence - b.sequence)

        const replayEvents = input.replay
            ? events.slice(-input.replayLimit)
            : []

        const replay$: Stream.Stream<DeploymentNodeLifecycleEvent> =
            Stream.fromIterable(replayEvents)

        // The same typed bus that carries status/phase/logs carries node steps; with the
        // journal replay off, `replay$` above is the one replay and the live tail starts at
        // the current sequence instead of repeating the map's history.
        const live$: Stream.Stream<DeploymentNodeLifecycleEvent> =
            this.deploymentEventService
                .subscribe$(
                    'nodeLifecycleEvent',
                    { runId: input.runId },
                    LIVE_EVENTS_ONLY
                )
                .pipe(
                    Stream.filter(
                        (event) =>
                            input.fromSequence === undefined ||
                            event.sequence >= input.fromSequence
                    )
                )

        return Stream.concat(replay$, live$)
    }

    listPhaseTransitions(input: { from?: string; to?: string }) {
        return Effect.try({
            try: () => {
                return {
                    transitions: BASE_PHASE_TRANSITIONS.filter(
                        (transition) =>
                            (!input.from || transition.from === input.from) &&
                            (!input.to || transition.to === input.to)
                    ),
                }
            },
            catch: (cause) => cause,
        })
    }

    validatePhaseTransition(input: DeploymentPhaseTransitionValidationInput) {
        return Effect.try({
            try: () => this.validatePhaseTransitionRun(input),
            catch: (cause) => cause,
        })
    }

    private validatePhaseTransitionRun(
        input: DeploymentPhaseTransitionValidationInput
    ): DeploymentPhaseTransitionValidationResult {
        const transition = BASE_PHASE_TRANSITIONS.find(
            (item) =>
                item.from === input.currentPhase &&
                item.to === input.targetPhase
        )

        if (!transition) {
            return {
                valid: false,
                transition: {
                    from: input.currentPhase,
                    to: input.targetPhase,
                    allowed: false,
                    guards: [],
                    reason: 'Transition not allowed',
                },
                violations: [
                    {
                        guard: 'requiresCompiledPlan',
                        message: `Transition ${input.currentPhase} -> ${input.targetPhase} is not allowed`,
                        severity: 'error',
                    },
                ],
            }
        }

        return {
            valid: true,
            transition,
            violations: [],
        }
    }

    applyPhaseTransition(
        deploymentId: string,
        input: DeploymentPhaseTransitionApplyInput
    ) {
        return attempt(async () => {
            const validation = this.validatePhaseTransitionRun(input)
            const previousPhase = input.currentPhase

            if (!validation.valid && !input.force) {
                return {
                    applied: false,
                    deploymentId,
                    previousPhase,
                    currentPhase: input.currentPhase,
                    transition: validation.transition,
                    violations: validation.violations,
                }
            }

            const phaseProgress =
                typeof input.context.phaseProgress === 'number'
                    ? input.context.phaseProgress
                    : 0
            await this.deploymentRepository.updatePhase(
                deploymentId,
                input.targetPhase,
                phaseProgress
            )

            return {
                applied: true,
                deploymentId,
                previousPhase,
                currentPhase: input.targetPhase,
                transition: {
                    ...validation.transition,
                    allowed: true,
                    reason: null,
                },
                violations: validation.valid ? [] : validation.violations,
            }
        })
    }

    streamDeploymentEvents(
        input: {
            deploymentId: string
        } & StreamReplayInput
    ): Stream.Stream<StreamEventWithMeta<DeploymentProgressEvent>> {
        // The `defer` + `mergeMap` pair: read the deployment, then BECOME the merged stream
        // of its event sources. `flatMap` over the read already does both, so there is no
        // outer `unwrap` — the effect yields the EVENTS, and the flatMap yields the stream.
        const live$: Stream.Stream<DeploymentProgressEvent> = Stream.fromEffect(
            Effect.promise(() => this.getDeploymentByIdRun(input.deploymentId))
        ).pipe(
            Stream.flatMap((deployment) =>
                this.mergeEventStreams<DeploymentProgressEvent>([
                    this.deploymentEventService
                        .subscribe$(
                            'statusChanged',
                            {
                                deploymentId: input.deploymentId,
                            },
                            LIVE_EVENTS_ONLY
                        )
                        .pipe(
                            Stream.flatMap((event) => {
                                const status = {
                                    type: 'statusChanged' as const,
                                    status: event.status,
                                    ...(event.phase
                                        ? { phase: event.phase }
                                        : {}),
                                }
                                const terminal = terminalProgressEventForStatus(
                                    event.status
                                )
                                return terminal
                                    ? Stream.make(status, terminal)
                                    : Stream.make(status)
                            })
                        ),
                    this.mapEventStream(
                        this.deploymentEventService.subscribe$(
                            'phaseUpdated',
                            {
                                deploymentId: input.deploymentId,
                            },
                            LIVE_EVENTS_ONLY
                        ),
                        (event) => ({
                            type: 'phaseUpdated' as const,
                            phase: event.phase,
                            phaseProgress: event.progress,
                        })
                    ),
                    this.mapEventStream(
                        this.deploymentEventService.subscribe$(
                            'logAppended',
                            {
                                deploymentId: input.deploymentId,
                            },
                            LIVE_EVENTS_ONLY
                        ),
                        (event) => ({
                            type: 'logAppended' as const,
                            log: event,
                        })
                    ),
                    this.mapEventStream(
                        this.deploymentEventService.subscribe$(
                            'deploymentCancelled',
                            {
                                serviceId: deployment.serviceId,
                            },
                            LIVE_EVENTS_ONLY
                        ),
                        (event) => {
                            if (event.deploymentId !== input.deploymentId) {
                                return null
                            }
                            return {
                                type: 'cancelled' as const,
                                ...(event.reason
                                    ? { reason: event.reason }
                                    : {}),
                            }
                        }
                    ),
                    this.mapEventStream(
                        this.deploymentEventService.subscribe$(
                            'rollbackStarted',
                            {
                                serviceId: deployment.serviceId,
                            },
                            LIVE_EVENTS_ONLY
                        ),
                        (event) => {
                            if (event.fromDeploymentId !== input.deploymentId) {
                                return null
                            }
                            return {
                                type: 'rollbackStarted' as const,
                                rollbackDeploymentId: event.toDeploymentId,
                            }
                        }
                    ),
                    this.mapEventStream(
                        this.deploymentEventService.subscribe$(
                            'rollbackCompleted',
                            {
                                serviceId: deployment.serviceId,
                            },
                            LIVE_EVENTS_ONLY
                        ),
                        (event) => {
                            if (event.fromDeploymentId !== input.deploymentId) {
                                return null
                            }
                            return {
                                type: 'rollbackCompleted' as const,
                                rollbackDeploymentId: event.toDeploymentId,
                            }
                        }
                    ),
                ])
            )
        )

        return this.toSequencedObservable({
            replay$: input.replay
                ? Stream.fromEffect(
                      Effect.promise(() =>
                          this.getDeploymentReplayEventsRun(
                              input.deploymentId,
                              input.replayLimit
                          )
                      )
                  ).pipe(
                      Stream.flatMap((events) => Stream.fromIterable(events))
                  )
                : Stream.empty,
            live$,
        })
    }

    streamServiceEvents(
        input: {
            serviceId: string
        } & StreamReplayInput
    ): Stream.Stream<StreamEventWithMeta<ServiceDeploymentEvent>> {
        const live$ = this.mergeEventStreams<ServiceDeploymentEvent>([
            this.mapEventStream(
                this.deploymentEventService.subscribe$(
                    'deploymentTriggered',
                    {
                        serviceId: input.serviceId,
                    },
                    LIVE_EVENTS_ONLY
                ),
                (event) => ({
                    type: 'deploymentTriggered' as const,
                    deployment: event.deployment,
                })
            ),
            this.deploymentEventService
                .subscribe$(
                    'serviceStatusChanged',
                    {
                        serviceId: input.serviceId,
                    },
                    LIVE_EVENTS_ONLY
                )
                .pipe(
                    Stream.flatMap((event) => {
                        const status = {
                            type: 'statusChanged' as const,
                            deploymentId: event.deploymentId,
                            status: event.status,
                        }
                        // DEPLOY-085 left these replay-only; the live tail now announces the
                        // same terminal event the replay carries, exactly once.
                        const terminal = terminalServiceEventForStatus(
                            event.deploymentId,
                            event.status
                        )
                        return terminal
                            ? Stream.make(status, terminal)
                            : Stream.make(status)
                    })
                ),
            this.mapEventStream(
                this.deploymentEventService.subscribe$(
                    'deploymentCancelled',
                    {
                        serviceId: input.serviceId,
                    },
                    LIVE_EVENTS_ONLY
                ),
                (event) => ({
                    type: 'deploymentCancelled' as const,
                    deploymentId: event.deploymentId,
                    ...(event.reason ? { reason: event.reason } : {}),
                })
            ),
        ])

        return this.toSequencedObservable({
            replay$: input.replay
                ? Stream.fromEffect(
                      Effect.promise(() =>
                          this.getServiceReplayEventsRun(
                              input.serviceId,
                              input.replayLimit
                          )
                      )
                  ).pipe(
                      Stream.flatMap((events) => Stream.fromIterable(events))
                  )
                : Stream.empty,
            live$,
        })
    }

    streamQueryEvents(
        input: {
            deploymentId?: string
            serviceId?: string
            projectId?: string
            aggregateId?: string
            eventType?: DeploymentStreamEventType
            since?: string
            cursor?: number
        } & StreamReplayInput
    ): Stream.Stream<StreamEventWithMeta<DeploymentQueryEvent>> {
        // `Stream.flatMap` over the read IS the old `defer` + `mergeMap`: the service ids
        // are resolved, and the result is the merged stream of their event sources.
        const live$: Stream.Stream<DeploymentQueryEvent> = Stream.fromEffect(
            Effect.promise(async () => {
                const serviceIds: string[] = []
                if (input.serviceId) {
                    serviceIds.push(input.serviceId)
                }
                if (input.projectId) {
                    const projectServiceIds =
                        await this.getProjectServiceIdsRun(input.projectId)
                    for (const id of projectServiceIds) {
                        if (!serviceIds.includes(id)) {
                            serviceIds.push(id)
                        }
                    }
                }
                return serviceIds
            })
        ).pipe(
            Stream.flatMap((serviceIds) => {
                const streams: Stream.Stream<DeploymentQueryEvent>[] = []

                if (input.deploymentId) {
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'statusChanged',
                                {
                                    deploymentId: input.deploymentId,
                                },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'statusChanged' as const,
                                deploymentId: event.deploymentId,
                                status: event.status,
                            })
                        )
                    )
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'phaseUpdated',
                                {
                                    deploymentId: input.deploymentId,
                                },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'phaseUpdated' as const,
                                deploymentId: event.deploymentId,
                                phase: event.phase,
                                phaseProgress: event.progress,
                            })
                        )
                    )
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'logAppended',
                                {
                                    deploymentId: input.deploymentId,
                                },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'logAppended' as const,
                                log: event,
                            })
                        )
                    )
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'metricsSnapshot',
                                {
                                    deploymentId: input.deploymentId,
                                },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'metricsSnapshot' as const,
                                deploymentId: event.deploymentId,
                                ...(event.cpuPercent !== undefined
                                    ? { cpuPercent: event.cpuPercent }
                                    : {}),
                                ...(event.memoryMb !== undefined
                                    ? { memoryMb: event.memoryMb }
                                    : {}),
                                ...(event.networkRxBytes !== undefined
                                    ? { networkRxBytes: event.networkRxBytes }
                                    : {}),
                                ...(event.networkTxBytes !== undefined
                                    ? { networkTxBytes: event.networkTxBytes }
                                    : {}),
                            })
                        )
                    )
                }

                for (const serviceId of serviceIds) {
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'deploymentTriggered',
                                { serviceId },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'deploymentTriggered' as const,
                                deployment: event.deployment,
                            })
                        )
                    )
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'serviceStatusChanged',
                                { serviceId },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'statusChanged' as const,
                                deploymentId: event.deploymentId,
                                serviceId: event.serviceId,
                                status: event.status,
                            })
                        )
                    )
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'deploymentCancelled',
                                { serviceId },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'deploymentCancelled' as const,
                                deploymentId: event.deploymentId,
                                ...(event.reason
                                    ? { reason: event.reason }
                                    : {}),
                            })
                        )
                    )
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'rollbackStarted',
                                { serviceId },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'rollbackStarted' as const,
                                fromDeploymentId: event.fromDeploymentId,
                                rollbackDeploymentId: event.toDeploymentId,
                            })
                        )
                    )
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'rollbackCompleted',
                                { serviceId },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'rollbackCompleted' as const,
                                fromDeploymentId: event.fromDeploymentId,
                                rollbackDeploymentId: event.toDeploymentId,
                                success: event.success,
                            })
                        )
                    )
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'healthCheckUpdated',
                                { serviceId },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'healthCheckUpdated' as const,
                                serviceId: event.serviceId,
                                ...(event.deploymentId
                                    ? { deploymentId: event.deploymentId }
                                    : {}),
                                status: event.status,
                                ...(event.message
                                    ? { message: event.message }
                                    : {}),
                            })
                        )
                    )
                    streams.push(
                        this.mapEventStream(
                            this.deploymentEventService.subscribe$(
                                'domainRouteUpdated',
                                { serviceId },
                                LIVE_EVENTS_ONLY
                            ),
                            (event) => ({
                                type: 'domainRouteUpdated' as const,
                                serviceId: event.serviceId,
                                ...(event.projectId
                                    ? { projectId: event.projectId }
                                    : {}),
                                domain: event.domain,
                                action: event.action,
                            })
                        )
                    )
                }

                return streams.length > 0
                    ? this.mergeEventStreams(streams)
                    : Stream.empty
            })
        )

        const replayFilters = {
            deploymentId: input.deploymentId,
            serviceId: input.serviceId,
            projectId: input.projectId,
            aggregateId: input.aggregateId,
            eventType: input.eventType,
            since: input.since,
        }

        const filteredLive$ = live$.pipe(
            Stream.filter((event) =>
                this.matchesStreamQueryFilters(event, replayFilters)
            )
        )

        return this.toSequencedObservable({
            replay$: input.replay
                ? Stream.fromEffect(
                      Effect.promise(() =>
                          this.getFilteredReplayEventsRun(
                              replayFilters,
                              input.replayLimit
                          )
                      )
                  ).pipe(
                      Stream.flatMap((events) => Stream.fromIterable(events))
                  )
                : Stream.empty,
            live$: filteredLive$,
            since: input.since,
            cursor: input.cursor,
        })
    }

    private async emitLifecycleQueued(
        deployment: Awaited<
            ReturnType<
                Context.Service.Shape<typeof DeploymentRepositoryPort>['create']
            >
        >,
        previousStatus: DeploymentStatus | null,
        message: string
    ) {
        await this.deploymentRepository.updatePhase(deployment.id, 'queued', 0)
        const log = await this.deploymentRepository.insertLog(deployment.id, {
            level: 'info',
            message,
            phase: 'queued',
            stage: 'queue',
        })

        const now = new Date().toISOString()

        this.deploymentEventService.emit(
            'deploymentTriggered',
            { serviceId: deployment.serviceId },
            {
                serviceId: deployment.serviceId,
                deployment,
                timestamp: now,
            }
        )

        this.deploymentEventService.emit(
            'serviceStatusChanged',
            { serviceId: deployment.serviceId },
            {
                serviceId: deployment.serviceId,
                deploymentId: deployment.id,
                status: deployment.status,
                timestamp: now,
            }
        )

        this.deploymentEventService.emit(
            'statusChanged',
            { deploymentId: deployment.id },
            {
                deploymentId: deployment.id,
                status: deployment.status,
                previousStatus,
                phase: 'queued',
                timestamp: now,
            }
        )

        this.deploymentEventService.emit(
            'phaseUpdated',
            { deploymentId: deployment.id },
            {
                deploymentId: deployment.id,
                phase: 'queued',
                progress: 0,
                timestamp: now,
            }
        )

        this.deploymentEventService.emit(
            'orchestrationPhaseTransition',
            { deploymentId: deployment.id },
            {
                deploymentId: deployment.id,
                toPhase: 'queued',
                progress: 0,
                timestamp: now,
            }
        )

        this.deploymentEventService.emit(
            'metricsSnapshot',
            { deploymentId: deployment.id },
            {
                deploymentId: deployment.id,
                cpuPercent: 0,
                memoryMb: 0,
                networkRxBytes: 0,
                networkTxBytes: 0,
                timestamp: now,
            }
        )

        if (deployment.phase === 'health_check') {
            this.deploymentEventService.emit(
                'healthCheckUpdated',
                { serviceId: deployment.serviceId },
                {
                    serviceId: deployment.serviceId,
                    deploymentId: deployment.id,
                    status: 'healthy',
                    timestamp: now,
                }
            )
        }

        if (deployment.phase === 'updating_routes') {
            this.deploymentEventService.emit(
                'domainRouteUpdated',
                { serviceId: deployment.serviceId },
                {
                    serviceId: deployment.serviceId,
                    domain: deployment.domainUrl ?? 'pending-domain',
                    action: 'synced',
                    timestamp: now,
                }
            )
        }

        this.deploymentEventService.emit(
            'logAppended',
            { deploymentId: deployment.id },
            log
        )
    }

    /**
     * One event source, projected — and DROPPED when the mapper answers null.
     *
     * `subscribe()` already hands back an async iterator over a Stream, so `from` +
     * `rxFilter` was only there to return to RxJS for the projection. `filterMap` is the
     * same "map, and drop the nulls" without leaving the stream.
     */
    private mapEventStream<TInput, TOutput extends object>(
        stream: Stream.Stream<TInput>,
        mapper: (value: TInput) => TOutput | null
    ): Stream.Stream<TOutput> {
        return stream.pipe(
            // `filterMap` in Effect 4 takes a `Result` (a `Filter`), not an `Option`:
            // `succeed` emits and `fail` drops. `Option` there is the v3 API.
            Stream.filterMap((value: TInput) => {
                const mapped = mapper(value)
                return mapped === null
                    ? Result.fail(undefined)
                    : Result.succeed(mapped)
            })
        )
    }

    private mergeEventStreams<T>(
        streams: Stream.Stream<T>[]
    ): Stream.Stream<T> {
        return Stream.mergeAll(streams, { concurrency: 'unbounded' })
    }

    /**
     * Replay then live, numbered, filtered by `since`, de-duplicated by event identity.
     *
     * ── WHY `mapAccum` AND NOT A CLOSED-OVER COUNTER ────────────────────────
     * `sequence` used to be a `let` in this function, so two subscribers to the same
     * stream shared one counter and each saw the other's numbers. `mapAccum` carries the
     * counter in the STREAM's own state, which is per-subscription by construction.
     *
     * ── WHY THE IDENTITY SET ────────────────────────────────────────────────
     * A query can select one deployment by id AND its service: the same transition then
     * arrives on `statusChanged` and `serviceStatusChanged`. The replay and the live tail
     * can also overlap by one event. The identity check collapses those into one emission
     * without changing the sequence the client sees; the set is bounded so a long stream
     * does not grow with its history.
     */
    private toSequencedObservable<TEvent extends object>(input: {
        replay$: Stream.Stream<TEvent>
        live$: Stream.Stream<TEvent>
        since?: string
        cursor?: number
    }): Stream.Stream<StreamEventWithMeta<TEvent>> {
        const sinceDate = input.since ? new Date(input.since) : null
        const hasValidSince =
            sinceDate !== null && Number.isFinite(sinceDate.getTime())

        type SequenceState = {
            sequence: number
            seen: Set<string>
            order: string[]
        }

        return Stream.concat(
            input.replay$.pipe(
                Stream.map((event) => ({ event, replayed: true }))
            ),
            input.live$.pipe(
                Stream.map((event) => ({ event, replayed: false }))
            )
        ).pipe(
            Stream.mapAccum(
                // A thunk: `mapAccum` allocates the state per SUBSCRIPTION, which is the
                // whole point of moving the counter out of a closed-over `let`.
                (): SequenceState => ({
                    sequence: input.cursor ?? 0,
                    seen: new Set<string>(),
                    order: [],
                }),
                (
                    state: SequenceState,
                    { event, replayed }: { event: TEvent; replayed: boolean }
                ): readonly [
                    SequenceState,
                    readonly StreamEventWithMeta<TEvent>[],
                ] => {
                    const existingEmittedAt =
                        typeof event === 'object' &&
                        'emittedAt' in event &&
                        (event as { emittedAt?: unknown }).emittedAt instanceof
                            Date
                            ? (event as { emittedAt: Date }).emittedAt
                            : typeof event === 'object' &&
                                'emittedAt' in event &&
                                typeof (event as { emittedAt?: unknown })
                                    .emittedAt === 'string'
                              ? new Date(
                                    (event as { emittedAt: string }).emittedAt
                                )
                              : undefined
                    const emittedAt = existingEmittedAt ?? new Date()

                    if (hasValidSince) {
                        if (
                            !Number.isFinite(emittedAt.getTime()) ||
                            emittedAt < sinceDate
                        ) {
                            return [state, []]
                        }
                    }

                    const identity = this.streamEventIdentity(event)
                    if (state.seen.has(identity)) {
                        return [state, []]
                    }
                    state.seen.add(identity)
                    state.order.push(identity)
                    if (state.order.length > STREAM_DEDUPE_LIMIT) {
                        const oldest = state.order.shift()
                        if (oldest !== undefined) state.seen.delete(oldest)
                    }

                    state.sequence += 1
                    // Built explicitly rather than spread: a spread of `TEvent` lets the
                    // compiler see its OWN optional `sequence`/`cursor` fields and widen the
                    // result, so the four meta fields would read as optional.
                    const withMeta = {
                        ...event,
                        sequence: state.sequence,
                        cursor: String(state.sequence),
                        replayed,
                        emittedAt,
                    } satisfies StreamEventWithMeta<TEvent>
                    return [state, [withMeta]]
                }
            )
        )
    }

    /**
     * The one field set that identifies an event across its channels.
     *
     * The same transition reaches a query stream as `statusChanged` (by deployment) and
     * `serviceStatusChanged` (by service); their payloads differ by the optional
     * `serviceId`, so the key names the deployment and status only.
     */
    private streamEventIdentity(event: object): string {
        const record = event as Record<string, unknown>
        const type = typeof record.type === 'string' ? record.type : 'event'
        const text = (value: unknown): string =>
            typeof value === 'string' || typeof value === 'number'
                ? String(value)
                : ''
        const nested = (value: unknown, key: string): string =>
            isRecord(value) ? text(value[key]) : ''
        const deploymentId = text(record.deploymentId)
        const serviceId = text(record.serviceId)

        switch (type) {
            case 'statusChanged':
                // Phase/progress change without a status transition; the status is the
                // identity, so one transition on two channels collapses to one event.
                return `${type}:${deploymentId}:${text(record.status)}`
            case 'phaseUpdated':
                return `${type}:${deploymentId}:${text(record.phase)}:${text(record.phaseProgress)}`
            case 'logAppended':
                return `${type}:${nested(record.log, 'id')}`
            case 'deploymentTriggered':
                return `${type}:${nested(record.deployment, 'id')}`
            case 'cancelled':
            case 'deploymentCancelled':
                return `${type}:${deploymentId}:${text(record.reason)}`
            case 'rollbackStarted':
            case 'rollbackCompleted':
                return `${type}:${text(record.fromDeploymentId)}:${text(record.rollbackDeploymentId)}:${text(record.success)}`
            case 'deploymentCompleted':
            case 'deploymentFailed':
                return `${type}:${deploymentId}`
            case 'completed':
            case 'failed':
                // One terminal announcement per per-deployment stream.
                return type
            case 'metricsSnapshot':
                return `${type}:${deploymentId}:${text(record.timestamp)}`
            case 'healthCheckUpdated':
                return `${type}:${serviceId}:${deploymentId}:${text(record.status)}`
            case 'domainRouteUpdated':
                return `${type}:${serviceId}:${text(record.domain)}:${text(record.action)}`
            case 'progressSnapshot':
                return `${type}:${deploymentId}:${nested(record.progress, 'overallPercent')}:${nested(record.progress, 'activeNodeId')}`
            case 'connectivityChanged':
                return `${type}:${serviceId}:${deploymentId}:${text(record.connectivityStatus)}:${text(record.reason)}`
            default:
                return `${type}:${JSON.stringify(record)}`
        }
    }

    private matchesStreamQueryFilters(
        event: DeploymentQueryEvent,
        filters: {
            aggregateId?: string
            eventType?: DeploymentStreamEventType
            since?: string
        }
    ): boolean {
        if (filters.eventType && event.type !== filters.eventType) {
            return false
        }

        if (filters.aggregateId) {
            const aggregateId = this.resolveAggregateIdForQueryEvent(event)
            if (!aggregateId || aggregateId !== filters.aggregateId) {
                return false
            }
        }

        if (filters.since) {
            const eventTime = this.resolveEventTimestamp(event)
            if (eventTime) {
                const sinceDate = new Date(filters.since)
                if (
                    Number.isFinite(sinceDate.getTime()) &&
                    Number.isFinite(eventTime.getTime()) &&
                    eventTime < sinceDate
                ) {
                    return false
                }
            }
        }

        return true
    }

    private resolveAggregateIdForQueryEvent(
        event: DeploymentQueryEvent
    ): string | undefined {
        switch (event.type) {
            case 'deploymentTriggered':
                return event.deployment.id
            case 'statusChanged':
            case 'phaseUpdated':
            case 'deploymentCancelled':
            case 'metricsSnapshot':
            case 'progressSnapshot':
                return event.deploymentId
            case 'logAppended':
                return event.log.deploymentId
            case 'rollbackStarted':
            case 'rollbackCompleted':
                return event.rollbackDeploymentId
            case 'healthCheckUpdated':
            case 'domainRouteUpdated':
            case 'connectivityChanged':
                return event.serviceId
            default:
                return undefined
        }
    }

    private resolveEventTimestamp(
        event: DeploymentQueryEvent
    ): Date | undefined {
        switch (event.type) {
            case 'deploymentTriggered':
                return this.toDate(event.deployment.createdAt)
            case 'logAppended':
                return this.toDate(event.log.timestamp)
            default:
                return event.emittedAt
        }
    }

    private toCoreAdapterStream(
        definition: {
            scope: 'global' | 'tenant' | 'project' | 'service' | 'deployment'
            scopeId: string | null
            filters: Record<string, unknown> | null
        },
        replay: boolean,
        replayLimit: number
    ): Stream.Stream<{
        eventName: string
        payload: unknown
        replayed?: boolean
        emittedAt?: string
    }> {
        const filters = definition.filters ?? {}

        const scopedDeploymentId =
            definition.scope === 'deployment' && definition.scopeId
                ? definition.scopeId
                : undefined
        const scopedServiceId =
            definition.scope === 'service' && definition.scopeId
                ? definition.scopeId
                : undefined
        const scopedProjectId =
            definition.scope === 'project' && definition.scopeId
                ? definition.scopeId
                : undefined

        const deploymentId =
            typeof filters.deploymentId === 'string'
                ? filters.deploymentId
                : scopedDeploymentId
        const serviceId =
            typeof filters.serviceId === 'string'
                ? filters.serviceId
                : scopedServiceId
        const projectId =
            typeof filters.projectId === 'string'
                ? filters.projectId
                : scopedProjectId

        const eventTypes = Array.isArray(filters.eventTypes)
            ? new Set(
                  filters.eventTypes.filter(
                      (v): v is string => typeof v === 'string'
                  )
              )
            : null

        const source$ = this.streamQueryEvents({
            deploymentId,
            serviceId,
            projectId,
            replay,
            replayLimit,
        })

        return source$.pipe(
            Stream.filter((event) => !eventTypes || eventTypes.has(event.type)),
            Stream.map((event) => ({
                eventName: event.type,
                payload: event,
                replayed: event.replayed,
                emittedAt: event.emittedAt.toISOString(),
            }))
        )
    }

    private toDate(value: string | Date): Date {
        return value instanceof Date ? value : new Date(value)
    }

    private buildStateMachineScopeConfig(
        resolvedRuntimeConfiguration: ResolvedRuntimeConfiguration
    ): DeploymentStateMachineScopeConfigInput {
        return {
            mesh: this.extractStateMachinePolicyPatch(
                resolvedRuntimeConfiguration.mesh.metadata
            ),
            project: this.extractStateMachinePolicyPatch(
                resolvedRuntimeConfiguration.project.metadata
            ),
            service: this.extractStateMachinePolicyPatch(
                resolvedRuntimeConfiguration.service.metadata
            ),
            runtime: {
                previewEnabled:
                    resolvedRuntimeConfiguration.effective.deployment
                        .previewEnabled,
                deploymentStrategy:
                    resolvedRuntimeConfiguration.effective.deployment.strategy,
            },
        }
    }

    private extractStateMachinePolicyPatch(
        metadata: Record<string, unknown> | null | undefined
    ): Record<string, unknown> | undefined {
        const candidate = metadata?.deploymentStateMachine
        if (!isRecord(candidate)) {
            return undefined
        }

        return candidate
    }
}

/**
 * The public surface of the implementation is the contract: every body lives in the class above, so the
 * shape cannot drift from it. Private helpers and fields are excluded by keyof.
 */
type PublicSurface<T> = { [K in keyof T]: T[K] }
export type DeploymentServiceShape = PublicSurface<DeploymentServiceImpl>

export class DeploymentService extends Context.Service<
    DeploymentService,
    DeploymentServiceShape
>()('runtime/DeploymentService') {
    static readonly live = DeploymentServiceImpl
}
