import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { RouteBuilder, standard } from '@deployer/orpc-utils'

import { runtimeErrorContracts } from '../meta/protocol'

export const RUNTIME_STORAGE_PRESIGN_DEFAULT_SECONDS = 300
export const RUNTIME_STORAGE_PRESIGN_MIN_SECONDS = 10
export const RUNTIME_STORAGE_PRESIGN_MAX_SECONDS = 3600

export const RUNTIME_STORAGE_CREDENTIAL_DEFAULT_TTL_SECONDS = 900
export const RUNTIME_STORAGE_CREDENTIAL_MIN_TTL_SECONDS = 900
export const RUNTIME_STORAGE_CREDENTIAL_MAX_TTL_SECONDS = 3600

export const runtimeStorageFreeSpaceSchema = z.object({
    status: z.enum(['known', 'unknown']),
    bytes: z.number().int().nonnegative().nullable(),
    reason: z.string().nullable(),
})

export type RuntimeStorageFreeSpace = z.infer<
    typeof runtimeStorageFreeSpaceSchema
>

export const runtimeStorageVolumeSchema = z.object({
    name: z.string(),
    storageType: z.enum(['volume', 'local', 'nfs']),
    mountPath: z.string(),
    readOnly: z.boolean(),
    freeSpace: runtimeStorageFreeSpaceSchema,
})

export type RuntimeStorageVolume = z.infer<typeof runtimeStorageVolumeSchema>

export const runtimeStorageObjectStoreSchema = z.object({
    bucketId: z.string(),
    bucketName: z.string(),
    endpoint: z.string(),
    region: z.string(),
    prefix: z.string().nullable(),
    forcePathStyle: z.boolean(),
})

export type RuntimeStorageObjectStore = z.infer<
    typeof runtimeStorageObjectStoreSchema
>

export const runtimeStorageVolumesSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    storageType: z.enum(['volume', 'local', 'nfs', 's3']).nullable(),
    volumes: z.array(runtimeStorageVolumeSchema),
    objectStore: runtimeStorageObjectStoreSchema.nullable(),
    generatedAt: z.iso.datetime(),
})

export type RuntimeStorageVolumes = z.infer<typeof runtimeStorageVolumesSchema>

export const runtimeStoragePresignInputSchema = z
    .object({
        key: z.string().trim().min(1).max(1024),
        expiresSeconds: z
            .number()
            .int()
            .min(RUNTIME_STORAGE_PRESIGN_MIN_SECONDS)
            .max(RUNTIME_STORAGE_PRESIGN_MAX_SECONDS)
            .default(RUNTIME_STORAGE_PRESIGN_DEFAULT_SECONDS),
        contentType: z.string().trim().min(1).max(255).optional(),
    })
    .strict()

export type RuntimeStoragePresignInput = z.input<
    typeof runtimeStoragePresignInputSchema
>

export const runtimeStoragePresignSchema = z.object({
    url: z.url(),
    method: z.enum(['GET', 'PUT']),
    key: z.string(),
    ttlSeconds: z.number().int().positive(),
    expiresAt: z.iso.datetime(),
})

export type RuntimeStoragePresign = z.infer<typeof runtimeStoragePresignSchema>

export const runtimeStorageCredentialRedeemInputSchema = z
    .object({
        ref: z.string().trim().min(1).max(128),
        ttlSeconds: z
            .number()
            .int()
            .min(RUNTIME_STORAGE_CREDENTIAL_MIN_TTL_SECONDS)
            .max(RUNTIME_STORAGE_CREDENTIAL_MAX_TTL_SECONDS)
            .default(RUNTIME_STORAGE_CREDENTIAL_DEFAULT_TTL_SECONDS),
    })
    .strict()

export type RuntimeStorageCredentialRedeemInput = z.input<
    typeof runtimeStorageCredentialRedeemInputSchema
>

export const runtimeStorageCredentialRedeemSchema = z.object({
    leaseId: z.uuid(),
    ref: z.string(),
    status: z.enum(['active', 'expired', 'revoked']),
    bucketId: z.string(),
    bucketName: z.string(),
    endpoint: z.string(),
    region: z.string(),
    prefix: z.string().nullable(),
    forcePathStyle: z.boolean(),
    issuedAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    revokedPriorLeaseIds: z.array(z.string()),
    credentials: z.object({
        accessKeyId: z.string(),
        secretAccessKey: z.string(),
        sessionToken: z.string(),
    }),
})

export type RuntimeStorageCredentialRedeem = z.infer<
    typeof runtimeStorageCredentialRedeemSchema
>

export {
    STORAGE_H03_FEATURE,
    STORAGE_H03_FEATURE_SCOPES,
    STORAGE_H03_FREE_SPACE_SCOPE,
    STORAGE_H03_PROCEDURE_REGISTRY_ADDITIONS,
} from './registry'

export const RUNTIME_STORAGE_FREE_SPACE_DEFAULT_STALE_AFTER_MS = 60_000
export const RUNTIME_STORAGE_FREE_SPACE_MIN_STALE_AFTER_MS = 1_000
export const RUNTIME_STORAGE_FREE_SPACE_MAX_STALE_AFTER_MS = 3_600_000

