import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Revoking a join token before it expires.
 *
 * The operator holds the token (it is shown once, when it is issued), so the token is the proof it may be revoked: the
 * agent verifies its signature, records its `jti` as revoked, and both `roster.check` and a redemption refuse it from
 * then on. Gossip carries the revocation to the rest of the swarm. Revoking an expired token is a no-op record that
 * ages out, which keeps the call idempotent; a token whose signature this swarm did not make is refused.
 */
export const meshRevokeInput = z.object({
    token: z.string().min(1).max(4096),
})

export const meshRevokeOutput = z.object({
    revoked: z.boolean(),
})

const meshRevokeOps = standard.zod(meshRevokeOutput, 'meshRevoke')

export const meshRevokeContract = meshRevokeOps
    .create()
    .path('/revoke')
    .input((b) => b.body(meshRevokeInput))
    .output(meshRevokeOutput)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
