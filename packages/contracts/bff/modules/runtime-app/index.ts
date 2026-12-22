import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    RUNTIME_USAGE_BUCKET_SECONDS,
    RUNTIME_USAGE_QUOTA_DEFAULTS,
    runtimeFeatureSchema,
    runtimeHealthComponentSchema,
    runtimeHealthDependencySchema,
    runtimeHealthHistoryPageSchema,
    runtimeHealthLivenessSchema,
    runtimeHealthReadinessSchema,
    runtimeHealthTransitionSchema,
    runtimeProcedureRegistry,
    runtimeScopeSchema,
    runtimeUsageBucketSchema,
    runtimeUsageQuotaSchema,
    runtimeUsageTotalsSchema,
} from '@deployer/runtime-app-contracts'

import { runtimeAppPeerContract } from './peer'
import { runtimeAppPlatformSecretBindingsContract } from './platform-secret-bindings'
import { runtimeAppSecretGrantsContract } from './secret-grants'
import { runtimeAppWorkloadCredentialsContract } from './workload-credentials'

/**
 * Operator control plane for runtime capability policies.
 *
 * A policy says which runtime features and workload scopes a target may use at
 * organization, project or deployment scope, plus procedures denied outright.
 * `scopeRef` is derived by the server from the scope kind and its one target id,
 * so a client cannot store a ref that disagrees with the row.
 *
 * Every exported symbol is prefixed `runtimeApp…`: the BFF barrel re-exports
 * every module with `export *`.
 */

export * from './peer'
export * from './platform-secret-bindings'
export * from './secret-grants'
export * from './workload-credentials'

export { runtimeFeatureSchema, runtimeScopeSchema }

export const runtimeAppProcedureIds: readonly string[] =
    runtimeProcedureRegistry.map((procedure) => procedure.id)

export const runtimeAppPolicyScopeKindSchema = z.enum([
    'organization',
    'project',
    'deployment',
])
export type RuntimeAppPolicyScopeKind = z.output<
    typeof runtimeAppPolicyScopeKindSchema
>

