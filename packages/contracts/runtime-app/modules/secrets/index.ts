import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export const runtimeSecretKindSchema = z.enum([
    'environment_variable',
    'secret_reference',
    'external_provider',
    'platform_secret',
    'app_owned',
])

export type RuntimeSecretKind = z.infer<typeof runtimeSecretKindSchema>

export const runtimeSecretRefusalSchema = z.object({
    code: z.string(),
    reason: z.string(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
})

export type RuntimeSecretRefusal = z.infer<typeof runtimeSecretRefusalSchema>

export const runtimeSecretMetadataSchema = z.object({
    ref: z.string(),
    kind: runtimeSecretKindSchema,
    key: z.string(),
    name: z.string().nullable(),
    scope: z.enum(['service', 'environment', 'project_secret']),
    isSecret: z.boolean(),
    secretVersion: z.number().int().positive().nullable(),
    rotatedAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime(),
    readable: z.boolean(),
    rotatable: z.boolean(),
    refusal: runtimeSecretRefusalSchema.nullable(),
})

export type RuntimeSecretMetadata = z.infer<typeof runtimeSecretMetadataSchema>

export const runtimeSecretsListQuerySchema = z.object({
    includeValues: z.coerce.boolean().optional(),
})

export type RuntimeSecretsListQuery = z.infer<
    typeof runtimeSecretsListQuerySchema
>

export const runtimeSecretsListSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    secrets: z.array(runtimeSecretMetadataSchema),
    generatedAt: z.iso.datetime(),
})

export type RuntimeSecretsList = z.infer<typeof runtimeSecretsListSchema>

export const runtimeSecretReadInputSchema = z
    .object({
        ref: z.string().trim().min(1).max(300).optional(),
        refs: z
            .array(z.string().trim().min(1).max(300))
            .min(1)
            .max(50)
            .optional(),
    })
    .strict()

export type RuntimeSecretReadInput = z.infer<
    typeof runtimeSecretReadInputSchema
>

export const runtimeSecretLeaseSchema = z.object({
    id: z.uuid(),
    action: z.enum(['read', 'rotate']),
    status: z.enum(['active', 'used', 'expired', 'revoked', 'failed']),
    issuedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    revokedAt: z.iso.datetime().nullable(),
    usedAt: z.iso.datetime().nullable(),
})

export type RuntimeSecretLease = z.infer<typeof runtimeSecretLeaseSchema>

export const runtimeSecretReadSchema = z.object({
    ref: z.string(),
    kind: runtimeSecretKindSchema,
    value: z.string(),
    lease: runtimeSecretLeaseSchema,
    revealedAt: z.iso.datetime(),
})

export type RuntimeSecretRead = z.infer<typeof runtimeSecretReadSchema>

export const runtimeSecretRotateInputSchema = z
    .object({
        ref: z.string().trim().min(1).max(300),
    })
    .strict()

export type RuntimeSecretRotateInput = z.infer<
    typeof runtimeSecretRotateInputSchema
>

export const runtimeSecretRotateSchema = z.object({
    ref: z.string(),
    kind: runtimeSecretKindSchema,
    rotated: z.literal(true),
    secretVersion: z.number().int().positive(),
    rotatedAt: z.iso.datetime(),
    lease: runtimeSecretLeaseSchema,
    revokedLeaseIds: z.array(z.string()),
})

export type RuntimeSecretRotate = z.infer<typeof runtimeSecretRotateSchema>

export const runtimeAppSecretNameSchema = z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9._-]{0,127}$/)

export type RuntimeAppSecretName = z.infer<typeof runtimeAppSecretNameSchema>

export const runtimeSecretWriteInputSchema = z
    .object({
        name: runtimeAppSecretNameSchema,
        value: z.string().min(1).max(65536),
        expectedVersion: z.number().int().positive().optional(),
        stepUpProof: z.string().optional(),
    })
    .strict()

export type RuntimeSecretWriteInput = z.infer<
    typeof runtimeSecretWriteInputSchema
>

