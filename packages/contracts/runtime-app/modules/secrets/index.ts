import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export const runtimeSecretKindSchema = z.enum([
    'environment_variable',
    'secret_reference',
    'external_provider',
    'platform_secret',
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

export const runtimeSecretsContract = oc.router({
    list: runtimeSecretsListContract,
    read: runtimeSecretsReadContract,
    rotate: runtimeSecretsRotateContract,
})

export type RuntimeSecretsContract = typeof runtimeSecretsContract
