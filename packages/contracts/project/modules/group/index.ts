import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { groupDependenciesContract } from './dependencies'
import { groupSettingsRouter } from './settings'
import { settingsSchemaSchema } from './settings-schema'

export * from './settings-schema'

/**
 * The tree of groups and services, as the dashboard addresses it.
 *
 * One `tree` read carries groups, settings, environments and blueprints, because the browser's
 * resolver needs all four to show an effective value and its provenance. Writes answer the row
 * they changed; the screen refetches the tree.
 */

export const groupIdSchema = z.uuid()

export const groupNodeSchema = z.object({
    id: groupIdSchema,
    parentId: groupIdSchema.nullable(),
    name: z.string(),
    slug: z.string(),
    /** `northwind/storefront`, the address. */
    path: z.string(),
    description: z.string().nullable(),
    /** The legacy project that holds this group's services, when there is one. */
    projectId: z.string().nullable(),
    reserved: z.boolean(),
    /** 1 is the root. */
    depth: z.number().int().positive(),
    services: z.number().int().nonnegative(),
    groups: z.number().int().nonnegative(),
    /** Row version, bumped by every group tree mutation. */
    version: z.number().int().positive(),
})
export type GroupNodeView = z.output<typeof groupNodeSchema>

export const groupSettingValueSchema = z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.array(z.string()),
    z.record(z.string(), z.string()),
])

export const groupSettingSchema = z.object({
    id: z.uuid(),
    groupId: groupIdSchema,
    key: z.string(),
    value: groupSettingValueSchema,
    enforced: z.boolean(),
    /** A group value may be scoped to any environment NAME (they are free-form since 0057). */
    envKind: z.string().nullable(),
})
export type GroupSettingView = z.output<typeof groupSettingSchema>

/**
 * Narrows the choices below a group (never widens): the values of a select or multiselect, or the
 * range of a number or duration. Restrictions intersect down the tree; a violation always blocks
 * deploys. Stored apart from the setting value, so a group can narrow a key without setting it.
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
    groupId: groupIdSchema,
    key: z.string(),
    /** A group value may be scoped to any environment NAME (they are free-form since 0057). */
    envKind: z.string().nullable(),
    allow: groupAllowSchema,
})
export type GroupSettingAllowView = z.output<typeof groupSettingAllowSchema>

export const groupEnvironmentSchema = z.object({
    id: z.uuid(),
    groupId: groupIdSchema,
    name: z.string(),
    kind: z.enum(['production', 'staging', 'development', 'custom']),
    order: z.number().int().nonnegative(),
    enforced: z.boolean(),
})
export type GroupEnvironmentView = z.output<typeof groupEnvironmentSchema>

export const groupBlueprintSchema = z.object({
    groupId: groupIdSchema,
    stack: z.string().nullable(),
    primitive: z.string().nullable(),
    builder: z.string().nullable(),
    runnerKind: z.string().nullable(),
    tier: z.string().nullable(),
    owner: z.string().nullable(),
})
export type GroupBlueprintView = z.output<typeof groupBlueprintSchema>

export const groupServiceSchema = z.object({
    id: z.uuid(),
    /** The group it sits in; null only while the tree is being moved. */
    groupId: groupIdSchema.nullable(),
    slug: z.string(),
    name: z.string(),
    /** The service's stored type and provider, so the tree can show and pre-fill without a second read. */
    type: z.string(),
    providerId: z.string(),
    port: z.number().nullable(),
    /** The legacy project that owns it. */
    projectId: z.string().nullable(),
})
export type GroupServiceView = z.output<typeof groupServiceSchema>

export const groupApplyGroupSchema = z.object({
    id: groupIdSchema,
    parentId: groupIdSchema.nullable(),
    name: z.string(),
    slug: z.string(),
    description: z.string().nullable(),
    projectId: z.string().nullable(),
    reserved: z.boolean(),
})

export const groupExposureSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('process') }),
    z.object({ kind: z.literal('service') }),
    z.object({ kind: z.literal('group') }),
    z.object({ kind: z.literal('ancestor'), groupId: z.uuid() }),
    z.object({ kind: z.literal('public') }),
])

export const groupPortSchema = z.object({
    id: z.uuid(),
    serviceId: z.uuid(),
    name: z.string(),
    number: z.number().int().min(1).max(65535),
    protocol: z.enum(['http', 'https', 'grpc', 'tcp', 'udp']),
    exposure: groupExposureSchema,
    confirmed: z.boolean(),
})
export type GroupPortView = z.output<typeof groupPortSchema>

