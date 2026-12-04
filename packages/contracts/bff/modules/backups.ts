import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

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
})
export type BackupsList = z.output<typeof backupsListSchema>

export const backupsDownloadSchema = z.object({
    backupId: z.uuid(),
    filename: z.string(),
    contentType: z.literal('application/octet-stream'),
    content: z.string(),
    sizeBytes: z.number().int().nonnegative(),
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
    message: z.string(),
})
export type BackupsRestoreResult = z.output<typeof backupsRestoreResultSchema>

export const backupsDeleteResultSchema = z.object({
    success: z.boolean(),
    message: z.string(),
})

const backupId = z.uuid()
const listOps = standard.zod(backupsListSchema, 'backupsList')
const createOps = standard.zod(backupsItemSchema, 'backupsCreate')
const downloadOps = standard.zod(backupsDownloadSchema, 'backupsDownload')
const restoreOps = standard.zod(backupsRestoreResultSchema, 'backupsRestore')
const deleteOps = standard.zod(backupsDeleteResultSchema, 'backupsDelete')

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
    })

export type BackupsContract = typeof backupsContract
