import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The authorization catalogue as identity serves it to a peer: what every role grants and the epoch it was read at.
 *
 * It is `PermissionCatalogue` from `@deployer/auth/permissions` on the wire. `modes` and `killSwitch` are optional because a
 * reader that only needs the policy may ignore the rollout flags.
 */
export const authzCatalogueSnapshotSchema = z.object({
    epoch: z.number().int().min(0),
    roles: z.array(
        z.object({
            name: z.string(),
            permissions: z.array(z.string()),
        })
    ),
    modes: z.record(z.string(), z.enum(['shadow', 'enforce'])).optional(),
    killSwitch: z.literal('shadow').nullable().optional(),
})

export type AuthzCatalogueSnapshot = z.infer<
    typeof authzCatalogueSnapshotSchema
>

const catalogueOps = standard.zod(
    authzCatalogueSnapshotSchema,
    'authzCatalogueSnapshot'
)

/**
 * The role catalogue and its epoch (database-per-service).
 *
 * INTERNAL: a peer service asks identity, the single writer of the authz tables, instead of reading them. The call arrives
 * as a SYSTEM actor whose signed claim is addressed to `identity` and expires within a minute, so a process that merely
 * reaches identity's port cannot read the catalogue. The permissions a role grants describe what an attacker gains by
 * stealing an account with it, which is why this is not a public read.
 *
 * Every other service refreshes from it on the 30 s tick of `RoleCatalogueRefresher` (`SEC-055`); the epoch on the answer is
 * how a reader refuses a lagging replica's older catalogue.
 */
export const authzCatalogueSnapshotContract = catalogueOps
    .read()
    .path('/authz/catalogue-snapshot')
    .input(z.object({}))
    .output(authzCatalogueSnapshotSchema)
    .tags('Authz')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * The catalogue namespace identity serves to its peers.
 *
 * Deliberately NOT part of `identityContract`: that router is what the BFF delegates to the browser, and a peer-only
 * procedure has no business on the public edge. A peer binds THIS contract directly.
 */
export const authzCatalogueContract = oc.router({
    snapshot: authzCatalogueSnapshotContract,
})

export type AuthzCatalogueContract = typeof authzCatalogueContract