export const groupBindingSchema = z.object({
    id: z.uuid(),
    consumerId: z.uuid(),
    providerPortId: z.uuid(),
    alias: z.string(),
    envVar: z.string().nullable(),
    consumerEnvId: z.uuid().nullable(),
    providerEnvId: z.uuid().nullable(),
})
export type GroupBindingView = z.output<typeof groupBindingSchema>

export const groupNetworkPolicySchema = z.object({
    id: z.uuid(),
    groupId: z.uuid(),
    effect: z.enum(['allow', 'deny']),
    fromServiceId: z.uuid().nullable(),
    toServiceId: z.uuid().nullable(),
    port: z.number().int().nullable(),
})
export type GroupNetworkPolicyView = z.output<typeof groupNetworkPolicySchema>

export const groupServiceEnvironmentSchema = z.object({
    serviceId: z.uuid(),
    environmentIds: z.array(z.uuid()),
})
export type GroupServiceEnvironmentView = z.output<
    typeof groupServiceEnvironmentSchema
>

export const groupApplySchema = z.object({
    /** Root group version the caller read; a mismatch is a ProjectConflict, never a silent overwrite. */
    expectedVersion: z.number().int().positive(),
    groups: z.array(groupApplyGroupSchema),
    services: z.array(z.object({ id: z.uuid(), groupId: groupIdSchema })),
    settings: z.array(
        groupSettingSchema.omit({ id: true }).extend({ id: z.uuid() })
    ),
    /** Narrowings, one per (group, key, envKind). Absent from an older caller: nothing is narrowed. */
    allows: z.array(groupSettingAllowSchema).default([]),
    environments: z.array(groupEnvironmentSchema),
    serviceEnvironments: z.array(groupServiceEnvironmentSchema),
    blueprints: z.array(groupBlueprintSchema),
    ports: z.array(groupPortSchema),
    bindings: z.array(groupBindingSchema),
    policies: z.array(groupNetworkPolicySchema),
})
export type GroupApplyView = z.output<typeof groupApplySchema>

export const groupTreeSchema = z.object({
    /** Root group version: the optimistic token the next save sends as expectedVersion. */
    version: z.number().int().positive(),
    groups: z.array(groupNodeSchema),
    services: z.array(groupServiceSchema),
    settings: z.array(groupSettingSchema),
    allows: z.array(groupSettingAllowSchema).default([]),
    environments: z.array(groupEnvironmentSchema),
    serviceEnvironments: z.array(groupServiceEnvironmentSchema),
    blueprints: z.array(groupBlueprintSchema),
    ports: z.array(groupPortSchema),
    bindings: z.array(groupBindingSchema),
    policies: z.array(groupNetworkPolicySchema),
})
export type GroupTreeView = z.output<typeof groupTreeSchema>

export const groupAckSchema = z.object({ ok: z.literal(true) })

export const groupDomainSchema = z.object({
    id: z.string(),
    domain: z.string(),
    verification: z.enum(['pending', 'verified', 'failed']),
    verificationMethod: z.enum(['txt_record', 'cname_record']),
    verificationToken: z.string(),
    primary: z.boolean(),
    allowedSubdomains: z.array(z.string()),
    verifiedAt: z.string().nullable(),
    lastCheckedAt: z.string().nullable(),
})
export const groupDomainsSchema = z.object({
    domains: z.array(groupDomainSchema),
})
export type GroupDomainsView = z.output<typeof groupDomainsSchema>

export const groupCreateInputSchema = z.object({
    parentId: groupIdSchema.nullable(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).optional(),
})

export const groupUpdateInputSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    parentId: groupIdSchema.nullable().optional(),
})

export const groupSettingInputSchema = z.object({
    groupId: groupIdSchema,
    key: z.string().trim().min(1),
    value: groupSettingValueSchema,
    enforced: z.boolean().default(false),
    envKind: z
        .enum(['production', 'staging', 'development', 'custom'])
        .nullable()
        .default(null),
})

export const groupEnvironmentInputSchema = z.object({
    groupId: groupIdSchema,
    name: z.string().trim().min(1).max(80),
    kind: z.enum(['production', 'staging', 'development', 'custom']),
    order: z.number().int().nonnegative().default(0),
    enforced: z.boolean().default(false),
})

export const groupBlueprintInputSchema = groupBlueprintSchema

const groupOps = standard.zod(groupTreeSchema, 'groupTree')

