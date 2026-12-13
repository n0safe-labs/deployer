import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * This node, as its own agent keeps it.
 *
 * Two ids, two meanings: `agentId` is the agent's own identity on the mesh, generated on its first boot; `nodeId` is the
 * platform node id (the one the global database's `cluster_nodes` row is keyed by), written when the node is configured.
 * Before that write there is no platform id at all — nothing invents one, and nothing reads one from the environment.
 *
 * The config mirrors the `node_config` row: the agent owns the node's local database, so the services of the node read
 * and write it here instead of opening the SQLite file themselves.
 *
 * Served only on the node door (the agent's unix socket): a node's configuration is not a peer's business.
 */
export const meshNodeSetupStateSchema = z.enum([
    'not_started',
    'setup_in_progress',
    'setup_done',
    'upgrade_pending',
    'upgrade_in_progress',
    'upgrade_failed',
])

export const meshNodeSwarmConfigSchema = z.object({
    mode: z.enum(['create', 'join']),
    policy: z.enum(['auto', 'manager', 'worker']),
    advertiseAddr: z.string().nullable(),
    joinToken: z.string().nullable(),
    joinAddrs: z.array(z.string().min(1)),
})

export const meshNodeScanConfigSchema = z.object({
    autoScan: z.boolean(),
    scanners: z.array(z.enum(['trivy', 'grype', 'dive'])),
})

/** The node's mesh wiring: what peers reach this node on, and how strictly it trusts them. Null until configured. */
export const meshNodeMeshConfigSchema = z.object({
    nodeServerUrl: z.string().nullable(),
    bootstrapPeers: z.string().nullable(),
    syncIntervalMs: z.number(),
    /** A decimal string, as stored: the ratio is compared exactly, not through a float round-trip. */
    trustStrictMinAckRatio: z.string(),
    trustStrictMaxAckAgeSeconds: z.number(),
    trustStrictRolloutWaveSize: z.number(),
    trustStrictAutoRollback: z.boolean(),
    controlEnvelopeTrustRequired: z.boolean(),
})

/** The node's persisted configuration: the `node_config` row, minus what the agent owns itself. */
export const meshNodeConfigSchema = z.object({
    /** The platform node id, assigned when the node is configured (a UUID). Null on an unconfigured node. */
    nodeId: z.uuid().nullable(),
    strategy: z.enum(['local', 'remote']),
    setupState: meshNodeSetupStateSchema,
    /** The deployer version at setup, and at the last successful upgrade. */
    deployerVersion: z.string().nullable(),
    upgradedAtVersion: z.string().nullable(),
    databaseUrl: z.string().nullable(),
    databaseProvisioning: z.enum(['local', 'external']).nullable(),
    /** The peer addresses this node bootstraps from, in order. */
    meshUrlsSnapshot: z.array(z.string()),
    swarmConfig: meshNodeSwarmConfigSchema.nullable(),
    /** Long-lived peer service token issued by a remote mesh, and when it stops being accepted. */
    peerServiceToken: z.string().nullable(),
    peerServiceTokenExpiresAt: z.string().nullable(),
    /**
     * The platform secret and when this node adopted it, which generation it is, and the earlier generations still accepted
     * (SEC-101). Deliberately NOT defaulted here: this schema also types the configure PATCH (`.partial()`), where a default
     * would turn "not named" into "reset to null" and wipe the secret. A record written before these fields existed is
     * completed where it is read (`withLegacyDefaults`).
     */
    platformSecret: z.string().nullable(),
    platformSecretUpdatedAt: z.string().nullable(),
    platformSecretGeneration: z.number().int().positive(),
    platformSecretPrevious: z.array(
        z.object({
            generation: z.number().int().positive(),
            value: z.string().min(1),
        })
    ),
    scanConfig: meshNodeScanConfigSchema.nullable(),
    /** The node's mesh wiring, once something configured it. Null on an unconfigured node. */
    mesh: meshNodeMeshConfigSchema.nullable(),
    postSetupFlags: z.record(z.string(), z.string()).nullable(),
    /** ISO-8601, set once when the node is first configured. */
    configuredAt: z.string().nullable(),
    /** ISO-8601, the agent's clock at the last write. */
    updatedAt: z.string(),
})

/**
 * A stored record completed with what older agents never wrote: the platform secret fields, empty and at generation 1. The one
 * place a read is made tolerant, so a patch is never given a default it did not ask for.
 */
export function withLegacyDefaults(stored: unknown): unknown {
    return typeof stored === 'object' && stored !== null
        ? {
              platformSecret: null,
              platformSecretUpdatedAt: null,
              platformSecretGeneration: 1,
              platformSecretPrevious: [],
              ...stored,
          }
        : stored
}

export const meshNodeStateSchema = z.object({
    /** The agent's own identity on the mesh, generated on its first boot. Not the platform node id. */
    agentId: z.string().min(1),
    /** False until `node.configure` has written a config: a node that is running but not yet set up. */
    configured: z.boolean(),
    config: meshNodeConfigSchema.nullable(),
})

export const meshNodeStatePublicSchema = z.object({
    agentId: z.string().min(1),
    configured: z.boolean(),
    nodeId: z.uuid().nullable(),
    setupState: meshNodeSetupStateSchema.nullable(),
    strategy: z.enum(['local', 'remote']).nullable(),
})

export type MeshNodeConfig = z.infer<typeof meshNodeConfigSchema>
export type MeshNodeMeshConfig = z.infer<typeof meshNodeMeshConfigSchema>
export type MeshNodeState = z.infer<typeof meshNodeStateSchema>
export type MeshNodeStatePublic = z.infer<typeof meshNodeStatePublicSchema>

const meshNodeStateOps = standard.zod(meshNodeStateSchema, 'meshNodeState')
const meshNodeStatePublicOps = standard.zod(
    meshNodeStatePublicSchema,
    'meshNodeStatePublic'
)

/** This node's own record, as its agent holds it. Read-only. */
export const meshNodeStateContract = meshNodeStateOps
    .list()
    .path('/state')
    .input(z.object({}))
    .output(meshNodeStateSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** This node's public facts, as its agent holds them. Read-only. */
export const meshNodeStatePublicContract = meshNodeStatePublicOps
    .list()
    .path('/state-public')
    .input(z.object({}))
    .output(meshNodeStatePublicSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
