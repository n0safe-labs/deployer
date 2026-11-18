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
     * The build the member's agent runs, from its `deployer.agent-version` label (NET-047). Optional so a node whose API
     * has not published it yet — and the fixtures that predate it — stay valid; empty/absent means "not reported".
     */
    version: z.string().optional(),
})
export type NodeAgentNode = z.infer<typeof nodeAgentNodeSchema>

export const nodeAgentNodesResultSchema = z.object({
    items: z.array(nodeAgentNodeSchema),
})
export type NodeAgentNodesResult = z.infer<typeof nodeAgentNodesResultSchema>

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
