import z from 'zod/v4'

/**
 * What the dashboard knows of the mesh, as the agent of the node knows it: the nodes, where they answer, and the
 * replicas each one runs. Nothing here is measured or configured by the platform; it is what the agents report.
 */

/**
 * One node of the swarm: its id, where its agent answers on the overlay network, and whether it is the node asked.
 * `address` is empty for a node without an agent: a swarm of one has no overlay address to report.
 */
export const nodeAgentNodeSchema = z.object({
    nodeId: z.string().min(1),
    address: z.string(),
    local: z.boolean(),
    /**
     * Whether this is the node that answered. `local` predates it and stays for compatibility; `isSelf` is the name the
     * node selector reads, so a node list is never reordered to put this node first. Optional so a payload from an older
     * server still parses.
     */
    isSelf: z.boolean().default(false),
    /**
     * The build the member's agent runs, from its `deployer.agent-version` label (NET-047). Optional so a node whose API
     * has not published it yet — and the fixtures that predate it — stay valid; empty/absent means "not reported".
     */
    version: z.string().optional(),
})
export type NodeAgentNode = z.infer<typeof nodeAgentNodeSchema>

/**
 * What a node list or snapshot was scoped to, so the screen can say "showing 2 of 5 nodes" and whether the answer is
 * complete. `mode` is `local` for a node with no agent (it knows only itself), `selected` when the caller named nodes,
 * and `all` otherwise.
 */
export const nodeAgentScopeModeSchema = z.enum(['all', 'selected', 'local'])
export type NodeAgentScopeMode = z.infer<typeof nodeAgentScopeModeSchema>

export const nodeAgentScopeSchema = z.object({
    mode: nodeAgentScopeModeSchema,
    /** The node ids the payload covers: the requested ones when `selected`, every known one otherwise. Sorted. */
    nodeIds: z.array(z.string()),
    /** The node that answered, or null when the answer came from a node with no agent. */
    selfNodeId: z.string().nullable(),
    /** True when the agent was unavailable, or a requested node id was not in the mesh. */
    partial: z.boolean(),
    /** When the mesh was observed; the snapshot's `generatedAt`. */
    observedAt: z.string(),
})
export type NodeAgentScope = z.infer<typeof nodeAgentScopeSchema>

export const nodeAgentNodesResultSchema = z.object({
    items: z.array(nodeAgentNodeSchema),
    /** Present when the list was filtered, so the caller can tell a selection from the whole mesh. */
    scope: nodeAgentScopeSchema.optional(),
})
export type NodeAgentNodesResult = z.infer<typeof nodeAgentNodesResultSchema>

/** The optional filter the mesh reads accept: the node ids a screen selected. Omitted means all nodes. */
export const nodeAgentSnapshotQuerySchema = z.object({
    nodeIds: z.array(z.string().min(1)).optional(),
})
export type NodeAgentSnapshotQuery = z.infer<
    typeof nodeAgentSnapshotQuerySchema
>

/** A replica a node runs, as its agent's directory lists it. */
export const nodeAgentReplicaSchema = z.object({
    service: z.string(),
    replicaId: z.string(),
    nodeId: z.string(),
    /** 0 (idle) to 1 (saturated). */
    load: z.number().min(0).max(1),
    /** The resources the replica holds in memory (a deployment, a terminal session, a stream). */
    keys: z.array(z.string()),
})
export type NodeAgentReplica = z.infer<typeof nodeAgentReplicaSchema>

/**
 * The swarm at one moment: every node, and every replica the directory holds.
 *
 * A stream that cannot reach the agent still emits a snapshot, with `available: false` and `error` saying why: silence
 * was indistinguishable from an empty mesh. Optional so a payload from an older server still parses.
 */
export const nodeAgentSnapshotSchema = z.object({
    generatedAt: z.string(),
    nodes: z.array(nodeAgentNodeSchema),
    replicas: z.array(nodeAgentReplicaSchema),
    available: z.boolean().optional(),
    error: z.string().nullable().optional(),
    /** What this snapshot was scoped to. Optional so a payload from an older server still parses. */
    scope: nodeAgentScopeSchema.optional(),
})
export type NodeAgentSnapshot = z.infer<typeof nodeAgentSnapshotSchema>

/** Which replica a call about `key` would reach, and why. */
export const nodeAgentLookupInputSchema = z.object({
    service: z.string().min(1),
    key: z.string().min(1).optional(),
})
export type NodeAgentLookupInput = z.infer<typeof nodeAgentLookupInputSchema>

export const nodeAgentLookupResultSchema = z.object({
    found: z.boolean(),
    replica: nodeAgentReplicaSchema.nullable(),
    reason: z
        .enum(['key-holder', 'local-node', 'affinity', 'least-loaded'])
        .nullable(),
})
export type NodeAgentLookupResult = z.infer<typeof nodeAgentLookupResultSchema>

/** A token a new node redeems to join the swarm. Shown once, signed, short-lived and single-use. */
export const nodeAgentJoinTokenInputSchema = z.object({
    ttlMs: z
        .number()
        .int()
        .positive()
        .max(60 * 60 * 1000)
        .default(15 * 60 * 1000),
    /** The node that may redeem it, when the issuer knows which one is joining. */
    nodeId: z.string().min(1).max(128).optional(),
})
export type NodeAgentJoinTokenInput = z.infer<
    typeof nodeAgentJoinTokenInputSchema
>

export const nodeAgentJoinTokenResultSchema = z.object({
    token: z.string(),
    expiresAt: z.number(),
})
export type NodeAgentJoinTokenResult = z.infer<
    typeof nodeAgentJoinTokenResultSchema
>

/**
 * What a node's overlay address admission came to (NET-059): the salt it settled on, the address, how many salts it
 * tried, and whether one was free. `attempts` of 1 is the clean case; `admitted: false` means every salt in the window
 * is held by a member with a lower id, and the node kept a contested address until an operator retries.
 */
export const nodeAgentOverlayAdmissionSchema = z.object({
    salt: z.number().int().nonnegative(),
    address: z.string().min(1),
    attempts: z.number().int().positive(),
    admitted: z.boolean(),
})
export type NodeAgentOverlayAdmission = z.infer<
    typeof nodeAgentOverlayAdmissionSchema
>
