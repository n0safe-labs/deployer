import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    dockerImageScannerStatusSchema,
    dockerImageSecurityScanStageSchema,
    dockerVulnerabilityScannerSchema,
    dockerVulnerabilitySeveritySchema,
    nodeAgentScopeSchema,
} from '@deployer/contracts-entities'
import {
    clusterNodeEvacuationStatusSchema,
    clusterNodeEvacuationSweepSchema,
    clusterTriggerNodeEvacuationInputSchema,
    fleetNodeCapacityResultSchema,
    fleetNodeHardwareSchema,
    fleetNodeLifecycleActionSchema,
    fleetNodeLifecycleApplyResultSchema,
    fleetNodeLifecyclePreviewSchema,
    nodeScopeUnsupportedError,
    planRegionFailoverInputSchema,
    regionFailoverDecisionSchema,
    regionFailoverPlanResultSchema,
} from '@deployer/fleet-contracts'
import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

export {
    clusterNodeEvacuationStatusSchema,
    clusterNodeEvacuationSweepSchema,
    clusterTriggerNodeEvacuationInputSchema,
} from '@deployer/fleet-contracts'
export type {
    ClusterNodeEvacuationStatus,
    ClusterNodeEvacuationSweep,
    ClusterTriggerNodeEvacuationInput,
} from '@deployer/fleet-contracts'
export {
    fleetNodeLifecycleActionSchema,
    fleetNodeLifecycleAffectedServiceSchema,
    fleetNodeLifecycleApplyResultSchema,
    fleetNodeLifecyclePreviewSchema,
    fleetNodeLifecycleReplacementCapacitySchema,
    fleetNodeLifecycleStateSchema,
} from '@deployer/fleet-contracts'
export type {
    FleetNodeLifecycleAction,
    FleetNodeLifecycleAffectedService,
    FleetNodeLifecycleApplyResult,
    FleetNodeLifecyclePreview,
    FleetNodeLifecycleReplacementCapacity,
    FleetNodeLifecycleState,
} from '@deployer/fleet-contracts'

/**
 * Fleet — screen-shaped procedures for the dashboard's Fleet section: the nodes, their
 * admissions and join tokens, mesh membership, and this node's Docker engine.
 *
 * ── WHY `notChecked` ON EVERY READ ──────────────────────────────────────────
 * A fleet that could not be read and an empty fleet are different facts. Every block that
 * comes from a source that can fail is named in `notChecked` and left empty, never `0`.
 *
 * ── WHY THE DOCKER READS ARE "THIS NODE" ────────────────────────────────────
 * The runtime answers for the engine of the node that served the call. The screens say so
 * instead of implying a fleet-wide inventory.
 *
 * ── WHY EACH NODE CARRIES ITS OWN `actions` ─────────────────────────────────
 * Whether "Drain" is allowed (the last manager, tasks still running) is decided here once, so
 * every client agrees and a control is disabled WITH a reason instead of shown and refused.
 * The fleet service still enforces it.
 */

// ─── Shared vocabulary ──────────────────────────────────────────────────────

export const fleetPresenceSchema = z.enum([
    'this-node',
    'online',
    'stale',
    'offline',
])
export type FleetPresence = z.output<typeof fleetPresenceSchema>

export const fleetSchedulingSchema = z.enum([
    'schedulable',
    'paused',
    'drained',
])
export type FleetScheduling = z.output<typeof fleetSchedulingSchema>

export const fleetNodeActionSchema = z.enum([
    'drain',
    'pause',
    'activate',
    'promote',
    'demote',
    'remove',
])
export type FleetNodeAction = z.output<typeof fleetNodeActionSchema>

export const fleetNodeActionStateSchema = z.object({
    action: fleetNodeActionSchema,
    allowed: z.boolean(),
    /** Why the action is not available; null when it is. */
    reason: z.string().nullable(),
})

export const fleetNodeSchema = z.object({
    /** Route id: the registry id, or the engine id for a node that is not registered. */
    id: z.string(),
    /** The engine's id for the node; null when the engine inventory has no row for it. */
    swarmNodeId: z.string().nullable(),
    /** The name an operator would say: display name, hostname, or a short id. */
    name: z.string(),
    hostname: z.string().nullable(),
    serverUrl: z.string().nullable(),
    presence: fleetPresenceSchema,
    /** Null when the engine inventory could not be read: unknown, not schedulable. */
    scheduling: fleetSchedulingSchema.nullable(),
    role: z.enum(['manager', 'worker', 'none']).nullable(),
    isMaster: z.boolean(),
    isIngress: z.boolean(),
    platformRole: z.enum(['both', 'control', 'worker']).nullable(),
    labels: z.record(z.string(), z.string()),
    /** The registry marked the node removed: a record, not an incident. */
    revoked: z.boolean(),
    engineState: z.enum(['active', 'down']).nullable(),
    lastSeenAt: z.string().nullable(),
    agentVersion: z.string().nullable(),
    /** CPU in use as a share of the node's CPU (0 to 1); null when no sample exists. */
    cpuUsage: z.number().nullable(),
    memoryUsage: z.number().nullable(),
    runningContainers: z.number().nullable(),
    ceilingCpuMillicores: z.number().nullable(),
    ceilingMemoryMb: z.number().nullable(),
    committedCpuMillicores: z.number().nullable(),
    committedMemoryMb: z.number().nullable(),
    committedServices: z.number().nullable(),
    /** Empty when the engine inventory was not read. */
    actions: z.array(fleetNodeActionStateSchema),
})
export type FleetNode = z.output<typeof fleetNodeSchema>

export const fleetClusterSummarySchema = z.object({
    managers: z.number(),
    reachableManagers: z.number(),
    majority: z.number(),
    /** Managers that may still fail before the cluster stops accepting changes. */
    tolerated: z.number(),
    state: z.enum(['writable', 'at-risk', 'read-only']),
    sentence: z.string(),
    masterNodeId: z.string().nullable(),
})
export type FleetClusterSummary = z.output<typeof fleetClusterSummarySchema>

// ─── Overview ───────────────────────────────────────────────────────────────

export const fleetOverviewSourceSchema = z.enum([
    'nodes',
    'engine',
    'mesh',
    'admissions',
])

export const fleetOverviewSchema = z.object({
    nodes: z.array(fleetNodeSchema),
    cluster: fleetClusterSummarySchema.nullable(),
    /** Capacity requests waiting for a decision; null when not checked. */
    pendingAdmissions: z.number().nullable(),
    notChecked: z.array(fleetOverviewSourceSchema),
    generatedAt: z.string(),
})
export type FleetOverview = z.output<typeof fleetOverviewSchema>

// ─── Node detail ────────────────────────────────────────────────────────────

export const fleetTaskSchema = z.object({
    id: z.string(),
    serviceName: z.string(),
    image: z.string(),
    slot: z.number().nullable(),
    state: z.string(),
    desiredState: z.string(),
    error: z.string().nullable(),
    updatedAt: z.string().nullable(),
})
export type FleetTask = z.output<typeof fleetTaskSchema>

export const fleetAllocationSchema = z.object({
    mode: z.enum(['dedicated_full', 'dedicated_slice', 'shared_slice']),
    cpuMillicores: z.number(),
    memoryMb: z.number(),
    maxServices: z.number().nullable(),
    isEnabled: z.boolean(),
    updatedAt: z.string(),
})
export type FleetAllocation = z.output<typeof fleetAllocationSchema>

export const fleetMetricPointSchema = z.object({
    at: z.string(),
    cpuUsage: z.number().nullable(),
    memoryUsage: z.number().nullable(),
})

export const fleetNodeDetailSourceSchema = z.enum([
    'nodes',
    'engine',
    'mesh',
    'tasks',
    'allocation',
    'metrics',
    'hardware',
    'capacity',
])

