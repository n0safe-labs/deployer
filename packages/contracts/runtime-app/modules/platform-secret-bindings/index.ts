import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'
import { runtimeSecretLeaseSchema } from '../secrets'

export {
    PLATFORM_SECRET_BINDING_FEATURE,
    PLATFORM_SECRET_BINDING_FEATURE_SCOPES,
    PLATFORM_SECRET_BINDING_METADATA_SCOPE,
    PLATFORM_SECRET_BINDING_PROCEDURE_REGISTRY_ADDITIONS,
    PLATFORM_SECRET_BINDING_READ_SCOPE,
} from './registry'

export const runtimeStepUpActionSchema = z.enum([
    'secret.resolve',
    'secret.bind',
    'secret.reveal',
    'secret.write',
])
export type RuntimeStepUpAction = z.infer<typeof runtimeStepUpActionSchema>

export const runtimeStepUpIssueInputSchema = z
    .object({
        action: runtimeStepUpActionSchema,
        resourceRef: z.string().trim().min(1).max(300),
    })
    .strict()
export type RuntimeStepUpIssueInput = z.infer<
    typeof runtimeStepUpIssueInputSchema
>

export const runtimeStepUpProofSchema = z.object({
    proof: z.string().min(1).max(4_096),
    proofId: z.uuid(),
    nonce: z.string().min(1),
    action: runtimeStepUpActionSchema,
    resourceRef: z.string(),
    issuedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
})
export type RuntimeStepUpProof = z.infer<typeof runtimeStepUpProofSchema>

export const runtimePlatformSecretBindingVersionModeSchema = z.enum([
    'pinned',
    'latest',
])
export type RuntimePlatformSecretBindingVersionMode = z.infer<
    typeof runtimePlatformSecretBindingVersionModeSchema
>

export const runtimePlatformSecretBindingStatusSchema = z.enum([
    'active',
    'revoked',
    'expired',
])
export type RuntimePlatformSecretBindingStatus = z.infer<
    typeof runtimePlatformSecretBindingStatusSchema
>

/** Metadata view of a workload-to-platform-secret binding. No sealed ref. */
export const runtimePlatformSecretBindingSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    projectId: z.uuid().nullable(),
    environmentId: z.uuid().nullable(),
    environment: z.string().nullable(),
    serviceId: z.uuid(),
    deploymentId: z.string().nullable(),
    workloadId: z.string().nullable(),
    grantId: z.uuid().nullable(),
    platformSecretId: z.uuid(),
    platformSecretKey: z.string(),
    versionMode: runtimePlatformSecretBindingVersionModeSchema,
    pinnedVersion: z.number().int().positive().nullable(),
    status: runtimePlatformSecretBindingStatusSchema,
    expiresAt: z.iso.datetime().nullable(),
    rotatedAt: z.iso.datetime().nullable(),
    revision: z.number().int().positive(),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type RuntimePlatformSecretBinding = z.infer<
    typeof runtimePlatformSecretBindingSchema
>

export const runtimePlatformSecretBindingsListQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).max(1_024).optional(),
    status: runtimePlatformSecretBindingStatusSchema.optional(),
})
export type RuntimePlatformSecretBindingsListQuery = z.infer<
    typeof runtimePlatformSecretBindingsListQuerySchema
>

export const runtimePlatformSecretBindingsListSchema = z.object({
    bindings: z.array(runtimePlatformSecretBindingSchema),
    nextCursor: z.string().nullable(),
    generatedAt: z.iso.datetime(),
})
export type RuntimePlatformSecretBindingsList = z.infer<
    typeof runtimePlatformSecretBindingsListSchema
>

/**
 * Resolve one binding. Proof `resourceRef` must be the binding id. When `ref`
 * is supplied it resolves the binding by its `platform-secret:<key>` ref (or
 * raw key); if both are supplied they must agree.
 */
