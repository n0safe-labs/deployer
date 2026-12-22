import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * H03 operator secret-grant admin API: tenant-scoped secret grants that decide
 * whether workloads may read, rotate or write refs (exact or pathPrefix) and
 * whether binding requires step-up. Grants never carry secret values.
 */

export const runtimeAppSecretGrantStatusSchema = z.enum([
    'active',
    'revoked',
    'expired',
])
export type RuntimeAppSecretGrantStatus = z.output<
    typeof runtimeAppSecretGrantStatusSchema
>

export const runtimeAppSecretGrantSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid().nullable(),
    environmentId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    deploymentId: z.string().min(1).max(300).nullable(),
    secretRef: z.string().min(1).max(300),
    pathPrefix: z.string().max(300).nullable(),
    allowRead: z.boolean(),
    allowRotate: z.boolean(),
    allowWrite: z.boolean(),
    stepUpRequired: z.boolean(),
    rotationIntervalSeconds: z.number().int().positive().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    revision: z.number().int().positive(),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type RuntimeAppSecretGrant = z.output<typeof runtimeAppSecretGrantSchema>

export const runtimeAppSecretGrantCreateSchema = z.object({
    projectId: z.uuid().nullable().default(null),
    environmentId: z.uuid().nullable().default(null),
    serviceId: z.uuid().nullable().default(null),
    deploymentId: z.string().min(1).max(300).nullable().default(null),
    secretRef: z.string().trim().min(1).max(300),
    pathPrefix: z.string().min(1).max(300).nullable().default(null),
    allowRead: z.boolean().default(true),
    allowRotate: z.boolean().default(true),
    allowWrite: z.boolean().default(false),
    stepUpRequired: z.boolean().default(false),
    rotationIntervalSeconds: z
        .number()
        .int()
        .positive()
        .nullable()
        .default(null),
    expiresAt: z.iso.datetime().nullable().default(null),
})
export type RuntimeAppSecretGrantCreate = z.output<
    typeof runtimeAppSecretGrantCreateSchema
>

export const runtimeAppSecretGrantUpdateSchema = z.object({
    projectId: z.uuid().nullable().optional(),
    environmentId: z.uuid().nullable().optional(),
    serviceId: z.uuid().nullable().optional(),
    deploymentId: z.string().min(1).max(300).nullable().optional(),
    secretRef: z.string().trim().min(1).max(300).optional(),
    pathPrefix: z.string().min(1).max(300).nullable().optional(),
    allowRead: z.boolean().optional(),
    allowRotate: z.boolean().optional(),
    allowWrite: z.boolean().optional(),
    stepUpRequired: z.boolean().optional(),
    rotationIntervalSeconds: z.number().int().positive().nullable().optional(),
    expiresAt: z.iso.datetime().nullable().optional(),
    revision: z.number().int().positive(),
})
export type RuntimeAppSecretGrantUpdate = z.output<
    typeof runtimeAppSecretGrantUpdateSchema
>

export const runtimeAppSecretGrantRevokeBodySchema = z.object({
    revision: z.number().int().positive(),
    reason: z.string().max(200).nullable().default(null),
})
export type RuntimeAppSecretGrantRevokeBody = z.output<
    typeof runtimeAppSecretGrantRevokeBodySchema
>

export const runtimeAppSecretGrantListQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    cursor: z.string().min(1).max(512).optional(),
    serviceId: z.uuid().optional(),
    secretRef: z.string().min(1).max(300).optional(),
    status: runtimeAppSecretGrantStatusSchema.optional(),
})
export type RuntimeAppSecretGrantListQuery = z.output<
    typeof runtimeAppSecretGrantListQuerySchema
>

export const runtimeAppSecretGrantListSchema = z.object({
    grants: z.array(runtimeAppSecretGrantSchema),
    nextCursor: z.string().nullable(),
})
export type RuntimeAppSecretGrantList = z.output<
    typeof runtimeAppSecretGrantListSchema
>

const grantOps = standard.zod(
    runtimeAppSecretGrantSchema,
    'runtimeAppSecretGrant'
)
const grantListOps = standard.zod(
    runtimeAppSecretGrantListSchema,
    'runtimeAppSecretGrantList'
)

const grantIdParamsSchema = z.object({ grantId: z.uuid() })

export const runtimeAppSecretGrantListContract = grantListOps
    .list()
    .path('/runtime-app/secret-grants')
    .input((b) => b.query(runtimeAppSecretGrantListQuerySchema))
    .output(runtimeAppSecretGrantListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppSecretGrantGetContract = grantOps
    .read()
    .path('/runtime-app/secret-grants/{grantId}')
    .input((b) => b.params(grantIdParamsSchema))
    .output(runtimeAppSecretGrantSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppSecretGrantCreateContract = grantOps
    .create()
    .path('/runtime-app/secret-grants')
    .input((b) => b.body(runtimeAppSecretGrantCreateSchema))
    .output(runtimeAppSecretGrantSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppSecretGrantUpdateContract = grantOps
    .create()
    .path('/runtime-app/secret-grants/{grantId}')
    .input((b) =>
        b.params(grantIdParamsSchema).body(runtimeAppSecretGrantUpdateSchema)
    )
    .output(runtimeAppSecretGrantSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppSecretGrantRevokeContract = grantOps
    .create()
    .path('/runtime-app/secret-grants/{grantId}/revoke')
    .input((b) =>
        b
            .params(grantIdParamsSchema)
            .body(runtimeAppSecretGrantRevokeBodySchema)
    )
    .output(runtimeAppSecretGrantSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppSecretGrantsContract = oc.router({
    list: runtimeAppSecretGrantListContract,
    get: runtimeAppSecretGrantGetContract,
    create: runtimeAppSecretGrantCreateContract,
    update: runtimeAppSecretGrantUpdateContract,
    revoke: runtimeAppSecretGrantRevokeContract,
})

export type RuntimeAppSecretGrantsContract =
    typeof runtimeAppSecretGrantsContract
