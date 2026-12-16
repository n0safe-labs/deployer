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

export const groupSettingsViewSchema = z.object({
    groupId: z.uuid(),
    levels: z.array(groupSettingLevelSchema),
    values: z.array(groupEffectiveValueSchema),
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
            action: z.enum(['set', 'enforced', 'skip-locked', 'unset']),
            value: jsonSchema.optional(),
        })
    ),
})

export type GroupSettingsExplain = z.output<typeof groupSettingsExplainSchema>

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

export const groupSettingsContract = {
    read: groupSettingsReadContract,
    patch: groupSettingsPatchContract,
    explain: groupSettingsExplainContract,
}

export const groupSettingsRouter = oc.router(groupSettingsContract)