export const fleetNodeDetailSchema = z.object({
    /** Null when the fleet was read and has no such node. */
    node: fleetNodeSchema.nullable(),
    cluster: fleetClusterSummarySchema.nullable(),
    tasks: z.array(fleetTaskSchema),
    /** Tasks the engine would have to move off this node. */
    movingTasks: z.number().nullable(),
    /** Null with `allocation` not in `notChecked` means no budget is set. */
    allocation: fleetAllocationSchema.nullable(),
    metrics: z.array(fleetMetricPointSchema),
    /** Hardware facts for the node; null when the read failed and is named in notChecked. */
    hardware: fleetNodeHardwareSchema.nullable(),
    /** Static forecast from stored ceilings/reservations; a typed refusal is carried in the body. */
    capacity: fleetNodeCapacityResultSchema.nullable(),
    metricsWindowMinutes: z.number(),
    notChecked: z.array(fleetNodeDetailSourceSchema),
    generatedAt: z.string(),
})
export type FleetNodeDetail = z.output<typeof fleetNodeDetailSchema>

// ─── Admissions (capacity requests) ─────────────────────────────────────────

export const fleetAdmissionStatusSchema = z.enum([
    'pending',
    'approved',
    'rejected',
    'cancelled',
])

export const fleetAdmissionRequestSchema = z.object({
    id: z.string(),
    status: fleetAdmissionStatusSchema,
    cpuMillicores: z.number(),
    memoryMb: z.number(),
    services: z.number(),
    requestedNodeId: z.string().nullable(),
    requestedNodeName: z.string().nullable(),
    decisionNodeId: z.string().nullable(),
    requesterNote: z.string().nullable(),
    reviewerNote: z.string().nullable(),
    reviewedAt: z.string().nullable(),
    createdAt: z.string(),
})
export type FleetAdmissionRequest = z.output<typeof fleetAdmissionRequestSchema>

export const fleetAdmissionsSchema = z.object({
    items: z.array(fleetAdmissionRequestSchema),
    /** The nodes a request can be approved onto. */
    nodeOptions: z.array(z.object({ id: z.string(), name: z.string() })),
    notChecked: z.array(z.enum(['admissions', 'nodes'])),
    generatedAt: z.string(),
})
export type FleetAdmissions = z.output<typeof fleetAdmissionsSchema>

// ─── Membership: mesh members, join tokens, guests ──────────────────────────

/**
 * What the member list was scoped to. The entity schema is the wire shape the fleet serves; this
 * names it for the screen, so the node selector reads `scope.mode`/`scope.nodeIds` and the rows'
 * `isSelf` instead of inferring "this node" from the order of the list.
 */
export const fleetMembershipScopeSchema = nodeAgentScopeSchema
export type FleetMembershipScope = z.output<typeof fleetMembershipScopeSchema>

export const fleetMemberSchema = z.object({
    nodeId: z.string(),
    name: z.string(),
    address: z.string().nullable(),
    local: z.boolean(),
    /** True for the node that answered; the selector highlights it without reordering the list. */
    isSelf: z.boolean(),
    version: z.string().nullable(),
    replicas: z.number(),
})

export const fleetJoinTokenSchema = z.object({
    id: z.string(),
    status: z.enum(['active', 'expired', 'revoked']),
    expiresAt: z.string(),
})
export type FleetJoinToken = z.output<typeof fleetJoinTokenSchema>

export const fleetGuestSchema = z.object({
    nodeId: z.string(),
    kind: z.enum(['node', 'operator']),
    scope: z.array(z.string()),
    issuedAt: z.string(),
    /** Null when the admission does not expire. */
    expiresAt: z.string().nullable(),
    issuer: z.string(),
})
export type FleetGuest = z.output<typeof fleetGuestSchema>

export const fleetGuestEventSchema = z.object({
    at: z.string(),
    action: z.enum(['issue', 'redeem', 'expire', 'revoke']),
    subject: z.string(),
    actor: z.string(),
})

export const fleetMembershipSourceSchema = z.enum([
    'members',
    'overlay',
    'guests',
    'joinTokens',
])

export const fleetMembershipSchema = z.object({
    members: z.array(fleetMemberSchema),
    /** Why the mesh agent could not report the members, when it could not. */
    membersError: z.string().nullable(),
    /** What the member list was scoped to: all nodes, the selected ones, or this node alone. */
    scope: fleetMembershipScopeSchema,
    overlay: z
        .object({
            salt: z.number(),
            address: z.string(),
            attempts: z.number(),
            admitted: z.boolean(),
        })
        .nullable(),
    guests: z.array(fleetGuestSchema),
    guestEvents: z.array(fleetGuestEventSchema),
    joinTokens: z.array(fleetJoinTokenSchema),
    notChecked: z.array(fleetMembershipSourceSchema),
    generatedAt: z.string(),
})
export type FleetMembership = z.output<typeof fleetMembershipSchema>

// ─── Docker engine of this node ─────────────────────────────────────────────

export const fleetContainerStatusSchema = z.enum([
    'created',
    'running',
    'paused',
    'restarting',
    'exited',
    'dead',
    'unknown',
])

export const fleetContainerActionSchema = z.enum([
    'start',
    'stop',
    'restart',
    'pause',
    'unpause',
    'kill',
    'remove',
])
export type FleetContainerAction = z.output<typeof fleetContainerActionSchema>

export const fleetContainerSchema = z.object({
    id: z.string(),
    name: z.string(),
    /** The node the row is attributed to; null when the merged inventory cannot prove one. */
    nodeId: z.string().nullable(),
    /** Resolved node name, or null when the node attribution is unknown. */
    nodeName: z.string().nullable(),
    status: fleetContainerStatusSchema,
    health: z.enum(['healthy', 'unhealthy', 'starting', 'none']),
    image: z.string().nullable(),
    /** The platform deployment this container belongs to; null for a container nobody deployed. */
    managed: z.boolean(),
    managedProjectId: z.string().nullable(),
    managedServiceId: z.string().nullable(),
    environment: z.string().nullable(),
    cpuPercent: z.number().nullable(),
    memoryPercent: z.number().nullable(),
    restartCount: z.number(),
    ports: z.array(z.string()),
    startedAt: z.string().nullable(),
    createdAt: z.string(),
    /** The actions that make sense in this state. */
    actions: z.array(fleetContainerActionSchema),
})
export type FleetContainer = z.output<typeof fleetContainerSchema>

export const fleetContainersSchema = z.object({
    items: z.array(fleetContainerSchema),
    total: z.number().nullable(),
    notChecked: z.array(z.enum(['containers'])),
    generatedAt: z.string(),
})
export type FleetContainers = z.output<typeof fleetContainersSchema>

export const fleetContainerLogsSchema = z.object({
    lines: z.array(
        z.object({
            id: z.string(),
            at: z.string(),
            stream: z.enum(['stdout', 'stderr']),
            level: z.enum(['info', 'warn', 'error']),
            text: z.string(),
        })
    ),
    notChecked: z.array(z.enum(['logs'])),
    generatedAt: z.string(),
})
export type FleetContainerLogs = z.output<typeof fleetContainerLogsSchema>

export const fleetImageSchema = z.object({
    id: z.string(),
    name: z.string(),
    tag: z.string().nullable(),
    digest: z.string().nullable(),
    sizeBytes: z.number().nullable(),
    createdAt: z.string(),
    lastSeenAt: z.string(),
})

export const fleetImagesSchema = z.object({
    items: z.array(fleetImageSchema),
    total: z.number().nullable(),
    notChecked: z.array(z.enum(['images'])),
    generatedAt: z.string(),
})
export type FleetImages = z.output<typeof fleetImagesSchema>

// ─── Image security scan (this node's engine) ───────────────────────────────

/**
 * One image's security scan, shaped for the scan panel.
 *
 * ── WHY THE STREAM OWNS THE LIVE RESULT ─────────────────────────────────────
 * The runtime answers a subscription with the cached `complete` event while its cache
 * window is open, so the final event is replayable and there is no second live-summary
 * procedure to keep in sync. An empty stream means no scan result within that window:
 * the screen says so instead of drawing zero findings as if the image were clean.
 *
 * The stored history is a separate read below: it never starts a scan and an empty
 * page is "no stored scan", not "clean image".
 */

export const fleetImageScanStageSchema = dockerImageSecurityScanStageSchema
export type FleetImageScanStage = z.output<typeof fleetImageScanStageSchema>

