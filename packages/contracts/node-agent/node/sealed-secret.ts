import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Node-scoped sealed secrets (NET-077), asked of the agent that runs on the node.
 *
 * The value never appears in the roster setting the fleet reads: that holds `{ciphertext, wraps}` only. This
 * procedure is served on the ADMIN door (unix socket, mode 0600) and needs the `nodeDoor` guard, so only the
 * node's own operator-facing processes (setup, the API tier, fleet) can ask for it. `entitled` says whether this
 * node holds a wrap; `value` is null when it does not, and never leaves the node otherwise.
 */
export const meshNodeSealedSecretSchema = z.object({
    id: z.string().min(1),
    purpose: z.string().min(1),
    /** Whether this node can open the current box: it holds a wrap AND its own key opens it. */
    entitled: z.boolean(),
    /** The plaintext, for an entitled node only. Null otherwise. */
    value: z.string().nullable(),
    /** The nodes the current box is wrapped for. Names only: never a key or a value. */
    recipients: z.array(z.string().min(1)),
    /** The roster setting's writer clock, or null when this node holds no such secret. */
    updatedAt: z.number().int().nonnegative().nullable(),
})

export type MeshNodeSealedSecret = z.infer<typeof meshNodeSealedSecretSchema>

const sealedSecretOps = standard.zod(
    meshNodeSealedSecretSchema,
    'meshNodeSealedSecret'
)

/** The sealed secret as this node can open it. Admin door only. */
export const meshNodeSealedSecretContract = sealedSecretOps
    .list()
    .path('/sealed-secrets')
    .input(z.object({ id: z.string().min(1).max(128) }))
    .output(meshNodeSealedSecretSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const meshNodeSealedSecretRevokeSchema = z.object({
    id: z.string().min(1),
    /** The node whose wrap was dropped. Its old box was already replaced under a new data key. */
    revokedNodeId: z.string().min(1),
    /** The nodes the replacement box is wrapped for. */
    recipients: z.array(z.string().min(1)),
    /** How many wraps the new box has. Zero means the secret now has no holder. */
    wraps: z.number().int().nonnegative(),
})

export type MeshNodeSealedSecretRevocation = z.infer<
    typeof meshNodeSealedSecretRevokeSchema
>

const sealedSecretRevokeOps = standard.zod(
    meshNodeSealedSecretRevokeSchema,
    'meshNodeSealedSecretRevoke'
)

/**
 * Removes a node's entitlement: re-seal under a NEW data key for every remaining recipient. Refused here when this
 * node cannot open the box (it holds no wrap), because it cannot re-seal what it cannot read. The replacement is
 * published as the same roster setting, so gossip carries it to the swarm.
 */
export const meshNodeRevokeSealedSecretContract = sealedSecretRevokeOps
    .create()
    .path('/sealed-secrets/revoke')
    .input((b) =>
        b.body(
            z.object({
                id: z.string().min(1).max(128),
                revokedNodeId: z.string().min(1),
            })
        )
    )
    .output(meshNodeSealedSecretRevokeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
