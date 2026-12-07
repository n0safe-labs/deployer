import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { groupAckSchema, groupEnvKindSchema, groupIdSchema } from '../group'

/**
 * Who may do what on a group (CONTRACT ONLY: no handler serves it yet; see `docs/architecture/group-access.md`).
 *
 * A grant is held on a group. With `applyToSubtree` it applies to every group and service below; `envKinds`
 * limits it to environments of those kinds (`null` means every kind). The role is a role id from the role catalog.
 *
 * This router is intentionally NOT part of `projectServiceContract` until a controller implements it: the service's
 * authz audit requires a declaration on every namespace the service binds.
 */

export const groupGrantIdSchema = z.uuid()

export const groupGrantSubjectSchema = z.object({
    kind: z.enum(['user', 'team']),
    id: z.string().min(1),
})
export type GroupGrantSubjectView = z.output<typeof groupGrantSubjectSchema>

export const groupGrantSchema = z.object({
    id: groupGrantIdSchema,
    groupId: groupIdSchema,
    subject: groupGrantSubjectSchema,
    roleId: z.string().min(1),
    applyToSubtree: z.boolean(),
    /** Environment kinds the grant is limited to; `null` is every kind. */
    envKinds: z.array(groupEnvKindSchema).min(1).nullable(),
})
export type GroupGrantView = z.output<typeof groupGrantSchema>

export const groupGrantListSchema = z.object({
    grants: z.array(groupGrantSchema),
})

export const groupGrantInputSchema = groupGrantSchema
    .omit({ id: true })
    .extend({
        applyToSubtree: z.boolean().default(true),
        envKinds: z.array(groupEnvKindSchema).min(1).nullable().default(null),
    })
export type GroupGrantInput = z.input<typeof groupGrantInputSchema>

export const groupGrantUpdateSchema = z.object({
    roleId: z.string().min(1).optional(),
    applyToSubtree: z.boolean().optional(),
    envKinds: z.array(groupEnvKindSchema).min(1).nullable().optional(),
})

/** One reason a person can do something on a group: the grant, and where it is held. */
export const groupEffectiveEntrySchema = z.object({
    grantId: groupGrantIdSchema,
    /** The group the grant is held on: this group or an ancestor. */
    sourceGroupId: groupIdSchema,
    sourcePath: z.string(),
    subject: groupGrantSubjectSchema,
    roleId: z.string(),
    /** True when the grant is held above this group and reaches it through the subtree. */
    inherited: z.boolean(),
    envKinds: z.array(groupEnvKindSchema).nullable(),
})

export const groupEffectiveAccessSchema = z.object({
    groupId: groupIdSchema,
    /** The person asked about, or `null` for everyone who has access here. */
    userId: z.string().nullable(),
    entries: z.array(groupEffectiveEntrySchema),
    /** `resource:action` strings the entries add up to, for the "what can this person do here" view. */
    permissions: z.array(z.string()),
})
export type GroupEffectiveAccessView = z.output<
    typeof groupEffectiveAccessSchema
>

const grantListOps = standard.zod(groupGrantListSchema, 'groupGrantList')
export const groupGrantListContract = grantListOps
    .read()
    .summary('List the grants held on a group')
    .path('/groups/access/grants')
    .input((b) =>
        b.params((p) => p`/groups/${p('groupId', groupIdSchema)}/access/grants`)
    )
    .output(groupGrantListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const grantOps = standard.zod(groupGrantSchema, 'groupGrant')
export const groupGrantCreateContract = grantOps
    .create()
    .path('/groups/access/grants')
    .input((b) => b.body(groupGrantInputSchema))
    .output(groupGrantSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const grantAckOps = standard.zod(groupAckSchema, 'groupGrantAck')
export const groupGrantUpdateContract = grantAckOps
    .patch({ idFieldName: 'grantId', idSchema: groupGrantIdSchema })
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/groups/access/grants/${p('grantId', groupGrantIdSchema)}`
            )
            .body(groupGrantUpdateSchema)
    )
    .output(groupAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupGrantDeleteContract = grantAckOps
    .delete({ idFieldName: 'grantId', idSchema: groupGrantIdSchema })
    .input((b) =>
        b.params(
            (p) => p`/groups/access/grants/${p('grantId', groupGrantIdSchema)}`
        )
    )
    .output(groupAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const effectiveOps = standard.zod(
    groupEffectiveAccessSchema,
    'groupEffectiveAccess'
)
export const groupEffectiveAccessContract = effectiveOps
    .read()
    .summary('Who can do what on a group, and where each grant comes from')
    .path('/groups/access/effective')
    .input((b) =>
        b
            .params(
                (p) =>
                    p`/groups/${p('groupId', groupIdSchema)}/access/effective`
            )
            .query(z.object({ userId: z.string().min(1).optional() }))
    )
    .output(groupEffectiveAccessSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupAccessContract = oc.router({
    list: groupGrantListContract,
    create: groupGrantCreateContract,
    update: groupGrantUpdateContract,
    remove: groupGrantDeleteContract,
    effective: groupEffectiveAccessContract,
})

export type GroupAccessContract = typeof groupAccessContract