export const runtimeSecretBindingResolveInputSchema = z
    .object({
        bindingId: z.uuid().optional(),
        ref: z.string().trim().min(1).max(300).optional(),
        stepUpProof: z.string().min(1).max(4_096),
    })
    .strict()
    .superRefine((value, context) => {
        if (value.bindingId === undefined && value.ref === undefined) {
            context.addIssue({
                code: 'custom',
                message: 'Provide bindingId or ref',
                path: ['bindingId'],
            })
        }
    })
export type RuntimeSecretBindingResolveInput = z.infer<
    typeof runtimeSecretBindingResolveInputSchema
>

export const runtimeSecretBindingResolveSchema = z.object({
    bindingId: z.uuid(),
    ref: z.string(),
    secretKind: z.enum(['string', 'secret', 'file']),
    value: z.string(),
    platformSecretId: z.uuid(),
    platformSecretKey: z.string(),
    version: z.number().int().positive(),
    versionId: z.uuid(),
    lease: runtimeSecretLeaseSchema,
    resolvedAt: z.iso.datetime(),
})
export type RuntimeSecretBindingResolve = z.infer<
    typeof runtimeSecretBindingResolveSchema
>

/**
 * Deterministic sealed-reference value stored encrypted in
 * `runtime_app_platform_secret_bindings.sealed_reference_ciphertext`.
 */
export function platformSecretSealedReference(input: {
    readonly platformSecretId: string
    readonly platformSecretKey: string
    readonly versionMode: RuntimePlatformSecretBindingVersionMode
    readonly pinnedVersion?: number | null
}): string {
    if (
        input.versionMode === 'pinned' &&
        (input.pinnedVersion === undefined ||
            input.pinnedVersion === null ||
            !Number.isInteger(input.pinnedVersion) ||
            input.pinnedVersion < 1)
    ) {
        throw new Error('A pinned binding needs a positive pinnedVersion')
    }
    const version =
        input.versionMode === 'pinned' ? String(input.pinnedVersion) : 'latest'
    return `platform-secret:${input.platformSecretId}:v${version}:${input.platformSecretKey}`
}

export const secretBindingsListContract = standard
    .zod(runtimePlatformSecretBindingsListSchema, 'runtimeSecretBindingsList')
    .list()
    .path('/v1/secret-bindings')
    .input((b) => b.query(runtimePlatformSecretBindingsListQuerySchema))
    .output(runtimePlatformSecretBindingsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const secretBindingResolveContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/secret-bindings/resolve',
})
    .input((b) => b.body(runtimeSecretBindingResolveInputSchema))
    .output(runtimeSecretBindingResolveSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeStepUpIssueContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/secrets/step-up',
})
    .input((b) => b.body(runtimeStepUpIssueInputSchema))
    .output(runtimeStepUpProofSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

/**
 * Router shape: `{ bindings: { list, resolve }, stepUp: { issue } }`.
 * Compose under a namespace (for example `secretBindings: ...`) in the
 * node-agent runtime router and SDK contract.
 */
export const runtimePlatformSecretBindingsContract = oc.router({
    bindings: oc.router({
        list: secretBindingsListContract,
        resolve: secretBindingResolveContract,
    }),
    stepUp: oc.router({
        issue: runtimeStepUpIssueContract,
    }),
})

export type RuntimePlatformSecretBindingsContract =
    typeof runtimePlatformSecretBindingsContract

export const domainAppSecretBindingsListContract = standard
    .zod(runtimePlatformSecretBindingsListSchema, 'domainAppSecretBindingsList')
    .list()
    .path('/app/v1/runtime/secret-bindings')
    .input((b) => b.query(runtimePlatformSecretBindingsListQuerySchema))
    .output(runtimePlatformSecretBindingsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppSecretBindingResolveContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/secret-bindings/resolve',
})
    .input((b) => b.body(runtimeSecretBindingResolveInputSchema))
    .output(runtimeSecretBindingResolveSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppStepUpIssueContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/secrets/step-up',
})
    .input((b) => b.body(runtimeStepUpIssueInputSchema))
    .output(runtimeStepUpProofSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
