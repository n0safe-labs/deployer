import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { meshBlockEntrySchema } from '../mesh/roster/block'

/**
 * This node's mesh, as its agent sees it: whether the overlay interface is up, and what the kernel knows about the peers.
 *
 * The answer the old control API served on `GET /v1/status`. `interfaceUp` and the handshakes are facts about the
 * kernel, so they are read from it at ask time; the addresses come from the roster, which is why a peer without an
 * overlay is still listed (with nulls) rather than hidden.
 */
/**
 * How this node's traffic reaches one peer, as one state rather than a pair of booleans.
 *
 * `trying` means an overlay endpoint exists and no handshake has completed yet; `unreachable` means a direct attempt
 * failed and is remembered, so the next call forwards. `unknown` is a peer with no overlay identity (nothing to dial
 * yet) or an agent that predates this field: never a quiet `false`.
 */
export const meshNodePeerPathSchema = z.enum([
    'direct',
    'relayed',
    'unreachable',
    'trying',
    'unknown',
])

export const meshNodeStatusPeerSchema = z.object({
    nodeId: z.string().min(1),
    meshAddress: z.string().nullable(),
    endpoint: z.string().nullable(),
    /** Null until WireGuard has completed a handshake with this peer, or when the interface is absent. */
    latestHandshakeAt: z.number().nullable(),
    /** Defaulted so an agent that predates the field still parses; `unknown` is the honest answer then. */
    path: meshNodePeerPathSchema.default('unknown'),
})

export const meshNodeLoadSchema = z.object({
    /** Mean event-loop delay in the sample window, milliseconds. */
    eventLoopLagMs: z.number(),
    /** Bytes the agent's sockets moved in the last second, both directions. */
    bytesPerSecond: z.number(),
    /** Streams the agent is currently carrying. */
    openStreams: z.number().int(),
})

export const meshNodeRelaySchema = z.object({
    /** Calls handed to another agent because the direct link failed. */
    forwarded: z.number().int().nonnegative(),
    /** Calls with no direct link and no next hop left: the target was unreachable from this agent. */
    noRoute: z.number().int().nonnegative(),
    /** Direct links that failed at the transport, and are remembered as unreachable for a while. */
    unreachable: z.number().int().nonnegative(),
    /** Datagrams this member forwarded between two peers over its UDP relay. Defaulted for older agents. */
    udpRelayed: z.number().int().nonnegative().default(0),
    /** Datagrams this member's UDP relay dropped (rate cap, no target endpoint, client cap). */
    udpDropped: z.number().int().nonnegative().default(0),
})

/**
 * Whether this node has an overlay at all, kept separate from whether its interface is up.
 *
 * `unconfigured` is a node that has never applied the dataplane (no stored identity); `down` is a node whose identity
 * exists but whose kernel interface does not; `up` is both. `unknown` is what an older agent reports.
 */
export const meshNodeOverlayStateSchema = z.enum([
    'up',
    'down',
    'unconfigured',
    'unknown',
])

/**
 * What this node's overlay address admission came to (NET-059), against the roster as it stands at ask time: how many
 * salts the first free address took, and whether one was free at all.
 *
 * `attempts` of 1 is the clean case. `admitted: false` means every salt in the window is held by a lower node id, so the
 * node keeps a contested address: `node.retryOverlayAdmission` (operator action) settles from the next salt.
 */
export const meshNodeOverlayAdmissionSchema = z.object({
    salt: z.number().int().nonnegative(),
    address: z.string().min(1),
    attempts: z.number().int().positive(),
    admitted: z.boolean(),
})

export const meshNodeStatusSchema = z.object({
    /** The agent's own identity on the mesh (not the platform node id). */
    agentId: z.string().min(1),
    /** The swarm this node belongs to, or null while it is standalone. */
    swarmId: z.string().nullable(),
    /**
     * The build this agent runs, as its deployment named it (`NODE_AGENT_VERSION`). Defaulted to `""` so the status of an
     * agent that predates version reporting still parses; `""` means "not declared", never a value to compare.
     */
    version: z.string().default(''),
    /**
     * Where this agent says peers reach it: its websocket URL, whose host is the one a service on this node advertises
     * so its replicas resolve. Defaulted to `""` so the status of an agent that predates the field still parses; `""`
     * means "not advertised", never a dialable address.
     */
    advertiseAddress: z.string().default(''),
    /** What the agent is carrying right now: the lease policy's own sample. */
    load: meshNodeLoadSchema,
    /**
     * What the relay has done since it started: forwarded calls, routes it could not find, links it found dead. Defaulted
     * so the status of an agent that predates the counters still parses.
     */
    relay: meshNodeRelaySchema.default({
        forwarded: 0,
        noRoute: 0,
        unreachable: 0,
        udpRelayed: 0,
        udpDropped: 0,
    }),
    /** Whether the kernel has the overlay interface. Kept for older readers; `overlayState` says why. */
    interfaceUp: z.boolean(),
    /** `up`/`down`/`unconfigured` — or `unknown` from an agent that predates the field. */
    overlayState: meshNodeOverlayStateSchema.default('unknown'),
    meshAddress: z.string().nullable(),
    /** Null when no overlay identity is stored: there is no listener to name, which is not port 51820. */
    listenPort: z.number().int().nullable().default(null),
    /**
     * The endpoint peers are told to dial (`host:port`), as the last overlay pass stored it. Null when the node has no
     * overlay identity yet. Defaulted so the status of an agent that predates the field still parses.
     */
    endpoint: z.string().min(1).nullable().default(null),
    /**
     * The addresses the deployment declared for this node (`MESH_DECLARED_ADDRESSES`), verbatim. Defaulted to `[]` so an
     * agent that predates declared addresses still parses.
     */
    declaredAddresses: z.array(z.string().min(1)).default([]),
    /**
     * Whether the endpoint in use is one of `declaredAddresses`. `false` with a non-empty list is the refused or
     * superseded case: the operator declared an address the agent is not advertising (NET-057).
     */
    declaredAddressInUse: z.boolean().default(false),
    /** The overlay address last admission settles on (NET-059). Null on an agent that predates the field. */
    overlayAdmission: meshNodeOverlayAdmissionSchema.nullable().default(null),
    peers: z.array(meshNodeStatusPeerSchema),
    /**
     * The members this node refuses, with who blocked them and when. Replicated, so every member of the swarm cuts the
     * same node off. Defaulted so the status of an agent that predates replicated blocks still parses.
     */
    blocked: z.array(meshBlockEntrySchema).default([]),
})

export type MeshNodeStatus = z.infer<typeof meshNodeStatusSchema>
export type MeshNodeStatusPeer = z.infer<typeof meshNodeStatusPeerSchema>
export type MeshNodeRelayCounters = z.infer<typeof meshNodeRelaySchema>
export type MeshNodeOverlayState = z.infer<typeof meshNodeOverlayStateSchema>
export type MeshNodePeerPath = z.infer<typeof meshNodePeerPathSchema>

const meshNodeStatusOps = standard.zod(meshNodeStatusSchema, 'meshNodeStatus')

/** This node's mesh state. Read-only. */
export const meshNodeStatusContract = meshNodeStatusOps
    .list()
    .path('/status')
    .input(z.object({}))
    .output(meshNodeStatusSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