export const fleetImageScanTypeSchema = z.enum([
    'status',
    'log',
    'result',
    'complete',
    'error',
])
export type FleetImageScanType = z.output<typeof fleetImageScanTypeSchema>

export const fleetImageScanFindingSchema = z.object({
    /** The advisory id the scanner reported (a CVE, or another advisory id such as GHSA). */
    id: z.string().min(1),
    severity: dockerVulnerabilitySeveritySchema,
    packageName: z.string().min(1),
    installed: z.string().min(1),
    fixedIn: z.string().nullable(),
    /** The scanner's description of the issue. */
    title: z.string().min(1),
})
export type FleetImageScanFinding = z.output<typeof fleetImageScanFindingSchema>

export const fleetImageScanScannerResultSchema = z.object({
    scanner: dockerVulnerabilityScannerSchema,
    status: dockerImageScannerStatusSchema,
    findings: z.number().int().min(0),
    durationMs: z.number().int().min(0).nullable(),
    executedAt: z.string(),
    error: z.string().nullable(),
})
export type FleetImageScanScannerResult = z.output<
    typeof fleetImageScanScannerResultSchema
>

export const fleetImageScanLayerEfficiencySchema = z.object({
    wastedBytes: z.number().int().min(0).nullable(),
    wastedPercent: z.number().min(0).max(100).nullable(),
    score: z.number().min(0).max(100).nullable(),
    notes: z.array(z.string()),
})
export type FleetImageScanLayerEfficiency = z.output<
    typeof fleetImageScanLayerEfficiencySchema
>

export const fleetImageScanSummarySchema = z.object({
    /** True when the runtime replayed its stored scan instead of running a new one. */
    cached: z.boolean(),
    scannedAt: z.string(),
    totalFindings: z.number().int().min(0),
    scanners: z.array(fleetImageScanScannerResultSchema),
    layerEfficiency: fleetImageScanLayerEfficiencySchema.nullable(),
})
export type FleetImageScanSummary = z.output<typeof fleetImageScanSummarySchema>

export const fleetImageScanSourceSchema = z.enum(['scan'])

export const fleetImageScanEventSchema = z.object({
    imageId: z.string().min(1),
    type: fleetImageScanTypeSchema,
    stage: fleetImageScanStageSchema,
    progress: z.number().int().min(0).max(100).nullable(),
    message: z.string().min(1),
    scanner: dockerVulnerabilityScannerSchema.nullable(),
    logLine: z.string().nullable(),
    at: z.string(),
    scannerResult: fleetImageScanScannerResultSchema.nullable(),
    /** Present on `complete`; null on every other event. */
    summary: fleetImageScanSummarySchema.nullable(),
    /** The merged findings; empty on every event except `complete`. */
    findings: z.array(fleetImageScanFindingSchema),
    /**
     * The scan result could not be read. This is not the same as a scan that found
     * nothing, and both lists are empty on a normal event.
     */
    notChecked: z.array(fleetImageScanSourceSchema),
    /** This caller may not run or read a scan on this node. */
    denied: z.array(fleetImageScanSourceSchema),
})
export type FleetImageScanEvent = z.output<typeof fleetImageScanEventSchema>

export const fleetVolumeSchema = z.object({
    id: z.string(),
    name: z.string(),
    driver: z.string(),
    mountpoint: z.string().nullable(),
    sizeBytes: z.number().nullable(),
    usedBy: z.number(),
    createdAt: z.string(),
    /**
     * The node this screen's remove action targets (the console node); null when it
     * cannot be resolved. The list is a merged read, so this describes where a remove
     * would act, not which node reported the row.
     */
    nodeId: z.string().nullable(),
    /** Resolved name of the target node, or null when the node inventory was unavailable. */
    nodeName: z.string().nullable(),
    /** False when removal must not be offered (unknown target, or still in use). */
    removable: z.boolean(),
    /** Operator-facing reason removal is blocked; null when `removable` is true. */
    removeBlockedReason: z.string().nullable(),
})

export const fleetVolumesSchema = z.object({
    items: z.array(fleetVolumeSchema),
    total: z.number().nullable(),
    notChecked: z.array(z.enum(['volumes'])),
    generatedAt: z.string(),
})
export type FleetVolumes = z.output<typeof fleetVolumesSchema>

export const fleetActivityStatusSchema = z.enum([
    'queued',
    'running',
    'completed',
    'error',
    'info',
])

export const fleetActivityItemSchema = z.object({
    id: z.string(),
    source: z.string(),
    action: z.string(),
    status: fleetActivityStatusSchema,
    severity: z.enum(['info', 'warning', 'error']),
    category: z.enum(['image-scanning', 'runtime-event']),
    subject: z.string().nullable(),
    message: z.string().nullable(),
    progress: z.number().nullable(),
    occurredAt: z.string(),
})
export type FleetActivityItem = z.output<typeof fleetActivityItemSchema>

export const fleetActivitySchema = z.object({
    items: z.array(fleetActivityItemSchema),
    total: z.number().nullable(),
    notChecked: z.array(z.enum(['activity'])),
    generatedAt: z.string(),
})
export type FleetActivity = z.output<typeof fleetActivitySchema>

// ─── Swarm workload: services, tasks, networks, events ───────────────────────
//
// The four Fleet screens that used to run on samples. Each is composed here from what the
// fleet service (swarm services/tasks) and the runtime service (this node's engine networks,
// activity and container logs) already answer. A field no contract can produce is absent
// rather than invented: the screens say "not served" for it.

/** The engine's update lifecycle, flattened to the five states the screens render. */
export const fleetSwarmUpdateStateSchema = z.enum([
    'updating',
    'rolling_back',
    'completed',
    'paused',
    'none',
])
export type FleetSwarmUpdateState = z.output<typeof fleetSwarmUpdateStateSchema>

export const fleetSwarmTaskSchema = z.object({
    id: z.string(),
    /** The replica slot; null on a global service's task. */
    slot: z.number().nullable(),
    /** The engine node id; null until the scheduler assigns the task. */
    nodeId: z.string().nullable(),
    /** The node's name, or its short id when the inventory had no row for it. */
    nodeName: z.string().nullable(),
    image: z.string(),
    state: z.string(),
    desiredState: z.string(),
    error: z.string().nullable(),
    updatedAt: z.string().nullable(),
})
export type FleetSwarmTask = z.output<typeof fleetSwarmTaskSchema>

