import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Node lifecycle contract (D01 Feature 1) — drain / pause / activate with a
 * consequence preview the operator confirms before anything changes.
 *
 * ── WHY PREVIEW AND APPLY ARE SEPARATE PROCEDURES ─────────────────────────
 * The bare engine calls (`cluster.drainNode` and siblings) change scheduling
 * the moment they are invoked: no affected-service list, no capacity check,
 * no record of who decided. These two procedures split the act in two:
 * `previewNodeLifecycle` computes the consequences from the real fleet and
 * engine data and issues a single-use confirm token (only its hash, expiry
 * and the preview snapshot are persisted); `applyNodeLifecycle` verifies the
 * token against that persisted preview, re-checks the guardrails, applies the
 * engine availability change, and only then records the applied state.
 * A refusal is always typed — an unallowed preview carries `allowed: false`
 * with its reason, and apply fails with a domain error naming the token,
 * stranding or single-node rule it hit. Never a green no-op.
 *
 * `nodeId` is the registry id (`cluster_nodes.nodeId`) when the node is
 * enrolled, and its swarm id when it is not: the service resolves either.
 */

/** The three lifecycle actions. `drain` evicts, `pause` keeps running work, `activate` returns to service. */
export const fleetNodeLifecycleActionSchema = z.enum([
    'drain',
    'pause',
    'activate',
])
export type FleetNodeLifecycleAction = z.output<
    typeof fleetNodeLifecycleActionSchema
>

/** The persisted/operator lifecycle state of a node. */
export const fleetNodeLifecycleStateSchema = z.enum([
    'active',
    'paused',
    'draining',
])
export type FleetNodeLifecycleState = z.output<
    typeof fleetNodeLifecycleStateSchema
>

/** One service with tasks on the node, as the engine reports them. */
export const fleetNodeLifecycleAffectedServiceSchema = z.object({
    serviceId: z.string(),
    serviceName: z.string(),
    /** Tasks of this service the engine places on this node. */
    replicasOnNode: z.number().int().min(0),
    /** Running tasks of this service fleet-wide; null when the service read was unavailable. */
    totalRunningTasks: z.number().int().min(0).nullable(),
})
export type FleetNodeLifecycleAffectedService = z.output<
    typeof fleetNodeLifecycleAffectedServiceSchema
>

/** Headroom on one OTHER node; a null figure is unknown (no ceiling), never zero. */
export const fleetNodeLifecycleReplacementCapacitySchema = z.object({
    nodeId: z.string(),
    swarmNodeId: z.string().nullable(),
    /** `maxCpuMillicores` minus enabled allocations; null when no ceiling is set. */
    cpuHeadroomMillicores: z.number().int().nullable(),
    /** `maxMemoryMb` minus enabled allocations; null when no ceiling is set. */
    memoryHeadroomMb: z.number().int().nullable(),
    /** Why a figure is null; null when both figures are known. */
    reason: z.string().nullable(),
})
export type FleetNodeLifecycleReplacementCapacity = z.output<
    typeof fleetNodeLifecycleReplacementCapacitySchema
>

export const fleetNodeLifecyclePreviewSchema = z.object({
    /** The id the caller named. */
    nodeId: z.string(),
    /** The engine's swarm id for the node, when resolvable; null when the node is not enrolled. */
    swarmNodeId: z.string().nullable(),
    action: fleetNodeLifecycleActionSchema,
    /** The node's lifecycle state before the action, from the engine when readable. */
    currentState: fleetNodeLifecycleStateSchema,
    /** Where `currentState` came from: the engine, the persisted ledger, or the factory default. */
    currentStateSource: z.enum(['engine', 'ledger', 'default']),
    allowed: z.boolean(),
    /** The typed refusal reason; null exactly when `allowed` is true. */
    refusalReason: z.string().nullable(),
    /** One human sentence over the preview, including the single-node pause warning. */
    summary: z.string(),
    /** True only for `drain`: running tasks are rescheduled off the node. */
    willEvict: z.boolean(),
    /**
     * Services with replicas on this node. Null when placement could not be
     * read — unknown is stated with its reason, never an empty list.
     */
    affectedServices: z
        .array(fleetNodeLifecycleAffectedServiceSchema)
        .nullable(),
    /** Why `affectedServices` is null; null when placement was read. */
    affectedServicesUnavailableReason: z.string().nullable(),
    /** Services that would go unavailable: every running replica is here and nowhere can take it. */
    strandedServices: z.array(fleetNodeLifecycleAffectedServiceSchema),
    /** Replacement capacity on the other nodes; null when the fleet could not be read at all. */
    replacementCapacity: z
        .array(fleetNodeLifecycleReplacementCapacitySchema)
        .nullable(),
    /** Fleet size the guardrails were judged against; null when neither source answered. */
    fleetNodeCount: z.number().int().min(0).nullable(),
    /** The single-use confirm token; present only when `allowed`, passed verbatim to apply. */
    confirmToken: z.string().nullable(),
    /** When the confirm token expires; null when no token was issued. */
    confirmTokenExpiresAt: z.string().nullable(),
    evaluatedAt: z.string(),
})
export type FleetNodeLifecyclePreview = z.output<
    typeof fleetNodeLifecyclePreviewSchema
>

export const fleetNodeLifecycleApplyResultSchema = z.object({
    nodeId: z.string(),
    swarmNodeId: z.string().nullable(),
    action: fleetNodeLifecycleActionSchema,
    /** The applied state. */
    state: fleetNodeLifecycleStateSchema,
    /** The state the apply replaced. */
    previousState: fleetNodeLifecycleStateSchema,
    appliedAt: z.string(),
    actorUserId: z.string(),
})
export type FleetNodeLifecycleApplyResult = z.output<
    typeof fleetNodeLifecycleApplyResultSchema
>

const previewNodeLifecycleInputSchema = z.object({
    nodeId: z.string().min(1),
    action: fleetNodeLifecycleActionSchema,
})

const applyNodeLifecycleInputSchema = z.object({
    nodeId: z.string().min(1),
    action: fleetNodeLifecycleActionSchema,
    /** The token the preview returned; never invented client-side. */
    confirmToken: z.string().min(1),
})

const previewOps = standard.zod(
    fleetNodeLifecyclePreviewSchema,
    'fleetNodeLifecyclePreview'
)
const applyOps = standard.zod(
    fleetNodeLifecycleApplyResultSchema,
    'fleetNodeLifecycleApply'
)

export const fleetPreviewNodeLifecycleContract = previewOps
    .create()
    .path('/servers/lifecycle/preview')
    .input((b) => b.body(previewNodeLifecycleInputSchema))
    .output((b) => b.body(fleetNodeLifecyclePreviewSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const fleetApplyNodeLifecycleContract = applyOps
    .create()
    .path('/servers/lifecycle/apply')
    .input((b) => b.body(applyNodeLifecycleInputSchema))
    .output((b) => b.body(fleetNodeLifecycleApplyResultSchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
