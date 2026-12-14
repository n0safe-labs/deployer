import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    nodeAgentLookupInputSchema,
    nodeAgentLookupResultSchema,
    nodeAgentNodeSchema,
    nodeAgentOverlayAdmissionSchema,
    nodeAgentScopeSchema,
    nodeAgentSnapshotQuerySchema,
} from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Mesh view — screen-shaped reads of the swarm as the mesh agent reports it.
 *
 * The fleet service owns the agents and the directory; these procedures are the
 * BFF's contract for the mesh screens: peers, the live topology, this node's
 * status and a resource lookup. None carries a join token, an admission secret
 * or any other credential.
 */

/** How a peer is reached, as the overlay link describes it. */
export const meshPeerLinkPathSchema = z.enum([
    'self',
    'direct',
    'trying',
    'relay',
    'passive',
])
export type MeshPeerLinkPath = z.output<typeof meshPeerLinkPathSchema>

export const meshPeerStateSchema = z.enum([
    'online',
    'stale',
    'offline',
    'unknown',
])
export type MeshPeerState = z.output<typeof meshPeerStateSchema>

export const meshPeerSchema = z.object({
    nodeId: z.string().min(1),
    /** Null for a node without an agent: there is no overlay address to show. */
    address: z.string().nullable(),
    local: z.boolean(),
    isSelf: z.boolean(),
    version: z.string().nullable(),
    replicas: z.number().int().nonnegative(),
    /** The highest load among the node's replicas; null when it runs none. */
    load: z.number().min(0).max(1).nullable(),
    /** Allowed to be null when `lastSeenAt` is null: never seen, no link known. */
    link: meshPeerLinkPathSchema.nullable(),
    lastSeenAt: z.string().nullable(),
    latestHandshakeAt: z.string().nullable(),
    stale: z.boolean(),
    state: meshPeerStateSchema,
})
export type MeshPeer = z.output<typeof meshPeerSchema>

/** The sources the peer list is composed from; `links` when the links could not be read. */
export const meshPeersSourceSchema = z.enum(['links'])
export type MeshPeersSource = z.output<typeof meshPeersSourceSchema>

export const meshPeersSchema = z.object({
    peers: z.array(meshPeerSchema),
    scope: nodeAgentScopeSchema.nullable(),
    /** True when the mesh agent answered. */
    available: z.boolean(),
    health: z.enum(['healthy', 'degraded', 'unavailable']).nullable(),
    error: z.string().nullable(),
    notChecked: z.array(meshPeersSourceSchema),
    generatedAt: z.string(),
})
export type MeshPeers = z.output<typeof meshPeersSchema>

export const meshTopologyNodeSchema = z.object({
    nodeId: z.string().min(1),
    address: z.string().nullable(),
    local: z.boolean(),
    isSelf: z.boolean(),
    version: z.string().nullable(),
    replicas: z.number().int().nonnegative(),
    load: z.number().min(0).max(1).nullable(),
})
export type MeshTopologyNode = z.output<typeof meshTopologyNodeSchema>

export const meshTopologyReplicaSchema = z.object({
    service: z.string(),
    replicaId: z.string(),
    nodeId: z.string(),
    /** 0 (idle) to 1 (saturated). */
    load: z.number().min(0).max(1),
    keys: z.array(z.string()),
})
export type MeshTopologyReplica = z.output<typeof meshTopologyReplicaSchema>

export const meshTopologySchema = z.object({
    generatedAt: z.string(),
    nodes: z.array(meshTopologyNodeSchema),
    replicas: z.array(meshTopologyReplicaSchema),
    /** True when the mesh agent answered; false is unknown, not an empty swarm. */
    available: z.boolean(),
    error: z.string().nullable(),
    scope: nodeAgentScopeSchema.optional(),
})
export type MeshTopology = z.output<typeof meshTopologySchema>

export const meshLocalSchema = z.object({
    node: nodeAgentNodeSchema,
    /** Null when this node has no overlay admission yet. */
    overlay: nodeAgentOverlayAdmissionSchema.nullable(),
    mesh: z
        .object({
            available: z.boolean(),
            health: z.enum(['healthy', 'degraded', 'unavailable']).nullable(),
            interfaceUp: z.boolean(),
            address: z.string().nullable(),
            listenPort: z.number().int().nullable(),
            lastGossipAt: z.string().nullable(),
            lastError: z.string().nullable(),
        })
        .nullable(),
    /** Why the mesh slice is null. */
    meshError: z.string().nullable(),
})
export type MeshLocal = z.output<typeof meshLocalSchema>

const meshPeersOps = standard.zod(meshPeersSchema, 'meshPeers')
const meshTopologyStreamOps = standard.zod(
    meshTopologySchema,
    'meshTopologyStream'
)
const meshLocalOps = standard.zod(meshLocalSchema, 'meshLocal')
const meshLookupOps = standard.zod(nodeAgentLookupResultSchema, 'meshLookup')

export const meshViewPeersContract = meshPeersOps
    .list()
    .path('/fleet/mesh/peers')
    .input((b) => b.query(nodeAgentSnapshotQuerySchema))
    .output(meshPeersSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const meshViewTopologyStreamContract = meshTopologyStreamOps
    .list()
    .path('/fleet/mesh/topology/stream')
    .input((b) => b.query(nodeAgentSnapshotQuerySchema))
    .output((b) => b.observable(meshTopologySchema))
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const meshViewLocalContract = meshLocalOps
    .list()
    .path('/fleet/mesh/local')
    .input(z.object({}))
    .output(meshLocalSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const meshViewLookupContract = meshLookupOps
    .create()
    .path('/fleet/mesh/lookup')
    .input((b) => b.body(nodeAgentLookupInputSchema))
    .output(nodeAgentLookupResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffMeshViewContract = oc.router({
    local: meshViewLocalContract,
    peers: meshViewPeersContract,
    topologyStream: meshViewTopologyStreamContract,
    lookup: meshViewLookupContract,
})
