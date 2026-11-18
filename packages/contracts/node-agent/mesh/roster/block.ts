import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/** One node to exclude from this agent's mesh, by its mesh node id. */
export const meshRosterBlockInput = z.object({
    nodeId: z.string().min(1),
})

/**
 * One replicated roster block. `blocked: false` is the tombstone that lifts a block, not an absent entry: an unblock
 * has to outlive the block it replaces on every node, so it carries the newer stamp that wins the merge.
 */
export const meshBlockEntrySchema = z.object({
    nodeId: z.string().min(1).max(256),
    blocked: z.boolean(),
    /** The writer's clock, epoch ms: the newest entry per node id wins, in both directions. */
    updatedAt: z.number().int().nonnegative(),
    /** The member that wrote the entry; empty on a row migrated from a pre-replication blocklist. */
    by: z.string().max(256).default(''),
    /**
     * The distinct capable members that cosigned a catastrophic block, the writer included. Advisory in the same way a
     * cosign is: it travels on the shared-credential mesh. Per-member signing (NET-076) replaces it unchanged.
     */
    approvedBy: z.array(z.string().min(1).max(256)).max(64).default([]),
})

export type MeshBlockEntry = z.infer<typeof meshBlockEntrySchema>

export const meshRosterBlocklist = z.object({
    /** The nodes this agent currently excludes, in node id order. */
    blocked: z.array(z.string()),
})

const meshRosterBlockOps = standard.zod(meshRosterBlocklist, 'meshRosterBlock')

/**
 * Revokes a NODE, not a join token: its agents are dropped from the roster and nothing it gossips is absorbed. The
 * entry is replicated like a setting, so every member of the swarm cuts the same node off, and it stays cut off until an
 * unblock entry newer than it arrives.
 */
export const meshRosterBlockContract = meshRosterBlockOps
    .create()
    .path('/block')
    .input((b) => b.body(meshRosterBlockInput))
    .output(meshRosterBlocklist)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const meshRosterUnblockOps = standard.zod(
    meshRosterBlocklist,
    'meshRosterUnblock'
)

/** Lifts a block, swarm-wide: the node may be learned again the next time it gossips, and may join again. */
export const meshRosterUnblockContract = meshRosterUnblockOps
    .create()
    .path('/unblock')
    .input((b) => b.body(meshRosterBlockInput))
    .output(meshRosterBlocklist)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
