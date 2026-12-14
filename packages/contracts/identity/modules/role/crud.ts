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

/**
 * The role fields, without create-time defaults.
 *
 * The defaults belong to CREATE only. A patch is the caller's delta: an absent field must stay
 * absent all the way to the repository, or a label-only edit silently resets rank/scope.
 */
const roleFields = {
    /** `global` is the platform level; the rest bind the role to one resource kind. */
    scope: roleScopeSchema,
    /** One project/environment/node id; null means "assignable anywhere at its scope". */
    resourceId: z.string().min(1).max(128).nullable(),
    rank: z.coerce.number().int().min(-1).max(10),
    label: z.string().min(2).max(64),
    description: z.string().max(280).nullable(),
    color: z.string().max(32).nullable(),
    /** Catalog permission strings; the service refuses any the actor does not hold itself. */
    permissions: z.array(z.string().min(3)).max(200),
}

/** The create body: the same fields, with the defaults a new role starts from. */
export const roleBodySchema = z.object({
    name: roleNameSchema,
    scope: roleFields.scope.default('global'),
    resourceId: roleFields.resourceId.default(null),
    rank: roleFields.rank.default(0),
    label: roleFields.label,
    description: roleFields.description.default(null),
    color: roleFields.color.default(null),
    permissions: roleFields.permissions,
    /**
     * The template slug this role is cloned from, recorded as provenance. The
     * `permissions` above remain the resolved set the editor submitted (the
     * template's permissions as possibly edited); the slug is never re-expanded.
     * Null when the role is built by hand. Create-time only — not patchable.
     */
    template: z.string().min(1).max(64).nullable().default(null),
})

/**
 * The patch body: EVERY field optional and NO defaults, so `{ label: 'Ops' }` parses to exactly
 * `{ label: 'Ops' }`. `.partial()` on the create body would keep its defaults and inject them on a
 * label-only PATCH; that is the defect this schema exists to prevent.
 */
export const rolePatchBodySchema = z.object({
    scope: roleFields.scope.optional(),
    resourceId: roleFields.resourceId.optional(),
    rank: roleFields.rank.optional(),
    label: roleFields.label.optional(),
    description: roleFields.description.optional(),
    color: roleFields.color.optional(),
    permissions: roleFields.permissions.optional(),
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
        b.params(z.object({ id: z.uuid() })).body(rolePatchBodySchema)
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
