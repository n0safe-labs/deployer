import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The platform audit log: what privileged mutations the platform performed, and whether its
 * hash chain still verifies.
 *
 * ── WHY THIS IS NOT THE ACCESS AUDIT ────────────────────────────────────────
 * The access audit (`access.audit.*`) records who signed in and what a role allows. This log
 * records what CHANGED in the platform — a service, a variable, a release, a project, a node —
 * and is append-only with a SHA-256 chain, so a row cannot be altered without the next one
 * failing verification.
 *
 * ── WHY THE METADATA IS A CLOSED SHAPE ──────────────────────────────────────
 * This list is read by a wider audience than the action that wrote it. A free-form column would
 * eventually hold a request body, a token or a header; `platformAuditMetadataSchema` admits only
 * the method, the path, the status and the NAMES of changed fields.
 */

/** The safe metadata an event may carry. No body, no headers, no values. */
export const platformAuditMetadataSchema = z
    .object({
        method: z.string().max(16).optional(),
        /** The request path only (never a query string: it can carry a token). */
        path: z.string().max(2048).optional(),
        status: z.number().int().min(100).max(599).optional(),
        /** Changed field NAMES only. */
        changedKeys: z.array(z.string().min(1).max(256)).max(100).optional(),
    })
    .strict()
export type PlatformAuditMetadataView = z.output<
    typeof platformAuditMetadataSchema
>

export const platformAuditEventSchema = z.object({
    id: z.number().int().positive(),
    /** ISO instant the platform recorded. */
    occurredAt: z.iso.datetime(),
    /** The account that caused it; null for a system event. */
    actorUserId: z.string().nullable(),
    /** A human label captured at the time ("Ada Lovelace", "System"). */
    actorLabel: z.string(),
    /** A stable label from the recorder (`service.create`, `deploy.rollback`, …). */
    action: z.string(),
    resourceType: z.string(),
    resourceId: z.string().nullable(),
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    /** One safe sentence for the list. */
    summary: z.string(),
    metadata: platformAuditMetadataSchema,
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    /** The previous row's hash; null only for the first event. */
    prevHash: z.string().nullable(),
    /** SHA-256 hex over the canonical event and `prevHash`. */
    hash: z.string(),
})
export type PlatformAuditEvent = z.output<typeof platformAuditEventSchema>

/**
 * The filters the log page and the export share. Every text filter is an exact/user-supplied
 * match, so a blank field is simply absent; `text` is the one free search across action, actor,
 * summary and ids.
 */
export const platformAuditFilterSchema = z.object({
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    actorUserId: z.string().trim().max(200).optional(),
    action: z.string().trim().max(200).optional(),
    resourceType: z.string().trim().max(100).optional(),
    resourceId: z.string().trim().max(300).optional(),
    projectId: z.string().trim().max(300).optional(),
    serviceId: z.string().trim().max(300).optional(),
    text: z.string().trim().max(200).optional(),
})
export type PlatformAuditFilter = z.output<typeof platformAuditFilterSchema>

export const platformAuditListQuerySchema = platformAuditFilterSchema.extend({
    /** Newest-first cursor: return events OLDER than this id. */
    beforeId: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
})
export type PlatformAuditListQuery = z.output<
    typeof platformAuditListQuerySchema
>

export const platformAuditPageSchema = z.object({
    items: z.array(platformAuditEventSchema),
    /** Pass as `beforeId` for the next, older page; null when there is none. */
    nextCursor: z.number().int().positive().nullable(),
    hasMore: z.boolean(),
})
export type PlatformAuditPage = z.output<typeof platformAuditPageSchema>

/**
 * `hash-mismatch`: a stored field no longer produces the stored hash (the row was edited).
 * `prev-hash-mismatch`: the row does not point at the previous verified hash (a row was removed
 * or inserted, or the chain was rebuilt).
 * `missing-chain-start`: the first row in scope claims a predecessor but the chain has none
 * before it, and no checkpoint table exists to prove retention.
 * `checkpoint-hash-mismatch`: a checkpoint's own fields no longer produce `checkpointHash`.
 * `checkpoint-chain-mismatch`: a checkpoint does not point at the previous checkpoint's hash.
 * `checkpoint-missing`: the checkpoint chain starts in the middle (its first row claims a
 * predecessor no longer present).
 * `checkpoint-gap`: checkpoints exist but none anchors the oldest retained event.
 */
