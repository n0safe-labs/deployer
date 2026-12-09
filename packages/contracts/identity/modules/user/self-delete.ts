import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

const selfDeleteResultSchema = z.object({ deleted: z.literal(true) })

/** The explicit refusal gate: deletion that cascades owned work must be acknowledged. */
export const selfDeleteInputSchema = z.object({
    /**
     * True only after the caller has seen the owned-resource counts and accepted their removal. Omitting it keeps the
     * safe default: an account that still owns groups, projects, environments, variables or templates is refused.
     */
    acknowledgeOwnedResources: z.boolean().optional(),
})

const selfOps = standard.zod(selfDeleteResultSchema, 'selfDelete')

/**
 * Delete the CALLER'S account (`AUTH-032`).
 *
 * Scoped to the session, so there is no id to point at someone else, and it requires a fresh passkey proof: deleting an
 * account ends it, and the request must come from the person behind it rather than from a walked-away tab. The service
 * refuses when the caller is the last platform super admin — a lockout is not a deletion.
 *
 * Deletion also cascades through groups, projects, environments, variables and templates the caller owns. When any
 * exist, the service refuses with a typed conflict carrying the counts until `acknowledgeOwnedResources` is true. The
 * console reads the same counts from `selfOwnedResources` before it offers the confirmation.
 *
 * The user row cascades to its sessions, accounts and keys, so a later sign-in cannot resurrect any of them.
 */
export const selfDeleteContract = selfOps
    .create()
    .path('/me/delete')
    .input(selfDeleteInputSchema)
    .output(selfDeleteResultSchema)
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