export const runtimeSecretWriteSchema = z.object({
    ref: z.string(),
    name: runtimeAppSecretNameSchema,
    version: z.number().int().positive(),
    sizeBytes: z.number().int().positive(),
    status: z.literal('active'),
    createdAt: z.iso.datetime(),
    rotatedAt: z.iso.datetime().nullable(),
})

export type RuntimeSecretWrite = z.infer<typeof runtimeSecretWriteSchema>

export const runtimeSecretBindInputSchema = z
    .object({
        name: runtimeAppSecretNameSchema,
        bindingName: runtimeAppSecretNameSchema.optional(),
        expiresSeconds: z.number().int().min(60).max(2592000).optional(),
        stepUpProof: z.string().optional(),
    })
    .strict()

export type RuntimeSecretBindInput = z.infer<
    typeof runtimeSecretBindInputSchema
>

export const runtimeSecretBindingSchema = z.object({
    bindingId: z.uuid(),
    ref: z.string(),
    name: runtimeAppSecretNameSchema,
    bindingName: runtimeAppSecretNameSchema,
    secretVersion: z.number().int().positive(),
    status: z.enum(['active', 'revoked', 'expired']),
    expiresAt: z.iso.datetime().nullable(),
    lease: runtimeSecretLeaseSchema,
})

export type RuntimeSecretBinding = z.infer<typeof runtimeSecretBindingSchema>

export const runtimeSecretBindSchema = z.object({
    binding: runtimeSecretBindingSchema,
})

export type RuntimeSecretBind = z.infer<typeof runtimeSecretBindSchema>

export const runtimeSecretRevokeInputSchema = z
    .object({
        name: runtimeAppSecretNameSchema,
        bindingId: z.uuid().optional(),
        reason: z.string().max(200).optional(),
    })
    .strict()

export type RuntimeSecretRevokeInput = z.infer<
    typeof runtimeSecretRevokeInputSchema
>

export const runtimeSecretRevokeSchema = z.object({
    revoked: z.literal(true),
    ref: z.string(),
    revokedBindingIds: z.array(z.string()),
    revokedLeaseIds: z.array(z.string()),
})

export type RuntimeSecretRevoke = z.infer<typeof runtimeSecretRevokeSchema>

export const runtimeSecretsListContract = standard
    .zod(runtimeSecretsListSchema, 'runtimeSecretsList')
    .list()
    .path('/v1/secrets')
    .input((b) => b.query(runtimeSecretsListQuerySchema))
    .output(runtimeSecretsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSecretsReadContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/secrets/read',
})
    .input((b) => b.body(runtimeSecretReadInputSchema))
    .output(runtimeSecretReadSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSecretsRotateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/secrets/rotate',
})
    .input((b) => b.body(runtimeSecretRotateInputSchema))
    .output(runtimeSecretRotateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSecretsWriteContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/secrets/write',
})
    .input((b) => b.body(runtimeSecretWriteInputSchema))
    .output(runtimeSecretWriteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSecretsBindContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/secrets/bind',
})
    .input((b) => b.body(runtimeSecretBindInputSchema))
    .output(runtimeSecretBindSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSecretsRevokeContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/secrets/revoke',
})
    .input((b) => b.body(runtimeSecretRevokeInputSchema))
    .output(runtimeSecretRevokeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeSecretsContract = oc.router({
    list: runtimeSecretsListContract,
    read: runtimeSecretsReadContract,
    rotate: runtimeSecretsRotateContract,
    write: runtimeSecretsWriteContract,
    bind: runtimeSecretsBindContract,
    revoke: runtimeSecretsRevokeContract,
})

export const domainAppSecretWriteContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/secrets/write',
})
    .input((b) => b.body(runtimeSecretWriteInputSchema))
    .output(runtimeSecretWriteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSecretBindContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/secrets/bind',
})
    .input((b) => b.body(runtimeSecretBindInputSchema))
    .output(runtimeSecretBindSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSecretRevokeContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/secrets/revoke',
})
    .input((b) => b.body(runtimeSecretRevokeInputSchema))
    .output(runtimeSecretRevokeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export type RuntimeSecretsContract = typeof runtimeSecretsContract