export const platformAuditBrokenReasonSchema = z.enum([
    'hash-mismatch',
    'prev-hash-mismatch',
    'missing-chain-start',
    'checkpoint-hash-mismatch',
    'checkpoint-chain-mismatch',
    'checkpoint-missing',
    'checkpoint-gap',
])
export type PlatformAuditBrokenReason = z.output<
    typeof platformAuditBrokenReasonSchema
>

export const platformAuditVerificationSchema = z.object({
    /** How many rows the window walk actually checked. */
    checked: z.number().int().nonnegative(),
    ok: z.boolean(),
    /** The first event that did not verify, or null when the window is intact. */
    broken: z
        .object({
            id: z.number().int().positive(),
            occurredAt: z.iso.datetime(),
            action: z.string(),
            reason: platformAuditBrokenReasonSchema,
            /** Present when a checkpoint, rather than an event row, failed. */
            checkpointId: z.number().int().positive().optional(),
        })
        .nullable(),
})
export type PlatformAuditVerification = z.output<
    typeof platformAuditVerificationSchema
>

export const platformAuditVerifyQuerySchema = z.object({
    /** Start of the window; omitted starts from the newest `limit` events. */
    fromId: z.coerce.number().int().positive().optional(),
    /** End of the window; omitted means "through the newest event". */
    toId: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(5000).default(1000),
})
export type PlatformAuditVerifyQuery = z.output<
    typeof platformAuditVerifyQuerySchema
>

const auditOps = standard.zod(platformAuditPageSchema, 'platformAudit')
const verifyOps = standard.zod(
    platformAuditVerificationSchema,
    'platformAuditVerify'
)

