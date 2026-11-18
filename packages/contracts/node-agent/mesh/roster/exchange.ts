import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { replicaSchema } from '../directory/replica'

import { meshRosterEventSchema } from './audit'
import { meshBlockEntrySchema } from './block'
import { rosterCheckpointSchema } from './checkpoint'
import { agentAdmissionSchema } from './member-admission'
import { meshSettingSchema } from './setting'

/**
 * What a node needs to be reachable over the WireGuard overlay: its public key, its address inside the overlay, and the
 * endpoint the other nodes dial. Null on a node whose agent has no overlay yet (no keys, no kernel interface): the node
 * still takes part in the mesh by address, it just does not join the encrypted network.
 */
export const agentOverlaySchema = z.object({
    wireguardKey: z.string().min(1),
    meshAddress: z.string().min(1),
    /** `host:port` of this node's WireGuard listener. */
    endpoint: z.string().min(1),
    listenPort: z.number().int().min(1).max(65_535),
})

/**
 * The most labels one node may publish, and the longest key and value: a label is a routing hint, not a payload, so a
 * peer that sends more is refused at the contract rather than stored.
 */
const MAX_LABELS = 32

/** An agent as the others reach it: its node, where its websocket answers, and its overlay identity when it has one. */
export const agentInfoSchema = z.object({
    nodeId: z.string().min(1),
    /** A websocket URL, or a bare `host:port`: bounded so a peer cannot make this agent store an unbounded string. */
    address: z.string().min(1).max(2048),
    overlay: agentOverlaySchema.nullable(),
    /**
     * Facts about the node, published by its own services (`node.labels` writes them, the API sets `deployer.node-id`).
     * Defaulted so an agent that predates labels still parses.
     */
    labels: z
        .record(z.string().max(64), z.string().max(256))
        .refine(
            (labels) => Object.keys(labels).length <= MAX_LABELS,
            `at most ${String(MAX_LABELS)} labels`
        )
        .default({}),
    /**
     * The Ed25519 public key (SPKI PEM) this agent signs its replicated settings with, so every receiver can verify
     * that the `writer` named on a setting really signed it. Optional so an agent that predates signing still parses.
     */
    signingKey: z.string().max(1024).optional(),
    /**
     * The peers this agent had a FRESH WireGuard handshake with at its last overlay pass (NET-073).
     *
     * Advisory, unsigned, and bounded: a relay candidate must be fresh to BOTH sides of the path, and a member that lies
     * only makes the path it advertises fail. Defaulted so an agent that predates the field still parses.
     */
    freshLinks: z.array(z.string().min(1).max(256)).max(512).default([]),
    /**
     * The admission this member holds (NET-075): its kind, scope and expiry. Absent on a node that joined before
     * admissions existed, which is a full node. Every receiver checks `expiresAt` against its own clock, so an expired
     * guest is dropped from the roster without anyone revoking it.
     */
    admission: agentAdmissionSchema.optional(),
    /**
     * When the agent that built this view last completed an exchange with the member (epoch ms). Absent when it only
     * knows of the member through someone else: a roster entry is not evidence that the node is alive (NET-072).
     */
    lastSeenAt: z.number().int().nonnegative().optional(),
})

/**
 * A join token this swarm refuses, with the reason it refuses it. `expiresAt` is the token's own expiry, so every agent
 * can drop the entry for good once it is past: the list is bounded by what was actually issued, never by time.
 */
export const meshJoinTokenRejectionSchema = z.object({
    jti: z.string().min(1).max(128),
    kind: z.enum(['revoked', 'used']),
    expiresAt: z.number().int().nonnegative(),
})

export type MeshJoinTokenRejection = z.infer<
    typeof meshJoinTokenRejectionSchema
>

/**
 * What an agent knows, sent to a peer and answered with the peer's own: the replicas it has, and the agents it can
 * reach. Gossip is symmetric, so one exchange teaches both sides, and an agent that only knows one seed learns the
 * rest of the mesh from it.
 */
export const meshRosterView = z.object({
    from: agentInfoSchema,
    /** Bounded: a peer's view is a gossip payload, and gossip is pushed to every agent of the swarm. */
    replicas: z.array(replicaSchema).max(512),
    agents: z.array(agentInfoSchema).max(512),
    /**
     * Replicated settings (`node.doors` first). The merge is a total order per key: `revision`, then `updatedAt`, then
     * `writer`. Defaulted for an older agent's view.
     */
    settings: z.array(meshSettingSchema).max(256).default([]),
    /**
     * The roster's replicated blocks, tombstones included: `blocked: false` is the unblock that lifts a block on every
     * member. Newest `updatedAt` per node id wins. Defaulted for an agent that predates replicated blocks.
     */
    blocks: z.array(meshBlockEntrySchema).max(512).default([]),
    /**
     * The audit entries this agent holds (NET-078). Grow-only: an entry is stored once and never edited, so a receiver
     * only adds the ones it does not have. Optional so a view from an agent that predates the trail still parses.
     */
    events: z.array(meshRosterEventSchema).max(512).optional(),
    /**
     * When the sender installed the credential it is on. A receiver whose epoch is behind fetches `roster.credential`
     * from the sender and adopts it, which is how a node that missed a rotation converges inside the grace window.
     */
    credentialEpoch: z.number().int().nonnegative().default(0),
    /**
     * The join tokens this agent refuses: revoked by an operator, or already spent by a redemption (F-10). Gossiped so a
     * replay is refused by the whole swarm, not only by the agent that first saw it. Bounded; expired entries are dropped
     * by each agent, and an agent that predates the field simply sends none.
     */
    joinTokenRejections: z
        .array(meshJoinTokenRejectionSchema)
        .max(512)
        .default([]),
    /**
     * The sender's signed checkpoint of the state above (NET-076), when it has one. A receiver verifies the signature
     * against the sender's `signingKey` and keeps it as its newest checkpoint; it is what lets a node that joins later
     * check the history it receives, and the fence that refuses a backdated setting. Optional for an older agent.
     */
    checkpoint: rosterCheckpointSchema.nullable().optional(),
})

export type AgentOverlay = z.infer<typeof agentOverlaySchema>
export type AgentInfo = z.infer<typeof agentInfoSchema>
export type MeshRosterView = z.infer<typeof meshRosterView>

const meshRosterOps = standard.zod(agentInfoSchema, 'meshRoster')

export const meshRosterExchangeContract = meshRosterOps
    .create()
    .path('/exchange')
    .input((b) => b.body(meshRosterView))
    .output(meshRosterView)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
