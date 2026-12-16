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
})

export type RuntimeStorageContract = typeof runtimeStorageContract
