import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { meshBlockEntrySchema } from './block'
import { agentInfoSchema } from './exchange'

/**
 * One member's state in this agent's roster, with the reason for it (F-26). `lastSeenAt` is null for a member learned
 * through someone else; `live` means an exchange completed within the roster TTL; `stale` means it has not (it is
 * dropped at the next round); `unreachable` means a direct link failed and the negative cache still holds it.
 */
export const meshAgentPresenceSchema = z.object({
    nodeId: z.string().min(1),
    lastSeenAt: z.number().int().nonnegative().nullable(),
    status: z.enum(['live', 'stale', 'unreachable']),
    reason: z.string().max(256).nullable(),
})

export const meshViewOutput = z.object({
    /** This agent: its node and where it says it can be reached. */
    self: agentInfoSchema,
    /** Every other agent it knows of. */
    agents: z.array(agentInfoSchema),
    /**
     * The same members, with their state and the reason for it. Defaulted so a reader of an older agent's view still
     * parses; a pruned member is in neither list.
     */
    presence: z.array(meshAgentPresenceSchema).default([]),
    /** The members this agent currently refuses, with who blocked them and when. Defaulted for an older agent. */
    blocked: z.array(meshBlockEntrySchema).default([]),
})

const meshViewOps = standard.zod(meshViewOutput, 'meshView')

/** What this agent knows of the swarm, read-only: the dashboard's picture of the nodes. Teaches the agent nothing. */
export const meshViewContract = meshViewOps
    .list()
    .path('/view')
    .input(z.object({}))
    .output(meshViewOutput)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
