import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import {
    clusterMasterSchema,
    clusterNodeSchema,
    clusterSnapshotSchema,
    swarmConfigViewSchema,
    swarmParticipationInputSchema,
    swarmParticipationSchema,
    swarmNodeResourcesSchema,
    swarmServiceRuntimeSchema,
    swarmTaskRuntimeSchema,
} from '@deployer/contracts-entities'
import {
    standard,
    standardDomainErrorContracts,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

// ─── Node scope refusal (destructive actions must name their node) ─────────
// A settings write or a Docker-cleanup action runs on the node whose engine the BFF
// reaches, not on whichever node the caller happened to name. When the two differ the
// action is refused with this typed payload instead of being applied to the wrong node.

export const NODE_SCOPE_UNSUPPORTED_CODE = 'NODE_SCOPE_UNSUPPORTED'
export const NODE_SCOPE_UNSUPPORTED_STATUS = 409

export const nodeScopeUnsupportedPayloadSchema = z.object({
    /** The node the caller named. */
    requestedNodeId: z.string().min(1),
    /** The node the BFF is actually talking to, or null when it could not be resolved. */
    targetNodeId: z.string().nullable(),
    /** Why the action was refused: `node-mismatch` or `target-node-unknown`. */
    reason: z.string(),
})
export type NodeScopeUnsupportedPayload = z.infer<
    typeof nodeScopeUnsupportedPayloadSchema
>

/**
 * The contract declaration of the 409 refusal — the code/status/data triple a throw
 * must match to surface as a typed error on the client.
 */
export function nodeScopeUnsupportedError(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return e(NODE_SCOPE_UNSUPPORTED_CODE)
        .message('The requested node is not the node this BFF can act on')
        .status(NODE_SCOPE_UNSUPPORTED_STATUS)
        .data(nodeScopeUnsupportedPayloadSchema)
}

// ─── Cluster contract module (SW-003) ───────────────────────────────────────
// Admin/ops surface for the Swarm cluster: local snapshot, fleet inventory,
// master state/history, and node role/ingress label management.
// Reuses the canonical `entities/swarm` schemas — no re-declaration (SSOT).

// ─── Outputs (reuse canonical schemas where they fit) ───────────────────────

export const clusterSnapshotContractOutput = clusterSnapshotSchema

export const clusterMasterViewSchema = clusterMasterSchema
    .extend({
        state: z.enum(['healthy', 'suspect', 'unreachable']),
    })
    .nullable()
export type ClusterMasterView = z.infer<typeof clusterMasterViewSchema>

export const clusterNodeInventoryRowSchema = clusterNodeSchema.extend({
    hostname: z.string().default(''),
    isLeader: z.boolean().default(false),
    /**
     * The engine's own state for this node (`docker node ls`, or the drift sweep's
     * "no longer in the swarm" mark). Deliberately required: defaulting it to `active`
     * would let a producer that omits it report a dead node as healthy.
     */
    state: z.enum(['active', 'down']),
    lastSeenAt: z.string().nullable().default(null),
})
export type ClusterNodeInventoryRow = z.infer<
    typeof clusterNodeInventoryRowSchema
>

/**
 * The swarm participation a RESPONSE may carry. `joinToken` is omitted from the schema, not merely
 * nulled by the service: a cluster-admin secret must not have a field it could be serialized into.
 * The INPUT schema (`swarmParticipationInputSchema`) keeps it, because that is how it arrives.
 */
export const clusterSwarmParticipationViewSchema =
    swarmParticipationSchema.omit({ joinToken: true })

export const clusterSwarmConfigViewSchema = swarmConfigViewSchema.extend({
    participation: clusterSwarmParticipationViewSchema,
})

/**
 * Node labels as a PATCH: a key set to a value is written, `null` removes it, and
 * a key left out is untouched. An empty object changes nothing — which is what
 * keeps a label edit from erasing every label the engine already carries
 * (`deployer.region`, placement constraints, …).
 */
export const clusterNodeLabelsPatchSchema = z.record(
    z.string().min(1).max(253),
    z.string().max(4096).nullable()
)
export type ClusterNodeLabelsPatch = z.infer<
    typeof clusterNodeLabelsPatchSchema
>

export const clusterNodeLabelUpdateInputSchema = z.object({
    nodeId: z.string().min(1),
    platformRole: z.enum(['both', 'control', 'worker']).optional(),
    ingress: z.boolean().optional(),
    /** Arbitrary scheduling labels (`zone=eu`, `gpu=true`), PATCH semantics. */
    labels: clusterNodeLabelsPatchSchema.optional(),
})
export type ClusterNodeLabelUpdateInput = z.infer<
    typeof clusterNodeLabelUpdateInputSchema
>

// ─── Node lifecycle (CLUSTER-016/017) ────────────────────────────────────────
// Drain/activate/pause set `Spec.Availability`; promote/demote set `Spec.Role`; remove takes the
// node out of the swarm. The service enforces the quorum guard, so every one is a real engine write.

export const clusterNodeAvailabilitySchema = z.enum([
    'active',
    'pause',
    'drain',
])
export type ClusterNodeAvailability = z.infer<
    typeof clusterNodeAvailabilitySchema
>

export const clusterNodeRoleSchema = z.enum(['manager', 'worker'])
export type ClusterNodeRole = z.infer<typeof clusterNodeRoleSchema>

export const clusterNodeRemoveInputSchema = z.object({
    /** The engine's own escape hatch for a reachable manager. */
    force: z.boolean().optional().default(false),
})
export type ClusterNodeRemoveInput = z.infer<
    typeof clusterNodeRemoveInputSchema
>

/**
 * One step of the remove-node saga (CLUSTER-018). Every step is idempotent: re-running the removal
 * reports `skipped` for what is already in its end state, so an interrupted run can be resumed by
 * calling the same procedure again.
 */
export const clusterNodeRemoveStageSchema = z.object({
    step: z.enum([
        'drain',
        'demote',
        'node-remove',
        'mesh-revoke',
        'network-config',
        'inventory',
        'dns-records',
        'secrets',
        'agent-teardown',
        'event',
    ]),
    status: z.enum(['done', 'skipped', 'failed']),
    detail: z.string().nullable().default(null),
})
export type ClusterNodeRemoveStage = z.infer<
    typeof clusterNodeRemoveStageSchema
>

export const clusterNodeRemoveResultSchema = z.object({
    nodeId: z.string().min(1),
    removed: z.boolean(),
    /** What each saga step did. Cleanup failures are reported here, not raised. */
    stages: z.array(clusterNodeRemoveStageSchema).default([]),
})
export type ClusterNodeRemoveResult = z.infer<
    typeof clusterNodeRemoveResultSchema
>

// ─── Automatic stateless-workload evacuation (FEAT-036) ─────────────────────
// A node that is down or unreachable past a grace period is a placement fact: its stateless
// workloads can be force-updated so the scheduler creates replacements elsewhere. The shapes
// below are the operator's read/trigger surface AND the audit record of what happened.

export const clusterEvacuationNodeHealthSchema = z.enum([
    'healthy',
    'unhealthy',
    'draining',
    'paused',
])
export type ClusterEvacuationNodeHealth = z.infer<
    typeof clusterEvacuationNodeHealthSchema
>

export const clusterEvacuationNodeSchema = z.object({
    nodeId: z.string().min(1),
    hostname: z.string().default(''),
    health: clusterEvacuationNodeHealthSchema,
    state: z.string().default(''),
    availability: clusterNodeAvailabilitySchema,
    /** When this reconciler first saw the node unhealthy, across sweeps. */
    firstUnhealthyAt: z.string().nullable().default(null),
    unhealthyForMs: z.number().nonnegative().nullable().default(null),
    /** True only when the node is unhealthy past the grace period and has a target node. */
    eligible: z.boolean().default(false),
    /** Why the node was (or was not) acted on: `grace-period`, `no-target-node`, `selected`, … */
    reason: z.string().nullable().default(null),
})
export type ClusterEvacuationNode = z.infer<typeof clusterEvacuationNodeSchema>

export const clusterEvacuationStatusSchema = z.enum([
    'evacuated',
    'planned',
    'pending',
    'failed',
    'not-evacuated',
])
export type ClusterEvacuationStatus = z.infer<
    typeof clusterEvacuationStatusSchema
>

export const clusterEvacuationActionSchema = z.object({
    serviceId: z.string().min(1),
    serviceName: z.string().default(''),
    nodeId: z.string().min(1),
    status: clusterEvacuationStatusSchema,
    /** Machine-readable explanation (`stateful-volume`, `cooldown`, `dry-run`, …). */
    reason: z.string().nullable().default(null),
    /** Human-readable detail for an operator, when the reason needs one. */
    detail: z.string().nullable().default(null),
    action: z.enum(['force-update', 'none']).default('none'),
    /** Tasks the engine still reports on the bad node. */
    tasksOnNode: z.number().int().nonnegative().default(0),
    /** Running tasks for the same service outside the bad node. */
    runningElsewhere: z.number().int().nonnegative().default(0),
    /** Running replacements required before the evacuation counts as verified. */
    replacementTarget: z.number().int().nonnegative().default(0),
    /** The `ForceUpdate` counter written to the service, when one was. */
    forceUpdate: z.number().int().nonnegative().nullable().default(null),
    startedAt: z.string(),
    finishedAt: z.string().nullable().default(null),
})
export type ClusterEvacuationAction = z.infer<
    typeof clusterEvacuationActionSchema
>

export const clusterEvacuationSummarySchema = z.object({
    evacuated: z.number().int().nonnegative().default(0),
    planned: z.number().int().nonnegative().default(0),
    pending: z.number().int().nonnegative().default(0),
    failed: z.number().int().nonnegative().default(0),
    notEvacuated: z.number().int().nonnegative().default(0),
})
export type ClusterEvacuationSummary = z.infer<
    typeof clusterEvacuationSummarySchema
>

export const clusterNodeEvacuationSweepSchema = z.object({
    sweepId: z.string().min(1),
    trigger: z.enum(['automatic', 'manual']),
    dryRun: z.boolean(),
    startedAt: z.string(),
    finishedAt: z.string().nullable().default(null),
    /** Set when the sweep did nothing for a whole-cluster reason (`not-a-swarm-manager`, …). */
    skippedReason: z.string().nullable().default(null),
    nodes: z.array(clusterEvacuationNodeSchema).default([]),
    actions: z.array(clusterEvacuationActionSchema).default([]),
    summary: clusterEvacuationSummarySchema,
})
export type ClusterNodeEvacuationSweep = z.infer<
    typeof clusterNodeEvacuationSweepSchema
>

export const clusterNodeEvacuationConfigSchema = z.object({
    enabled: z.boolean(),
    dryRun: z.boolean(),
    gracePeriodMs: z.number().int().nonnegative(),
    cooldownMs: z.number().int().nonnegative(),
    maxServicesPerSweep: z.number().int().min(1),
    verificationTimeoutMs: z.number().int().nonnegative(),
    sweepIntervalMs: z.number().int().min(1),
})
export type ClusterNodeEvacuationConfig = z.infer<
    typeof clusterNodeEvacuationConfigSchema
>

export const clusterNodeEvacuationStatusSchema = z.object({
    config: clusterNodeEvacuationConfigSchema,
    /** The last sweep's decisions, or `null` before the first pass. */
    lastSweep: clusterNodeEvacuationSweepSchema.nullable().default(null),
})
export type ClusterNodeEvacuationStatus = z.infer<
    typeof clusterNodeEvacuationStatusSchema
>

export const clusterTriggerNodeEvacuationInputSchema = z.object({
    /** Limit this manual pass to one swarm node (empty = every unhealthy node). */
    nodeId: z.string().min(1).optional(),
    /** Overrides the reconciler's mode for this pass. */
    dryRun: z.boolean().optional(),
    /** Overrides the grace period for this pass (0 evacuates immediately). */
    gracePeriodMs: z.number().int().nonnegative().optional(),
    /** Overrides the per-sweep action cap for this pass. */
    maxServicesPerSweep: z.number().int().min(1).max(50).optional(),
})
export type ClusterTriggerNodeEvacuationInput = z.infer<
    typeof clusterTriggerNodeEvacuationInputSchema
>

export const clusterLeaveSwarmInputSchema = z.object({
    force: z.boolean().optional().default(false),
})
export type ClusterLeaveSwarmInput = z.infer<
    typeof clusterLeaveSwarmInputSchema
>

export const clusterLeaveSwarmResultSchema = z.object({
    left: z.boolean(),
})
export type ClusterLeaveSwarmResult = z.infer<
    typeof clusterLeaveSwarmResultSchema
>

// ─── Swarm service operations (CLUSTER-037) ─────────────────────────────────
// The engine wrappers already existed (`scale`/`remove`/`rollback`); these are the procedures that
// make them reachable.

export const clusterServiceScaleInputSchema = z.object({
    replicas: z.number().int().min(0),
})
export type ClusterServiceScaleInput = z.infer<
    typeof clusterServiceScaleInputSchema
>

export const clusterServiceScaleResultSchema = z.object({
    serviceId: z.string().min(1),
    replicas: z.number().int().min(0),
})
export type ClusterServiceScaleResult = z.infer<
    typeof clusterServiceScaleResultSchema
>

export const clusterServiceRemoveResultSchema = z.object({
    serviceId: z.string().min(1),
    removed: z.boolean(),
})
export type ClusterServiceRemoveResult = z.infer<
    typeof clusterServiceRemoveResultSchema
>

export const clusterServiceRollbackResultSchema = z.object({
    serviceId: z.string().min(1),
    rolledBack: z.boolean(),
})
export type ClusterServiceRollbackResult = z.infer<
    typeof clusterServiceRollbackResultSchema
>

export const clusterForceUpdateServiceInputSchema = z.object({
    serviceId: z.string().min(1),
})
export type ClusterForceUpdateServiceInput = z.infer<
    typeof clusterForceUpdateServiceInputSchema
>

export const clusterForceUpdateResultSchema = z.object({
    serviceId: z.string(),
    forceUpdate: z.number().int().nonnegative(),
})
export type ClusterForceUpdateResult = z.infer<
    typeof clusterForceUpdateResultSchema
>

// ─── Fleet task history and service operation provenance (F04) ──────────────
// Persisted task state observations (with the previous state on a transition)
// and the operator/system operations applied to swarm services.

export const clusterTaskHistoryEventKindSchema = z.enum([
    'observed',
    'state-change',
])
export type ClusterTaskHistoryEventKind = z.infer<
    typeof clusterTaskHistoryEventKindSchema
>

export const clusterTaskHistoryItemSchema = z.object({
    id: z.string(),
    taskId: z.string(),
    serviceId: z.string().nullable(),
    serviceName: z.string().nullable(),
    nodeId: z.string().nullable(),
    slot: z.number().int().nullable(),
    state: z.string(),
    desiredState: z.string().nullable(),
    previousState: z.string().nullable(),
    eventKind: clusterTaskHistoryEventKindSchema,
    /** Where the observation came from: polling fallback or the live Docker event stream. */
    source: z.enum(['poll', 'docker-event']).nullable(),
    error: z.string().nullable(),
    image: z.string().nullable(),
    containerId: z.string().nullable(),
    occurredAt: z.string(),
    observedAt: z.string(),
})
export type ClusterTaskHistoryItem = z.infer<
    typeof clusterTaskHistoryItemSchema
>

export const clusterTaskHistoryQuerySchema = z.object({
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().min(0).optional(),
    nodeId: z.string().min(1).optional(),
    serviceId: z.string().min(1).optional(),
    taskId: z.string().min(1).optional(),
    state: z.string().min(1).optional(),
    eventKind: clusterTaskHistoryEventKindSchema.optional(),
    q: z.string().min(1).optional(),
    since: z.iso.datetime().optional(),
})
export type ClusterTaskHistoryQuery = z.infer<
    typeof clusterTaskHistoryQuerySchema
>

export const clusterTaskHistoryPageSchema = z.object({
    items: z.array(clusterTaskHistoryItemSchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().min(1),
    offset: z.number().int().min(0),
})
export type ClusterTaskHistoryPage = z.infer<
    typeof clusterTaskHistoryPageSchema
>

export const clusterServiceOperationSchema = z.object({
    id: z.string(),
    serviceId: z.string(),
    serviceName: z.string().nullable(),
    nodeId: z.string().nullable(),
    action: z.string(),
    source: z.string(),
    actorId: z.string().nullable(),
    actorName: z.string().nullable(),
    reason: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()).nullable(),
    occurredAt: z.string(),
})
export type ClusterServiceOperation = z.infer<
    typeof clusterServiceOperationSchema
>

export const clusterServiceOperationQuerySchema = z.object({
    limit: z.number().int().min(1).max(200).optional(),
    offset: z.number().int().min(0).optional(),
    serviceId: z.string().min(1).optional(),
    action: z.string().min(1).optional(),
    nodeId: z.string().min(1).optional(),
})
export type ClusterServiceOperationQuery = z.infer<
    typeof clusterServiceOperationQuerySchema
>

export const clusterServiceOperationPageSchema = z.object({
    items: z.array(clusterServiceOperationSchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().min(1),
    offset: z.number().int().min(0),
})
export type ClusterServiceOperationPage = z.infer<
    typeof clusterServiceOperationPageSchema
>

// ─── Local image cleanup (CLUSTER-057) ──────────────────────────────────────

export const clusterImagePruneInputSchema = z.object({
    /** Also remove images no container references, not only dangling ones. */
    all: z.boolean().optional().default(false),
    /** The target node for the node-scoped action (not a routing hint). */
    nodeId: z.string().min(1).optional(),
})
export type ClusterImagePruneInput = z.infer<
    typeof clusterImagePruneInputSchema
>

export const clusterImagePruneResultSchema = z.object({
    reclaimedBytes: z.number().nonnegative(),
    deleted: z.array(z.string()),
})
export type ClusterImagePruneResult = z.infer<
    typeof clusterImagePruneResultSchema
>

export const clusterPullImageInputSchema = z.object({
    /** A reference the engine can resolve: `repo:tag`, `repo@sha256:…`, or a registry-qualified name. */
    reference: z.string().min(1).max(512),
    /** The target node for the node-scoped action (not a routing hint). */
    nodeId: z.string().min(1).optional(),
})
export type ClusterPullImageInput = z.infer<typeof clusterPullImageInputSchema>

export const clusterPullImageResultSchema = z.object({
    reference: z.string(),
    /** The pulled image id, when the engine can describe it afterwards. */
    id: z.string().nullable(),
})
export type ClusterPullImageResult = z.infer<
    typeof clusterPullImageResultSchema
>

/** Pull an image onto THIS engine (what a deploy would otherwise do implicitly). */
export const clusterPullImageContract = standard
    .zod(clusterPullImageResultSchema, 'clusterPullImage')
    .create()
    .path('/images/pull')
    .input((b) => b.body(clusterPullImageInputSchema))
    .output(clusterPullImageResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterRemoveVolumeInputSchema = z.object({
    name: z.string().min(1).max(255),
    /**
     * The `CreatedAt` of the volume row the operator saw. The list this row came from
     * is mesh-merged, while the engine deletes by bare name on THIS node, so the
     * creation time is the row's identity fingerprint: it is what tells a local volume
     * apart from a same-named one on another node.
     */
    createdAt: z.string().min(1),
    /** The target node for the node-scoped action (not a routing hint). */
    nodeId: z.string().min(1).optional(),
})
export type ClusterRemoveVolumeInput = z.infer<
    typeof clusterRemoveVolumeInputSchema
>

/**
 * Remove one volume from THIS engine. Docker refuses a volume a container still uses, so no
 * application-level "in use" rule duplicates what the engine already enforces.
 */
export const clusterRemoveVolumeContract = standard
    .zod(
        z.object({ name: z.string(), removed: z.literal(true) }),
        'clusterRemoveVolume'
    )
    .create()
    .path('/volumes/remove')
    .input((b) => b.body(clusterRemoveVolumeInputSchema))
    .output(z.object({ name: z.string(), removed: z.literal(true) }))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Fleet runtime views (services / tasks / node resources) ────────────────
// The live swarm workload surface: services are mesh-wide, tasks carry a
// scheduling slot and node, node resources aggregate both + local engine
// artifacts. All shapes are canonical `entities/swarm` runtime schemas.

export const clusterListTasksQuerySchema = z.object({
    serviceId: z.string().min(1).optional(),
    nodeId: z.string().min(1).optional(),
})
export type ClusterListTasksQuery = z.infer<typeof clusterListTasksQuerySchema>

export const clusterGetNodeResourcesQuerySchema = z.object({
    nodeId: z.string().min(1),
})
export type ClusterGetNodeResourcesQuery = z.infer<
    typeof clusterGetNodeResourcesQuerySchema
>

// ─── Multi-region failover decisions (B05) ──────────────────────────────────
// A decision is not a move: `plan` records what the planner decided (and every
// refusal), and the result says `executed: false` with the runbook to follow.
// The ledger is fleet-owned; execution stays a manual operator action.

export const regionFailoverDecisionStatusSchema = z.enum([
    'planned',
    'refused',
    'executed',
    'failed',
])

export const regionFailoverDecisionSchema = z.object({
    id: z.string(),
    environmentId: z.string().nullable(),
    projectId: z.string().nullable(),
    fromRegion: z.string(),
    toRegion: z.string().nullable(),
    status: regionFailoverDecisionStatusSchema,
    code: z.string().nullable(),
    reason: z.string().nullable(),
    policy: z.record(z.string(), z.unknown()),
    decidedAt: z.string(),
    createdAt: z.string(),
})
export type RegionFailoverDecision = z.infer<
    typeof regionFailoverDecisionSchema
>

export const planRegionFailoverInputSchema = z.object({
    environmentId: z.uuid().nullable().optional(),
    projectId: z.uuid().nullable().optional(),
    fromRegion: z.string().min(1),
    regions: z.array(z.string().min(1)).min(1),
    allowCrossRegionFailover: z.boolean().optional(),
    availableRegions: z.array(z.string().min(1)).optional(),
    healthyRegions: z.array(z.string().min(1)).optional(),
    replicas: z.number().int().nonnegative().optional(),
})
export type PlanRegionFailoverInput = z.infer<
    typeof planRegionFailoverInputSchema
>

export const regionFailoverPlanResultSchema = z.object({
    decision: regionFailoverDecisionSchema,
    placement: z.object({
        constraints: z.array(z.string()),
        preferences: z.array(z.object({ spreadDescriptor: z.string() })),
        refusal: z.string().optional(),
        warnings: z.array(z.string()),
    }),
    allowed: z.boolean(),
    executed: z.literal(false),
    runbook: z.string(),
})

const regionFailoverPlanOps = standard.zod(
    regionFailoverPlanResultSchema,
    'regionFailoverPlan'
)
export const clusterPlanRegionFailoverContract = regionFailoverPlanOps
    .create()
    .path('/regions/failover/plan')
    .input((b) => b.body(planRegionFailoverInputSchema))
    .output(regionFailoverPlanResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const regionFailoverDecisionsOps = standard.zod(
    z.array(regionFailoverDecisionSchema),
    'regionFailoverDecisions'
)
export const clusterListRegionFailoverDecisionsContract =
    regionFailoverDecisionsOps
        .list()
        .path('/regions/failover/decisions')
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

// ─── Builders ───────────────────────────────────────────────────────────────

const snapshotOps = standard.zod(
    clusterSnapshotContractOutput,
    'clusterSnapshot'
)
const inventoryOps = standard.zod(
    z.array(clusterNodeInventoryRowSchema),
    'clusterNodeInventory'
)
const masterOps = standard.zod(clusterMasterViewSchema, 'clusterMasterView')
const nodeLabelOps = standard.zod(clusterNodeSchema, 'clusterNodeLabelUpdate')
const servicesOps = standard.zod(
    swarmServiceRuntimeSchema,
    'swarmServiceRuntime'
)
const tasksOps = standard.zod(swarmTaskRuntimeSchema, 'swarmTaskRuntime')
const nodeResourcesOps = standard.zod(
    swarmNodeResourcesSchema,
    'swarmNodeResources'
)

// ─── Contracts ──────────────────────────────────────────────────────────────

export const clusterGetSnapshotContract = snapshotOps
    .list()
    .path('/snapshot')
    .input(z.object({}))
    .output(clusterSnapshotContractOutput)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// NOTE: `includeDown` stays a plain `z.boolean()`. The API wires the ORPC
// Smart Coercion plugin with the zod/v4 JSON-schema converter, so REST query
// strings (`?includeDown=true|false`) are coerced to real booleans before
// validation. Do NOT re-wrap in a string union — that defeats coercion.
export const clusterListNodesContract = inventoryOps
    .list()
    .path('/nodes')
    .input(z.object({ includeDown: z.boolean().optional().default(false) }))
    .output(z.array(clusterNodeInventoryRowSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterGetMasterContract = masterOps
    .list()
    .path('/master')
    .input(z.object({}))
    .output(clusterMasterViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterUpdateNodeContract = nodeLabelOps
    .update({ idFieldName: 'nodeId', idSchema: z.string().min(1) })
    .input((b) =>
        b
            .params((p) => p`/nodes/${p('nodeId', z.string().min(1))}/labels`)
            .body(
                z.object({
                    platformRole:
                        clusterNodeLabelUpdateInputSchema.shape.platformRole,
                    ingress: clusterNodeLabelUpdateInputSchema.shape.ingress,
                    labels: clusterNodeLabelUpdateInputSchema.shape.labels,
                })
            )
    )
    .output(clusterNodeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const drainNodeOps = standard.zod(clusterNodeSchema, 'clusterDrainNode')
const activateNodeOps = standard.zod(clusterNodeSchema, 'clusterActivateNode')
const pauseNodeOps = standard.zod(clusterNodeSchema, 'clusterPauseNode')
const promoteNodeOps = standard.zod(clusterNodeSchema, 'clusterPromoteNode')
const demoteNodeOps = standard.zod(clusterNodeSchema, 'clusterDemoteNode')
const nodeRemoveOps = standard.zod(
    clusterNodeRemoveResultSchema,
    'clusterNodeRemove'
)
const swarmLeaveOps = standard.zod(
    clusterLeaveSwarmResultSchema,
    'clusterSwarmLeave'
)

/** Drain a node: its tasks move, the node keeps its Raft membership. */
export const clusterDrainNodeContract = drainNodeOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/nodes/${p('nodeId', z.string().min(1))}/drain`)
            .body(z.object({}))
    )
    .output(clusterNodeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Return a drained node to scheduling. */
export const clusterActivateNodeContract = activateNodeOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/nodes/${p('nodeId', z.string().min(1))}/activate`)
            .body(z.object({}))
    )
    .output(clusterNodeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Pause a node: existing tasks stay, new ones are not scheduled. */
export const clusterPauseNodeContract = pauseNodeOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/nodes/${p('nodeId', z.string().min(1))}/pause`)
            .body(z.object({}))
    )
    .output(clusterNodeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Promote a worker into the manager quorum. */
export const clusterPromoteNodeContract = promoteNodeOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/nodes/${p('nodeId', z.string().min(1))}/promote`)
            .body(z.object({}))
    )
    .output(clusterNodeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Demote a manager. Refused when it would take the quorum below half. */
export const clusterDemoteNodeContract = demoteNodeOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/nodes/${p('nodeId', z.string().min(1))}/demote`)
            .body(z.object({}))
    )
    .output(clusterNodeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Drain, demote when needed, then `node rm`. Idempotent for an absent node. */
export const clusterRemoveNodeContract = nodeRemoveOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/nodes/${p('nodeId', z.string().min(1))}/remove`)
            .body(clusterNodeRemoveInputSchema)
    )
    .output(clusterNodeRemoveResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const nodeEvacuationStatusOps = standard.zod(
    clusterNodeEvacuationStatusSchema,
    'clusterNodeEvacuationStatus'
)
const nodeEvacuationSweepOps = standard.zod(
    clusterNodeEvacuationSweepSchema,
    'clusterNodeEvacuationSweep'
)

/** The reconciler's configuration and its last sweep's decisions. */
export const clusterGetNodeEvacuationStatusContract = nodeEvacuationStatusOps
    .list()
    .path('/nodes/evacuation')
    .input(z.object({}))
    .output(clusterNodeEvacuationStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Run one evacuation sweep now, optionally scoped to a node and overridden. */
export const clusterTriggerNodeEvacuationContract = nodeEvacuationSweepOps
    .create()
    .path('/nodes/evacuation/trigger')
    .input((b) => b.body(clusterTriggerNodeEvacuationInputSchema))
    .output(clusterNodeEvacuationSweepSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Make this engine leave the swarm. */
export const clusterLeaveSwarmContract = swarmLeaveOps
    .create()
    .path('/swarm/leave')
    .input((b) => b.body(clusterLeaveSwarmInputSchema))
    .output(clusterLeaveSwarmResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const serviceScaleOps = standard.zod(
    clusterServiceScaleResultSchema,
    'clusterServiceScale'
)
const serviceRemoveOps = standard.zod(
    clusterServiceRemoveResultSchema,
    'clusterServiceRemove'
)
const serviceRollbackOps = standard.zod(
    clusterServiceRollbackResultSchema,
    'clusterServiceRollback'
)
const imagePruneOps = standard.zod(
    clusterImagePruneResultSchema,
    'clusterImagePrune'
)

/** Scale a swarm service to `replicas` (0 stops it without removing it). */
export const clusterScaleServiceContract = serviceScaleOps
    .create()
    .input((b) =>
        b
            .params(
                (p) => p`/services/${p('serviceId', z.string().min(1))}/scale`
            )
            .body(clusterServiceScaleInputSchema)
    )
    .output(clusterServiceScaleResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Remove a swarm service; an already-absent service counts as removed. */
export const clusterRemoveServiceContract = serviceRemoveOps
    .delete()
    .input((b) =>
        b.params((p) => p`/services/${p('serviceId', z.string().min(1))}`)
    )
    .output(clusterServiceRemoveResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Re-apply the service's previous good spec. */
export const clusterRollbackServiceContract = serviceRollbackOps
    .create()
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/services/${p('serviceId', z.string().min(1))}/rollback`
            )
            .body(z.object({}))
    )
    .output(clusterServiceRollbackResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const taskHistoryOps = standard.zod(
    clusterTaskHistoryPageSchema,
    'clusterTaskHistory'
)
const serviceOperationsOps = standard.zod(
    clusterServiceOperationPageSchema,
    'clusterServiceOperations'
)
const serviceForceUpdateOps = standard.zod(
    clusterForceUpdateResultSchema,
    'clusterServiceForceUpdate'
)

/** Persisted task state observations, newest first, with filters and paging. */
export const clusterListTaskHistoryContract = taskHistoryOps
    .list()
    .path('/tasks/history')
    .input((b) => b.query(clusterTaskHistoryQuerySchema))
    .output(clusterTaskHistoryPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Persisted service operations (operator + system provenance), newest first. */
export const clusterListServiceOperationsContract = serviceOperationsOps
    .list()
    .path('/services/operations')
    .input((b) => b.query(clusterServiceOperationQuerySchema))
    .output(clusterServiceOperationPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Bump TaskTemplate.ForceUpdate so the scheduler starts fresh tasks. */
export const clusterForceUpdateServiceContract = serviceForceUpdateOps
    .create()
    .path('/services/force-update')
    .input((b) => b.body(clusterForceUpdateServiceInputSchema))
    .output(clusterForceUpdateResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Prune unused images on THIS engine and report what was freed. */
export const clusterPruneImagesContract = imagePruneOps
    .create()
    .path('/images/prune')
    .input((b) => b.body(clusterImagePruneInputSchema))
    .output(clusterImagePruneResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Mesh-wide swarm services (global vs replicated + desired/running). */
export const clusterListServicesContract = servicesOps
    .list()
    .path('/services')
    .input(z.object({}))
    .output(z.array(swarmServiceRuntimeSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Swarm tasks, optionally filtered by service or node. */
export const clusterListTasksContract = tasksOps
    .list()
    .path('/tasks')
    .input((b) => b.query(clusterListTasksQuerySchema))
    .output(z.array(swarmTaskRuntimeSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Per-node aggregation: swarm services/tasks + local engine artifacts. */
export const clusterGetNodeResourcesContract = nodeResourcesOps
    .list()
    .path('/node-resources')
    .input((b) => b.query(clusterGetNodeResourcesQuerySchema))
    .output((b) => b.body(swarmNodeResourcesSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterStreamSnapshotContract = snapshotOps
    .list()
    .path('/snapshot/stream')
    .input(z.object({}))
    .output((b) => b.observable(clusterSnapshotContractOutput))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterStreamNodeResourcesContract = nodeResourcesOps
    .list()
    .path('/node-resources/stream')
    .input((b) => b.query(clusterGetNodeResourcesQuerySchema))
    // STAYS `observable()`. The web app consumes this stream directly
    // (`node-fleet-tab.tsx`), and a contract can only have ONE output type: switching it to `streamed()`
    // typed the payload as `Stream` for the browser too, which lost the element inference and made
    // `service`/`task` implicitly `any` at the call sites. The runtime conversion did work — the browser
    // plugin converts either way — but the TYPE cannot serve both hosts. That is the real limit of
    // "one wire format, two host shapes": the shape is chosen per contract, not per caller.
    .output((b) => b.observable(swarmNodeResourcesSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterStreamNodesContract = inventoryOps
    .list()
    .path('/nodes/stream')
    .input(z.object({ includeDown: z.boolean().optional().default(false) }))
    .output((b) => b.observable(z.array(clusterNodeInventoryRowSchema)))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterStreamMasterContract = masterOps
    .list()
    .path('/master/stream')
    .input(z.object({}))
    .output((b) => b.observable(clusterMasterViewSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterStreamServicesContract = servicesOps
    .list()
    .path('/services/stream')
    .input(z.object({}))
    .output((b) => b.observable(z.array(swarmServiceRuntimeSchema)))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterStreamTasksContract = tasksOps
    .list()
    .path('/tasks/stream')
    .input((b) => b.query(clusterListTasksQuerySchema))
    .output((b) => b.observable(z.array(swarmTaskRuntimeSchema)))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterGetSwarmConfigContract = standard
    .zod(clusterSwarmConfigViewSchema, 'swarmConfigView')
    .list()
    .path('/swarm-config')
    .input(z.object({}))
    .output(clusterSwarmConfigViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * SSE sibling of `getSwarmConfig` — same input, pushed only when it changes.
 *
 * The dashboard polled the query every 15 s to follow participation as it
 * converges (mode/policy/engine state). The stream re-evaluates server-side and
 * emits on change, so the panel updates without a timer in every tab.
 */
export const clusterStreamSwarmConfigContract = standard
    .zod(clusterSwarmConfigViewSchema, 'swarmConfigView')
    .list()
    .path('/swarm-config/stream')
    .input(z.object({}))
    .output((b) => b.observable(clusterSwarmConfigViewSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Persist the participation config and converge immediately (post-setup). */
export const clusterSetSwarmConfigContract = standard
    .zod(clusterSwarmConfigViewSchema, 'swarmConfigView')
    .create()
    .path('/swarm-config')
    .input((b) => b.body(swarmParticipationInputSchema))
    .output(clusterSwarmConfigViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const clusterContract = oc
    .meta(openapi({ tags: ['Cluster'], prefix: '/cluster' }))
    .router({
        getSnapshot: clusterGetSnapshotContract,
        streamSnapshot: clusterStreamSnapshotContract,
        listNodes: clusterListNodesContract,
        streamNodes: clusterStreamNodesContract,
        getMaster: clusterGetMasterContract,
        streamMaster: clusterStreamMasterContract,
        updateNode: clusterUpdateNodeContract,
        drainNode: clusterDrainNodeContract,
        activateNode: clusterActivateNodeContract,
        pauseNode: clusterPauseNodeContract,
        promoteNode: clusterPromoteNodeContract,
        demoteNode: clusterDemoteNodeContract,
        removeNode: clusterRemoveNodeContract,
        getNodeEvacuationStatus: clusterGetNodeEvacuationStatusContract,
        triggerNodeEvacuation: clusterTriggerNodeEvacuationContract,
        leaveSwarm: clusterLeaveSwarmContract,
        listServices: clusterListServicesContract,
        streamServices: clusterStreamServicesContract,
        scaleService: clusterScaleServiceContract,
        removeService: clusterRemoveServiceContract,
        rollbackService: clusterRollbackServiceContract,
        forceUpdateService: clusterForceUpdateServiceContract,
        pruneImages: clusterPruneImagesContract,
        pullImage: clusterPullImageContract,
        removeVolume: clusterRemoveVolumeContract,
        listTasks: clusterListTasksContract,
        streamTasks: clusterStreamTasksContract,
        listTaskHistory: clusterListTaskHistoryContract,
        listServiceOperations: clusterListServiceOperationsContract,
        getNodeResources: clusterGetNodeResourcesContract,
        streamNodeResources: clusterStreamNodeResourcesContract,
        getSwarmConfig: clusterGetSwarmConfigContract,
        streamSwarmConfig: clusterStreamSwarmConfigContract,
        setSwarmConfig: clusterSetSwarmConfigContract,
        planRegionFailover: clusterPlanRegionFailoverContract,
        listRegionFailoverDecisions: clusterListRegionFailoverDecisionsContract,
    })

export type ClusterContract = typeof clusterContract
