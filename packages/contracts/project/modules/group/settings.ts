import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { jsonSchema } from '@deployer/capabilities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * A group's settings, with the ladder and the effective value (`20e-group-settings.md`).
 *
 * The read returns every level of the lineage plus one effective value per key, saying which group
 * set it and whether an ancestor enforces it. The write takes the same `{ set, unset }` shape the
 * service settings use, and an `enforced` flag that locks the value below this group.
 */

export const groupAllowSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('values'), values: z.array(z.string()) }),
    z.object({
        kind: z.literal('range'),
        min: z.number().optional(),
        max: z.number().optional(),
    }),
])
export type GroupAllowView = z.output<typeof groupAllowSchema>

export const groupSettingAllowSchema = z.object({
    id: z.uuid(),
    groupId: z.uuid(),
    key: z.string(),
    /** A group value may be scoped to any environment NAME (they are free-form since 0057). */
    envKind: z.string().nullable(),
    allow: groupAllowSchema,
})
export type GroupSettingAllowView = z.output<typeof groupSettingAllowSchema>

export const groupSettingRowViewSchema = z.object({
    id: z.uuid(),
    groupId: z.uuid(),
    key: z.string(),
    value: jsonSchema,
    enforced: z.boolean(),
    envKind: z.string().nullable(),
})

export const groupSettingLevelSchema = z.object({
    groupId: z.uuid(),
    name: z.string(),
    depth: z.number().int().nonnegative(),
    rows: z.array(groupSettingRowViewSchema),
})

export const groupEffectiveValueSchema = z.object({
    key: z.string(),
    value: jsonSchema,
    sourceGroupId: z.uuid(),
    sourceGroupName: z.string(),
    enforced: z.boolean(),
    enforcedByGroupId: z.uuid().nullable(),
})

/**
 * A stored or proposed value outside its effective allow chain. `code` is stable and machine
 * readable (`not_allowed`, `allow_widen`, `allow_empty`, `allow_excludes_enforced`, ...).
 */
export const groupSettingAllowViolationSchema = z.object({
    code: z.string(),
    groupId: z.uuid(),
    groupName: z.string(),
    key: z.string(),
    envKind: z.string().nullable(),
    value: jsonSchema.optional(),
    policyGroupId: z.uuid().nullable(),
    policyGroupName: z.string().nullable(),
    message: z.string(),
})
export type GroupSettingAllowViolation = z.output<
    typeof groupSettingAllowViolationSchema
>

/** A write or reset refused by an enforced value at this group or above. */
export const groupSettingEnforcedSchema = z.object({
    code: z.enum([
        'enforced',
        'merge_removes_enforced',
        'enforce_no_value',
        'not_enforceable',
    ]),
    groupId: z.uuid(),
    groupName: z.string(),
    key: z.string(),
    envKind: z.string().nullable(),
    value: jsonSchema.optional(),
    enforcedByGroupId: z.uuid().nullable(),
    enforcedByGroupName: z.string().nullable(),
    message: z.string(),
})
export type GroupSettingEnforced = z.output<typeof groupSettingEnforcedSchema>

export const groupSettingsViewSchema = z.object({
    groupId: z.uuid(),
    levels: z.array(groupSettingLevelSchema),
    values: z.array(groupEffectiveValueSchema),
    /** Every narrowing row on the lineage (root first). */
    allows: z.array(groupSettingAllowSchema).optional(),
    /** Stored values in the lineage/subtree that fall outside their allow chain. */
    violations: z.array(groupSettingAllowViolationSchema).optional(),
    /** Optimistic concurrency: send it back on patch. */
    etag: z.string(),
})

export type GroupSettingsView = z.output<typeof groupSettingsViewSchema>

export const groupSettingsExplainSchema = z.object({
    key: z.string(),
    value: jsonSchema.nullable(),
    sourceGroupId: z.uuid().nullable(),
    steps: z.array(
        z.object({
            groupId: z.uuid(),
            name: z.string(),
            action: z.enum([
                'set',
                'enforced',
                'skip-locked',
                'skip-excluded',
                'narrowed',
                'unset',
            ]),
            value: jsonSchema.optional(),
            /** The narrowing written at this level, when the step is `narrowed`. */
            allow: groupAllowSchema.optional(),
        })
    ),
    /** The effective intersection of every allow on the lineage, when one narrows the key. */
    allow: groupAllowSchema.nullable().optional(),
    /** Alias of `allow` for callers that read the allowed summary under this name. */
    allowed: groupAllowSchema.nullable().optional(),
    /** Every violation of this key in the group's lineage/subtree. */
    violations: z.array(groupSettingAllowViolationSchema).optional(),
})

export type GroupSettingsExplain = z.output<typeof groupSettingsExplainSchema>

export const groupSettingsViolationsSchema = z.object({
    items: z.array(groupSettingAllowViolationSchema),
})
export type GroupSettingsViolations = z.output<
    typeof groupSettingsViolationsSchema
>

const settingsOps = standard.zod(groupSettingsViewSchema, 'groupSettings')

export const groupSettingsReadContract = settingsOps
    .read({ idFieldName: 'groupId', idSchema: z.uuid() })
    .path('/groups/{groupId}/settings')
    .input((b) =>
        b
            .params((p) => p`/groups/${p('groupId', z.uuid())}/settings`)
            .query(
                z.object({
                    /** Resolve the effective value for this environment; absent = unscoped. */
                    envKind: z.string().min(1).optional(),
                })
            )
    )
    .output(groupSettingsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupSettingsPatchContract = settingsOps
    .patch({ idFieldName: 'groupId', idSchema: z.uuid() })
    .path('/groups/{groupId}/settings')
    .input((b) =>
        b
            .params((p) => p`/groups/${p('groupId', z.uuid())}/settings`)
            .body(
                z.object({
                    set: z.record(z.string(), jsonSchema).default({}),
                    unset: z.array(z.string()).default([]),
                    /** Lock these values below this group. */
                    enforced: z.boolean().default(false),
                    /** Set an environment-specific value; absent/null = every environment. */
                    envKind: z.string().min(1).nullable().optional(),
                    expectedEtag: z.string().optional(),
                })
            )
    )
    .output(groupSettingsViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupSettingsExplainContract = standard
    .zod(groupSettingsExplainSchema, 'groupSettingsExplain')
    .read({ idFieldName: 'groupId', idSchema: z.uuid() })
    .path('/groups/{groupId}/settings/explain')
    .input((b) =>
        b
            .params(
                (p) => p`/groups/${p('groupId', z.uuid())}/settings/explain`
            )
            .query(
                z.object({
                    key: z.string().min(1),
                    /** Environment lens; absent/null resolves unscoped rows only (back-compatible). */
                    envKind: z.string().min(1).optional(),
                })
            )
    )
    .output(groupSettingsExplainSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupSettingsViolationsContract = standard
    .zod(groupSettingsViolationsSchema, 'groupSettingsViolations')
    .read({ idFieldName: 'groupId', idSchema: z.uuid() })
    .path('/groups/{groupId}/settings/violations')
    .input((b) =>
        b
            .params(
                (p) => p`/groups/${p('groupId', z.uuid())}/settings/violations`
            )
            .query(
                z.object({
                    /** Restrict violations to one environment lens; absent = every scope. */
                    envKind: z.string().min(1).optional(),
                })
            )
    )
    .output(groupSettingsViolationsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupSettingsContract = {
    read: groupSettingsReadContract,
    patch: groupSettingsPatchContract,
    explain: groupSettingsExplainContract,
    violations: groupSettingsViolationsContract,
}

export const groupSettingsRouter = oc.router(groupSettingsContract)
