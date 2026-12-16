import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'
import { route } from '@deployer/orpc-utils/builder'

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
        /** The operator's sentence for a legal-hold row; never a secret or a body. */
        reason: z.string().min(1).max(2000).optional(),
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
    /** Request correlation identifier; not part of the hashed canonical event. */
    correlationId: z.string().nullable(),
    /** Request identifier; not part of the hashed canonical event. */
    requestId: z.string().nullable(),
    /** W3C traceparent header value; not part of the hashed canonical event. */
    traceparent: z.string().nullable(),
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
    correlationId: z.string().trim().max(200).optional(),
    requestId: z.string().trim().max(200).optional(),
    traceparent: z.string().trim().max(400).optional(),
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

/** Where the effective platform-audit window came from. */
export const platformAuditRetentionSourceSchema = z.enum([
    'policy',
    'environment',
    'disabled',
])
export type PlatformAuditRetentionSource = z.output<
    typeof platformAuditRetentionSourceSchema
>

/** The trails and stores a retention policy can govern. */
export const retentionScopeSchema = z.enum([
    'platform_audit',
    'auth_audit',
    'runtime_logs',
    'metric_samples',
    'metric_rollups',
    'docker_activity',
    'request_events',
    'log_drain_deliveries',
])
export type RetentionScope = z.output<typeof retentionScopeSchema>

/** The scopes manual/scheduled BFF enforcement covers; identity/runtime owners are called through their ports. */
export const bffRetentionScopeSchema = z.enum([
    'platform_audit',
    'auth_audit',
    'runtime_logs',
    'metric_samples',
    'metric_rollups',
    'docker_activity',
    'request_events',
    'log_drain_deliveries',
])
export type BffRetentionScope = z.output<typeof bffRetentionScopeSchema>

export const retentionEnforcementRunSchema = z.object({
    id: z.number().int().positive(),
    scope: retentionScopeSchema,
    trigger: z.enum(['scheduled', 'manual', 'dry_run']),
    status: z.enum(['succeeded', 'failed', 'partial', 'degraded']),
    cutoff: z.iso.datetime().nullable(),
    eligible: z.number().int().nonnegative().nullable(),
    deleted: z.number().int().nonnegative().nullable(),
    blockedByHold: z.number().int().nonnegative().nullable(),
    checkpointId: z.number().int().positive().nullable(),
    error: z.string().nullable(),
    /** Scopes/tables the run could not check; empty unless the run was degraded. */
    notChecked: z.array(z.string()),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime().nullable(),
})
export type RetentionEnforcementRun = z.output<
    typeof retentionEnforcementRunSchema
>

export const platformAuditLegalHoldStatusSchema = z.enum([
    'pending',
    'active',
    'rejected',
    'released',
])
export type PlatformAuditLegalHoldStatus = z.output<
    typeof platformAuditLegalHoldStatusSchema
>

export const platformAuditLegalHoldSchema = z.object({
    id: z.uuid(),
    /** The tenant the hold belongs to; null for a platform-wide hold. */
    organizationId: z.string().nullable(),
    scope: z.enum(['platform_audit', 'auth_audit']),
    actorUserId: z.string().nullable(),
    resourceType: z.string().nullable(),
    resourceId: z.string().nullable(),
    projectId: z.string().nullable(),
    windowFrom: z.iso.datetime().nullable(),
    windowTo: z.iso.datetime().nullable(),
    reason: z.string(),
    createdBy: z.string(),
    requestedBy: z.string(),
    approvedBy: z.string().nullable(),
    approvedAt: z.iso.datetime().nullable(),
    rejectedBy: z.string().nullable(),
    rejectedAt: z.iso.datetime().nullable(),
    rejectionReason: z.string().nullable(),
    status: platformAuditLegalHoldStatusSchema,
    releasedBy: z.string().nullable(),
    releasedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    /** Derived from `status`: only an approved, unreleased hold is active for a prune. */
    active: z.boolean(),
})
export type PlatformAuditLegalHold = z.output<
    typeof platformAuditLegalHoldSchema
>

