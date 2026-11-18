import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { meshAdmissionScopeSchema } from './member-admission'

export const meshTokenInput = z.object({
    /** How long the token can be redeemed. Short: it is a grant to get in, not a membership. */
    ttlMs: z
        .number()
        .int()
        .positive()
        .max(60 * 60 * 1000)
        .default(15 * 60 * 1000),
    /**
     * The node that may redeem it. Omitted only when the issuer does not know it yet (the setup wizard invites a node
     * that has not introduced itself): the token is then swarm-scoped but still signed, short-lived and single-use.
     */
    nodeId: z.string().min(1).max(128).optional(),
    /**
     * What the redeemer becomes (NET-075). A `node` joins the swarm; an `operator` is a laptop that reaches the private
     * lane and vanishes at `expiresAt`. Defaulted so an older caller still issues a node token.
     */
    kind: z.enum(['node', 'operator']).default('node'),
    /** What an operator may reach. A node admission is unscoped; an operator defaults to the private lane. */
    scope: meshAdmissionScopeSchema,
})

export const meshTokenOutput = z.object({
    /** Hand this to the node that should join. Shown once; it is spent the first time it is redeemed. */
    token: z.string(),
    expiresAt: z.number(),
})

const meshTokenOps = standard.zod(meshTokenOutput, 'meshToken')

/**
 * How a new node is added to a swarm: an agent that is already in it (or a standalone one, which becomes the first node
 * of a new swarm) issues a token, and the new node redeems it with `roster.join`. The token carries no secret — it is
 * signed with one the swarm holds, bounded in time, bound to the node when the issuer knows it, and single-use.
 *
 * No node is ever pre-wired with a secret through its environment.
 */
export const meshTokenContract = meshTokenOps
    .create()
    .path('/token')
    .input((b) => b.body(meshTokenInput))
    .output(meshTokenOutput)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
