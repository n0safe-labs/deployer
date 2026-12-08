import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { groupAckSchema, groupIdSchema } from '../group'

/**
 * Who may do what on a group: server-enforced grants, inherited down the group tree.
 *
 * A grant names a SUBJECT — one user, or one role name — and one group role. It applies to the
 * group it is held on and to every group and service below it, up to the project root. Effective
 * access is the highest role among the grants that reach the group; a grant can never raise its
 * holder above the role of the person who made it.
 */

export const groupGrantIdSchema = z.uuid()

/** `user` names one account; `role` names a role every account holding it receives. */
export const groupGrantSubjectTypeSchema = z.enum(['user', 'role'])
export type GroupGrantSubjectType = z.output<typeof groupGrantSubjectTypeSchema>

/** The group role ladder: each rank holds everything the rank below holds. */
export const groupRoleSchema = z.enum([
    'viewer',
    'developer',
    'maintainer',
    'owner',
])
export type GroupRole = z.output<typeof groupRoleSchema>

export const groupGrantSchema = z.object({
    id: groupGrantIdSchema,
    groupId: groupIdSchema,
    subjectType: groupGrantSubjectTypeSchema,
    /** A user id, or a role name (for `subjectType: 'role'`). */
    subjectId: z.string().min(1),
    role: groupRoleSchema,
    createdBy: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type GroupGrantView = z.output<typeof groupGrantSchema>

export const groupGrantListSchema = z.object({
    grants: z.array(groupGrantSchema),
})

export const groupGrantInputSchema = z.object({
    groupId: groupIdSchema,
    subjectType: groupGrantSubjectTypeSchema,
    subjectId: z.string().min(1),
    role: groupRoleSchema,
})
export type GroupGrantInput = z.input<typeof groupGrantInputSchema>

export const groupGrantUpdateSchema = z.object({
    role: groupRoleSchema.optional(),
})

/** One reason a person can do something on a group: the grant, and where it is held. */
export const groupEffectiveEntrySchema = z.object({
    grantId: groupGrantIdSchema,
    /** The group the grant is held on: this group or an ancestor. */
    sourceGroupId: groupIdSchema,
    sourcePath: z.string(),
    subjectType: groupGrantSubjectTypeSchema,
    subjectId: z.string(),
    role: groupRoleSchema,
    /** True when the grant is held above this group and reaches it through inheritance. */
    inherited: z.boolean(),
})

export const groupEffectiveAccessSchema = z.object({
    groupId: groupIdSchema,
    /** The person asked about, or `null` for everyone who has access here. */
    userId: z.string().nullable(),
    /** The highest role the person holds here; `null` when nobody was asked or they hold none. */
    effectiveRole: groupRoleSchema.nullable(),
    entries: z.array(groupEffectiveEntrySchema),
    /** `resource:action` strings the effective role adds up to. */
    permissions: z.array(z.string()),
})
export type GroupEffectiveAccessView = z.output<
    typeof groupEffectiveAccessSchema
>

const grantListOps = standard.zod(groupGrantListSchema, 'groupGrantList')
export const groupGrantListContract = grantListOps
    .read({ idFieldName: 'groupId', idSchema: groupIdSchema })
    .summary('List the grants held on a group')
    .path('/groups/{groupId}/access/grants')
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
    .read({ idFieldName: 'groupId', idSchema: groupIdSchema })
    .summary('Who can do what on a group, and where each grant comes from')
    .path('/groups/{groupId}/access/effective')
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