export const platformAuditLegalHoldCreateSchema = z
    .object({
        scope: z.enum(['platform_audit', 'auth_audit']),
        /** Tenant scope; omitted means a platform-wide hold. */
        organizationId: z.string().trim().min(1).max(300).optional(),
        actorUserId: z.string().trim().min(1).max(300).optional(),
        resourceType: z.string().trim().min(1).max(100).optional(),
        resourceId: z.string().trim().min(1).max(300).optional(),
        projectId: z.string().trim().min(1).max(300).optional(),
        windowFrom: z.iso.datetime().optional(),
        windowTo: z.iso.datetime().optional(),
        reason: z.string().trim().min(1).max(2000),
    })
    .refine(
        (input) =>
            input.actorUserId !== undefined ||
            input.resourceId !== undefined ||
            input.projectId !== undefined,
        {
            message:
                'A legal hold must name an actor, a resource id or a project; a blanket hold is not implicit.',
            path: ['actorUserId'],
        }
    )
    .refine(
        (input) =>
            input.windowFrom === undefined ||
            input.windowTo === undefined ||
            new Date(input.windowTo).getTime() >=
                new Date(input.windowFrom).getTime(),
        {
            message: 'windowTo must be at or after windowFrom.',
            path: ['windowTo'],
        }
    )
export type PlatformAuditLegalHoldCreate = z.output<
    typeof platformAuditLegalHoldCreateSchema
>

export const platformAuditLegalHoldReleaseSchema = z.object({
    reason: z.string().trim().min(1).max(2000),
})
export type PlatformAuditLegalHoldRelease = z.output<
    typeof platformAuditLegalHoldReleaseSchema
>

export const platformAuditLegalHoldApproveSchema = z.object({
    /** Optional approval note recorded with the decision. */
    reason: z.string().trim().max(2000).optional(),
})
export type PlatformAuditLegalHoldApprove = z.output<
    typeof platformAuditLegalHoldApproveSchema
>

export const platformAuditLegalHoldRejectSchema = z.object({
    reason: z.string().trim().min(1).max(2000),
})
export type PlatformAuditLegalHoldReject = z.output<
    typeof platformAuditLegalHoldRejectSchema
>

export const platformAuditLegalHoldsQuerySchema = z.object({
    organizationId: z.string().trim().min(1).max(300).optional(),
    scope: z.enum(['platform_audit', 'auth_audit']).optional(),
    /** Query strings are text; only the literal `true` asks for active holds. */
    active: z
        .enum(['true', 'false'])
        .transform((value) => value === 'true')
        .optional(),
})
export type PlatformAuditLegalHoldsQuery = z.output<
    typeof platformAuditLegalHoldsQuerySchema
>

export const platformAuditLegalHoldsPageSchema = z.object({
    items: z.array(platformAuditLegalHoldSchema),
})
export type PlatformAuditLegalHoldsPage = z.output<
    typeof platformAuditLegalHoldsPageSchema
>

