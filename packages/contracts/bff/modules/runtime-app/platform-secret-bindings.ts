import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import {
    platformSecretSealedReference,
    runtimePlatformSecretBindingSchema,
    runtimePlatformSecretBindingStatusSchema,
    runtimePlatformSecretBindingVersionModeSchema,
} from '@deployer/runtime-app-contracts/modules/platform-secret-bindings/index'

/**
 * Operator admin API for H03 workload-to-platform-secret bindings.
 *
 * Responses are metadata only: the sealed reference and secret value never
 * leave the runtime resolver response.
 */

export const runtimeAppPlatformSecretBindingStatusSchema =
    runtimePlatformSecretBindingStatusSchema
export type RuntimeAppPlatformSecretBindingStatus = z.output<
    typeof runtimeAppPlatformSecretBindingStatusSchema
>

export const runtimeAppPlatformSecretBindingVersionModeSchema =
    runtimePlatformSecretBindingVersionModeSchema
export type RuntimeAppPlatformSecretBindingVersionMode = z.output<
    typeof runtimeAppPlatformSecretBindingVersionModeSchema
>

export const runtimeAppPlatformSecretBindingSealedReference =
    platformSecretSealedReference

export const runtimeAppPlatformSecretBindingSchema =
    runtimePlatformSecretBindingSchema
export type RuntimeAppPlatformSecretBinding = z.output<
    typeof runtimeAppPlatformSecretBindingSchema
>

export const runtimeAppPlatformSecretBindingListQuerySchema = z.object({
    serviceId: z.uuid().optional(),
    deploymentId: z.string().trim().min(1).max(200).optional(),
    platformSecretId: z.uuid().optional(),
    status: runtimeAppPlatformSecretBindingStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).max(1_024).optional(),
})
export type RuntimeAppPlatformSecretBindingListQuery = z.output<
    typeof runtimeAppPlatformSecretBindingListQuerySchema
>

export const runtimeAppPlatformSecretBindingListSchema = z.object({
    bindings: z.array(runtimeAppPlatformSecretBindingSchema),
    nextCursor: z.string().nullable(),
    generatedAt: z.iso.datetime(),
})
export type RuntimeAppPlatformSecretBindingList = z.output<
    typeof runtimeAppPlatformSecretBindingListSchema
>

export const runtimeAppPlatformSecretBindingCreateSchema = z
    .object({
        projectId: z.uuid().nullable().optional(),
        environmentId: z.uuid().nullable().optional(),
        serviceId: z.uuid(),
        deploymentId: z.string().trim().min(1).max(200).nullable().optional(),
        workloadId: z.string().trim().min(1).max(200).nullable().optional(),
        grantId: z.uuid(),
        platformSecretId: z.uuid().optional(),
        platformSecretKey: z.string().trim().min(1).max(200).optional(),
        versionMode:
            runtimeAppPlatformSecretBindingVersionModeSchema.default('pinned'),
        pinnedVersion: z.number().int().positive().optional(),
        expiresAt: z.iso.datetime().optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
    })
    .superRefine((value, context) => {
        const byId = value.platformSecretId !== undefined
        const byKey = value.platformSecretKey !== undefined
        if (byId === byKey) {
            context.addIssue({
                code: 'custom',
                message:
                    'Provide exactly one of platformSecretId or platformSecretKey',
                path: ['platformSecretId'],
            })
        }
        if (
            value.versionMode === 'pinned' &&
            value.pinnedVersion === undefined
        ) {
            context.addIssue({
                code: 'custom',
                message: 'A pinned binding requires pinnedVersion',
                path: ['pinnedVersion'],
            })
        }
        if (
            value.versionMode === 'latest' &&
            value.pinnedVersion !== undefined
        ) {
            context.addIssue({
                code: 'custom',
                message: 'A latest binding must not set pinnedVersion',
                path: ['pinnedVersion'],
            })
        }
    })
export type RuntimeAppPlatformSecretBindingCreate = z.output<
    typeof runtimeAppPlatformSecretBindingCreateSchema
>

export const runtimeAppPlatformSecretBindingRevokeSchema = z.object({
    reason: z.string().trim().max(500).optional(),
})
export type RuntimeAppPlatformSecretBindingRevoke = z.output<
    typeof runtimeAppPlatformSecretBindingRevokeSchema
>

const bindingIdParamsSchema = z.object({ bindingId: z.uuid() })

export const runtimeAppPlatformSecretBindingListContract = standard
    .zod(
        runtimeAppPlatformSecretBindingListSchema,
        'runtimeAppPlatformSecretBindingList'
    )
    .list()
    .path('/runtime-app/platform-secret-bindings')
    .input((b) => b.query(runtimeAppPlatformSecretBindingListQuerySchema))
    .output(runtimeAppPlatformSecretBindingListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPlatformSecretBindingGetContract = standard
    .zod(
        runtimeAppPlatformSecretBindingSchema,
        'runtimeAppPlatformSecretBinding'
    )
    .read()
    .path('/runtime-app/platform-secret-bindings/{bindingId}')
    .input((b) => b.params(bindingIdParamsSchema))
    .output(runtimeAppPlatformSecretBindingSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPlatformSecretBindingCreateContract = standard
    .zod(
        runtimeAppPlatformSecretBindingSchema,
        'runtimeAppPlatformSecretBindingCreate'
    )
    .create()
    .path('/runtime-app/platform-secret-bindings')
    .input((b) => b.body(runtimeAppPlatformSecretBindingCreateSchema))
    .output(runtimeAppPlatformSecretBindingSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPlatformSecretBindingRevokeContract = standard
    .zod(
        runtimeAppPlatformSecretBindingSchema,
        'runtimeAppPlatformSecretBindingRevoke'
    )
    .create()
    .path('/runtime-app/platform-secret-bindings/{bindingId}/revoke')
    .input((b) =>
        b
            .params(bindingIdParamsSchema)
            .body(runtimeAppPlatformSecretBindingRevokeSchema)
    )
    .output(runtimeAppPlatformSecretBindingSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const runtimeAppPlatformSecretBindingsContract = oc.router({
    list: runtimeAppPlatformSecretBindingListContract,
    get: runtimeAppPlatformSecretBindingGetContract,
    create: runtimeAppPlatformSecretBindingCreateContract,
    revoke: runtimeAppPlatformSecretBindingRevokeContract,
})

export type RuntimeAppPlatformSecretBindingsContract =
    typeof runtimeAppPlatformSecretBindingsContract
