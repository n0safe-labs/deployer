/**
 * The one status vocabulary.
 *
 * Every status surface reads this file: a raw contract value maps to exactly one
 * word and one of the five status tones. There is no free-string lookup and no
 * fallthrough to "Unknown" — a value that is not in the table is a compile-time
 * error for callers, and at runtime (an older web bundle against a newer API) it
 * renders its own raw token with `idle` tone and `unmapped: true` so the drift is
 * visible instead of being disguised as a real state.
 *
 * Tone is presentation-only. The names match the five `--status-*` tokens:
 *   ok   → --status-live      succeeded, healthy, verified, connected
 *   warn → --status-pending   degraded, suspect, needs attention
 *   err  → --status-danger    failed, down, dead, quarantined
 *   busy → --status-busy      queued work in progress (the only motion)
 *   idle → --status-idle      ended, stopped, queued, cancelled, unknown
 */

import type {
    DeploymentPhase,
    DeploymentStatus,
    EnvironmentStatus,
    IncidentStatus,
    OperationsDeploymentStatus,
    PreviewDeploymentStatus,
    RollbackStatus,
    ServiceHealthState,
    ServiceLifecycle,
    VariableResolutionStatus,
    VerificationStatus,
} from '@deployer/contracts-common'
import type { DeploymentConnectivityStatus } from '@deployer/contracts-entities/entities/deployment/base.schema'
import type { DeploymentExecutionState } from '@deployer/contracts-entities/entities/deployment/execution.schema'
import type { DeploymentQueueJobStatus } from '@deployer/contracts-entities/entities/deployment/queue.schema'
import type {
    DockerContainerHealth,
    DockerContainerStatus,
} from '@deployer/contracts-entities/entities/docker/common.schema'
import type { DockerContainerProcessState } from '@deployer/contracts-entities/entities/docker/containers/processes.schema'
import type { DockerRegistryStatus } from '@deployer/contracts-entities/entities/docker/registries/base.schema'
import type {
    DockerFleetServerStatus,
    DockerOperationProgressStatus,
    DockerRuntimeActivityStatus,
} from '@deployer/contracts-entities/entities/docker/runtime.schema'
import type { DockerImageScannerStatus } from '@deployer/contracts-entities/entities/docker/security/scanning/images/scan.schema'
import type { DockerStackStatus } from '@deployer/contracts-entities/entities/docker/stacks/base.schema'
import type {
    DockerStackActivityStatus,
    DockerStackGitWebhookStatus,
} from '@deployer/contracts-entities/entities/docker/stacks/details.schema'
import type { EdgeHealth } from '@deployer/contracts-entities/entities/ingress/edge-providers.schema'
import type {
    MeshLinkState,
    MeshNodeLifecycleState,
} from '@deployer/contracts-entities/entities/mesh/topology.schema'
import type {
    SetupState as SetupStateV1,
    SetupStepStatus as SetupStepStatusV1,
} from '@deployer/contracts-entities/entities/setup/index'
import type {
    SetupState as SetupStateV2,
    SetupStepStatus as SetupStepStatusV2,
} from '@deployer/contracts-entities/entities/setup/state.schema'
import type { ClusterMembershipState } from '@deployer/contracts-entities/entities/swarm/cluster.schema'
import type { TemplateStatus } from '@deployer/contracts-entities/entities/template/vocabulary.schema'

export type StatusTone = 'ok' | 'warn' | 'err' | 'busy' | 'idle'

export interface StatusWord {
    readonly word: string
    readonly tone: StatusTone
}

/**
 * Web-derived states: facts the web computes from booleans/timestamps, so no
 * contract enum exists for them. Their unions live here and the test pins them.
 */
export type EnvironmentState = EnvironmentStatus | 'paused'
export type SetupState = SetupStateV1 | SetupStateV2
export type SetupStepState = SetupStepStatusV1 | SetupStepStatusV2
export type ImagePullState = 'idle' | 'queued' | 'pulling' | 'complete' | 'error'
export type LaneState = 'enabled' | 'paused' | 'disabled'
/** Mirrors `NodePresence` in `nodes/_utils/node-presence.ts`; that path is route-local. */
export type NodePresence = 'this-node' | 'online' | 'stale' | 'offline'
/** Mirrors `NodeScheduling` in `components/dashboard/mesh-pulse-model.ts`. */
export type NodeScheduling = 'schedulable' | 'drained' | 'paused'
/** Mirrors `IntegrationStatusKey` in the providers route library. */
export type ProviderState =
    | 'connected'
    | 'configured'
    | 'degraded'
    | 'error'
    | 'inactive'
    | 'unknown'
