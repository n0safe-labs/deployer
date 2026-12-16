import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { managedDatabaseEngineSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Managed-database branching (B06).
 *
 * A branch is a REAL logical database created on the source managed Postgres
 * instance: a live branch is a custom-format dump piped into a new database, a
 * backup branch restores one completed encrypted artifact into a new database,
 * and a clone branches from another branch. None of these paths is a template
 * or copy-on-write shortcut, so the row's `status` is the result of the actual
 * restore command plus a verification query — never an optimistic guess.
 *
 * PITR is represented honestly: the shipped recovery primitives restore a
 * whole-instance volume and cannot target a logical branch database. A PITR
 * request is validated against the shipped recoverability window and then
 * refused with `branch_source_unsupported`; it never pretends to have copied
 * data. Non-Postgres engines are refused for the same reason (they need their
 * own dump/restore tools).
 *
 * No DTO here carries a database password, a backup encryption key or a
 * connection URL with a secret. A branch connection is a REF: host, port,
 * database and username only.
 */

/** A branch may be a live copy, a completed backup restore, or a PITR request. */
export const databaseBranchModeSchema = z.enum(['live', 'backup', 'pitr'])
export type DatabaseBranchMode = z.output<typeof databaseBranchModeSchema>

/**
 * `creating` → `restoring` → `ready | failed`;
 * `ready` → `expiring` → `expired`; `ready | failed | expired` → `deleting` →
 * `deleted`. `failed` keeps the sentence that explains what failed.
 */
export const databaseBranchStatusSchema = z.enum([
    'creating',
    'restoring',
    'ready',
    'failed',
    'expiring',
    'expired',
    'deleting',
    'deleted',
])
export type DatabaseBranchStatus = z.output<typeof databaseBranchStatusSchema>

/** The branch quota per source database. */
export const DATABASE_BRANCH_MAX_PER_SOURCE = 10

/** Default `none`; the UI only offers a bounded TTL. */
export const DATABASE_BRANCH_TTL_MIN_SECONDS = 60
export const DATABASE_BRANCH_TTL_MAX_SECONDS = 30 * 24 * 60 * 60

/** The longest branch suffix the contract accepts; the runtime derives a ≤63-char name. */
export const DATABASE_BRANCH_SUFFIX_MAX_LENGTH = 40

/**
 * What a caller may name: the suffix after `<source>-`. The full branch name and
 * the Postgres database name are runtime-derived and validated again there.
 */
export const databaseBranchCreateInputSchema = z.object({
    name: z.string().trim().min(1).max(DATABASE_BRANCH_SUFFIX_MAX_LENGTH),
    mode: databaseBranchModeSchema,
    /** Omitted = no expiry. Bounded by the runtime to 60 s … 30 days. */
    ttlSeconds: z
        .number()
        .int()
        .min(DATABASE_BRANCH_TTL_MIN_SECONDS)
        .max(DATABASE_BRANCH_TTL_MAX_SECONDS)
        .optional(),
    /** Restore this completed artifact; omitted = the newest succeeded one. */
    backupExecutionId: z.uuid().optional(),
    /** Required for `pitr`; validated against the shipped recoverability window. */
    pitrTargetAt: z.coerce.date().optional(),
    /** Branch from an existing branch instead of the managed source. */
    cloneOfBranchId: z.uuid().optional(),
})
export type DatabaseBranchCreateInput = z.input<
    typeof databaseBranchCreateInputSchema
>

export const databaseBranchListInputSchema = z
    .object({
        projectId: z.uuid().optional(),
        sourceDatabaseId: z.uuid().optional(),
        status: databaseBranchStatusSchema.optional(),
        /** Deleted rows are history and are hidden unless asked for. */
        includeDeleted: z.boolean().default(false),
        limit: z.number().int().min(1).max(200).default(100),
    })
    .default({
        includeDeleted: false,
        limit: 100,
    })
export type DatabaseBranchListInput = z.input<
    typeof databaseBranchListInputSchema
>

export const databaseBranchSourceListInputSchema = z
    .object({
        status: databaseBranchStatusSchema.optional(),
        limit: z.number().int().min(1).max(200).default(100),
    })
    .default({ limit: 100 })
export type DatabaseBranchSourceListInput = z.input<
    typeof databaseBranchSourceListInputSchema
>

export const databaseBranchCloneInputSchema = z
    .object({
        /** Suffix for the clone; omitted derives `<branch>-copy`. */
        name: z
            .string()
            .trim()
            .min(1)
            .max(DATABASE_BRANCH_SUFFIX_MAX_LENGTH)
            .optional(),
        ttlSeconds: z
            .number()
            .int()
            .min(DATABASE_BRANCH_TTL_MIN_SECONDS)
            .max(DATABASE_BRANCH_TTL_MAX_SECONDS)
            .optional(),
    })
    .default({})
export type DatabaseBranchCloneInput = z.input<
    typeof databaseBranchCloneInputSchema
>

/** What the UI may render for a branch's connection; there is no password field. */
export const databaseBranchConnectionSchema = z.object({
    engine: managedDatabaseEngineSchema,
    host: z.string().min(1),
    port: z.number().int(),
    database: z.string().min(1),
    username: z.string().min(1),
})
export type DatabaseBranchConnection = z.output<
    typeof databaseBranchConnectionSchema
>

/**
 * The stored branch as the screen reads it. `usable` is false for a branch whose
 * TTL has elapsed even when the expiry sweeper has not run yet: a stale `ready`
 * row must never be handed to an application.
 */
export const databaseBranchSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    sourceDatabaseId: z.uuid(),
    name: z.string().min(1),
    databaseName: z.string().min(1),
    /** The source engine persisted with the branch row. */
    engine: managedDatabaseEngineSchema,
    mode: databaseBranchModeSchema,
    status: databaseBranchStatusSchema,
    sourceBackupExecutionId: z.uuid().nullable(),
    pitrTargetAt: z.date().nullable(),
    expiresAt: z.date().nullable(),
    sizeBytes: z.number().int().nonnegative().nullable(),
    lastError: z.string().nullable(),
    createdBy: z.string().nullable(),
    /** Ownership metadata (`owner`, `preview`) plus the clone parent id. */
    metadata: z
        .record(
            z.string(),
            z.union([z.string(), z.number(), z.boolean(), z.null()])
        )
        .nullable(),
    /** Never true unless the restore exited 0, the database was verified, and its TTL has not elapsed. */
    usable: z.boolean(),
    /** Read REF only; the password is never part of a branch DTO. */
    connection: databaseBranchConnectionSchema.nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
    deletedAt: z.date().nullable(),
})
export type DatabaseBranch = z.output<typeof databaseBranchSchema>