export const fleetSwarmServiceSchema = z.object({
    id: z.string(),
    name: z.string(),
    image: z.string(),
    mode: z.enum(['global', 'replicated']),
    desiredTasks: z.number(),
    runningTasks: z.number(),
    /** Tasks the engine reports failed or rejected; null when the tasks could not be read. */
    failedTasks: z.number().nullable(),
    networks: z.array(z.string()),
    /** Distinct nodes running a task of this service. */
    nodes: z.array(z.string()),
    updateState: fleetSwarmUpdateStateSchema,
    updateMessage: z.string().nullable(),
    updateStartedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type FleetSwarmService = z.output<typeof fleetSwarmServiceSchema>

export const fleetSwarmServicesSchema = z.object({
    items: z.array(fleetSwarmServiceSchema),
    notChecked: z.array(z.enum(['services', 'tasks', 'nodes'])),
    generatedAt: z.string(),
})
export type FleetSwarmServices = z.output<typeof fleetSwarmServicesSchema>

export const fleetSwarmLogLineSchema = z.object({
    id: z.string(),
    at: z.string(),
    stream: z.enum(['stdout', 'stderr']),
    level: z.enum(['info', 'warn', 'error']),
    text: z.string(),
})
export type FleetSwarmLogLine = z.output<typeof fleetSwarmLogLineSchema>

export const fleetSwarmServiceDetailSchema = z.object({
    /** Null when the services were read and none has this name. */
    service: fleetSwarmServiceSchema.nullable(),
    /** Every task of the service the engine still keeps, current and past. */
    tasks: z.array(fleetSwarmTaskSchema),
    /** The last lines of each running task's container; empty with `logs` in `notChecked`. */
    logs: z.array(fleetSwarmLogLineSchema),
    notChecked: z.array(z.enum(['services', 'tasks', 'logs', 'nodes'])),
    generatedAt: z.string(),
})
export type FleetSwarmServiceDetail = z.output<
    typeof fleetSwarmServiceDetailSchema
>

export const fleetNetworkAttachmentSchema = z.object({
    id: z.string(),
    name: z.string(),
    /** Null when the attachment is not a container this node's engine describes. */
    containerId: z.string().nullable(),
})
export type FleetNetworkAttachment = z.output<
    typeof fleetNetworkAttachmentSchema
>

export const fleetNetworkSchema = z.object({
    id: z.string(),
    name: z.string(),
    /** The node the row is attributed to; null when the merged inventory cannot prove one. */
    nodeId: z.string().nullable(),
    nodeName: z.string().nullable(),
    driver: z.string(),
    scope: z.string(),
    attachable: z.boolean(),
    internal: z.boolean(),
    subnet: z.string().nullable(),
    gateway: z.string().nullable(),
    /** The engine's own `bridge`, `host`, `none` and `ingress`. */
    builtin: z.boolean(),
    createdAt: z.string(),
    attachmentCount: z.number(),
    attachments: z.array(fleetNetworkAttachmentSchema),
})
export type FleetNetwork = z.output<typeof fleetNetworkSchema>

export const fleetNetworksSchema = z.object({
    items: z.array(fleetNetworkSchema),
    total: z.number().nullable(),
    notChecked: z.array(z.enum(['networks', 'containers'])),
    generatedAt: z.string(),
})
export type FleetNetworks = z.output<typeof fleetNetworksSchema>

export const fleetEngineEventSourceSchema = z.enum([
    'container',
    'image',
    'network',
    'volume',
    'daemon',
    'service',
    'node',
    'task',
    'secret',
    'config',
    'builder',
    'unknown',
])
export type FleetEngineEventSource = z.output<
    typeof fleetEngineEventSourceSchema
>

/**
 * One persisted engine activity row as the Events screen shows it. This is fleet-wide
 * history stored by the runtime from node-tagged streams; rows recorded before node tagging
 * have `nodeId` null ("not recorded" — never fabricated) and `nodeStatus` null. When a node
 * id is present but the node record cannot be resolved, `nodeName` is null and `nodeStatus`
 * is `unknown` instead of inventing a name.
 */
export const fleetEngineEventSchema = z.object({
    id: z.string(),
    at: z.string(),
    source: fleetEngineEventSourceSchema,
    action: z.string(),
    actorId: z.string().nullable(),
    actorName: z.string().nullable(),
    status: z.string(),
    severity: z.enum(['info', 'warning', 'error']),
    message: z.string().nullable(),
    attributes: z.record(z.string(), z.string()),
    nodeId: z.string().nullable(),
    nodeName: z.string().nullable(),
    nodeStatus: z.enum(['active', 'down', 'unknown']).nullable(),
})
export type FleetEngineEvent = z.output<typeof fleetEngineEventSchema>

export const fleetEngineEventsSchema = z.object({
    items: z.array(fleetEngineEventSchema),
    total: z.number().nullable(),
    notChecked: z.array(z.enum(['events'])),
    generatedAt: z.string(),
})
export type FleetEngineEvents = z.output<typeof fleetEngineEventsSchema>

export const fleetScaleSwarmServiceInputSchema = z.object({
    serviceId: z.string().min(1),
    /** 0 stops the service without removing it. */
    replicas: z.number().int().min(0).max(1000),
})

export const fleetScaleSwarmServiceResultSchema = z.object({
    serviceId: z.string(),
    replicas: z.number(),
})
export type FleetScaleSwarmServiceResult = z.output<
    typeof fleetScaleSwarmServiceResultSchema
>

export const fleetRemoveSwarmServiceResultSchema = z.object({
    serviceId: z.string(),
    removed: z.boolean(),
})
export type FleetRemoveSwarmServiceResult = z.output<
    typeof fleetRemoveSwarmServiceResultSchema
>

export const fleetRollbackSwarmServiceResultSchema = z.object({
    serviceId: z.string(),
    rolledBack: z.boolean(),
})
export type FleetRollbackSwarmServiceResult = z.output<
    typeof fleetRollbackSwarmServiceResultSchema
>

// ─── Mutation inputs and answers ────────────────────────────────────────────

export const fleetChangeNodeInputSchema = z.object({
    /** The engine id of the node (`swarmNodeId`). */
    nodeId: z.string().min(1),
    action: fleetNodeActionSchema,
})
export const fleetChangeNodeResultSchema = z.object({
    nodeId: z.string(),
    action: fleetNodeActionSchema,
    /** Steps of a removal that did not finish, so a partial removal is not reported as done. */
    failedSteps: z.array(z.string()),
})
export type FleetChangeNodeResult = z.output<typeof fleetChangeNodeResultSchema>

/**
 * Node lifecycle (drain/pause/activate) with consequence preview. The preview
 * is computed by the fleet service from the registry, allocations and engine
 * placement; the apply call carries the preview's single-use confirm token.
 * `nodeId` is the node's route id (registry id, or engine id when unregistered)
 * — the same id the node page holds.
 */
export const fleetPreviewNodeLifecycleInputSchema = z.object({
    nodeId: z.string().min(1),
    action: fleetNodeLifecycleActionSchema,
})

export const fleetApplyNodeLifecycleInputSchema = z.object({
    nodeId: z.string().min(1),
    action: fleetNodeLifecycleActionSchema,
    /** The token the preview returned; never invented client-side. */
    confirmToken: z.string().min(1),
})

export const fleetUpdateNodeInputSchema = z.object({
    nodeId: z.string().min(1),
    platformRole: z.enum(['both', 'control', 'worker']).optional(),
    ingress: z.boolean().optional(),
    /** A key set to a value is written, `null` removes it, a missing key is untouched. */
    labels: z
        .record(z.string().min(1).max(253), z.string().max(4096).nullable())
        .optional(),
})

export const fleetSetCapacityInputSchema = z.object({
    serverNodeId: z.string().min(1),
    maxCpuMillicores: z.number().int().min(1).nullable(),
    maxMemoryMb: z.number().int().min(1).nullable(),
})

export const fleetSaveAllocationInputSchema = z.object({
    serverNodeId: z.string().min(1),
    mode: z.enum(['dedicated_full', 'dedicated_slice', 'shared_slice']),
    cpuMillicores: z.number().int().min(0),
    memoryMb: z.number().int().min(0),
    maxServices: z.number().int().min(0).nullable(),
    isEnabled: z.boolean(),
})

export const fleetResolveAdmissionInputSchema = z.object({
    requestId: z.string().min(1),
    decision: z.enum(['approved', 'rejected']),
    reviewerNote: z.string().max(1024).nullable().optional(),
    /** The node the request is approved onto; omitted to keep the requested one. */
    nodeId: z.string().nullable().optional(),
})

export const fleetIssueJoinTokenInputSchema = z.object({
    /** Minutes the token is valid, 1 to 60. */
    ttlMinutes: z.number().int().min(1).max(60).optional(),
    nodeId: z.string().min(1).max(128).optional(),
})
export const fleetIssuedTokenSchema = z.object({
    /** Shown once. */
    token: z.string(),
    expiresAt: z.string(),
})
export type FleetIssuedToken = z.output<typeof fleetIssuedTokenSchema>

export const fleetIssueGuestInputSchema = z.object({
    /**
     * Minutes the guest admission lasts, 1 to 60. The node-agent `roster/token`
     * caps every admission at 60 minutes.
     */
    ttlMinutes: z.number().int().min(1).max(60).optional(),
    nodeId: z.string().min(1).max(128).optional(),
    /**
     * What the guest may reach (`mesh`, `console`, `lane:private`, …). Omitted means
     * the issuer's default; the fleet validates every entry.
     */
    scope: z.array(z.string().max(128)).max(32).optional(),
})

export const fleetContainerActionInputSchema = z.object({
    containerId: z.string().min(1),
    action: fleetContainerActionSchema,
})

export const fleetPruneImagesResultSchema = z.object({
    /** The node whose engine pruned; the caller named it and the BFF checked it. */
    nodeId: z.string(),
    reclaimedBytes: z.number(),
    deleted: z.number(),
})
export type FleetPruneImagesResult = z.output<
    typeof fleetPruneImagesResultSchema
>

export const fleetPullImageResultSchema = z.object({
    /** The node whose engine pulled; the caller named it and the BFF checked it. */
    nodeId: z.string(),
    reference: z.string(),
    /** The pulled image id, when the engine could describe it afterwards. */
    id: z.string().nullable(),
    /**
     * A manual node pull is NOT a release: no policy is sealed for it and no
     * scanner runs on the node. The answer says so instead of implying the image
     * was gated. Deploying the image through a release scans it.
     */
    securityScan: z
        .object({
            status: z.literal('skipped'),
            reason: z.string(),
        })
        .optional(),
})
export type FleetPullImageResult = z.output<typeof fleetPullImageResultSchema>

const fleetOkSchema = z.object({ ok: z.boolean() })
const emptyBody = z.object({}).optional()

// ─── Query inputs ───────────────────────────────────────────────────────────

const pageQuery = {
    q: z.string().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().min(0).optional(),
}

const nonNegativeCountSchema = z.number().int().nonnegative()

// ─── Persisted task history, service operations and scan lifecycle (F04) ─────

export const fleetTaskHistoryEventKindSchema = z.enum([
    'observed',
    'state-change',
])
export type FleetTaskHistoryEventKind = z.output<
    typeof fleetTaskHistoryEventKindSchema
>

export const fleetTaskHistoryItemSchema = z.object({
    id: z.string(),
    taskId: z.string(),
    serviceId: z.string().nullable(),
    serviceName: z.string().nullable(),
    nodeId: z.string().nullable(),
    nodeName: z.string().nullable(),
    nodeStatus: z.enum(['active', 'down', 'unknown']).nullable(),
    slot: z.number().int().nullable(),
    state: z.string(),
    desiredState: z.string().nullable(),
    previousState: z.string().nullable(),
    eventKind: fleetTaskHistoryEventKindSchema,
    /** Where the observation came from: polling fallback or the live Docker event stream. */
    source: z.enum(['poll', 'docker-event']).nullable(),
    error: z.string().nullable(),
    image: z.string().nullable(),
    containerId: z.string().nullable(),
    occurredAt: z.string(),
    observedAt: z.string(),
})
export type FleetTaskHistoryItem = z.output<typeof fleetTaskHistoryItemSchema>

export const fleetTasksQuerySchema = z.object({
    ...pageQuery,
    nodeId: z.string().min(1).optional(),
    serviceId: z.string().min(1).optional(),
    taskId: z.string().min(1).optional(),
    state: z.string().min(1).optional(),
    eventKind: fleetTaskHistoryEventKindSchema.optional(),
    since: z.iso.datetime().optional(),
})
export type FleetTasksQuery = z.output<typeof fleetTasksQuerySchema>

export const fleetTasksSchema = z.object({
    items: z.array(fleetTaskHistoryItemSchema),
    total: nonNegativeCountSchema,
    limit: z.number().int().min(1),
    offset: z.number().int().min(0),
    generatedAt: z.string(),
})
export type FleetTasks = z.output<typeof fleetTasksSchema>

export const fleetServiceOperationSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    serviceName: z.string().nullable(),
    nodeId: z.string().nullable(),
    nodeName: z.string().nullable(),
    nodeStatus: z.enum(['active', 'down', 'unknown']).nullable(),
    action: z.string(),
    source: z.string(),
    actorId: z.string().nullable(),
    actorName: z.string().nullable(),
    reason: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()).nullable(),
    occurredAt: z.string(),
})
export type FleetServiceOperation = z.output<typeof fleetServiceOperationSchema>

