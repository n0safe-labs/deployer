import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    RouteBuilder,
    standard,
    ZodPluginTransformer,
} from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export { VOLUME_BACKUP_PROCEDURE_REGISTRY_ADDITIONS } from './registry'

export const runtimeVolumeBackupProviderSchema = z.enum([
    'local',
    'docker',
    'kubernetes',
    'nomad',
    's3',
])
export type RuntimeVolumeBackupProvider = z.infer<
    typeof runtimeVolumeBackupProviderSchema
>

export const runtimeVolumeBackupDestinationSchema = z.enum(['local', 's3'])
export type RuntimeVolumeBackupDestination = z.infer<
    typeof runtimeVolumeBackupDestinationSchema
>

export const runtimeVolumeBackupCompressionSchema = z.enum([
    'none',
    'gzip',
    'zstd',
])
export type RuntimeVolumeBackupCompression = z.infer<
    typeof runtimeVolumeBackupCompressionSchema
>

export const runtimeVolumeBackupStatusSchema = z.enum([
    'pending',
    'running',
    'ready',
    'failed',
])
export type RuntimeVolumeBackupStatus = z.infer<
    typeof runtimeVolumeBackupStatusSchema
>

export const runtimeVolumeBackupRunKindSchema = z.enum([
    'backup',
    'restore',
    'delete',
    'drill',
])
export type RuntimeVolumeBackupRunKind = z.infer<
    typeof runtimeVolumeBackupRunKindSchema
>

export const runtimeVolumeBackupRunStatusSchema = z.enum([
    'pending',
    'running',
    'succeeded',
    'failed',
    'refused',
])
export type RuntimeVolumeBackupRunStatus = z.infer<
    typeof runtimeVolumeBackupRunStatusSchema
>

export const runtimeVolumeBackupManifestSchema = z.record(
    z.string(),
    z.unknown()
)
export type RuntimeVolumeBackupManifest = z.infer<
    typeof runtimeVolumeBackupManifestSchema
>

export const runtimeVolumeBackupSchema = z.object({
    id: z.uuid(),
    volumeName: z.string(),
    provider: runtimeVolumeBackupProviderSchema,
    destination: runtimeVolumeBackupDestinationSchema,
    status: runtimeVolumeBackupStatusSchema,
    sizeBytes: z.number().int().nonnegative(),
    checksum: z.string().nullable(),
    compression: runtimeVolumeBackupCompressionSchema,
    storageLocation: z.string(),
    credentialRef: z.string().nullable(),
    manifest: runtimeVolumeBackupManifestSchema,
    error: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    deletedAt: z.iso.datetime().nullable(),
})
export type RuntimeVolumeBackup = z.infer<typeof runtimeVolumeBackupSchema>

export const runtimeVolumeBackupRunSchema = z.object({
    id: z.uuid(),
    backupId: z.uuid().nullable(),
    kind: runtimeVolumeBackupRunKindSchema,
    status: runtimeVolumeBackupRunStatusSchema,
    error: z.string().nullable(),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
})
export type RuntimeVolumeBackupRun = z.infer<
    typeof runtimeVolumeBackupRunSchema
>

export const runtimeVolumeBackupListQuerySchema = z
    .object({
        limit: z.coerce.number().int().min(1).max(100).default(20),
        cursor: z.string().min(1).max(1024).optional(),
        volumeName: z.string().trim().min(1).max(255).optional(),
    })
    .strict()
export type RuntimeVolumeBackupListQuery = z.input<
    typeof runtimeVolumeBackupListQuerySchema
>
export type RuntimeVolumeBackupListQueryParsed = z.output<
    typeof runtimeVolumeBackupListQuerySchema
>

export const runtimeVolumeBackupListSchema = z.object({
    backups: z.array(runtimeVolumeBackupSchema),
    nextCursor: z.string().nullable(),
    generatedAt: z.iso.datetime(),
})
export type RuntimeVolumeBackupList = z.infer<
    typeof runtimeVolumeBackupListSchema
>

export const runtimeVolumeBackupIdParamsSchema = z.object({
    backupId: z.uuid(),
})
export type RuntimeVolumeBackupIdParams = z.infer<
    typeof runtimeVolumeBackupIdParamsSchema
>

export const runtimeVolumeBackupCreateInputSchema = z
    .object({
        volumeName: z.string().trim().min(1).max(255),
        destination: runtimeVolumeBackupDestinationSchema.default('local'),
        compression: runtimeVolumeBackupCompressionSchema.default('gzip'),
        provider: runtimeVolumeBackupProviderSchema.default('local'),
    })
    .strict()
export type RuntimeVolumeBackupCreateInput = z.input<
    typeof runtimeVolumeBackupCreateInputSchema
>
export type RuntimeVolumeBackupCreateInputParsed = z.output<
    typeof runtimeVolumeBackupCreateInputSchema
>

export const runtimeVolumeBackupCreateSchema = z.object({
    backup: runtimeVolumeBackupSchema,
    run: runtimeVolumeBackupRunSchema,
})
export type RuntimeVolumeBackupCreate = z.infer<
    typeof runtimeVolumeBackupCreateSchema
>

