import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Managed backup destinations (0381, I03 feature 4).
 *
 * ── SECRETS ARE WRITE-ONLY ───────────────────────────────────────────────────
 * Secret fields (`secretAccessKey`, `sessionToken`, `password`, `privateKey`,
 * `passphrase`) exist only on create/update inputs. Every read answer carries
 * `hasCredential` and never the value. The repository seals the envelope with
 * the schema `encryptedText` codec and no read projection selects the column.
 *
 * ── TENANT SCOPING ───────────────────────────────────────────────────────────
 * No input carries an `organizationId`; every procedure resolves the tenant from
 * the authenticated request server-side. A destination id from another
 * organization is hidden as 404, and the schedule binding only accepts a
 * destination in the current organization.
 */
export const backupDestinationsKindSchema = z.enum([
    's3',
    'r2',
    'b2',
    'minio',
    'nfs',
    'sftp',
])
export type BackupDestinationsKind = z.output<
    typeof backupDestinationsKindSchema
>

export const backupDestinationsStatusSchema = z.enum([
    'untested',
    'ok',
    'failed',
])
export type BackupDestinationsStatus = z.output<
    typeof backupDestinationsStatusSchema
>

export const backupDestinationsTestResultStatusSchema = z.enum(['ok', 'failed'])
export type BackupDestinationsTestResultStatus = z.output<
    typeof backupDestinationsTestResultStatusSchema
>

export const backupDestinationsOptionsSchema = z.record(z.string(), z.unknown())
export type BackupDestinationsOptions = z.output<
    typeof backupDestinationsOptionsSchema
>