export const fleetServiceProvenanceQuerySchema = z.object({
    ...pageQuery,
    serviceId: z.string().min(1).optional(),
    action: z.string().min(1).optional(),
    nodeId: z.string().min(1).optional(),
})
export type FleetServiceProvenanceQuery = z.output<
    typeof fleetServiceProvenanceQuerySchema
>

export const fleetServiceProvenanceSchema = z.object({
    items: z.array(fleetServiceOperationSchema),
    total: nonNegativeCountSchema,
    limit: z.number().int().min(1),
    offset: z.number().int().min(0),
    generatedAt: z.string(),
})
export type FleetServiceProvenance = z.output<
    typeof fleetServiceProvenanceSchema
>

export const fleetForceUpdateSwarmServiceInputSchema = z.object({
    serviceId: z.string().min(1),
})
export type FleetForceUpdateSwarmServiceInput = z.output<
    typeof fleetForceUpdateSwarmServiceInputSchema
>

export const fleetForceUpdateSwarmServiceResultSchema = z.object({
    serviceId: z.string(),
    forceUpdate: z.number().int().nonnegative(),
})
export type FleetForceUpdateSwarmServiceResult = z.output<
    typeof fleetForceUpdateSwarmServiceResultSchema
>

export const fleetEventRetentionSchema = z.object({
    retentionDays: z.number().int().min(1).max(365),
    updatedAt: z.string().nullable(),
    updatedBy: z.string().nullable(),
    defaults: z.object({
        retentionDays: z.number().int().min(1).max(365),
    }),
})
export type FleetEventRetention = z.output<typeof fleetEventRetentionSchema>

export const fleetUpdateEventRetentionInputSchema = z.object({
    retentionDays: z.number().int().min(1).max(365),
})
export type FleetUpdateEventRetentionInput = z.output<
    typeof fleetUpdateEventRetentionInputSchema
>

export const fleetImageScanPolicySchema = z.object({
    rescanEnabled: z.boolean(),
    rescanMaxAgeHours: z.number().int().min(1).max(8760),
    historyRetentionDays: z.number().int().min(1).max(3650),
    historyMaxEntriesPerImage: z.number().int().min(1).max(1000),
    updatedAt: z.string().nullable(),
    updatedBy: z.string().nullable(),
})
export type FleetImageScanPolicy = z.output<typeof fleetImageScanPolicySchema>

export const fleetUpdateImageScanPolicyInputSchema = z.object({
    rescanEnabled: z.boolean(),
    rescanMaxAgeHours: z.number().int().min(1).max(8760),
    historyRetentionDays: z.number().int().min(1).max(3650),
    historyMaxEntriesPerImage: z.number().int().min(1).max(1000),
})
export type FleetUpdateImageScanPolicyInput = z.output<
    typeof fleetUpdateImageScanPolicyInputSchema
>

export const fleetImageScanRollupSchema = z.object({
    generatedAt: z.string(),
    policy: fleetImageScanPolicySchema,
    totals: z.object({
        images: nonNegativeCountSchema,
        scanned: nonNegativeCountSchema,
        stale: nonNegativeCountSchema,
        unscanned: nonNegativeCountSchema,
        unavailable: nonNegativeCountSchema,
    }),
    findings: z.object({
        critical: nonNegativeCountSchema,
        high: nonNegativeCountSchema,
        medium: nonNegativeCountSchema,
        low: nonNegativeCountSchema,
        unknown: nonNegativeCountSchema,
        total: nonNegativeCountSchema,
    }),
    affectedImages: z.object({
        critical: nonNegativeCountSchema,
        high: nonNegativeCountSchema,
        medium: nonNegativeCountSchema,
        low: nonNegativeCountSchema,
        total: nonNegativeCountSchema,
    }),
    lastScanAt: z.string().nullable(),
})
export type FleetImageScanRollup = z.output<typeof fleetImageScanRollupSchema>

// ─── Typed refusal: persisted scan data unavailable ─────────────────────────

export const IMAGE_SCAN_UNAVAILABLE_CODE = 'IMAGE_SCAN_UNAVAILABLE'
export const IMAGE_SCAN_UNAVAILABLE_STATUS = 503

export const imageScanUnavailablePayloadSchema = z.object({
    dependency: z.enum(['scan-tables', 'runtime', 'docker', 'scanner-image']),
    reason: z.string(),
})
export type ImageScanUnavailablePayload = z.infer<
    typeof imageScanUnavailablePayloadSchema
>