/** `accessRequestStatusSchema` has no exported type alias in the contract. */
export type AccessRequestState =
    | 'pending'
    | 'approved'
    | 'denied'
    | 'expired'
    | 'consumed'
/** `invitationStatusSchema` has no exported type alias in the contract. */
export type InvitationState = 'pending' | 'used' | 'expired' | 'revoked'
/** `fleetAdmissionRequestStatusSchema` has no exported type alias in the contract. */
export type AdmissionState =
    | 'pending'
    | 'approved'
    | 'rejected'
    | 'cancelled'

const deployment = {
    // The approval gate holds a deployment BEFORE it queues (DEPLOY approval):
    // it is waiting on a person, not on the engine.
    awaiting_approval: { word: 'Awaiting approval', tone: 'idle' },
    pending: { word: 'Queued', tone: 'idle' },
    queued: { word: 'Queued', tone: 'idle' },
    building: { word: 'Building', tone: 'busy' },
    deploying: { word: 'Deploying', tone: 'busy' },
    success: { word: 'Succeeded', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
    cancelled: { word: 'Cancelled', tone: 'idle' },
} satisfies Record<DeploymentStatus, StatusWord>

const deploymentPhase = {
    queued: { word: 'Queued', tone: 'idle' },
    pulling_source: { word: 'Pulling source', tone: 'busy' },
    building: { word: 'Building', tone: 'busy' },
    copying_files: { word: 'Copying files', tone: 'busy' },
    creating_symlinks: { word: 'Linking files', tone: 'busy' },
    updating_routes: { word: 'Updating routes', tone: 'busy' },
    health_check: { word: 'Health check', tone: 'busy' },
    active: { word: 'Active', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
} satisfies Record<DeploymentPhase, StatusWord>

const rollback = {
    pending: { word: 'Queued', tone: 'idle' },
    in_progress: { word: 'Rolling back', tone: 'busy' },
    completed: { word: 'Succeeded', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
    cancelled: { word: 'Cancelled', tone: 'idle' },
} satisfies Record<RollbackStatus, StatusWord>

const queueJob = {
    queued: { word: 'Queued', tone: 'idle' },
    claimed: { word: 'Claimed', tone: 'busy' },
    running: { word: 'Running', tone: 'busy' },
    succeeded: { word: 'Succeeded', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
    cancelled: { word: 'Cancelled', tone: 'idle' },
} satisfies Record<DeploymentQueueJobStatus, StatusWord>

const execution = {
    queued: { word: 'Queued', tone: 'idle' },
    running: { word: 'Running', tone: 'busy' },
    cancellation_requested: { word: 'Cancelling', tone: 'warn' },
    cancelled: { word: 'Cancelled', tone: 'idle' },
    failed: { word: 'Failed', tone: 'err' },
    completed: { word: 'Succeeded', tone: 'ok' },
    resumable: { word: 'Resumable', tone: 'warn' },
    resuming: { word: 'Resuming', tone: 'busy' },
} satisfies Record<DeploymentExecutionState, StatusWord>

const preview = {
    pending: { word: 'Queued', tone: 'idle' },
    building: { word: 'Building', tone: 'busy' },
    deploying: { word: 'Deploying', tone: 'busy' },
    active: { word: 'Active', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
    deleted: { word: 'Deleted', tone: 'idle' },
} satisfies Record<PreviewDeploymentStatus, StatusWord>

const connectivity = {
    connected: { word: 'Connected', tone: 'ok' },
    degraded: { word: 'Degraded', tone: 'warn' },
    reconnecting: { word: 'Reconnecting', tone: 'busy' },
    disconnected: { word: 'Disconnected', tone: 'err' },
} satisfies Record<DeploymentConnectivityStatus, StatusWord>

const runOutcome = {
    success: { word: 'Succeeded', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
    'rolled-back': { word: 'Rolled back', tone: 'idle' },
    'in-progress': { word: 'In progress', tone: 'busy' },
} satisfies Record<OperationsDeploymentStatus, StatusWord>

const container = {
    created: { word: 'Created', tone: 'idle' },
    running: { word: 'Running', tone: 'ok' },
    paused: { word: 'Paused', tone: 'idle' },
    restarting: { word: 'Restarting', tone: 'busy' },
    exited: { word: 'Exited', tone: 'idle' },
    dead: { word: 'Dead', tone: 'err' },
    unknown: { word: 'Unknown', tone: 'idle' },
} satisfies Record<DockerContainerStatus, StatusWord>

const containerHealth = {
    healthy: { word: 'Healthy', tone: 'ok' },
    unhealthy: { word: 'Unhealthy', tone: 'err' },
    starting: { word: 'Starting', tone: 'busy' },
    none: { word: 'No health check', tone: 'idle' },
} satisfies Record<DockerContainerHealth, StatusWord>

const containerProcess = {
    running: { word: 'Running', tone: 'ok' },
    sleeping: { word: 'Sleeping', tone: 'idle' },
    idle: { word: 'Idle', tone: 'idle' },
    stopped: { word: 'Stopped', tone: 'idle' },
    zombie: { word: 'Zombie', tone: 'err' },
} satisfies Record<DockerContainerProcessState, StatusWord>

const stack = {
    healthy: { word: 'Healthy', tone: 'ok' },
    degraded: { word: 'Degraded', tone: 'warn' },
    failed: { word: 'Failed', tone: 'err' },
    provisioning: { word: 'Provisioning', tone: 'busy' },
    paused: { word: 'Paused', tone: 'idle' },
    unknown: { word: 'Unknown', tone: 'idle' },
} satisfies Record<DockerStackStatus, StatusWord>

const stackActivity = {
    success: { word: 'Succeeded', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
    pending: { word: 'Queued', tone: 'idle' },
} satisfies Record<DockerStackActivityStatus, StatusWord>

const stackWebhook = {
    configured: { word: 'Configured', tone: 'ok' },
    missing: { word: 'Not configured', tone: 'warn' },
    error: { word: 'Failed', tone: 'err' },
} satisfies Record<DockerStackGitWebhookStatus, StatusWord>

const registry = {
    healthy: { word: 'Healthy', tone: 'ok' },
    degraded: { word: 'Degraded', tone: 'warn' },
    offline: { word: 'Offline', tone: 'err' },
    unknown: { word: 'Unknown', tone: 'idle' },
} satisfies Record<DockerRegistryStatus, StatusWord>

const fleetServer = {
    active: { word: 'Active', tone: 'ok' },
    suspect: { word: 'Suspect', tone: 'warn' },
    draining: { word: 'Draining', tone: 'warn' },
    revoked: { word: 'Revoked', tone: 'err' },
} satisfies Record<DockerFleetServerStatus, StatusWord>

const operationProgress = {
    queued: { word: 'Queued', tone: 'idle' },
    running: { word: 'Running', tone: 'busy' },
    success: { word: 'Succeeded', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
} satisfies Record<DockerOperationProgressStatus, StatusWord>

const runtimeActivity = {
    queued: { word: 'Queued', tone: 'idle' },
    running: { word: 'Running', tone: 'busy' },
    completed: { word: 'Completed', tone: 'ok' },
    error: { word: 'Failed', tone: 'err' },
    info: { word: 'Info', tone: 'idle' },
} satisfies Record<DockerRuntimeActivityStatus, StatusWord>

const imageScan = {
    completed: { word: 'Scanned', tone: 'ok' },
    failed: { word: 'Scan failed', tone: 'err' },
    unavailable: { word: 'Scanner unavailable', tone: 'warn' },
    skipped: { word: 'Not scanned', tone: 'idle' },
} satisfies Record<DockerImageScannerStatus, StatusWord>

const imagePull = {
    idle: { word: 'Idle', tone: 'idle' },
    queued: { word: 'Queued', tone: 'idle' },
    pulling: { word: 'Pulling', tone: 'busy' },
    complete: { word: 'Pulled', tone: 'ok' },
    error: { word: 'Failed', tone: 'err' },
} satisfies Record<ImagePullState, StatusWord>

const edge = {
    healthy: { word: 'Healthy', tone: 'ok' },
    degraded: { word: 'Degraded', tone: 'warn' },
    down: { word: 'Down', tone: 'err' },
    unknown: { word: 'Unknown', tone: 'idle' },
} satisfies Record<EdgeHealth, StatusWord>

const clusterMembership = {
    active: { word: 'Active', tone: 'ok' },
    leaving: { word: 'Leaving', tone: 'warn' },
    down: { word: 'Down', tone: 'err' },
    'quorum-lost': { word: 'Quorum lost', tone: 'err' },
} satisfies Record<ClusterMembershipState, StatusWord>

const meshNode = {
    discovering: { word: 'Discovering', tone: 'busy' },
    connecting: { word: 'Connecting', tone: 'busy' },
    healthy: { word: 'Healthy', tone: 'ok' },
    degraded: { word: 'Degraded', tone: 'warn' },
    suspect: { word: 'Suspect', tone: 'warn' },
    isolated: { word: 'Isolated', tone: 'err' },
    leaving: { word: 'Leaving', tone: 'warn' },
} satisfies Record<MeshNodeLifecycleState, StatusWord>

const meshLink = {
    up: { word: 'Up', tone: 'ok' },
    degraded: { word: 'Degraded', tone: 'warn' },
    down: { word: 'Down', tone: 'err' },
} satisfies Record<MeshLinkState, StatusWord>

const serviceLifecycle = {
    running: { word: 'Running', tone: 'ok' },
    degraded: { word: 'Degraded', tone: 'warn' },
    starting: { word: 'Starting', tone: 'busy' },
    stopped: { word: 'Stopped', tone: 'idle' },
    maintenance: { word: 'Maintenance', tone: 'idle' },
} satisfies Record<ServiceLifecycle, StatusWord>

const serviceHealth = {
    passing: { word: 'Passing', tone: 'ok' },
    warning: { word: 'Warning', tone: 'warn' },
    failing: { word: 'Failing', tone: 'err' },
    unknown: { word: 'Unknown', tone: 'idle' },
} satisfies Record<ServiceHealthState, StatusWord>

const environment = {
    healthy: { word: 'Healthy', tone: 'ok' },
    updating: { word: 'Updating', tone: 'busy' },
    error: { word: 'Error', tone: 'err' },
    pending: { word: 'Pending', tone: 'warn' },
    inactive: { word: 'Inactive', tone: 'idle' },
    paused: { word: 'Paused', tone: 'idle' },
} satisfies Record<EnvironmentState, StatusWord>

const incident = {
    open: { word: 'Open', tone: 'err' },
    mitigated: { word: 'Mitigated', tone: 'warn' },
    resolved: { word: 'Resolved', tone: 'ok' },
} satisfies Record<IncidentStatus, StatusWord>

const approval = {
    pending: { word: 'Pending', tone: 'warn' },
    approved: { word: 'Approved', tone: 'ok' },
    denied: { word: 'Denied', tone: 'err' },
    expired: { word: 'Expired', tone: 'idle' },
    consumed: { word: 'Used', tone: 'idle' },
} satisfies Record<AccessRequestState, StatusWord>

const invitation = {
    pending: { word: 'Pending', tone: 'warn' },
    used: { word: 'Used', tone: 'idle' },
    expired: { word: 'Expired', tone: 'idle' },
    revoked: { word: 'Revoked', tone: 'err' },
} satisfies Record<InvitationState, StatusWord>

const admission = {
    pending: { word: 'Pending', tone: 'warn' },
    approved: { word: 'Approved', tone: 'ok' },
    rejected: { word: 'Rejected', tone: 'err' },
    cancelled: { word: 'Cancelled', tone: 'idle' },
} satisfies Record<AdmissionState, StatusWord>

const setupState = {
    not_started: { word: 'Not started', tone: 'idle' },
    awaiting_strategy: { word: 'Awaiting strategy', tone: 'warn' },
    awaiting_credentials: { word: 'Awaiting credentials', tone: 'warn' },
    awaiting_remote_auth: { word: 'Awaiting remote auth', tone: 'warn' },
    provisioning: { word: 'Provisioning', tone: 'busy' },
    completed: { word: 'Completed', tone: 'ok' },
    awaiting_db_config: { word: 'Awaiting database config', tone: 'warn' },
    awaiting_initial_admin: { word: 'Awaiting first admin', tone: 'warn' },
    initial_admin_created: { word: 'First admin created', tone: 'ok' },
} satisfies Record<SetupState, StatusWord>

const setupStep = {
    pending: { word: 'Pending', tone: 'idle' },
    in_progress: { word: 'In progress', tone: 'busy' },
    completed: { word: 'Completed', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
    blocked: { word: 'Blocked', tone: 'err' },
    skipped: { word: 'Skipped', tone: 'idle' },
} satisfies Record<SetupStepState, StatusWord>

const template = {
    draft: { word: 'Draft', tone: 'idle' },
    active: { word: 'Active', tone: 'ok' },
    deprecated: { word: 'Deprecated', tone: 'warn' },
    archived: { word: 'Archived', tone: 'idle' },
} satisfies Record<TemplateStatus, StatusWord>

const verification = {
    pending: { word: 'Pending', tone: 'warn' },
    verified: { word: 'Verified', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
} satisfies Record<VerificationStatus, StatusWord>

const variableResolution = {
    pending: { word: 'Pending', tone: 'warn' },
    resolved: { word: 'Resolved', tone: 'ok' },
    failed: { word: 'Failed', tone: 'err' },
} satisfies Record<VariableResolutionStatus, StatusWord>

const nodePresence = {
    'this-node': { word: 'This node', tone: 'ok' },
    online: { word: 'Online', tone: 'ok' },
    stale: { word: 'Stale', tone: 'warn' },
    offline: { word: 'Offline', tone: 'err' },
} satisfies Record<NodePresence, StatusWord>

const nodeScheduling = {
    schedulable: { word: 'Schedulable', tone: 'ok' },
    paused: { word: 'Paused', tone: 'idle' },
    drained: { word: 'Drained', tone: 'idle' },
} satisfies Record<NodeScheduling, StatusWord>

const lane = {
    enabled: { word: 'On', tone: 'ok' },
    paused: { word: 'Paused', tone: 'warn' },
    disabled: { word: 'Off', tone: 'idle' },
} satisfies Record<LaneState, StatusWord>

const provider = {
    connected: { word: 'Connected', tone: 'ok' },
    configured: { word: 'Configured', tone: 'ok' },
    degraded: { word: 'Degraded', tone: 'warn' },
    error: { word: 'Needs attention', tone: 'err' },
    inactive: { word: 'Disabled', tone: 'idle' },
    unknown: { word: 'Unknown', tone: 'idle' },
} satisfies Record<ProviderState, StatusWord>

export const STATUS_VOCABULARY = {
    deployment,
    deploymentPhase,
    rollback,
    queueJob,
    execution,
    preview,
    connectivity,
    runOutcome,
    container,
    containerHealth,
    containerProcess,
    stack,
    stackActivity,
    stackWebhook,
    registry,
    fleetServer,
    operationProgress,
    runtimeActivity,
    imageScan,
    imagePull,
    edge,
    clusterMembership,
    meshNode,
    meshLink,
    serviceLifecycle,
    serviceHealth,
    environment,
    incident,
    approval,
    invitation,
    admission,
    setupState,
    setupStep,
    template,
    verification,
    variableResolution,
    nodePresence,
    nodeScheduling,
    lane,
    provider,
} as const

export type StatusModel = keyof typeof STATUS_VOCABULARY
export type StatusValue<M extends StatusModel> =
    keyof (typeof STATUS_VOCABULARY)[M] & string

export interface ResolvedStatus extends StatusWord {
    /** True only when the raw value is absent from the table (newer API). */
    readonly unmapped: boolean
}

/**
 * `model:value` → word. Flattened so a lookup is one property read and needs no
 * generic key cast at runtime.
 */
const FLAT: Readonly<Record<string, StatusWord>> = Object.fromEntries(
    Object.entries(STATUS_VOCABULARY).flatMap(([model, table]) =>
        Object.entries(table).map(([value, entry]): [string, StatusWord] => [
            `${model}:${value}`,
            entry,
        ])
    )
)

/**
 * Runtime lookup. Typed callers use `resolveStatus`; this signature stays
 * `string` because wire data can outrun the bundle, and that case must render
 * the raw token rather than inventing a state.
 */
export function lookupStatus<M extends StatusModel>(
    model: M,
    value: string
): ResolvedStatus {
    const entry = FLAT[`${model}:${value}`]
    if (!entry) {
        return { word: value, tone: 'idle', unmapped: true }
    }
    return { word: entry.word, tone: entry.tone, unmapped: false }
}

/** Typed lookup: an unmapped value is a compile error at every call site. */
export function resolveStatus<M extends StatusModel>(
    model: M,
    value: StatusValue<M>
): ResolvedStatus {
    return lookupStatus(model, value)
}

/** Includes duplicates across same-named setup enums; the test pins it. */
export const MAPPED_VALUE_COUNT = Object.keys(FLAT).length