export const databaseBranchListSchema = z.object({
    data: z.array(databaseBranchSchema),
})
export type DatabaseBranchList = z.output<typeof databaseBranchListSchema>

export const databaseBranchDeleteResultSchema = z.object({
    success: z.literal(true),
    message: z.string(),
    id: z.uuid(),
})
export type DatabaseBranchDeleteResult = z.output<
    typeof databaseBranchDeleteResultSchema
>

export const databaseBranchExpireResultSchema = z.object({
    /** Null when the sweep covered every source. */
    sourceDatabaseId: z.uuid().nullable(),
    checked: z.number().int().nonnegative(),
    expired: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
})
export type DatabaseBranchExpireResult = z.output<
    typeof databaseBranchExpireResultSchema
>

/** What the preview teardown returns: rows deleted, rows that could not be dropped. */
export const databaseBranchOwnedDeleteResultSchema = z.object({
    deleted: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
})
export type DatabaseBranchOwnedDeleteResult = z.output<
    typeof databaseBranchOwnedDeleteResultSchema
>

const branchOps = standard.zod(databaseBranchSchema, 'databaseBranch')

/**
 * GET /databases/branches/list — a project/source/status filtered read.
 *
 * The `list` suffix is deliberate: `GET /databases/branches` would be a
 * two-segment sibling of `GET /databases/:id` and could be captured by the
 * managed-database detail route. The source-scoped read below is the screen's
 * primary path.
 */
export const databaseBranchListContract = branchOps
    .list()
    .path('/branches/list')
    .input((b) => b.query(databaseBranchListInputSchema))
    .output(databaseBranchListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /databases/:id/branches — the branches of one source database. */
export const databaseBranchListForSourceContract = branchOps
    .list()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/branches`)
            .query(databaseBranchSourceListInputSchema)
    )
    .output(databaseBranchListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/:id/branches — a real dump/restore, never a CoW shortcut. */
export const databaseBranchCreateContract = branchOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/branches`)
            .body(databaseBranchCreateInputSchema)
    )
    .output(databaseBranchSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /databases/branches/:branchId */
export const databaseBranchGetContract = branchOps
    .read({ idFieldName: 'branchId' })
    .path('/branches/{branchId}')
    .output(databaseBranchSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** DELETE /databases/branches/:branchId — drops only the database this row created. */
export const databaseBranchDeleteContract = branchOps
    .delete({ idFieldName: 'branchId' })
    .path('/branches/{branchId}')
    .output(databaseBranchDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** POST /databases/branches/:branchId/clone — a fresh live dump of the branch. */
export const databaseBranchCloneContract = branchOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/branches/${p('branchId', z.uuid())}/clone`)
            .body(databaseBranchCloneInputSchema)
    )
    .output(databaseBranchSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * POST /databases/:id/branches/expire — sweep the source's expired branches now.
 * The same work runs on the runtime's periodic sweeper; this is the operator's
 * on-demand read of what the policy would do.
 */
export const databaseBranchExpireContract = branchOps
    .create()
    .input((b) =>
        b
            .params((p) => p`/${p('id', z.uuid())}/branches/expire`)
            .body(z.object({}))
    )
    .output(databaseBranchExpireResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const databaseBranchContract = oc
    .meta(openapi({ tags: ['Databases'], prefix: '/databases' }))
    .router({
        list: databaseBranchListContract,
        listForSource: databaseBranchListForSourceContract,
        create: databaseBranchCreateContract,
        get: databaseBranchGetContract,
        delete: databaseBranchDeleteContract,
        clone: databaseBranchCloneContract,
        expire: databaseBranchExpireContract,
    })