/**
 * The contract declaration of the 503 refusal — the code/status/data triple a throw must
 * match to surface as a typed error on the client. Missing scan tables or an unreadable
 * scanner dependency is refused, never drawn as an empty clean rollup.
 */
export function imageScanUnavailableError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(IMAGE_SCAN_UNAVAILABLE_CODE)
        .message('The persisted image scan data is unavailable')
        .status(IMAGE_SCAN_UNAVAILABLE_STATUS)
        .data(imageScanUnavailablePayloadSchema)
}

// ─── Procedures: reads ──────────────────────────────────────────────────────

export const fleetOverviewContract = standard
    .zod(fleetOverviewSchema, 'fleetOverview')
    .list()
    .path('/fleet/overview')
    .input(z.object({}).optional())
    .output(fleetOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetNodeContract = standard
    .zod(fleetNodeDetailSchema, 'fleetNodeDetail')
    .list()
    .path('/fleet/node')
    .input((b) => b.query(z.object({ nodeId: z.string().min(1) })))
    .output(fleetNodeDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetAdmissionsContract = standard
    .zod(fleetAdmissionsSchema, 'fleetAdmissions')
    .list()
    .path('/fleet/admissions')
    .input((b) =>
        b.query(z.object({ status: fleetAdmissionStatusSchema.optional() }))
    )
    .output(fleetAdmissionsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const fleetMembershipQuerySchema = z.object({
    nodeIds: z.array(z.string().min(1)).optional(),
})

export const fleetMembershipContract = standard
    .zod(fleetMembershipSchema, 'fleetMembership')
    .list()
    .path('/fleet/membership')
    /**
     * The whole input stays optional, so a screen with no selection calls `membership()` with nothing. The
     * `inputStructure: 'detailed'` meta below is what still puts `nodeIds` in the query string instead of a body.
     */
    .input(
        z.object({ query: fleetMembershipQuerySchema.optional() }).optional()
    )
    .output(fleetMembershipSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .meta(openapi({ inputStructure: 'detailed' }))
    .build()

export const fleetContainersContract = standard
    .zod(fleetContainersSchema, 'fleetContainers')
    .list()
    .path('/fleet/containers')
    .input((b) =>
        b.query(
            z.object({
                ...pageQuery,
                status: fleetContainerStatusSchema.optional(),
                sort: z
                    .enum(['name', 'status', 'createdAt', 'updatedAt'])
                    .optional(),
                direction: z.enum(['asc', 'desc']).optional(),
                /** Narrow to rows attributed to one node id. */
                nodeId: z.string().min(1).optional(),
            })
        )
    )
    .output(fleetContainersSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetContainerLogsContract = standard
    .zod(fleetContainerLogsSchema, 'fleetContainerLogs')
    .list()
    .path('/fleet/containers/logs')
    .input((b) =>
        b.query(
            z.object({
                containerId: z.string().min(1),
                tail: z.number().int().min(1).max(5000).optional(),
            })
        )
    )
    .output(fleetContainerLogsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetImagesContract = standard
    .zod(fleetImagesSchema, 'fleetImages')
    .list()
    .path('/fleet/images')
    .input((b) => b.query(z.object(pageQuery)))
    .output(fleetImagesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * One image's security scan, streamed. `forceScan` starts a new scan; without it the
 * runtime replays a cached result or joins the scan already running for this image.
 */
export const fleetImageScanContract = standard
    .zod(fleetImageScanEventSchema, 'fleetImageScanEvent')
    .list()
    .path('/fleet/images/scan')
    .input((b) =>
        b.query(
            z.object({
                imageId: z.string().min(1),
                forceScan: z.coerce.boolean().optional(),
                maxCacheAgeMs: z.coerce
                    .number()
                    .int()
                    .min(0)
                    .max(7 * 24 * 60 * 60 * 1_000)
                    .optional(),
                refreshIntervalMs: z.coerce
                    .number()
                    .int()
                    .min(250)
                    .max(10_000)
                    .optional(),
            })
        )
    )
    .output((b) => b.observable(fleetImageScanEventSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetImageScanHistoryEntrySchema = z.object({
    id: z.string().min(1),
    imageId: z.string().min(1),
    /** The content hash that de-duplicates the runtime's stored history rows. */
    scanHash: z.string().min(1),
    status: z.enum(['completed', 'error']),
    /** When the runtime stored the scan. */
    scannedAt: z.string().min(1),
    /** The summary stored with the row; null when the row carries none we can read. */
    summary: fleetImageScanSummarySchema.nullable(),
    /** The findings stored with the row; empty when it stored none. */
    findings: z.array(fleetImageScanFindingSchema),
})
export type FleetImageScanHistoryEntry = z.output<
    typeof fleetImageScanHistoryEntrySchema
>

export const fleetImageScanHistorySchema = z.object({
    items: z.array(fleetImageScanHistoryEntrySchema),
    /** The cursor for the next page, or null when this page is the last. */
    nextCursor: z.string().nullable(),
    /** `scan`: the runtime's stored history could not be read. Empty is unknown, not none. */
    notChecked: z.array(fleetImageScanSourceSchema),
    generatedAt: z.string(),
})
export type FleetImageScanHistory = z.output<typeof fleetImageScanHistorySchema>

export const fleetImageScanHistoryContract = standard
    .zod(fleetImageScanHistorySchema, 'fleetImageScanHistory')
    .list()
    .path('/fleet/images/scan-history')
    .input((b) =>
        b.query(
            z.object({
                imageId: z.string().min(1),
                limit: z.coerce.number().int().min(1).max(100).optional(),
                cursor: z.string().min(1).optional(),
            })
        )
    )
    .output(fleetImageScanHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetActivityStreamContract = standard
    .zod(fleetActivityItemSchema, 'fleetActivityStream')
    .list()
    .path('/fleet/activity/stream')
    .input((b) =>
        b.query(
            z.object({
                status: fleetActivityStatusSchema.optional(),
                source: z.string().optional(),
            })
        )
    )
    .output((b) => b.observable(fleetActivityItemSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetVolumesContract = standard
    .zod(fleetVolumesSchema, 'fleetVolumes')
    .list()
    .path('/fleet/volumes')
    .input((b) =>
        b.query(
            z.object({
                ...pageQuery,
                /** Narrow to rows attributed to one node id. */
                nodeId: z.string().min(1).optional(),
            })
        )
    )
    .output(fleetVolumesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetActivityContract = standard
    .zod(fleetActivitySchema, 'fleetActivity')
    .list()
    .path('/fleet/activity')
    .input((b) =>
        b.query(
            z.object({
                limit: z.number().int().min(1).max(200).optional(),
                offset: z.number().int().min(0).optional(),
                status: fleetActivityStatusSchema.optional(),
                source: z.string().optional(),
            })
        )
    )
    .output(fleetActivitySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetSwarmServicesContract = standard
    .zod(fleetSwarmServicesSchema, 'fleetSwarmServices')
    .list()
    .path('/fleet/swarm/services')
    .input(z.object({}).optional())
    .output(fleetSwarmServicesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetSwarmServiceContract = standard
    .zod(fleetSwarmServiceDetailSchema, 'fleetSwarmServiceDetail')
    .list()
    .path('/fleet/swarm/service')
    .input((b) => b.query(z.object({ serviceName: z.string().min(1) })))
    .output(fleetSwarmServiceDetailSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetSwarmNetworksContract = standard
    .zod(fleetNetworksSchema, 'fleetNetworks')
    .list()
    .path('/fleet/swarm/networks')
    .input((b) =>
        b.query(
            z.object({
                limit: pageQuery.limit,
                offset: pageQuery.offset,
                /** Narrow to rows attributed to one node id. */
                nodeId: z.string().min(1).optional(),
            })
        )
    )
    .output(fleetNetworksSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetSwarmEventsContract = standard
    .zod(fleetEngineEventsSchema, 'fleetEngineEvents')
    .list()
    .path('/fleet/swarm/events')
    .input((b) =>
        b.query(
            z.object({
                // `q` is matched against the event's action or message.
                ...pageQuery,
                /** One or more engine sources; omitted for all. */
                sources: z
                    .array(fleetEngineEventSourceSchema)
                    .max(12)
                    .optional(),
                /** The node id recorded with the event; omitted for all nodes. */
                nodeId: z.string().min(1).optional(),
            })
        )
    )
    .output(fleetEngineEventsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetTasksContract = standard
    .zod(fleetTasksSchema, 'fleetTasks')
    .list()
    .path('/fleet/tasks')
    .input((b) => b.query(fleetTasksQuerySchema))
    .output(fleetTasksSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetServiceProvenanceContract = standard
    .zod(fleetServiceProvenanceSchema, 'fleetServiceProvenance')
    .list()
    .path('/fleet/service-provenance')
    .input((b) => b.query(fleetServiceProvenanceQuerySchema))
    .output(fleetServiceProvenanceSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetEventRetentionContract = standard
    .zod(fleetEventRetentionSchema, 'fleetEventRetention')
    .list()
    .path('/fleet/events/retention')
    .input(z.object({}).optional())
    .output(fleetEventRetentionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetImageScanPolicyContract = standard
    .zod(fleetImageScanPolicySchema, 'fleetImageScanPolicy')
    .list()
    .path('/fleet/images/scan-policy')
    .input(z.object({}).optional())
    .output(fleetImageScanPolicySchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        imageScanUnavailableError(e),
    ])
    .build()

export const fleetImageScanRollupContract = standard
    .zod(fleetImageScanRollupSchema, 'fleetImageScanRollup')
    .list()
    .path('/fleet/images/scan-rollup')
    .input(z.object({}).optional())
    .output(fleetImageScanRollupSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        imageScanUnavailableError(e),
    ])
    .build()

// ─── Procedures: mutations ──────────────────────────────────────────────────

export const fleetChangeNodeContract = standard
    .zod(fleetChangeNodeResultSchema, 'fleetChangeNode')
    .create()
    .path('/fleet/nodes/change')
    .input((b) => b.body(fleetChangeNodeInputSchema))
    .output(fleetChangeNodeResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffFleetPreviewNodeLifecycleContract = standard
    .zod(fleetNodeLifecyclePreviewSchema, 'fleetPreviewNodeLifecycle')
    .create()
    .path('/fleet/nodes/lifecycle/preview')
    .input((b) => b.body(fleetPreviewNodeLifecycleInputSchema))
    .output(fleetNodeLifecyclePreviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffFleetApplyNodeLifecycleContract = standard
    .zod(fleetNodeLifecycleApplyResultSchema, 'fleetApplyNodeLifecycle')
    .create()
    .path('/fleet/nodes/lifecycle/apply')
    .input((b) => b.body(fleetApplyNodeLifecycleInputSchema))
    .output(fleetNodeLifecycleApplyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetUpdateNodeContract = standard
    .zod(fleetOkSchema, 'fleetUpdateNode')
    .create()
    .path('/fleet/nodes/update')
    .input((b) => b.body(fleetUpdateNodeInputSchema))
    .output(fleetOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetSetCapacityContract = standard
    .zod(fleetOkSchema, 'fleetSetCapacity')
    .create()
    .path('/fleet/nodes/capacity')
    .input((b) => b.body(fleetSetCapacityInputSchema))
    .output(fleetOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetSaveAllocationContract = standard
    .zod(fleetOkSchema, 'fleetSaveAllocation')
    .create()
    .path('/fleet/nodes/allocation')
    .input((b) => b.body(fleetSaveAllocationInputSchema))
    .output(fleetOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffFleetDeleteAllocationContract = standard
    .zod(fleetOkSchema, 'fleetDeleteAllocation')
    .create()
    .path('/fleet/nodes/allocation/delete')
    .input((b) => b.body(z.object({ serverNodeId: z.string().min(1) })))
    .output(fleetOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetResolveAdmissionContract = standard
    .zod(fleetOkSchema, 'fleetResolveAdmission')
    .create()
    .path('/fleet/admissions/resolve')
    .input((b) => b.body(fleetResolveAdmissionInputSchema))
    .output(fleetOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetIssueJoinTokenContract = standard
    .zod(fleetIssuedTokenSchema, 'fleetIssueJoinToken')
    .create()
    .path('/fleet/join-tokens/issue')
    .input((b) => b.body(fleetIssueJoinTokenInputSchema))
    .output(fleetIssuedTokenSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetRevokeJoinTokenContract = standard
    .zod(fleetOkSchema, 'fleetRevokeJoinToken')
    .create()
    .path('/fleet/join-tokens/revoke')
    .input((b) => b.body(z.object({ id: z.string().min(1) })))
    .output(fleetOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetIssueGuestContract = standard
    .zod(fleetIssuedTokenSchema, 'fleetIssueGuest')
    .create()
    .path('/fleet/guests/issue')
    .input((b) => b.body(fleetIssueGuestInputSchema))
    .output(fleetIssuedTokenSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetRevokeGuestContract = standard
    .zod(fleetOkSchema, 'fleetRevokeGuest')
    .create()
    .path('/fleet/guests/revoke')
    .input((b) => b.body(z.object({ nodeId: z.string().min(1) })))
    .output(fleetOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetRetryOverlayContract = standard
    .zod(fleetOkSchema, 'fleetRetryOverlay')
    .create()
    .path('/fleet/membership/retry-overlay')
    .input((b) => b.body(emptyBody))
    .output(fleetOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetContainerActionContract = standard
    .zod(fleetOkSchema, 'fleetContainerAction')
    .create()
    .path('/fleet/containers/action')
    .input((b) => b.body(fleetContainerActionInputSchema))
    .output(fleetOkSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetRemoveVolumeContract = standard
    .zod(
        z.object({
            nodeId: z.string(),
            name: z.string(),
            removed: z.literal(true),
        }),
        'fleetRemoveVolume'
    )
    .create()
    .path('/fleet/volumes/remove')
    .input((b) =>
        b.body(
            z.object({
                nodeId: z.string().min(1),
                name: z.string().min(1).max(255),
                /**
                 * The row's identity fingerprint. The list the operator saw is
                 * mesh-merged while removal acts on this console node's engine, so
                 * a same-named volume from another node must not match.
                 */
                createdAt: z.string().min(1),
            })
        )
    )
    .output(
        z.object({
            nodeId: z.string(),
            name: z.string(),
            removed: z.literal(true),
        })
    )
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        nodeScopeUnsupportedError(e),
    ])
    .build()

export const fleetPullImageContract = standard
    .zod(fleetPullImageResultSchema, 'fleetPullImage')
    .create()
    .path('/fleet/images/pull')
    .input((b) =>
        b.body(
            z.object({
                nodeId: z.string().min(1),
                reference: z.string().min(1).max(512),
            })
        )
    )
    .output(fleetPullImageResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        nodeScopeUnsupportedError(e),
    ])
    .build()

export const fleetPruneImagesContract = standard
    .zod(fleetPruneImagesResultSchema, 'fleetPruneImages')
    .create()
    .path('/fleet/images/prune')
    .input((b) =>
        b.body(
            z.object({
                nodeId: z.string().min(1),
                all: z.boolean().optional(),
            })
        )
    )
    .output(fleetPruneImagesResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        nodeScopeUnsupportedError(e),
    ])
    .build()

export const fleetScaleSwarmServiceContract = standard
    .zod(fleetScaleSwarmServiceResultSchema, 'fleetScaleSwarmService')
    .create()
    .path('/fleet/swarm/services/scale')
    .input((b) => b.body(fleetScaleSwarmServiceInputSchema))
    .output(fleetScaleSwarmServiceResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetRemoveSwarmServiceContract = standard
    .zod(fleetRemoveSwarmServiceResultSchema, 'fleetRemoveSwarmService')
    .create()
    .path('/fleet/swarm/services/remove')
    .input((b) => b.body(z.object({ serviceId: z.string().min(1) })))
    .output(fleetRemoveSwarmServiceResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetRollbackSwarmServiceContract = standard
    .zod(fleetRollbackSwarmServiceResultSchema, 'fleetRollbackSwarmService')
    .create()
    .path('/fleet/swarm/services/rollback')
    .input((b) => b.body(z.object({ serviceId: z.string().min(1) })))
    .output(fleetRollbackSwarmServiceResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetForceUpdateSwarmServiceContract = standard
    .zod(
        fleetForceUpdateSwarmServiceResultSchema,
        'fleetForceUpdateSwarmService'
    )
    .create()
    .path('/fleet/swarm/services/force-update')
    .input((b) => b.body(fleetForceUpdateSwarmServiceInputSchema))
    .output(fleetForceUpdateSwarmServiceResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetUpdateEventRetentionContract = standard
    .zod(fleetEventRetentionSchema, 'fleetUpdateEventRetention')
    .create()
    .path('/fleet/events/retention')
    .input((b) => b.body(fleetUpdateEventRetentionInputSchema))
    .output(fleetEventRetentionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetUpdateImageScanPolicyContract = standard
    .zod(fleetImageScanPolicySchema, 'fleetUpdateImageScanPolicy')
    .create()
    .path('/fleet/images/scan-policy')
    .input((b) => b.body(fleetUpdateImageScanPolicyInputSchema))
    .output(fleetImageScanPolicySchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        imageScanUnavailableError(e),
    ])
    .build()

// ─── Automatic node evacuation (the fleet cluster reconciler) ───────────────
//
// The fleet service owns the reconciler, its configuration, the per-node decisions
// and the audit-shaped sweep record. These procedures preserve those response
// shapes exactly, because the operator reads the reconciler's own reasons (grace
// period, no target node, dry run, stateful volume) rather than a BFF paraphrase.

export const fleetNodeEvacuationContract = standard
    .zod(clusterNodeEvacuationStatusSchema, 'fleetNodeEvacuation')
    .list()
    .path('/fleet/nodes/evacuation')
    .input(z.object({}).optional())
    .output(clusterNodeEvacuationStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetTriggerNodeEvacuationContract = standard
    .zod(clusterNodeEvacuationSweepSchema, 'fleetTriggerNodeEvacuation')
    .create()
    .path('/fleet/nodes/evacuation/trigger')
    .input((b) => b.body(clusterTriggerNodeEvacuationInputSchema))
    .output(clusterNodeEvacuationSweepSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Multi-region failover (B05) ────────────────────────────────────────────
//
// Planning is an operator action: the fleet service records the decision (or
// the refusal) and answers `executed: false` with the manual runbook. The BFF
// composes the fleet shapes, so the dashboard never learns the service
// namespace, and a refusal reaches the operator unchanged.

export const fleetRegionFailoverDecisionsContract = standard
    .zod(z.array(regionFailoverDecisionSchema), 'fleetRegionFailoverDecisions')
    .list()
    .path('/fleet/regions/failover/decisions')
    .input((b) =>
        b.query(
            z.object({
                environmentId: z.uuid().optional(),
                limit: z.number().int().min(1).max(200).optional(),
            })
        )
    )
    .output(z.array(regionFailoverDecisionSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetPlanRegionFailoverContract = standard
    .zod(regionFailoverPlanResultSchema, 'fleetPlanRegionFailover')
    .create()
    .path('/fleet/regions/failover/plan')
    .input((b) => b.body(planRegionFailoverInputSchema))
    .output(regionFailoverPlanResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── The platform's own services (owned by the orchestrator) ────────────────

export const fleetPlatformProcessSchema = z.object({
    id: z.string(),
    name: z.string(),
    state: z.string(),
    health: z.enum(['healthy', 'unhealthy', 'starting', 'none']),
    image: z.string().nullable(),
    restartCount: z.number().nullable(),
    startedAt: z.string().nullable(),
    ports: z.array(
        z.object({
            container: z.number(),
            published: z.number().nullable(),
            protocol: z.enum(['tcp', 'udp']),
        })
    ),
})

export const fleetPlatformServiceSchema = z.object({
    name: z.string(),
    engineName: z.string(),
    address: z.string(),
    port: z.number(),
    role: z.enum([
        'control-plane',
        'edge',
        'data',
        'interface',
        'mesh',
        'tooling',
    ]),
    description: z.string(),
    /** Null when the orchestrator did not read the swarm: unknown, not zero. */
    desiredReplicas: z.number().nullable(),
    runningReplicas: z.number().nullable(),
    dependsOn: z.array(
        z.object({
            service: z.string(),
            label: z.string(),
            kind: z.enum([
                'http',
                'database',
                'cache',
                'mesh',
                'socket',
                'route',
            ]),
        })
    ),
    /** Replicas on the orchestrator's node. Empty with `engine` in `notChecked` means unknown, not stopped. */
    processes: z.array(fleetPlatformProcessSchema),
})
export type FleetPlatformService = z.output<typeof fleetPlatformServiceSchema>

export const fleetPlatformServicesSchema = z.object({
    mode: z.enum(['compose', 'swarm']).nullable(),
    services: z.array(fleetPlatformServiceSchema),
    /**
     * `orchestrator`: the orchestrator did not answer, so the list is empty and unknown.
     * `engine` / `swarm`: the orchestrator could not read that source.
     */
    notChecked: z.array(z.enum(['orchestrator', 'engine', 'swarm'])),
    generatedAt: z.string(),
})
export type FleetPlatformServices = z.output<typeof fleetPlatformServicesSchema>

export const fleetPlatformServicesContract = standard
    .zod(fleetPlatformServicesSchema, 'fleetPlatformServices')
    .list()
    .path('/fleet/platform-services')
    .input(z.object({}).optional())
    .output(fleetPlatformServicesSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetContract = oc.router({
    platformServices: fleetPlatformServicesContract,
    overview: fleetOverviewContract,
    node: fleetNodeContract,
    admissions: fleetAdmissionsContract,
    membership: fleetMembershipContract,
    containers: fleetContainersContract,
    containerLogs: fleetContainerLogsContract,
    images: fleetImagesContract,
    imageScan: fleetImageScanContract,
    imageScanHistory: fleetImageScanHistoryContract,
    volumes: fleetVolumesContract,
    activity: fleetActivityContract,
    activityStream: fleetActivityStreamContract,
    changeNode: fleetChangeNodeContract,
    previewNodeLifecycle: bffFleetPreviewNodeLifecycleContract,
    applyNodeLifecycle: bffFleetApplyNodeLifecycleContract,
    nodeEvacuation: fleetNodeEvacuationContract,
    triggerNodeEvacuation: fleetTriggerNodeEvacuationContract,
    planRegionFailover: fleetPlanRegionFailoverContract,
    regionFailoverDecisions: fleetRegionFailoverDecisionsContract,
    updateNode: fleetUpdateNodeContract,
    setCapacity: fleetSetCapacityContract,
    saveAllocation: fleetSaveAllocationContract,
    deleteAllocation: bffFleetDeleteAllocationContract,
    resolveAdmission: fleetResolveAdmissionContract,
    issueJoinToken: fleetIssueJoinTokenContract,
    revokeJoinToken: fleetRevokeJoinTokenContract,
    issueGuest: fleetIssueGuestContract,
    revokeGuest: fleetRevokeGuestContract,
    retryOverlay: fleetRetryOverlayContract,
    containerAction: fleetContainerActionContract,
    pullImage: fleetPullImageContract,
    removeVolume: fleetRemoveVolumeContract,
    pruneImages: fleetPruneImagesContract,
    swarmServices: fleetSwarmServicesContract,
    swarmService: fleetSwarmServiceContract,
    swarmNetworks: fleetSwarmNetworksContract,
    swarmEvents: fleetSwarmEventsContract,
    tasks: fleetTasksContract,
    serviceProvenance: fleetServiceProvenanceContract,
    eventRetention: fleetEventRetentionContract,
    updateEventRetention: fleetUpdateEventRetentionContract,
    imageScanPolicy: fleetImageScanPolicyContract,
    updateImageScanPolicy: fleetUpdateImageScanPolicyContract,
    imageScanRollup: fleetImageScanRollupContract,
    scaleSwarmService: fleetScaleSwarmServiceContract,
    forceUpdateSwarmService: fleetForceUpdateSwarmServiceContract,
    removeSwarmService: fleetRemoveSwarmServiceContract,
    rollbackSwarmService: fleetRollbackSwarmServiceContract,
})