export const runtimeStorageFreeSpaceStatusSchema = z.enum([
    'ok',
    'stale',
    'unknown',
])

export type RuntimeStorageFreeSpaceStatus = z.infer<
    typeof runtimeStorageFreeSpaceStatusSchema
>

export const runtimeStorageFreeSpaceWarningCodeSchema = z.enum([
    'free_space_low',
    'free_space_critical',
    'inodes_low',
])

export const runtimeStorageFreeSpaceWarningSchema = z.object({
    code: runtimeStorageFreeSpaceWarningCodeSchema,
    thresholdBytes: z.number().int().nonnegative().nullable(),
    thresholdPercent: z.number().min(0).max(100).nullable(),
    message: z.string(),
})

export type RuntimeStorageFreeSpaceWarning = z.infer<
    typeof runtimeStorageFreeSpaceWarningSchema
>

export const runtimeStorageVolumeStatSchema = z.object({
    volumeName: z.string(),
    mountPath: z.string(),
    provider: z.enum(['local', 'volume', 'nfs', 's3', 'unknown']),
    status: runtimeStorageFreeSpaceStatusSchema,
    totalBytes: z.number().int().nonnegative().nullable(),
    freeBytes: z.number().int().nonnegative().nullable(),
    usedBytes: z.number().int().nonnegative().nullable(),
    inodesTotal: z.number().int().nonnegative().nullable(),
    inodesFree: z.number().int().nonnegative().nullable(),
    collectedAt: z.iso.datetime().nullable(),
    staleAfterMs: z.number().int().positive(),
    reason: z.string().nullable(),
    dependency: z.string().nullable(),
    manualPath: z.string().nullable(),
    warnings: z.array(runtimeStorageFreeSpaceWarningSchema),
})

export type RuntimeStorageVolumeStat = z.infer<
    typeof runtimeStorageVolumeStatSchema
>

export const runtimeStorageFreeSpaceQuerySchema = z.object({
    volumeName: z.string().trim().min(1).max(255).optional(),
    staleAfterMs: z.coerce
        .number()
        .int()
        .min(RUNTIME_STORAGE_FREE_SPACE_MIN_STALE_AFTER_MS)
        .max(RUNTIME_STORAGE_FREE_SPACE_MAX_STALE_AFTER_MS)
        .default(RUNTIME_STORAGE_FREE_SPACE_DEFAULT_STALE_AFTER_MS),
    warnFreeBytes: z.coerce.number().int().nonnegative().optional(),
    warnFreePercent: z.coerce.number().min(0).max(100).optional(),
})

export type RuntimeStorageFreeSpaceQuery = z.infer<
    typeof runtimeStorageFreeSpaceQuerySchema
>
export type RuntimeStorageFreeSpaceQueryInput = z.input<
    typeof runtimeStorageFreeSpaceQuerySchema
>

export const runtimeStorageVolumeStatsSchema = z.object({
    serviceId: z.string(),
    deploymentId: z.string(),
    environment: z.string(),
    volumes: z.array(runtimeStorageVolumeStatSchema),
    generatedAt: z.iso.datetime(),
})

export type RuntimeStorageVolumeStats = z.infer<
    typeof runtimeStorageVolumeStatsSchema
>

export const runtimeStorageFreeSpaceContract = standard
    .zod(runtimeStorageVolumeStatsSchema, 'runtimeStorageFreeSpace')
    .list()
    .path('/v1/storage/free-space')
    .input((b) => b.query(runtimeStorageFreeSpaceQuerySchema))
    .output(runtimeStorageVolumeStatsSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const domainAppStorageFreeSpaceContract = standard
    .zod(runtimeStorageVolumeStatsSchema, 'domainAppStorageFreeSpace')
    .list()
    .path('/app/v1/runtime/storage/free-space')
    .input((b) => b.query(runtimeStorageFreeSpaceQuerySchema))
    .output(runtimeStorageVolumeStatsSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeStorageVolumesContract = standard
    .zod(runtimeStorageVolumesSchema, 'runtimeStorageVolumes')
    .list()
    .path('/v1/storage/volumes')
    .input((b) => b.query(z.object({})))
    .output(runtimeStorageVolumesSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeStoragePresignGetContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/storage/presign/get',
})
    .input((b) => b.body(runtimeStoragePresignInputSchema))
    .output(runtimeStoragePresignSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeStoragePresignPutContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/storage/presign/put',
})
    .input((b) => b.body(runtimeStoragePresignInputSchema))
    .output(runtimeStoragePresignSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeStorageCredentialRedeemContract = new RouteBuilder({
    method: 'POST',
    path: '/v1/storage/credentials/redeem',
})
    .input((b) => b.body(runtimeStorageCredentialRedeemInputSchema))
    .output(runtimeStorageCredentialRedeemSchema)
    .errors((e) => [...runtimeErrorContracts(e)])
    .build()

export const runtimeStorageContract = oc.router({
    volumes: runtimeStorageVolumesContract,
    presignGet: runtimeStoragePresignGetContract,
    presignPut: runtimeStoragePresignPutContract,
    credentialRedeem: runtimeStorageCredentialRedeemContract,
    freeSpace: runtimeStorageFreeSpaceContract,
})

export type RuntimeStorageContract = typeof runtimeStorageContract
