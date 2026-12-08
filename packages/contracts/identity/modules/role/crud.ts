import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { roleSchema, roleScopeSchema } from './schema'

/** A role name is stored in `user.role`, so it is a stable slug, not a label. */
export const roleNameSchema = z
    .string()
    .min(2)
    .max(32)
    .regex(
        /^[a-z][a-z0-9_-]*$/,
        'lowercase letters, digits, - and _, starting with a letter'
    )

const roleBodySchema = z.object({
    name: roleNameSchema,
    /** `global` is the platform level; the rest bind the role to one resource kind. */
    scope: roleScopeSchema.default('global'),
    /** One project/environment/node id; null means "assignable anywhere at its scope". */
    resourceId: z.string().min(1).max(128).nullable().default(null),
    rank: z.coerce.number().int().min(-1).max(10).default(0),
    label: z.string().min(2).max(64),
    description: z.string().max(280).nullable().default(null),
    color: z.string().max(32).nullable().default(null),
    /** Catalog permission strings; the service refuses any the actor does not hold itself. */
    permissions: z.array(z.string().min(3)).max(200),
})

const roleOps = standard.zod(roleSchema, 'role')

/**
 * Create a custom role (`role:write`).
 *
 * The service caps it twice: the rank must be BELOW the creator's, and every permission must
 * already be the creator's AT THE ROLE'S SCOPE. A project role can never hold a platform-admin
 * capability even when its creator does.
 */
export const roleCreateContract = roleOps
    .create()
    .path('/roles')
    .input((b) => b.body(roleBodySchema))
    .output(roleSchema)
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Edit a custom role (`role:write`).
 *
 * The name is immutable: it is what `user.role` stores, so renaming would orphan every account
 * holding it. A system role cannot be edited at all — re-seed the code instead. A role with live
 * assignments cannot change its scope or resource until those assignments are moved.
 */
export const roleUpdateContract = roleOps
    .patch()
    .path('/roles/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(roleBodySchema.omit({ name: true }).partial())
    )
    .output(roleSchema)
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Delete a custom role (`role:write`).
 *
 * Refused while an account or a live assignment still holds it: deleting a role out from under a
 * user would leave a grant naming a role that no longer exists, and the next capability check
 * would silently deny everything.
 */
export const roleDeleteContract = roleOps
    .delete()
    .path('/roles/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('Roles')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