export const runtimeVolumeBackupRestoreInputSchema = z
    .object({
        confirm: z.literal(true),
        targetVolumeName: z.string().trim().min(1).max(255).optional(),
    })
    .strict()
export type RuntimeVolumeBackupRestoreInput = z.input<
    typeof runtimeVolumeBackupRestoreInputSchema
>

export const runtimeVolumeBackupRestoreSchema = z.object({
    backupId: z.uuid(),
    volumeName: z.string(),
    restoredAt: z.iso.datetime(),
    source: z.string().optional(),
    run: runtimeVolumeBackupRunSchema,
    message: z.string(),
})
export type RuntimeVolumeBackupRestore = z.infer<
    typeof runtimeVolumeBackupRestoreSchema
>

export const runtimeVolumeBackupDrillSchema = z.object({
    backupId: z.uuid(),
    status: z.enum(['succeeded', 'failed']),
    checksumVerified: z.boolean(),
    manifestValid: z.boolean(),
    restoredFileCount: z.number().int().nonnegative().nullable(),
    message: z.string(),
    run: runtimeVolumeBackupRunSchema,
})
export type RuntimeVolumeBackupDrill = z.infer<
    typeof runtimeVolumeBackupDrillSchema
>

export const runtimeVolumeBackupDeleteSchema = z.object({
    deleted: z.literal(true),
    backupId: z.uuid(),
})
export type RuntimeVolumeBackupDelete = z.infer<
    typeof runtimeVolumeBackupDeleteSchema
>

export const runtimeVolumeBackupsListContract = standard
    .zod(runtimeVolumeBackupListSchema, 'runtimeVolumeBackupsList')
    .list()
    .path('/v1/storage/volume-backups')
    .input((b) => b.query(runtimeVolumeBackupListQuerySchema))
    .output(runtimeVolumeBackupListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeVolumeBackupGetContract = standard
    .zod(runtimeVolumeBackupSchema, 'runtimeVolumeBackup')
    .list()
    .path('/v1/storage/volume-backups/{backupId}')
    .input((b) => b.params(runtimeVolumeBackupIdParamsSchema))
    .output(runtimeVolumeBackupSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeVolumeBackupCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/storage/volume-backups',
})
    .input((b) => b.body(runtimeVolumeBackupCreateInputSchema))
    .output(runtimeVolumeBackupCreateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeVolumeBackupRestoreContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/storage/volume-backups/{backupId}/restore',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeVolumeBackupIdParamsSchema)
            .body(runtimeVolumeBackupRestoreInputSchema)
    )
    .output(runtimeVolumeBackupRestoreSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeVolumeBackupDrillContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/storage/volume-backups/{backupId}/drill',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeVolumeBackupIdParamsSchema))
    .output(runtimeVolumeBackupDrillSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeVolumeBackupDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/v1/storage/volume-backups/{backupId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeVolumeBackupIdParamsSchema))
    .output(runtimeVolumeBackupDeleteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeVolumeBackupsContract = oc.router({
    list: runtimeVolumeBackupsListContract,
    get: runtimeVolumeBackupGetContract,
    create: runtimeVolumeBackupCreateContract,
    restore: runtimeVolumeBackupRestoreContract,
    drill: runtimeVolumeBackupDrillContract,
    delete: runtimeVolumeBackupDeleteContract,
})

export type RuntimeVolumeBackupsContract = typeof runtimeVolumeBackupsContract

/** Domain-app route on runtime-tier (called by the node-agent gateway). */
export const domainAppVolumeBackupsListContract = standard
    .zod(runtimeVolumeBackupListSchema, 'domainAppVolumeBackupsList')
    .list()
    .path('/app/v1/runtime/storage/volume-backups')
    .input((b) => b.query(runtimeVolumeBackupListQuerySchema))
    .output(runtimeVolumeBackupListSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppVolumeBackupGetContract = standard
    .zod(runtimeVolumeBackupSchema, 'domainAppVolumeBackup')
    .list()
    .path('/app/v1/runtime/storage/volume-backups/{backupId}')
    .input((b) => b.params(runtimeVolumeBackupIdParamsSchema))
    .output(runtimeVolumeBackupSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppVolumeBackupCreateContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/storage/volume-backups',
})
    .input((b) => b.body(runtimeVolumeBackupCreateInputSchema))
    .output(runtimeVolumeBackupCreateSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppVolumeBackupRestoreContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/storage/volume-backups/{backupId}/restore',
    use: new ZodPluginTransformer(),
})
    .input((b) =>
        b
            .params(runtimeVolumeBackupIdParamsSchema)
            .body(runtimeVolumeBackupRestoreInputSchema)
    )
    .output(runtimeVolumeBackupRestoreSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppVolumeBackupDrillContract = new RouteBuilder({
    method: 'POST',
    path: '/app/v1/runtime/storage/volume-backups/{backupId}/drill',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeVolumeBackupIdParamsSchema))
    .output(runtimeVolumeBackupDrillSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppVolumeBackupDeleteContract = new RouteBuilder({
    method: 'DELETE',
    path: '/app/v1/runtime/storage/volume-backups/{backupId}',
    use: new ZodPluginTransformer(),
})
    .input((b) => b.params(runtimeVolumeBackupIdParamsSchema))
    .output(runtimeVolumeBackupDeleteSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()