export const runtimeAppPolicySchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    scopeKind: runtimeAppPolicyScopeKindSchema,
    scopeRef: z.string(),
    projectId: z.uuid().nullable(),
    deploymentId: z.uuid().nullable(),
    allowedFeatures: z.array(runtimeFeatureSchema),
    deniedProcedures: z.array(z.string().min(1)),
    allowedScopes: z.array(runtimeScopeSchema),
    revision: z.number().int().positive(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type RuntimeAppPolicy = z.output<typeof runtimeAppPolicySchema>

export const runtimeAppPolicyCreateSchema = z
    .object({
        scopeKind: runtimeAppPolicyScopeKindSchema,
        projectId: z.uuid().nullable().default(null),
        deploymentId: z.uuid().nullable().default(null),
        allowedFeatures: z.array(runtimeFeatureSchema),
        deniedProcedures: z.array(z.string().min(1)).default([]),
        allowedScopes: z.array(runtimeScopeSchema),
    })
    .superRefine(runtimeAppPolicyScopeRefinement)
export type RuntimeAppPolicyCreate = z.output<
    typeof runtimeAppPolicyCreateSchema
>

export const runtimeAppPolicyUpdateSchema = z.object({
    allowedFeatures: z.array(runtimeFeatureSchema).optional(),
    deniedProcedures: z.array(z.string().min(1)).optional(),
    allowedScopes: z.array(runtimeScopeSchema).optional(),
    revision: z.number().int().positive(),
})
export type RuntimeAppPolicyUpdate = z.output<
    typeof runtimeAppPolicyUpdateSchema
>

export const runtimeAppPolicyListQuerySchema = z.object({
    scopeKind: runtimeAppPolicyScopeKindSchema.optional(),
    projectId: z.uuid().optional(),
    deploymentId: z.uuid().optional(),
})
export type RuntimeAppPolicyListQuery = z.output<
    typeof runtimeAppPolicyListQuerySchema
>

export const runtimeAppPolicyListSchema = z.object({
    policies: z.array(runtimeAppPolicySchema),
})
export type RuntimeAppPolicyList = z.output<typeof runtimeAppPolicyListSchema>

export const runtimeAppPolicyDeleteQuerySchema = z.object({
    revision: z.coerce.number().int().positive(),
})
export type RuntimeAppPolicyDeleteQuery = z.output<
    typeof runtimeAppPolicyDeleteQuerySchema
>

export const runtimeAppPolicyDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type RuntimeAppPolicyDeleteResult = z.output<
    typeof runtimeAppPolicyDeleteResultSchema
>

/** `organization` names no target; project/deployment name exactly one. */
function runtimeAppPolicyScopeRefinement(
    value: {
        scopeKind: RuntimeAppPolicyScopeKind
        projectId: string | null
        deploymentId: string | null
    },
    context: z.core.$RefinementCtx
): void {
    const check = (
        ok: boolean,
        message: string,
        path: 'projectId' | 'deploymentId'
    ): void => {
        if (!ok) context.addIssue({ code: 'custom', message, path: [path] })
    }

    check(
        value.scopeKind === 'project'
            ? value.projectId !== null
            : value.projectId === null,
        'a project policy needs a project; other scopes must not name one',
        'projectId'
    )
    check(
        value.scopeKind === 'deployment'
            ? value.deploymentId !== null
            : value.deploymentId === null,
        'a deployment policy needs a deployment; other scopes must not name one',
        'deploymentId'
    )
}

const runtimeAppPolicyListOps = standard.zod(
    runtimeAppPolicyListSchema,
    'runtimeAppPolicyList'
)
const runtimeAppPolicyCreateOps = standard.zod(
    runtimeAppPolicySchema,
    'runtimeAppPolicyCreate'
)
const runtimeAppPolicyUpdateOps = standard.zod(
    runtimeAppPolicySchema,
    'runtimeAppPolicyUpdate'
)
const runtimeAppPolicyDeleteOps = standard.zod(
    runtimeAppPolicyDeleteResultSchema,
    'runtimeAppPolicyDelete'
)

export const runtimeAppPolicyListContract = runtimeAppPolicyListOps
    .list()
    .path('/runtime-app/policies')
    .input((b) => b.query(runtimeAppPolicyListQuerySchema))
    .output(runtimeAppPolicyListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPolicyCreateContract = runtimeAppPolicyCreateOps
    .create()
    .path('/runtime-app/policies')
    .input((b) => b.body(runtimeAppPolicyCreateSchema))
    .output(runtimeAppPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPolicyUpdateContract = runtimeAppPolicyUpdateOps
    .patch()
    .path('/runtime-app/policies/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(runtimeAppPolicyUpdateSchema)
    )
    .output(runtimeAppPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPolicyDeleteContract = runtimeAppPolicyDeleteOps
    .delete()
    .path('/runtime-app/policies/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .query(runtimeAppPolicyDeleteQuerySchema)
    )
    .output(runtimeAppPolicyDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPolicyContract = oc.router({
    list: runtimeAppPolicyListContract,
    create: runtimeAppPolicyCreateContract,
    update: runtimeAppPolicyUpdateContract,
    delete: runtimeAppPolicyDeleteContract,
})

export const runtimeAppUsageRangeSchema = z.enum(['1h', '24h', '7d', '30d'])
export type RuntimeAppUsageRange = z.output<typeof runtimeAppUsageRangeSchema>

export const runtimeAppUsageBucketSeconds = RUNTIME_USAGE_BUCKET_SECONDS
export const runtimeAppUsageQuotaDefaults = RUNTIME_USAGE_QUOTA_DEFAULTS
export const runtimeAppUsageBucketSchema = runtimeUsageBucketSchema
export const runtimeAppUsageTotalsSchema = runtimeUsageTotalsSchema
export const runtimeAppUsageQuotaSchema = runtimeUsageQuotaSchema

export const runtimeAppUsageScreenSchema = z.object({
    range: runtimeAppUsageRangeSchema,
    bucketSeconds: z.literal(RUNTIME_USAGE_BUCKET_SECONDS),
    series: z.array(runtimeUsageBucketSchema),
    totals: runtimeUsageTotalsSchema.nullable(),
    sampleCount: z.number().int().nonnegative(),
    quota: runtimeUsageQuotaSchema,
    generatedAt: z.iso.datetime(),
})
export type RuntimeAppUsageScreen = z.output<typeof runtimeAppUsageScreenSchema>

export const runtimeAppUsageQuerySchema = z.object({
    range: runtimeAppUsageRangeSchema.default('24h'),
    projectId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
})
export type RuntimeAppUsageQuery = z.output<typeof runtimeAppUsageQuerySchema>

export const runtimeAppUsageGetContract = standard
    .zod(runtimeAppUsageScreenSchema, 'runtimeAppUsage')
    .list()
    .path('/runtime-app/usage')
    .input((b) => b.query(runtimeAppUsageQuerySchema))
    .output(runtimeAppUsageScreenSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppUsageContract = oc.router({
    get: runtimeAppUsageGetContract,
})

export const runtimeAppHealthHistoryQuerySchema = z.object({
    serviceId: z.uuid(),
    deploymentId: z.string().min(1).max(200).optional(),
    environment: z.string().min(1).max(100).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type RuntimeAppHealthHistoryQuery = z.output<
    typeof runtimeAppHealthHistoryQuerySchema
>

export const runtimeAppHealthLivenessSchema = runtimeHealthLivenessSchema
export const runtimeAppHealthReadinessSchema = runtimeHealthReadinessSchema
export const runtimeAppHealthTransitionSchema = runtimeHealthTransitionSchema
export const runtimeAppHealthComponentSchema = runtimeHealthComponentSchema
export const runtimeAppHealthDependencySchema = runtimeHealthDependencySchema

export const runtimeAppHealthHistorySchema = runtimeHealthHistoryPageSchema
export type RuntimeAppHealthHistory = z.output<
    typeof runtimeAppHealthHistorySchema
>

export const runtimeAppHealthHistoryContract = standard
    .zod(runtimeAppHealthHistorySchema, 'runtimeAppHealthHistory')
    .list()
    .path('/runtime-app/health/history')
    .input((b) => b.query(runtimeAppHealthHistoryQuerySchema))
    .output(runtimeAppHealthHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppHealthContract = oc.router({
    history: runtimeAppHealthHistoryContract,
})

export const runtimeAppContract = oc.router({
    list: runtimeAppPolicyListContract,
    create: runtimeAppPolicyCreateContract,
    update: runtimeAppPolicyUpdateContract,
    delete: runtimeAppPolicyDeleteContract,
    usage: runtimeAppUsageContract,
    health: runtimeAppHealthContract,
    peer: runtimeAppPeerContract,
    workloadCredentials: runtimeAppWorkloadCredentialsContract,
    secretGrants: runtimeAppSecretGrantsContract,
    platformSecretBindings: runtimeAppPlatformSecretBindingsContract,
})

export type RuntimeAppPolicyContract = typeof runtimeAppPolicyContract
export type RuntimeAppContract = typeof runtimeAppContract