export const groupTreeContract = groupOps
    .create()
    .path('/groups/tree')
    .input((b) => b.body(z.object({})))
    .output(groupTreeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupSyncContract = groupOps
    .create()
    .path('/groups/sync')
    .input((b) => b.body(z.object({})))
    .output(groupTreeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupApplyContract = groupOps
    .create()
    .path('/groups/apply')
    .input((b) => b.body(groupApplySchema))
    .output(groupTreeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const groupCreateOps = standard.zod(groupNodeSchema, 'groupCreate')
export const groupCreateContract = groupCreateOps
    .create()
    .path('/groups')
    .input((b) => b.body(groupCreateInputSchema))
    .output(groupNodeSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const groupUpdateOps = standard.zod(groupAckSchema, 'groupUpdate')
export const groupUpdateContract = groupUpdateOps
    .patch({ idFieldName: 'groupId', idSchema: groupIdSchema })
    .input((b) =>
        b
            .params((p) => p`/groups/${p('groupId', groupIdSchema)}`)
            .body(groupUpdateInputSchema)
    )
    .output(groupAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupRemoveContract = groupUpdateOps
    .delete({ idFieldName: 'groupId', idSchema: groupIdSchema })
    .input((b) => b.params((p) => p`/groups/${p('groupId', groupIdSchema)}`))
    .output(groupAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const settingOps = standard.zod(groupSettingSchema, 'groupSetting')
export const groupSetSettingContract = settingOps
    .create()
    .path('/groups/settings')
    .input((b) => b.body(groupSettingInputSchema))
    .output(groupSettingSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupResetSettingContract = groupUpdateOps
    .delete({ idFieldName: 'settingId', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/groups/settings/${p('settingId', z.uuid())}`)
    )
    .output(groupAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const environmentOps = standard.zod(groupEnvironmentSchema, 'groupEnvironment')
export const groupDeclareEnvironmentContract = environmentOps
    .create()
    .path('/groups/environments')
    .input((b) => b.body(groupEnvironmentInputSchema))
    .output(groupEnvironmentSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupUpdateEnvironmentContract = groupUpdateOps
    .patch({ idFieldName: 'environmentId', idSchema: z.uuid() })
    .input((b) =>
        b
            .params(
                (p) => p`/groups/environments/${p('environmentId', z.uuid())}`
            )
            .body(groupEnvironmentInputSchema.partial({ groupId: true }))
    )
    .output(groupAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupRemoveEnvironmentContract = groupUpdateOps
    .delete({ idFieldName: 'environmentId', idSchema: z.uuid() })
    .input((b) =>
        b.params((p) => p`/groups/environments/${p('environmentId', z.uuid())}`)
    )
    .output(groupAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const blueprintOps = standard.zod(groupBlueprintSchema, 'groupBlueprint')
export const groupSetBlueprintContract = blueprintOps
    .create()
    .path('/groups/blueprint')
    .input((b) => b.body(groupBlueprintInputSchema))
    .output(groupBlueprintSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const moveServiceOps = standard.zod(groupAckSchema, 'groupMoveService')
export const groupMoveServiceContract = moveServiceOps
    .create()
    .path('/groups/move-service')
    .input((b) =>
        b.body(z.object({ serviceId: z.uuid(), groupId: groupIdSchema }))
    )
    .output(groupAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const settingsSchemaOps = standard.zod(
    settingsSchemaSchema,
    'groupSettingsSchema'
)
/** GET /groups/schema: what each setting is, how it is edited and when it applies. Static; no database. */
export const groupSchemaContract = settingsSchemaOps
    .read()
    .path('/groups/schema')
    .input(z.object({}))
    .output(settingsSchemaSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const groupDomainsOps = standard.zod(groupDomainsSchema, 'groupDomains')
export const groupDomainsContract = groupDomainsOps
    .read({ idFieldName: 'groupId', idSchema: groupIdSchema })
    .input((b) =>
        b.params((p) => p`/groups/${p('groupId', groupIdSchema)}/domains`)
    )
    .output(groupDomainsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const groupContract = oc.router({
    schema: groupSchemaContract,
    tree: groupTreeContract,
    sync: groupSyncContract,
    save: groupApplyContract,
    domains: groupDomainsContract,
    create: groupCreateContract,
    update: groupUpdateContract,
    remove: groupRemoveContract,
    setSetting: groupSetSettingContract,
    resetSetting: groupResetSettingContract,
    declareEnvironment: groupDeclareEnvironmentContract,
    updateEnvironment: groupUpdateEnvironmentContract,
    removeEnvironment: groupRemoveEnvironmentContract,
    setBlueprint: groupSetBlueprintContract,
    moveService: groupMoveServiceContract,
    dependencies: groupDependenciesContract,
    settings: groupSettingsRouter,
})

export * from './dependencies'
export * from './settings'

export type GroupContract = typeof groupContract
