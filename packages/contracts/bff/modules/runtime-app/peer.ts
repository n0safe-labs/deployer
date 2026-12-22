import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

export {
    derivePeerKeyMaterial,
    hashPeerKeyMaterial,
} from '@deployer/runtime-app-contracts/modules/peer/index'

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

export const runtimeAppPeerKeyStatusSchema = z.enum([
    'active',
    'retired',
    'revoked',
])
export type RuntimeAppPeerKeyStatus = z.output<
    typeof runtimeAppPeerKeyStatusSchema
>

export const runtimeAppPeerKeyAlgorithmSchema = z.enum(['hmac-sha256'])
export type RuntimeAppPeerKeyAlgorithm = z.output<
    typeof runtimeAppPeerKeyAlgorithmSchema
>

/** Key metadata only: the derived key hash and plaintext never leave the server. */
export const runtimeAppPeerKeySchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    grantId: z.uuid(),
    sourceServiceId: z.uuid(),
    targetServiceId: z.uuid(),
    keyId: z.string().min(1).max(200),
    algorithm: runtimeAppPeerKeyAlgorithmSchema,
    status: runtimeAppPeerKeyStatusSchema,
    generation: z.number().int().positive(),
    notBefore: z.iso.datetime(),
    expiresAt: z.iso.datetime().nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type RuntimeAppPeerKey = z.output<typeof runtimeAppPeerKeySchema>

export const runtimeAppPeerKeyListQuerySchema = z.object({
    status: runtimeAppPeerKeyStatusSchema.optional(),
})
export type RuntimeAppPeerKeyListQuery = z.output<
    typeof runtimeAppPeerKeyListQuerySchema
>

export const runtimeAppPeerKeyListSchema = z.object({
    keys: z.array(runtimeAppPeerKeySchema),
})
export type RuntimeAppPeerKeyList = z.output<typeof runtimeAppPeerKeyListSchema>

export const runtimeAppPeerKeyRotateInputSchema = z.object({
    overlapSeconds: z.number().int().min(0).max(86_400).optional(),
    revision: z.number().int().positive().optional(),
    reason: z.string().max(500).nullable().optional(),
})
export type RuntimeAppPeerKeyRotateInput = z.output<
    typeof runtimeAppPeerKeyRotateInputSchema
>

export const runtimeAppPeerKeyRetireInputSchema = z.object({
    reason: z.string().max(500).nullable().optional(),
})
export type RuntimeAppPeerKeyRetireInput = z.output<
    typeof runtimeAppPeerKeyRetireInputSchema
>

export const runtimeAppPeerKeyRevokeInputSchema = z.object({
    reason: z.string().max(500).nullable().optional(),
})
export type RuntimeAppPeerKeyRevokeInput = z.output<
    typeof runtimeAppPeerKeyRevokeInputSchema
>

const grantOps = standard.zod(runtimeAppPeerGrantSchema, 'runtimeAppPeerGrant')
const grantListOps = standard.zod(
    runtimeAppPeerGrantListSchema,
    'runtimeAppPeerGrantList'
)
const peerKeyListOps = standard.zod(
    runtimeAppPeerKeyListSchema,
    'runtimeAppPeerKeyList'
)
const peerKeyRotateOps = standard.zod(
    runtimeAppPeerKeySchema,
    'runtimeAppPeerKeyRotate'
)
const peerKeyRetireOps = standard.zod(
    runtimeAppPeerKeySchema,
    'runtimeAppPeerKeyRetire'
)
const peerKeyRevokeOps = standard.zod(
    runtimeAppPeerKeySchema,
    'runtimeAppPeerKeyRevoke'
)

const grantIdParamsSchema = z.object({ id: z.uuid() })
const peerKeyParamsSchema = z.object({
    id: z.uuid(),
    keyId: z.string().min(1).max(200),
})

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

export const runtimeAppPeerKeysListContract = peerKeyListOps
    .list()
    .path('/runtime-app/peer-grants/{id}/keys')
    .input((b) =>
        b.params(grantIdParamsSchema).query(runtimeAppPeerKeyListQuerySchema)
    )
    .output(runtimeAppPeerKeyListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPeerKeyRotateContract = peerKeyRotateOps
    .create()
    .path('/runtime-app/peer-grants/{id}/keys/rotate')
    .input((b) =>
        b
            .params(grantIdParamsSchema)
            .body(runtimeAppPeerKeyRotateInputSchema.optional())
    )
    .output(runtimeAppPeerKeySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPeerKeyRetireContract = peerKeyRetireOps
    .create()
    .path('/runtime-app/peer-grants/{id}/keys/{keyId}/retire')
    .input((b) =>
        b
            .params(peerKeyParamsSchema)
            .body(runtimeAppPeerKeyRetireInputSchema.optional())
    )
    .output(runtimeAppPeerKeySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPeerKeyRevokeContract = peerKeyRevokeOps
    .create()
    .path('/runtime-app/peer-grants/{id}/keys/{keyId}/revoke')
    .input((b) =>
        b
            .params(peerKeyParamsSchema)
            .body(runtimeAppPeerKeyRevokeInputSchema.optional())
    )
    .output(runtimeAppPeerKeySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPeerKeysContract = oc.router({
    list: runtimeAppPeerKeysListContract,
    rotate: runtimeAppPeerKeyRotateContract,
    retire: runtimeAppPeerKeyRetireContract,
    revoke: runtimeAppPeerKeyRevokeContract,
})

export const runtimeAppPeerContract = oc.router({
    list: runtimeAppPeerGrantListContract,
    create: runtimeAppPeerGrantCreateContract,
    revoke: runtimeAppPeerGrantRevokeContract,
    keys: runtimeAppPeerKeysContract,
})

export type RuntimeAppPeerContract = typeof runtimeAppPeerContract