/** One newest-first page of the platform audit log. */
export const platformAuditListContract = auditOps
    .list()
    .path('/audit')
    .input((b) => b.query(platformAuditListQuerySchema))
    .output(platformAuditPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Walk a window of the chain and name the first event that does not verify. */
export const platformAuditVerifyContract = verifyOps
    .list()
    .path('/audit/verify')
    .input((b) => b.query(platformAuditVerifyQuerySchema))
    .output(platformAuditVerificationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Export ─────────────────────────────────────────────────────────────────

export const platformAuditExportFormatSchema = z.enum(['ndjson', 'csv'])
export type PlatformAuditExportFormat = z.output<
    typeof platformAuditExportFormatSchema
>

/**
 * The export filters are the list filters minus the page cursor. `limit` is the hard cap the
 * screen may request; the server also enforces its own maximum.
 */
export const platformAuditExportQuerySchema = platformAuditListQuerySchema
    .omit({ beforeId: true, limit: true })
    .extend({
        format: platformAuditExportFormatSchema.default('ndjson'),
        limit: z.coerce.number().int().min(1).max(10_000).default(10_000),
    })
export type PlatformAuditExportQuery = z.output<
    typeof platformAuditExportQuerySchema
>

/** One boundary row in the manifest: enough to find and re-check the edge of the file. */
export const platformAuditExportBoundarySchema = z.object({
    id: z.number().int().positive(),
    occurredAt: z.iso.datetime(),
    prevHash: z.string().nullable(),
    hash: z.string(),
})
export type PlatformAuditExportBoundary = z.output<
    typeof platformAuditExportBoundarySchema
>

export const platformAuditExportManifestSchema = z.object({
    format: platformAuditExportFormatSchema,
    generatedAt: z.iso.datetime(),
    /** The filters the export actually applied, with blanks omitted. */
    filters: platformAuditExportQuerySchema.omit({
        format: true,
        limit: true,
    }),
    count: z.number().int().nonnegative(),
    /** True when the cap stopped the walk; the file is not the whole window. */
    truncated: z.boolean(),
    /** The inverse of `truncated`, spelled out so a consumer need not infer it. */
    complete: z.boolean(),
    first: platformAuditExportBoundarySchema.nullable(),
    last: platformAuditExportBoundarySchema.nullable(),
    /** The hard cap the server applied, echoed so the manifest is self-describing. */
    rowCap: z.number().int().positive(),
})
export type PlatformAuditExportManifest = z.output<
    typeof platformAuditExportManifestSchema
>

export const platformAuditExportSchema = z.object({
    filename: z.string(),
    mediaType: z.string(),
    /** `attachment; filename="…"`, built server-side from the safe filename only. */
    contentDisposition: z.string(),
    text: z.string(),
    manifest: platformAuditExportManifestSchema,
})
export type PlatformAuditExport = z.output<typeof platformAuditExportSchema>

const exportOps = standard.zod(platformAuditExportSchema, 'platformAuditExport')

/**
 * Export the filtered chain window.
 *
 * A GET, deliberately: the export reads the log and must never append to it. The response carries
 * the chain fields so an offline verifier can re-walk it. The manifest says what was selected, how
 * many rows were written and whether the cap truncated the window.
 */
export const platformAuditExportContract = exportOps
    .list()
    .path('/audit/export')
    .input((b) => b.query(platformAuditExportQuerySchema))
    .output(platformAuditExportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Retention checkpoints ──────────────────────────────────────────────────

export const platformAuditCheckpointSchema = z.object({
    /** null on a dry run: the checkpoint was computed but not written. */
    id: z.number().int().positive().nullable(),
    /** null on a dry run: no row exists to carry a creation instant. */
    createdAt: z.iso.datetime().nullable(),
    cutoff: z.iso.datetime(),
    lastPrunedId: z.number().int().positive(),
    lastPrunedHash: z.string(),
    prunedCount: z.number().int().nonnegative(),
    checkpointHash: z.string(),
    previousCheckpointHash: z.string().nullable(),
})
export type PlatformAuditCheckpoint = z.output<
    typeof platformAuditCheckpointSchema
>

export const platformAuditRetentionSchema = z.object({
    /** True when PLATFORM_AUDIT_RETENTION_DAYS is set at all. */
    enabled: z.boolean(),
    /** True when the configured value passes the minimum and maximum window. */
    usable: z.boolean(),
    /** The parsed day count, or null when retention is disabled or the value is invalid. */
    retentionDays: z.number().int().nullable(),
    minimumRetentionDays: z.number().int().positive(),
    maximumRetentionDays: z.number().int().positive(),
    /** The server-side cap on rows one prune may delete. */
    rowCap: z.number().int().positive(),
    /** The cutoff a prune would use right now, or null when retention is unusable. */
    cutoff: z.iso.datetime().nullable(),
    /** Why a configured value is unusable, or null when it is valid/disabled. */
    configurationError: z.string().nullable(),
    eventCount: z.number().int().nonnegative(),
    oldest: platformAuditExportBoundarySchema.nullable(),
    newest: platformAuditExportBoundarySchema.nullable(),
    checkpointCount: z.number().int().nonnegative(),
    latestCheckpoint: platformAuditCheckpointSchema.nullable(),
})
export type PlatformAuditRetention = z.output<
    typeof platformAuditRetentionSchema
>

export const platformAuditPruneBodySchema = z.object({
    /** The default is the safe one: a caller must opt into deleting. */
    dryRun: z.boolean().default(true),
    /** A real prune requires this to be true; the service checks it again. */
    confirm: z.boolean().default(false),
})
export type PlatformAuditPruneBody = z.input<
    typeof platformAuditPruneBodySchema
>

export const platformAuditPruneResultSchema = z.object({
    dryRun: z.boolean(),
    retentionDays: z.number().int().positive(),
    cutoff: z.iso.datetime(),
    /** Rows actually deleted by this call. Always 0 on a dry run. */
    deleted: z.number().int().nonnegative(),
    /** Rows older than the cutoff the call considered (may exceed the cap). */
    eligible: z.number().int().nonnegative(),
    /** True when eligible > rowCap; another run can continue. */
    truncated: z.boolean(),
    /** The written checkpoint, or the preview computed by a dry run. */
    checkpoint: platformAuditCheckpointSchema.nullable(),
    generatedAt: z.iso.datetime(),
})
export type PlatformAuditPruneResult = z.output<
    typeof platformAuditPruneResultSchema
>

const retentionOps = standard.zod(
    platformAuditRetentionSchema,
    'platformAuditRetention'
)
const pruneOps = standard.zod(
    platformAuditPruneResultSchema,
    'platformAuditPrune'
)

/** The retention/checkpoint panel: configuration, the current window and the newest checkpoint. */
export const platformAuditRetentionContract = retentionOps
    .read()
    .path('/audit/retention')
    .input((b) => b.query(z.object({})))
    .output(platformAuditRetentionSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Dry-run or actually delete the prefix older than the configured window. */
export const platformAuditPruneContract = pruneOps
    .create()
    .path('/audit/prune')
    .input((b) => b.body(platformAuditPruneBodySchema))
    .output(platformAuditPruneResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformAuditContract = oc.router({
    list: platformAuditListContract,
    verify: platformAuditVerifyContract,
    export: platformAuditExportContract,
    retention: platformAuditRetentionContract,
    prune: platformAuditPruneContract,
})

export type PlatformAuditContract = typeof platformAuditContract