/** What a screen reads about one destination: no credential field exists. */
export const backupDestinationsDestinationSchema = z.object({
    id: z.uuid(),
    organizationId: z.string(),
    name: z.string(),
    kind: backupDestinationsKindSchema,
    endpoint: z.string().nullable(),
    region: z.string().nullable(),
    bucket: z.string().nullable(),
    prefix: z.string().nullable(),
    forcePathStyle: z.boolean(),
    accessKeyId: z.string().nullable(),
    mountPath: z.string().nullable(),
    host: z.string().nullable(),
    port: z.number().int().nullable(),
    username: z.string().nullable(),
    remotePath: z.string().nullable(),
    options: backupDestinationsOptionsSchema,
    /** Whether a sealed credential envelope is stored; the value never leaves the server. */
    hasCredential: z.boolean(),
    status: backupDestinationsStatusSchema,
    lastTestedAt: z.iso.datetime().nullable(),
    lastTestResult: z
        .object({
            status: backupDestinationsTestResultStatusSchema,
            reason: z.string().nullable(),
        })
        .nullable(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    rowVersion: z.number().int().positive(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type BackupDestinationsDestination = z.output<
    typeof backupDestinationsDestinationSchema
>

export const backupDestinationsListQuerySchema = z.object({
    kind: backupDestinationsKindSchema.optional(),
    status: backupDestinationsStatusSchema.optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
})
export type BackupDestinationsListQuery = z.output<
    typeof backupDestinationsListQuerySchema
>

export const backupDestinationsListSchema = z.object({
    items: z.array(backupDestinationsDestinationSchema),
})
export type BackupDestinationsList = z.output<
    typeof backupDestinationsListSchema
>

const secretFields = {
    /** Write-only. Sealed at rest; never returned by a read. */
    secretAccessKey: z.string().min(1).max(4096).optional(),
    sessionToken: z.string().min(1).max(4096).optional(),
    password: z.string().min(1).max(4096).optional(),
    privateKey: z.string().min(1).max(16_384).optional(),
    passphrase: z.string().min(1).max(4096).optional(),
}

export const backupDestinationsCreateSchema = z.object({
    name: z.string().trim().min(1).max(120),
    kind: backupDestinationsKindSchema,
    endpoint: z.string().trim().max(2048).nullable().optional(),
    region: z.string().trim().max(64).nullable().optional(),
    bucket: z.string().trim().max(255).nullable().optional(),
    prefix: z.string().trim().max(1024).nullable().optional(),
    forcePathStyle: z.boolean().optional(),
    accessKeyId: z.string().trim().max(255).nullable().optional(),
    mountPath: z.string().trim().max(1024).nullable().optional(),
    host: z.string().trim().max(255).nullable().optional(),
    port: z.number().int().min(1).max(65_535).nullable().optional(),
    username: z.string().trim().max(255).nullable().optional(),
    remotePath: z.string().trim().max(1024).nullable().optional(),
    options: backupDestinationsOptionsSchema.default({}),
    ...secretFields,
})
export type BackupDestinationsCreate = z.output<
    typeof backupDestinationsCreateSchema
>

export const backupDestinationsUpdateSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    kind: backupDestinationsKindSchema.optional(),
    endpoint: z.string().trim().max(2048).nullable().optional(),
    region: z.string().trim().max(64).nullable().optional(),
    bucket: z.string().trim().max(255).nullable().optional(),
    prefix: z.string().trim().max(1024).nullable().optional(),
    forcePathStyle: z.boolean().optional(),
    accessKeyId: z.string().trim().max(255).nullable().optional(),
    mountPath: z.string().trim().max(1024).nullable().optional(),
    host: z.string().trim().max(255).nullable().optional(),
    port: z.number().int().min(1).max(65_535).nullable().optional(),
    username: z.string().trim().max(255).nullable().optional(),
    remotePath: z.string().trim().max(1024).nullable().optional(),
    options: backupDestinationsOptionsSchema.optional(),
    ...secretFields,
    rowVersion: z.number().int().positive(),
})
export type BackupDestinationsUpdate = z.output<
    typeof backupDestinationsUpdateSchema
>

export const backupDestinationsDeleteQuerySchema = z.object({
    rowVersion: z.number().int().positive().optional(),
})
export type BackupDestinationsDeleteQuery = z.output<
    typeof backupDestinationsDeleteQuerySchema
>

export const backupDestinationsDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type BackupDestinationsDeleteResult = z.output<
    typeof backupDestinationsDeleteResultSchema
>

export const backupDestinationsTestResultSchema = z.object({
    status: backupDestinationsTestResultStatusSchema,
    reason: z.string().nullable(),
    testedAt: z.iso.datetime(),
})
export type BackupDestinationsTestResult = z.output<
    typeof backupDestinationsTestResultSchema
>

export const backupDestinationsTestSchema = z.object({
    destination: backupDestinationsDestinationSchema,
    result: backupDestinationsTestResultSchema,
})
export type BackupDestinationsTest = z.output<
    typeof backupDestinationsTestSchema
>

export const backupDestinationsScheduleDestinationSchema = z.object({
    /** The current organization's bound destination, or null when unbound. */
    destination: backupDestinationsDestinationSchema.nullable(),
    updatedAt: z.iso.datetime().nullable(),
    updatedBy: z.string().nullable(),
})
export type BackupDestinationsScheduleDestination = z.output<
    typeof backupDestinationsScheduleDestinationSchema
>

export const backupDestinationsSetScheduleDestinationSchema = z.object({
    /** Null clears the binding; an id must belong to the current organization. */
    destinationId: z.uuid().nullable(),
})
export type BackupDestinationsSetScheduleDestination = z.output<
    typeof backupDestinationsSetScheduleDestinationSchema
>

const destinationOps = standard.zod(
    backupDestinationsDestinationSchema,
    'backupDestination'
)
const listOps = standard.zod(
    backupDestinationsListSchema,
    'backupDestinationList'
)
const deleteOps = standard.zod(
    backupDestinationsDeleteResultSchema,
    'backupDestinationDelete'
)
const testOps = standard.zod(
    backupDestinationsTestSchema,
    'backupDestinationTest'
)
const scheduleDestinationOps = standard.zod(
    backupDestinationsScheduleDestinationSchema,
    'backupScheduleDestination'
)

export const backupDestinationsListContract = listOps
    .list()
    .path('/backup-destinations')
    .input((b) => b.query(backupDestinationsListQuerySchema))
    .output(backupDestinationsListSchema)
    .summary('List managed backup destinations (no credentials)')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupDestinationsGetContract = destinationOps
    .read()
    .path('/backup-destinations/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(backupDestinationsDestinationSchema)
    .summary('Read one managed backup destination (no credentials)')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupDestinationsCreateContract = destinationOps
    .create()
    .path('/backup-destinations')
    .input((b) => b.body(backupDestinationsCreateSchema))
    .output(backupDestinationsDestinationSchema)
    .summary('Create a managed backup destination')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupDestinationsUpdateContract = destinationOps
    .patch()
    .path('/backup-destinations/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(backupDestinationsUpdateSchema)
    )
    .output(backupDestinationsDestinationSchema)
    .summary('Update a managed backup destination')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupDestinationsDeleteContract = deleteOps
    .delete()
    .path('/backup-destinations/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .query(backupDestinationsDeleteQuerySchema)
    )
    .output(backupDestinationsDeleteResultSchema)
    .summary('Delete a managed backup destination')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupDestinationsTestContract = testOps
    .create()
    .path('/backup-destinations/{id}/test')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(z.object({}).optional())
    )
    .output(backupDestinationsTestSchema)
    .summary('Test a managed backup destination with its real adapter')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const backupDestinationsScheduleDestinationContract =
    scheduleDestinationOps
        .read()
        .path('/backups/schedule/destination')
        .input(z.object({}))
        .output(backupDestinationsScheduleDestinationSchema)
        .summary('Read the platform backup schedule destination binding')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const backupDestinationsSetScheduleDestinationContract =
    scheduleDestinationOps
        .create()
        .path('/backups/schedule/destination')
        .input((b) => b.body(backupDestinationsSetScheduleDestinationSchema))
        .output(backupDestinationsScheduleDestinationSchema)
        .summary('Bind or clear the platform backup schedule destination')
        .errors((e) => [...standardDomainErrorContracts(e)])
        .build()

export const backupDestinationsContract = oc.router({
    list: backupDestinationsListContract,
    get: backupDestinationsGetContract,
    create: backupDestinationsCreateContract,
    update: backupDestinationsUpdateContract,
    delete: backupDestinationsDeleteContract,
    test: backupDestinationsTestContract,
    scheduleDestination: backupDestinationsScheduleDestinationContract,
    setScheduleDestination: backupDestinationsSetScheduleDestinationContract,
})
export type BackupDestinationsContract = typeof backupDestinationsContract
