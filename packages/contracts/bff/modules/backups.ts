import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import {
    backupCopyCountsSchema,
    backupCopySourceSchema,
    backupDestinationStatusSchema,
    backupDrillResultSchema,
    backupEncryptionStateSchema,
    backupEncryptionStatusSchema,
    backupRemoteStateSchema,
} from '@deployer/runtime-contracts'

export {
    backupCopyCountsSchema,
    backupCopySourceSchema,
    backupDestinationStatusSchema,
    backupDrillResultSchema,
    backupEncryptionStateSchema,
    backupEncryptionStatusSchema,
    backupRemoteStateSchema,
    backupRemoteStatusSchema,
} from '@deployer/runtime-contracts'
export type {
    BackupCopyCounts,
    BackupCopySource,
    BackupDestinationStatus,
    BackupDrillResult,
    BackupEncryptionState,
    BackupEncryptionStatus,
    BackupRemoteState,
    BackupRemoteStatus,
} from '@deployer/runtime-contracts'

/**
 * Platform self-backup — the `/backups` console screen.
 *
 * The runtime owns the dump, the backup volume, retention and the restore; this
 * surface is the screen-shaped view of it. Every procedure is a platform
 * administrator/operator operation (the BFF controller and the runtime both
 * check the role), and a restore requires `confirm: true`.
 */

export const backupsStatusSchema = z.enum(['creating', 'completed', 'failed'])
export type BackupsStatus = z.output<typeof backupsStatusSchema>

export const backupsItemSchema = z.object({
    id: z.uuid(),
    createdAt: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    database: z.string(),
    format: z.literal('custom'),
    status: backupsStatusSchema,
    error: z.string().nullable(),
    sha256: z.string().nullable(),
    /** Encryption-at-rest marker; `unencrypted` is a valid legacy state. */
    encryption: backupEncryptionStateSchema,
    /** The most recent manual restore drill, or null before the first one. */
    lastDrill: backupDrillResultSchema.nullable(),
    /** `remote` means the local archive is gone and the row came from S3. */
    source: z.enum(['local', 'remote']).default('local'),
    /** Which destination a remote-only row came from; null for local rows. */
    sourceDestination: z
        .enum(['primary', 'secondary'])
        .nullable()
        .default(null),
    /** The off-host copy; `not-configured` is a valid local-only state. */
    remote: backupRemoteStateSchema,
    /** The replica copy; `not-configured` is a valid single-destination state. */
    secondary: backupRemoteStateSchema,
})
export type BackupsItem = z.output<typeof backupsItemSchema>

export const backupsListSchema = z.object({
    backups: z.array(backupsItemSchema),
    /** Newest completed backup, or null before the first one succeeds. */
    lastBackup: backupsItemSchema.nullable(),
    /** Sum of the archives currently listed. */
    totalSizeBytes: z.number().int().nonnegative(),
    /** How many completed backups automatic retention keeps (default 7). */
    retentionKeep: z.number().int().positive(),
    /** Configured/healthy state of the env-first S3-compatible destination. */
    destination: backupDestinationStatusSchema,
    /** Configured/healthy state of the optional replica destination. */
    secondaryDestination: backupDestinationStatusSchema,
    /** Counts of local-only, primary-only, secondary-only and dual copies. */
    copyCounts: backupCopyCountsSchema,
    /** Whether NEW archives are encrypted; existing rows keep their own state. */
    encryption: backupEncryptionStatusSchema,
})
export type BackupsList = z.output<typeof backupsListSchema>

export const backupsDownloadSchema = z.object({
    backupId: z.uuid(),
    filename: z.string(),
    contentType: z.literal('application/octet-stream'),
    content: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    /** Where the bytes were read from (local, primary or secondary S3). */
    source: backupCopySourceSchema,
})
export type BackupsDownload = z.output<typeof backupsDownloadSchema>

export const backupsRestoreBodySchema = z.object({
    /** Restoring overwrites the platform database; `false`/absent is a refusal. */
    confirm: z.boolean().default(false),
})
export type BackupsRestoreBody = z.input<typeof backupsRestoreBodySchema>

export const backupsRestoreResultSchema = z.object({
    backupId: z.uuid(),
    database: z.string(),
    restoredAt: z.string(),
    /** Where the archive was read from (local, primary or secondary S3). */
    source: backupCopySourceSchema,
    message: z.string(),
})
export type BackupsRestoreResult = z.output<typeof backupsRestoreResultSchema>

export const backupsDeleteResultSchema = z.object({
    success: z.boolean(),
    message: z.string(),
})

export const backupsCopyResultSchema = z.object({
    backup: backupsItemSchema,
    message: z.string(),
})

export const backupsDrillResultSchema = z.object({
    backup: backupsItemSchema,
    drill: backupDrillResultSchema,
    message: z.string(),
})
export type BackupsDrillResult = z.output<typeof backupsDrillResultSchema>

const backupId = z.uuid()
const listOps = standard.zod(backupsListSchema, 'backupsList')
const createOps = standard.zod(backupsItemSchema, 'backupsCreate')
const downloadOps = standard.zod(backupsDownloadSchema, 'backupsDownload')
const restoreOps = standard.zod(backupsRestoreResultSchema, 'backupsRestore')
const deleteOps = standard.zod(backupsDeleteResultSchema, 'backupsDelete')
const copyOps = standard.zod(backupsCopyResultSchema, 'backupsCopy')
const drillOps = standard.zod(backupsDrillResultSchema, 'backupsDrill')

export const backupsListContract = listOps
    .read()
    .path('/')
    .input(z.object({}))
    .output(backupsListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupsCreateContract = createOps
    .create()
    .path('/')
    .input((b) => b.body(z.object({})))
    .output(backupsItemSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupsDownloadContract = downloadOps
    .read({ idFieldName: 'backupId', idSchema: backupId })
    .input((b) => b.params((p) => p`/${p('backupId', backupId)}/download`))
    .output(backupsDownloadSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupsRestoreContract = restoreOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('backupId', backupId)}/restore`)
            .body(backupsRestoreBodySchema)
    )
    .output(backupsRestoreResultSchema)
    .errors((e) => [
        // 400 missing confirmation; 404 unknown backup; 409 a corrupt archive
        // or a failed pg_restore.
        ...standardDomainErrorContracts(e),
    ])
    .build()

export const backupsCopyContract = copyOps
    .create()
    .input((b) =>
        b.params((p) => p`/${p('backupId', backupId)}/copy`).body(z.object({}))
    )
    .output(backupsCopyResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Non-destructive: restores into a scratch database and drops it again. */
export const backupsDrillContract = drillOps
    .create()
    .input((b) =>
        b.params((p) => p`/${p('backupId', backupId)}/drill`).body(z.object({}))
    )
    .output(backupsDrillResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupsDeleteContract = deleteOps
    .delete({ idFieldName: 'backupId', idSchema: backupId })
    .input((b) => b.params((p) => p`/${p('backupId', backupId)}`))
    .output(backupsDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupsContract = oc
    .meta(openapi({ tags: ['Platform backups'], prefix: '/backups' }))
    .router({
        list: backupsListContract,
        create: backupsCreateContract,
        download: backupsDownloadContract,
        restore: backupsRestoreContract,
        delete: backupsDeleteContract,
        copy: backupsCopyContract,
        drill: backupsDrillContract,
    })

export type BackupsContract = typeof backupsContract