/** The stored policy (one per scope); the retention panel reads the platform-audit row. */
export const platformAuditRetentionPolicySchema = z.object({
    id: z.uuid(),
    scope: retentionScopeSchema,
    enabled: z.boolean(),
    retentionDays: z.number().int().positive(),
    /** Metric raw samples only: exact hours; null on every other scope. */
    retentionHours: z.number().int().positive().nullable(),
    maxRows: z.number().int().positive().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type PlatformAuditRetentionPolicy = z.output<
    typeof platformAuditRetentionPolicySchema
>

const LONG_WINDOW_RETENTION_SCOPES: readonly RetentionScope[] = [
    'platform_audit',
    'auth_audit',
    'runtime_logs',
]

export const platformAuditRetentionUpdateSchema = z
    .object({
        scope: retentionScopeSchema,
        enabled: z.boolean(),
        retentionDays: z.number().int().min(1).max(3_650),
        /** Metric raw samples only, 1..720 hours; absent/null elsewhere. */
        retentionHours: z.number().int().min(1).max(720).nullable().optional(),
        maxRows: z
            .number()
            .int()
            .min(10_000)
            .max(5_000_000)
            .nullable()
            .optional(),
    })
    .superRefine((input, ctx) => {
        if (
            LONG_WINDOW_RETENTION_SCOPES.includes(input.scope) &&
            input.retentionDays < 7
        ) {
            ctx.addIssue({
                code: 'custom',
                message:
                    'Audit and runtime log retention must be at least 7 days.',
                path: ['retentionDays'],
            })
        }
        if (
            input.scope !== 'metric_samples' &&
            input.retentionHours !== undefined &&
            input.retentionHours !== null
        ) {
            ctx.addIssue({
                code: 'custom',
                message:
                    'retentionHours is only configurable for metric_samples.',
                path: ['retentionHours'],
            })
        }
        if (input.scope !== 'runtime_logs' && input.maxRows != null) {
            ctx.addIssue({
                code: 'custom',
                message:
                    'maxRows bounds the runtime log store; the other scopes have no row cap.',
                path: ['maxRows'],
            })
        }
    })
export type PlatformAuditRetentionUpdate = z.output<
    typeof platformAuditRetentionUpdateSchema
>

export const platformAuditRetentionSchema = z.object({
    /**
     * True when the effective policy is enabled. An invalid environment value still
     * reports true so the panel can show the typo instead of claiming retention is off.
     */
    enabled: z.boolean(),
    /** True when the effective value passes the minimum and maximum window. */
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
    /** Where the effective window came from: the stored row, the env fallback, or nowhere. */
    source: platformAuditRetentionSourceSchema,
    /** The stored runtime-style row cap, when the policy carries one; null for platform audit. */
    maxRows: z.number().int().positive().nullable(),
    /** Active legal holds on this trail, so the panel can explain a blocked prune. */
    holds: z.array(platformAuditLegalHoldSchema),
    /** The newest enforcement attempt, including a failure. */
    lastRun: retentionEnforcementRunSchema.nullable(),
    /** The newest failed enforcement attempt, or null when none has failed. */
    lastFailure: retentionEnforcementRunSchema.nullable(),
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
    /**
     * Eligible rows skipped because the contiguous walk stopped at the first held row.
     *
     * A prune cannot delete a hole around a held row: every later `prevHash`
     * would point at a missing event. This count is the evidence that the
     * remaining rows were kept on purpose.
     */
    blockedByHold: z.number().int().nonnegative(),
    /** True when eligible > rowCap; another run can continue. */
    truncated: z.boolean(),
    /**
     * True when a scheduled tick found another replica holding the enforcement
     * lock and did nothing. A manual prune waits instead and never returns true.
     */
    skippedByLock: z.boolean(),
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
    .list()
    .path('/audit/retention')
    .input(z.object({}))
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

// ─── Configurable retention, enforcement and legal holds ────────────────────

const retentionRunOps = standard.zod(
    retentionEnforcementRunSchema,
    'platformAuditRetentionRun'
)
const legalHoldOps = standard.zod(
    platformAuditLegalHoldSchema,
    'platformAuditLegalHold'
)

/**
 * Write one scope's retention policy.
 *
 * Admin-only: a shorter window deletes evidence, and a legal hold is the
 * narrow, reviewable way to protect a subset. The row wins over the environment
 * from the next read onward; no restart is needed.
 *
 * Built with the plain `route` builder (not `standard.zod().update()`) because
 * this is a body-only PUT: the standard update operation always contributes an
 * `id` path parameter, and inventing one for a collection-level policy write
 * would make the contract demand a value the URL does not carry.
 */
export const platformAuditRetentionUpdateContract = route({
    method: 'PUT',
    path: '/audit/retention',
    summary: 'Write one scope retention policy',
})
    .input(platformAuditRetentionUpdateSchema)
    .output(platformAuditRetentionPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Run the same enforcement path the scheduler runs, now.
 *
 * The answer is the run ledger row, not a bare count: a failed run is returned
 * as a typed error after the row is written, so the caller can distinguish "the
 * prune failed" from "the request was refused".
 */
export const platformAuditRetentionEnforceContract = retentionRunOps
    .create()
    .path('/audit/retention/enforce')
    .input(
        z.object({
            scope: bffRetentionScopeSchema.optional(),
            dryRun: z.boolean().default(false),
        })
    )
    .output(retentionEnforcementRunSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const retentionEnforceAllResultSchema = z.object({
    runs: z.array(retentionEnforcementRunSchema),
})

/** Enforce every scope now and return one ledger row per scope. */
export const platformAuditRetentionEnforceAllContract = route({
    method: 'POST',
    path: '/audit/retention/enforce-all',
    summary: 'Run retention enforcement across every scope',
})
    .input(z.object({ dryRun: z.boolean().default(false) }))
    .output(retentionEnforceAllResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Every legal hold, newest first; filter by scope or to the active ones. */
export const platformAuditHoldsListContract = legalHoldOps
    .list()
    .path('/audit/holds')
    .input((b) => b.query(platformAuditLegalHoldsQuerySchema))
    .output(platformAuditLegalHoldsPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Request a hold. It starts pending and needs a second admin to approve it before it covers events. */
export const platformAuditHoldCreateContract = legalHoldOps
    .create()
    .path('/audit/holds')
    .input((b) => b.body(platformAuditLegalHoldCreateSchema))
    .output(platformAuditLegalHoldSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Approve a pending hold; the requester cannot approve their own request. */
export const platformAuditHoldApproveContract = legalHoldOps
    .create()
    .path('/audit/holds/{id}/approve')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(platformAuditLegalHoldApproveSchema)
    )
    .output(platformAuditLegalHoldSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Reject a pending hold with a mandatory reason; the requester cannot decide their own request. */
export const platformAuditHoldRejectContract = legalHoldOps
    .create()
    .path('/audit/holds/{id}/reject')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(platformAuditLegalHoldRejectSchema)
    )
    .output(platformAuditLegalHoldSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Release an active hold. The row is kept: who created it, who released it and why. */
export const platformAuditHoldReleaseContract = legalHoldOps
    .create()
    .path('/audit/holds/{id}/release')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(platformAuditLegalHoldReleaseSchema)
    )
    .output(platformAuditLegalHoldSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Compliance evidence bundles (B07) ─────────────────────────────────────

export const complianceAttestationSchema = z.literal(
    'self-attestation-not-a-certification'
)

export const complianceSignatureAlgorithmSchema = z.enum([
    'hmac-sha256',
    'sha256-unkeyed',
])

export const complianceBundleSummarySchema = z.object({
    controlsTotal: z.number().int().nonnegative(),
    controlsSatisfied: z.number().int().nonnegative(),
    controlsPartial: z.number().int().nonnegative(),
    controlsNotEvidenced: z.number().int().nonnegative(),
    evidenceItems: z.number().int().nonnegative(),
    evidenceUnavailable: z.number().int().nonnegative(),
    chainOk: z.boolean(),
})
export type ComplianceBundleSummary = z.output<
    typeof complianceBundleSummarySchema
>

export const complianceVerificationCheckSchema = z.object({
    id: z.string(),
    ok: z.boolean(),
    detail: z.string(),
})
export type ComplianceVerificationCheck = z.output<
    typeof complianceVerificationCheckSchema
>

export const complianceVerificationSchema = z.object({
    ok: z.boolean(),
    checks: z.array(complianceVerificationCheckSchema),
})
export type ComplianceVerification = z.output<
    typeof complianceVerificationSchema
>

/**
 * One stored bundle. `payload` stays an opaque record on purpose: the authoritative
 * shape is versioned inside it (`compliance-evidence/v1`), and the offline verifier
 * is what judges whether a payload is valid. The dashboard downloads it verbatim.
 */
export const complianceEvidenceBundleSchema = z.object({
    id: z.uuid(),
    organizationId: z.string().nullable(),
    generatedBy: z.string(),
    generatedAt: z.iso.datetime(),
    periodFrom: z.iso.datetime(),
    periodTo: z.iso.datetime(),
    schemaVersion: z.string(),
    controlMapVersion: z.string(),
    /** Always this label: a bundle is evidence, never an audit opinion. */
    attestation: complianceAttestationSchema,
    payload: z.record(z.string(), z.unknown()),
    payloadHash: z.string(),
    signature: z.string(),
    signatureAlgorithm: complianceSignatureAlgorithmSchema,
    signingKeyId: z.string().nullable(),
    summary: complianceBundleSummarySchema,
    caveats: z.array(z.string()),
    createdAt: z.iso.datetime(),
})
export type ComplianceEvidenceBundle = z.output<
    typeof complianceEvidenceBundleSchema
>

export const complianceEvidenceBundleResultSchema = z.object({
    bundle: complianceEvidenceBundleSchema,
    verification: complianceVerificationSchema,
})
export type ComplianceEvidenceBundleResult = z.output<
    typeof complianceEvidenceBundleResultSchema
>

export const complianceEvidencePageSchema = z.object({
    items: z.array(complianceEvidenceBundleSchema),
    hasMore: z.boolean(),
    /** Pass as `beforeId` for the next, older page; null when there is none. */
    nextCursor: z.uuid().nullable(),
})
export type ComplianceEvidencePage = z.output<
    typeof complianceEvidencePageSchema
>

export const complianceEvidenceListQuerySchema = z.object({
    beforeId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
})
export type ComplianceEvidenceListQuery = z.output<
    typeof complianceEvidenceListQuerySchema
>

export const complianceEvidenceGenerateSchema = z.object({
    /** Null/omitted means a platform-wide bundle. */
    organizationId: z.string().trim().min(1).max(300).optional(),
    from: z.iso.datetime(),
    to: z.iso.datetime(),
})
export type ComplianceEvidenceGenerate = z.output<
    typeof complianceEvidenceGenerateSchema
>

// ─── DSAR requests (B07) ───────────────────────────────────────────────────

export const dsarSourceStatusSchema = z.object({
    source: z.string(),
    status: z.enum(['collected', 'unavailable']),
    reason: z.string().optional(),
})
export type DsarSourceStatus = z.output<typeof dsarSourceStatusSchema>

export const dsarRequestSchema = z.object({
    id: z.uuid(),
    organizationId: z.string().nullable(),
    subjectUserId: z.string().nullable(),
    subjectEmail: z.string(),
    kind: z.enum(['export', 'erasure']),
    status: z.enum(['completed', 'refused', 'failed']),
    requestedBy: z.string(),
    reason: z.string().nullable(),
    refusalCode: z
        .enum([
            'legal-hold',
            'sole-organization-owner',
            'self-request',
            'open-access-review',
        ])
        .nullable(),
    refusalReason: z.string().nullable(),
    sources: z.array(dsarSourceStatusSchema),
    /** The export artifact, or the erasure plan/report; null for a refusal/failure. */
    artifact: z.record(z.string(), z.unknown()).nullable(),
    artifactHash: z.string().nullable(),
    completedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type DsarRequest = z.output<typeof dsarRequestSchema>

export const dsarExportPlanSchema = z.object({
    sources: z.array(dsarSourceStatusSchema),
    complete: z.boolean(),
    caveats: z.array(z.string()),
})
export type DsarExportPlan = z.output<typeof dsarExportPlanSchema>

export const erasureRedactionSchema = z.object({
    table: z.string(),
    fields: z.array(z.string()),
    strategy: z.enum(['anonymise', 'delete']),
    note: z.string(),
})
export type ErasureRedaction = z.output<typeof erasureRedactionSchema>

export const erasureRetentionSchema = z.object({
    table: z.string(),
    fields: z.array(z.string()),
    legalBasis: z.string(),
    note: z.string(),
})
export type ErasureRetention = z.output<typeof erasureRetentionSchema>

export const erasureRedactionPlanSchema = z.object({
    subjectUserId: z.string(),
    redactions: z.array(erasureRedactionSchema),
    retained: z.array(erasureRetentionSchema),
})
export type ErasureRedactionPlan = z.output<typeof erasureRedactionPlanSchema>

export const dsarErasureDecisionSchema = z.discriminatedUnion('allowed', [
    z.object({ allowed: z.literal(true) }),
    z.object({
        allowed: z.literal(false),
        code: z.enum([
            'legal-hold',
            'sole-organization-owner',
            'self-request',
            'open-access-review',
        ]),
        reason: z.string(),
        holdIds: z.array(z.string()).optional(),
    }),
])
export type DsarErasureDecision = z.output<typeof dsarErasureDecisionSchema>

export const dsarExportResultSchema = z.object({
    request: dsarRequestSchema,
    plan: dsarExportPlanSchema,
})
export type DsarExportResult = z.output<typeof dsarExportResultSchema>

export const dsarErasureResultSchema = z.object({
    request: dsarRequestSchema,
    decision: dsarErasureDecisionSchema.nullable(),
    redactions: erasureRedactionPlanSchema.nullable(),
})
export type DsarErasureResult = z.output<typeof dsarErasureResultSchema>

export const dsarPageSchema = z.object({
    items: z.array(dsarRequestSchema),
    hasMore: z.boolean(),
    nextCursor: z.uuid().nullable(),
})
export type DsarPage = z.output<typeof dsarPageSchema>

export const dsarListQuerySchema = z.object({
    beforeId: z.uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    status: z.enum(['completed', 'refused', 'failed']).optional(),
    kind: z.enum(['export', 'erasure']).optional(),
})
export type DsarListQuery = z.output<typeof dsarListQuerySchema>

export const dsarExportBodySchema = z.object({
    organizationId: z.string().trim().min(1).max(300).optional(),
    subjectUserId: z.string().trim().min(1).max(300).optional(),
    subjectEmail: z.email(),
})
export type DsarExportBody = z.output<typeof dsarExportBodySchema>

export const dsarErasureBodySchema = z.object({
    organizationId: z.string().trim().min(1).max(300).optional(),
    /** Optional in the contract; an erasure without it is recorded `failed`, never completed. */
    subjectUserId: z.string().trim().min(1).max(300).optional(),
    subjectEmail: z.email(),
    reason: z.string().trim().min(1).max(2000),
})
export type DsarErasureBody = z.output<typeof dsarErasureBodySchema>

const evidenceOps = standard.zod(
    complianceEvidenceBundleSchema,
    'complianceEvidenceBundle'
)
const dsarOps = standard.zod(dsarRequestSchema, 'dsarRequest')

/** Generate and sign a self-attestation evidence bundle for a period. */
export const complianceEvidenceGenerateContract = evidenceOps
    .create()
    .path('/audit/evidence')
    .input((b) => b.body(complianceEvidenceGenerateSchema))
    .output(complianceEvidenceBundleResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const complianceEvidenceListContract = evidenceOps
    .list()
    .path('/audit/evidence')
    .input((b) => b.query(complianceEvidenceListQuerySchema))
    .output(complianceEvidencePageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const complianceEvidenceGetContract = evidenceOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .path('/audit/evidence/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(complianceEvidenceBundleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Re-run the offline verifier over the STORED payload and signature. */
export const complianceEvidenceVerifyContract = evidenceOps
    .create()
    .path('/audit/evidence/{id}/verify')
    .input((b) => b.params(z.object({ id: z.uuid() })).body(z.object({})))
    .output(complianceEvidenceBundleResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dsarExportContract = dsarOps
    .create()
    .path('/audit/dsar/export')
    .input((b) => b.body(dsarExportBodySchema))
    .output(dsarExportResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dsarErasureContract = dsarOps
    .create()
    .path('/audit/dsar/erasure')
    .input((b) => b.body(dsarErasureBodySchema))
    .output(dsarErasureResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dsarListContract = dsarOps
    .list()
    .path('/audit/dsar')
    .input((b) => b.query(dsarListQuerySchema))
    .output(dsarPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const dsarGetContract = dsarOps
    .read({ idFieldName: 'id', idSchema: z.uuid() })
    .path('/audit/dsar/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(dsarRequestSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Every stored retention policy, one row per scope (additive read for the panel). */
export const platformAuditRetentionPoliciesPageSchema = z.object({
    items: z.array(platformAuditRetentionPolicySchema),
})
export type PlatformAuditRetentionPoliciesPage = z.output<
    typeof platformAuditRetentionPoliciesPageSchema
>

export const platformAuditRetentionPoliciesContract = retentionOps
    .list()
    .path('/audit/retention/policies')
    .input(z.object({}))
    .output(platformAuditRetentionPoliciesPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformAuditContract = oc.router({
    list: platformAuditListContract,
    verify: platformAuditVerifyContract,
    export: platformAuditExportContract,
    retention: platformAuditRetentionContract,
    prune: platformAuditPruneContract,
    retentionUpdate: platformAuditRetentionUpdateContract,
    retentionEnforce: platformAuditRetentionEnforceContract,
    retentionEnforceAll: platformAuditRetentionEnforceAllContract,
    holds: platformAuditHoldsListContract,
    holdCreate: platformAuditHoldCreateContract,
    holdApprove: platformAuditHoldApproveContract,
    holdReject: platformAuditHoldRejectContract,
    holdRelease: platformAuditHoldReleaseContract,
    retentionPolicies: platformAuditRetentionPoliciesContract,
    evidence: oc.router({
        generate: complianceEvidenceGenerateContract,
        list: complianceEvidenceListContract,
        get: complianceEvidenceGetContract,
        verify: complianceEvidenceVerifyContract,
    }),
    dsar: oc.router({
        export: dsarExportContract,
        erasure: dsarErasureContract,
        list: dsarListContract,
        get: dsarGetContract,
    }),
})

export type PlatformAuditContract = typeof platformAuditContract
