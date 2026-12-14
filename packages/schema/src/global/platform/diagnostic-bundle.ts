import { sql } from 'drizzle-orm'
import {
    bigint,
    bytea,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

/** The sections a bundle can collect; mirrors the diagnostics contract. */
export type DiagnosticSectionId =
    | 'versions'
    | 'inventory'
    | 'recent-errors'
    | 'health'
    | 'config'
    | 'deployments'
    | 'activity'

/** Whether a section produced data, was not attempted, or could not be read. */
export type DiagnosticSectionStatus = 'collected' | 'skipped' | 'unavailable'

/** A collection either sealed an archive (`ready`) or failed trying (`failed`). */
export type DiagnosticBundleStatus = 'ready' | 'failed'

/** Where the latest upload attempt was, or was meant to go. */
export type DiagnosticUploadDestination = 'none' | 's3' | 'webhook'

/** The latest upload attempt's outcome for a bundle. */
export type DiagnosticUploadStatus =
    'not_attempted' | 'uploaded' | 'not_configured' | 'failed'

/** A destination one ledgered upload attempt was sent to. */
export type DiagnosticBundleUploadDestination = 's3' | 'webhook'

/** One ledgered upload attempt's outcome. */
export type DiagnosticBundleUploadStatus =
    'uploaded' | 'not_configured' | 'failed'

/** One file inside a bundle archive, as its manifest records it. */
export interface DiagnosticBundleManifestFileRow {
    path: string
    byteSize: number
}

/**
 * The stored slice of a bundle's manifest.
 *
 * Deliberately the smallest shape the list and download screens need — the
 * reference, when it was taken, what files came out of it and how large they
 * were. The full manifest travels inside the archive itself.
 */
export interface DiagnosticBundleManifestRow {
    supportReference: string
    createdAt: string
    files: DiagnosticBundleManifestFileRow[]
    totalBytes: number
}

/** One section's stored outcome: what happened, and what it contributed. */
export interface DiagnosticSectionSummaryRow {
    id: DiagnosticSectionId
    status: DiagnosticSectionStatus
    /** A safe sentence; why a section was skipped or unavailable. */
    reason: string | null
    entries: number
    byteSize: number
}

/**
 * A support diagnostic bundle (D08): a redacted snapshot the BFF collected
 * and sealed so an operator can hand it to support later.
 *
 * ── WHY THE MANIFEST AND SECTION SUMMARIES ARE COLUMNS ──────────────────────
 * The list screen must answer "what is this bundle, what did it capture, and
 * where did it go" without opening the archive — and must still answer for a
 * `failed` bundle that never produced one. `manifest` and `sections` are
 * therefore stored as collected, beside the archive rather than only inside
 * it; the JSONB rows are the index, the `bytea` archive is the payload.
 *
 * ── WHY `support_reference` IS UNIQUE ───────────────────────────────────────
 * The reference is the human handle an operator quotes to support ("the
 * bundle SUP-…"). A second row under the same reference would make that
 * conversation ambiguous, so the database rejects it instead of the screen
 * having to guess which bundle was meant.
 *
 * ── WHY FAILED COLLECTIONS KEEP THEIR ROW ───────────────────────────────────
 * A collection that failed halfway is a fact support needs too: which
 * sections were read before it failed is in `sections`, and `error` carries
 * one safe sentence about the failure. Secrets never appear in `error` or
 * `upload_detail` — they are sentences for a screen, not log dumps.
 *
 * ── WHY THE ARCHIVE LIVES HERE ──────────────────────────────────────────────
 * A bundle is produced by the BFF itself, is bounded in size by the
 * collector's section limits, and must be downloadable or uploadable by any
 * replica without a shared volume. Keeping the gzip bytes in Postgres makes
 * the bundle's lifecycle — collect, list, download, upload, delete — one
 * store with one owner.
 */
export const diagnosticBundles = pgTable(
    'diagnostic_bundles',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The operator-facing reference support quotes back. */
        supportReference: text('support_reference').notNull(),
        /** The bundle/manifest format version; never below the first. */
        schemaVersion: integer('schema_version').notNull().default(1),
        status: text('status').$type<DiagnosticBundleStatus>().notNull(),
        /** The collector's actor id; the BFF is the writer. */
        createdBy: text('created_by').notNull(),
        /** A human label captured at collection time, when one was known. */
        createdByLabel: text('created_by_label'),
        /** The stored manifest slice; see {@link DiagnosticBundleManifestRow}. */
        manifest: jsonb('manifest')
            .$type<DiagnosticBundleManifestRow>()
            .notNull(),
        /** Per-section outcomes, in collection order. */
        sections: jsonb('sections')
            .$type<DiagnosticSectionSummaryRow[]>()
            .notNull(),
        /** The sealed gzip archive; null until a collection succeeds. */
        archive: bytea('archive'),
        archiveFilename: text('archive_filename'),
        contentType: text('content_type').notNull().default('application/gzip'),
        sizeBytes: bigint('size_bytes', { mode: 'number' }),
        sha256: text('sha256'),
        /** The latest upload destination; `none` before any attempt. */
        uploadDestination: text('upload_destination')
            .$type<DiagnosticUploadDestination>()
            .notNull()
            .default('none'),
        uploadStatus: text('upload_status')
            .$type<DiagnosticUploadStatus>()
            .notNull()
            .default('not_attempted'),
        /** A safe sentence about the last attempt; never a secret. */
        uploadDetail: text('upload_detail'),
        uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
        /** The collection failure sentence; secrets never appear here. */
        error: text('error'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        check(
            'diagnostic_bundles_schema_version_check',
            sql`${table.schemaVersion} >= 1`
        ),
        check(
            'diagnostic_bundles_status_check',
            sql`${table.status} IN ('ready', 'failed')`
        ),
        check(
            'diagnostic_bundles_upload_status_check',
            sql`${table.uploadStatus} IN ('not_attempted', 'uploaded', 'not_configured', 'failed')`
        ),
        index('diagnostic_bundles_created_idx').on(
            table.createdAt.desc(),
            table.id.desc()
        ),
        index('diagnostic_bundles_created_by_idx').on(table.createdBy),
        uniqueIndex('diagnostic_bundles_support_reference_uidx').on(
            table.supportReference
        ),
    ]
)

export type DiagnosticBundleRow = typeof diagnosticBundles.$inferSelect
export type DiagnosticBundleInsert = typeof diagnosticBundles.$inferInsert

/**
 * Every upload attempt for a bundle, including refusals.
 *
 * ── WHY A LEDGER BESIDE THE BUNDLE'S UPLOAD COLUMNS ─────────────────────────
 * The bundle's `upload_*` columns answer "where did it last go". This ledger
 * answers "what was tried, in what order, by whom, and what happened" —
 * including an attempt refused because the destination was never configured,
 * which produced no archive delivery elsewhere to remember it by. Deleting a
 * bundle deletes its attempts with it: an attempt without its bundle is not
 * a record anyone can act on.
 */
export const diagnosticBundleUploads = pgTable(
    'diagnostic_bundle_uploads',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        bundleId: uuid('bundle_id')
            .notNull()
            .references(() => diagnosticBundles.id, { onDelete: 'cascade' }),
        destination: text('destination')
            .$type<DiagnosticBundleUploadDestination>()
            .notNull(),
        status: text('status').$type<DiagnosticBundleUploadStatus>().notNull(),
        /** A safe sentence about the attempt; never a secret. */
        detail: text('detail'),
        actorId: text('actor_id').notNull(),
        attemptedAt: timestamp('attempted_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('diagnostic_bundle_uploads_bundle_attempted_idx').on(
            table.bundleId,
            table.attemptedAt.desc()
        ),
    ]
)

export type DiagnosticBundleUploadRow =
    typeof diagnosticBundleUploads.$inferSelect
export type DiagnosticBundleUploadInsert =
    typeof diagnosticBundleUploads.$inferInsert
