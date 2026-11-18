import z from 'zod/v4'

/**
 * The one exchange a node that holds no credential can make (F-10).
 *
 * A join token is a signed, short-lived, single-use grant that carries no secret. It is redeemed over plain HTTP against
 * the agent it names, which checks the signature with the swarm credential it holds, refuses a replay and a binding
 * mismatch, then hands the credential over once. The peer websocket stays closed to a node without a credential, so this
 * route is authenticated by the token itself.
 *
 * The reason union is the contract between the two agents: a joiner turns it into a typed error, never a message.
 */
export const joinTokenFaultSchema = z.enum([
    'malformed',
    'bad-signature',
    'expired',
    'revoked',
    'used',
    'wrong-node',
    'wrong-swarm',
    'unreachable',
    'blocked',
])
export type JoinTokenFault = z.infer<typeof joinTokenFaultSchema>

export const joinAdmissionRequestSchema = z.object({
    /** A signed token: 4 KiB is far above the minted length, and far below a payload. */
    token: z.string().min(1).max(4096),
    /** The node redeeming it. Bounds a token that was issued for one node to that node. */
    nodeId: z.string().min(1).max(128),
})
export type JoinAdmissionRequest = z.infer<typeof joinAdmissionRequestSchema>

export const joinAdmissionResultSchema = z.object({
    /** The swarm credential, in force as this agent knows it. The responder is a member; the token proves the right to it. */
    secret: z.string().min(1).max(256),
    swarmId: z.string().min(1).max(128),
    /** Until when the previous secret is still accepted, in epoch ms (0 outside a rotation). */
    validUntil: z.number().int().nonnegative(),
    /** When the current secret was installed: the rotation epoch. */
    epoch: z.number().int().nonnegative(),
})
export type JoinAdmissionResult = z.infer<typeof joinAdmissionResultSchema>

export const joinAdmissionFailureSchema = z.object({
    reason: joinTokenFaultSchema,
})
export type JoinAdmissionFailure = z.infer<typeof joinAdmissionFailureSchema>
