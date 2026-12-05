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
 * The filters the log page sends. Every text filter is an exact/user-supplied match, so a blank
 * field is simply absent; `text` is the one free search across action, actor, summary and ids.
 */
export const platformAuditListQuerySchema = z.object({
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    actorUserId: z.string().trim().max(200).optional(),
    action: z.string().trim().max(200).optional(),
    resourceType: z.string().trim().max(100).optional(),
    resourceId: z.string().trim().max(300).optional(),
    projectId: z.string().trim().max(300).optional(),
    serviceId: z.string().trim().max(300).optional(),
    text: z.string().trim().max(200).optional(),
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
 * before it.
 */
export const platformAuditBrokenReasonSchema = z.enum([
    'hash-mismatch',
    'prev-hash-mismatch',
    'missing-chain-start',
])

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
    first: z
        .object({ id: z.number().int().positive(), hash: z.string() })
        .nullable(),
    last: z
        .object({ id: z.number().int().positive(), hash: z.string() })
        .nullable(),
})
export type PlatformAuditExportManifest = z.output<
    typeof platformAuditExportManifestSchema
>

export const platformAuditExportSchema = z.object({
    filename: z.string(),
    mediaType: z.string(),
    text: z.string(),
    manifest: platformAuditExportManifestSchema,
})
export type PlatformAuditExport = z.output<typeof platformAuditExportSchema>

const exportOps = standard.zod(platformAuditExportSchema, 'platformAuditExport')

/**
 * Export the filtered chain window.
 *
 * The response carries the chain fields so an offline verifier can re-walk it. The manifest says
 * what was selected, how many rows were written and whether the cap truncated the window; it is
 * part of the file, not a replacement for it.
 */
export const platformAuditExportContract = exportOps
    .create()
    .path('/audit/export')
    .input((b) => b.body(platformAuditExportQuerySchema))
    .output(platformAuditExportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const platformAuditContract = oc.router({
    list: platformAuditListContract,
    verify: platformAuditVerifyContract,
    export: platformAuditExportContract,
})

export type PlatformAuditContract = typeof platformAuditContract
