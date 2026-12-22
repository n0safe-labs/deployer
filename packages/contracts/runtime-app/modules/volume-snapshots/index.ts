import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export {
    VOLUME_SNAPSHOT_FEATURE,
    VOLUME_SNAPSHOT_FEATURE_SCOPES,
    VOLUME_SNAPSHOT_PROCEDURE_REGISTRY_ADDITIONS,
    VOLUME_SNAPSHOT_READ_SCOPE,
    VOLUME_SNAPSHOT_WRITE_SCOPE,
} from './registry'

export const runtimeVolumeSnapshotProviderSchema = z.enum([
    'kubernetes',
    'nomad',
])

export type RuntimeVolumeSnapshotProvider = z.infer<
    typeof runtimeVolumeSnapshotProviderSchema
>

export const runtimeVolumeSnapshotStatusSchema = z.enum([
    'pending',
    'running',
    'ready',
    'failed',
    'refused',
])

export type RuntimeVolumeSnapshotStatus = z.infer<
    typeof runtimeVolumeSnapshotStatusSchema
>

export const runtimeVolumeSnapshotKindSchema = z.enum([
    'backup',
    'restore',
    'delete',
    'status',
])

export type RuntimeVolumeSnapshotKind = z.infer<
    typeof runtimeVolumeSnapshotKindSchema
>

export const runtimeVolumeSnapshotRefusalSchema = z.object({
    code: z.string(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
    message: z.string(),
})

export type RuntimeVolumeSnapshotRefusal = z.infer<
    typeof runtimeVolumeSnapshotRefusalSchema
>

export const runtimeVolumeSnapshotOperationSchema = z.object({
    id: z.uuid(),
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    provider: runtimeVolumeSnapshotProviderSchema,
    volumeName: z.string(),
    kind: runtimeVolumeSnapshotKindSchema,
    status: runtimeVolumeSnapshotStatusSchema,
    externalNamespace: z.string().nullable(),
    externalName: z.string().nullable(),
    externalUid: z.string().nullable(),
    snapshotClass: z.string().nullable(),
    artifactRef: z.string().nullable(),
    restoreTargetVolume: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative(),
    checksum: z.string().nullable(),
    refusal: runtimeVolumeSnapshotRefusalSchema.nullable(),
    error: z.string().nullable(),
    createdAt: z.iso.datetime(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
    updatedAt: z.iso.datetime(),
})

export type RuntimeVolumeSnapshotOperation = z.infer<
    typeof runtimeVolumeSnapshotOperationSchema
>

export const runtimeVolumeSnapshotOperationEnvelopeSchema = z.object({
    operation: runtimeVolumeSnapshotOperationSchema,
})

export type RuntimeVolumeSnapshotOperationEnvelope = z.infer<
    typeof runtimeVolumeSnapshotOperationEnvelopeSchema
>

export const runtimeVolumeSnapshotsListQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).max(1_024).optional(),
    volumeName: z.string().trim().min(1).max(255).optional(),
    provider: runtimeVolumeSnapshotProviderSchema.optional(),
    status: runtimeVolumeSnapshotStatusSchema.optional(),
})

export type RuntimeVolumeSnapshotsListQuery = z.infer<
    typeof runtimeVolumeSnapshotsListQuerySchema
>
export type RuntimeVolumeSnapshotsListQueryInput = z.input<
    typeof runtimeVolumeSnapshotsListQuerySchema
>

export const runtimeVolumeSnapshotsListSchema = z.object({
    operations: z.array(runtimeVolumeSnapshotOperationSchema),
    nextCursor: z.string().nullable(),
    generatedAt: z.iso.datetime(),
})

export type RuntimeVolumeSnapshotsList = z.infer<
    typeof runtimeVolumeSnapshotsListSchema
>

export const runtimeVolumeSnapshotBackupInputSchema = z
    .object({
        volumeName: z.string().trim().min(1).max(255),
        provider: runtimeVolumeSnapshotProviderSchema,
        snapshotClass: z.string().trim().min(1).max(200).optional(),
    })
    .strict()

export type RuntimeVolumeSnapshotBackupInput = z.infer<
    typeof runtimeVolumeSnapshotBackupInputSchema
>

export const runtimeVolumeSnapshotOperationIdParamsSchema = z.object({
    operationId: z.uuid(),
})

export type RuntimeVolumeSnapshotOperationIdParams = z.infer<
    typeof runtimeVolumeSnapshotOperationIdParamsSchema
>

export const runtimeVolumeSnapshotRestoreInputSchema = z
    .object({
        confirm: z.literal(true),
        targetVolumeName: z.string().trim().min(1).max(255).optional(),
    })
    .strict()

export type RuntimeVolumeSnapshotRestoreInput = z.infer<
    typeof runtimeVolumeSnapshotRestoreInputSchema
>

export const runtimeVolumeSnapshotDeleteSchema = z.object({
    deleted: z.literal(true),
    operation: runtimeVolumeSnapshotOperationSchema,
})

export type RuntimeVolumeSnapshotDelete = z.infer<
    typeof runtimeVolumeSnapshotDeleteSchema
>

export const runtimeVolumeSnapshotListContract = standard
    .zod(runtimeVolumeSnapshotsListSchema, 'runtimeVolumeSnapshotsList')
    .list()
    .path('/v1/volume-snapshots')
    .input((b) => b.query(runtimeVolumeSnapshotsListQuerySchema))
    .output(runtimeVolumeSnapshotsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeVolumeSnapshotBackupContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/volume-snapshots',
})
    .input((b) => b.body(runtimeVolumeSnapshotBackupInputSchema))
    .output(runtimeVolumeSnapshotOperationEnvelopeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeVolumeSnapshotRestoreContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/volume-snapshots/{operationId}/restore',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeVolumeSnapshotOperationIdParamsSchema)
            .body(runtimeVolumeSnapshotRestoreInputSchema)
    )
    .output(runtimeVolumeSnapshotOperationEnvelopeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeVolumeSnapshotDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/v1/volume-snapshots/{operationId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeVolumeSnapshotOperationIdParamsSchema))
    .output(runtimeVolumeSnapshotDeleteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeVolumeSnapshotsContract = oc.router({
    list: runtimeVolumeSnapshotListContract,
    backup: runtimeVolumeSnapshotBackupContract,
    restore: runtimeVolumeSnapshotRestoreContract,
    delete: runtimeVolumeSnapshotDeleteContract,
})

export type RuntimeVolumeSnapshotsContract =
    typeof runtimeVolumeSnapshotsContract

export const domainAppVolumeSnapshotsListContract = standard
    .zod(runtimeVolumeSnapshotsListSchema, 'domainAppVolumeSnapshotsList')
    .list()
    .path('/app/v1/runtime/volume-snapshots')
    .input((b) => b.query(runtimeVolumeSnapshotsListQuerySchema))
    .output(runtimeVolumeSnapshotsListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppVolumeSnapshotBackupContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/volume-snapshots',
})
    .input((b) => b.body(runtimeVolumeSnapshotBackupInputSchema))
    .output(runtimeVolumeSnapshotOperationEnvelopeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppVolumeSnapshotRestoreContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/volume-snapshots/{operationId}/restore',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeVolumeSnapshotOperationIdParamsSchema)
            .body(runtimeVolumeSnapshotRestoreInputSchema)
    )
    .output(runtimeVolumeSnapshotOperationEnvelopeSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppVolumeSnapshotDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/app/v1/runtime/volume-snapshots/{operationId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeVolumeSnapshotOperationIdParamsSchema))
    .output(runtimeVolumeSnapshotDeleteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
