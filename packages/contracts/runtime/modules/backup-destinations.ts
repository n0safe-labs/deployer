import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Runtime-side backup destination adapters (0381, I03 feature 4).
 *
 * The BFF owns destination rows and sealed credentials. It calls this internal
 * contract only for the real adapter work: a connection probe and the upload of
 * one archive to the destination the platform backup schedule is bound to.
 *
 * Secrets appear on the INPUT schema because the adapter needs them for the
 * probe/upload; no output schema carries a credential, and a dependency refusal
 * names only the missing dependency and the manual path. The runtime refuses a
 * missing transport (`@deployer/capabilities` S3 client, NFS mount, `ssh2` SFTP
 * client) with a typed `dependency_missing` result; it never reports success
 * without a real probe/write.
 */
export const backupDestinationAdapterKindSchema = z.enum([
    's3',
    'r2',
    'b2',
    'minio',
    'nfs',
    'sftp',
])
export type BackupDestinationAdapterKind = z.output<
    typeof backupDestinationAdapterKindSchema
>

export const backupDestinationAdapterCredentialsSchema = z.object({
    secretAccessKey: z.string().min(1).max(4096).optional(),
    sessionToken: z.string().min(1).max(4096).optional(),
    password: z.string().min(1).max(4096).optional(),
    privateKey: z.string().min(1).max(16_384).optional(),
    passphrase: z.string().min(1).max(4096).optional(),
})
export type BackupDestinationAdapterCredentials = z.output<
    typeof backupDestinationAdapterCredentialsSchema
>

export const backupDestinationAdapterInputSchema = z.object({
    kind: backupDestinationAdapterKindSchema,
    endpoint: z.string().nullable().optional(),
    region: z.string().nullable().optional(),
    bucket: z.string().nullable().optional(),
    prefix: z.string().nullable().optional(),
    forcePathStyle: z.boolean().optional(),
    accessKeyId: z.string().nullable().optional(),
    mountPath: z.string().nullable().optional(),
    host: z.string().nullable().optional(),
    port: z.number().int().min(1).max(65_535).nullable().optional(),
    username: z.string().nullable().optional(),
    remotePath: z.string().nullable().optional(),
    options: z.record(z.string(), z.unknown()).optional(),
    credentials: backupDestinationAdapterCredentialsSchema.default({}),
})
export type BackupDestinationAdapterInput = z.output<
    typeof backupDestinationAdapterInputSchema
>

/**
 * A flat object shape (rather than a discriminated union) because the contract
 * builder's entity schema must be an object; `status` discriminates which
 * optional fields are present. No output schema carries a credential.
 */
export const backupDestinationAdapterTestResultSchema = z.object({
    status: z.enum(['ok', 'failed', 'dependency_missing']),
    latencyMs: z.number().int().nonnegative().nullable().optional(),
    reason: z.string().nullable().optional(),
    dependency: z.string().nullable().optional(),
    manualPath: z.string().nullable().optional(),
})
export type BackupDestinationAdapterTestResult = z.output<
    typeof backupDestinationAdapterTestResultSchema
>

export const backupDestinationAdapterUploadInputSchema = z.object({
    destination: backupDestinationAdapterInputSchema,
    objectKey: z.string().min(1).max(1024),
    /** Base64 of the archive bytes; bounded by the caller's backup size. */
    bodyBase64: z.string().min(1),
    sha256: z.string().regex(/^[a-f0-9]{64}$/i),
})
export type BackupDestinationAdapterUploadInput = z.output<
    typeof backupDestinationAdapterUploadInputSchema
>

export const backupDestinationAdapterUploadResultSchema = z.object({
    status: z.enum(['ok', 'failed', 'dependency_missing']),
    objectKey: z.string().nullable().optional(),
    sizeBytes: z.number().int().nonnegative().nullable().optional(),
    reason: z.string().nullable().optional(),
    dependency: z.string().nullable().optional(),
    manualPath: z.string().nullable().optional(),
})
export type BackupDestinationAdapterUploadResult = z.output<
    typeof backupDestinationAdapterUploadResultSchema
>

const testOps = standard.zod(
    backupDestinationAdapterTestResultSchema,
    'backupDestinationAdapterTest'
)
const uploadOps = standard.zod(
    backupDestinationAdapterUploadResultSchema,
    'backupDestinationAdapterUpload'
)

export const backupDestinationAdapterTestContract = testOps
    .create()
    .path('/adapter/test')
    .input((b) => b.body(backupDestinationAdapterInputSchema))
    .output(backupDestinationAdapterTestResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupDestinationAdapterUploadContract = uploadOps
    .create()
    .path('/adapter/upload')
    .input((b) => b.body(backupDestinationAdapterUploadInputSchema))
    .output(backupDestinationAdapterUploadResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupDestinationAdapterContract = oc
    .meta(
        openapi({
            tags: ['Backup destination adapters'],
            prefix: '/backup-destinations',
        })
    )
    .router({
        test: backupDestinationAdapterTestContract,
        upload: backupDestinationAdapterUploadContract,
    })

export type BackupDestinationAdapterContract =
    typeof backupDestinationAdapterContract
