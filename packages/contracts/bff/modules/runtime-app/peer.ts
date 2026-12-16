import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export const runtimeAppPeerScopeSchema = z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9_.:-]*$/)

export const runtimeAppPeerAudienceSchema = z
    .string()
    .min(1)
    .max(200)
    .regex(/^[a-z0-9][a-z0-9._:-]*$/)

export const runtimeAppPeerGrantStatusSchema = z.enum(['active', 'revoked'])
export type RuntimeAppPeerGrantStatus = z.output<
    typeof runtimeAppPeerGrantStatusSchema
>

export const runtimeAppPeerGrantSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid().nullable(),
    environmentId: z.uuid().nullable(),
    sourceServiceId: z.uuid(),
    targetServiceId: z.uuid(),
    allowedScopes: z.array(runtimeAppPeerScopeSchema),
    allowedAudiences: z.array(runtimeAppPeerAudienceSchema),
    status: runtimeAppPeerGrantStatusSchema,
    enabled: z.boolean(),
    expiresAt: z.iso.datetime().nullable(),
    createdBy: z.string().nullable(),
    reason: z.string().nullable(),
    revision: z.number().int().positive(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type RuntimeAppPeerGrant = z.output<typeof runtimeAppPeerGrantSchema>

export const runtimeAppPeerGrantCreateSchema = z.object({
    projectId: z.uuid().nullable().default(null),
    environmentId: z.uuid().nullable().default(null),
    sourceServiceId: z.uuid(),
    targetServiceId: z.uuid(),
    allowedScopes: z.array(runtimeAppPeerScopeSchema).min(1).max(32),
    allowedAudiences: z
        .array(runtimeAppPeerAudienceSchema)
        .min(1)
        .max(8)
        .default(['peer']),
    enabled: z.boolean().default(true),
    expiresAt: z.iso.datetime().nullable().default(null),
    reason: z.string().max(500).nullable().default(null),
})
export type RuntimeAppPeerGrantCreate = z.output<
    typeof runtimeAppPeerGrantCreateSchema
>

export const runtimeAppPeerGrantListQuerySchema = z.object({
    sourceServiceId: z.uuid().optional(),
    targetServiceId: z.uuid().optional(),
    status: runtimeAppPeerGrantStatusSchema.optional(),
})
export type RuntimeAppPeerGrantListQuery = z.output<
    typeof runtimeAppPeerGrantListQuerySchema
>

export const runtimeAppPeerGrantListSchema = z.object({
    grants: z.array(runtimeAppPeerGrantSchema),
})
export type RuntimeAppPeerGrantList = z.output<
    typeof runtimeAppPeerGrantListSchema
>

export const runtimeAppPeerGrantRevokeBodySchema = z.object({
    revision: z.number().int().positive(),
    reason: z.string().max(500).nullable().default(null),
})
export type RuntimeAppPeerGrantRevokeBody = z.output<
    typeof runtimeAppPeerGrantRevokeBodySchema
>

const grantOps = standard.zod(runtimeAppPeerGrantSchema, 'runtimeAppPeerGrant')
const grantListOps = standard.zod(
    runtimeAppPeerGrantListSchema,
    'runtimeAppPeerGrantList'
)

export const runtimeAppPeerGrantListContract = grantListOps
    .list()
    .path('/runtime-app/peer-grants')
    .input((b) => b.query(runtimeAppPeerGrantListQuerySchema))
    .output(runtimeAppPeerGrantListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPeerGrantCreateContract = grantOps
    .create()
    .path('/runtime-app/peer-grants')
    .input((b) => b.body(runtimeAppPeerGrantCreateSchema))
    .output(runtimeAppPeerGrantSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPeerGrantRevokeContract = grantOps
    .create()
    .path('/runtime-app/peer-grants/{id}/revoke')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(runtimeAppPeerGrantRevokeBodySchema)
    )
    .output(runtimeAppPeerGrantSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPeerContract = oc.router({
    list: runtimeAppPeerGrantListContract,
    create: runtimeAppPeerGrantCreateContract,
    revoke: runtimeAppPeerGrantRevokeContract,
})

export type RuntimeAppPeerContract = typeof runtimeAppPeerContract
