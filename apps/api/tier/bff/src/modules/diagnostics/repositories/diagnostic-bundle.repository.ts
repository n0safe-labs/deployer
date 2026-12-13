import { desc, eq, inArray, max } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    diagnosticBundles,
    diagnosticBundleUploads,
    type DiagnosticBundleManifestRow,
    type DiagnosticBundleRow,
    type DiagnosticBundleUploadDestination,
    type DiagnosticBundleUploadStatus,
    type DiagnosticSectionSummaryRow,
} from '@deployer/schema/global/platform/diagnostic-bundle'
import { platformAuditEvents } from '@deployer/schema/global/platform/platform-audit'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/** The newest rows the screen reads; bounded again by the contract's query. */
export const DIAGNOSTIC_BUNDLE_LIST_LIMIT_MAX = 100

/** A safe sentence never grows past this; a bundle row is evidence, not a stack trace. */
const SAFE_TEXT_MAX_LENGTH = 1_000

const safeText = (value: string | null): string | null =>
    value === null ? null : value.slice(0, SAFE_TEXT_MAX_LENGTH)

/** A bundle row plus the newest ledgered attempt time (the bundles table has no attempted-at column). */
export type DiagnosticBundleRecord = {
    readonly bundle: DiagnosticBundleRow
    readonly lastAttemptedAt: Date | null
}

export type CreateDiagnosticBundle = {
    readonly supportReference: string
    readonly schemaVersion: number
    readonly status: 'ready' | 'failed'
    readonly createdBy: string
    readonly createdByLabel: string | null
    readonly manifest: DiagnosticBundleManifestRow
    readonly sections: readonly DiagnosticSectionSummaryRow[]
    readonly archive: Buffer | null
    readonly archiveFilename: string | null
    readonly sizeBytes: number | null
    readonly sha256: string | null
    readonly error: string | null
}

export type RecordDiagnosticUpload = {
    readonly bundleId: string
    readonly actorId: string
    readonly destination: DiagnosticBundleUploadDestination
    readonly status: DiagnosticBundleUploadStatus
    readonly detail: string | null
    readonly attemptedAt: Date
    /** Set only when the attempt uploaded; a failed retry never erases an earlier success time. */
    readonly uploadedAt: Date | null
}

/** The deployment columns the bundle's deployments section is built from. */
export type RecentDeploymentRow = {
    readonly id: string
    readonly serviceId: string
    readonly environment: string
    readonly status: string
    readonly createdAt: Date
    readonly deployCompletedAt: Date | null
    readonly buildCompletedAt: Date | null
}

/** The audit columns the bundle's activity section is built from. */
export type RecentActivityRow = {
    readonly id: number
    readonly occurredAt: Date
    readonly actorUserId: string | null
    readonly action: string
    readonly resourceType: string
    readonly resourceId: string | null
}

export type DiagnosticBundleRepositoryShape = {
    readonly createBundle: (
        input: CreateDiagnosticBundle
    ) => Effect.Effect<DiagnosticBundleRecord, StorageFailure, DatabasePort>

    /** Newest first, bounded by the caller and the contract. */
    readonly listBundles: (
        limit: number
    ) => Effect.Effect<
        readonly DiagnosticBundleRecord[],
        StorageFailure,
        DatabasePort
    >

    readonly findBundle: (
        id: string
    ) => Effect.Effect<
        DiagnosticBundleRecord | null,
        StorageFailure,
        DatabasePort
    >

    readonly findBySupportReference: (
        supportReference: string
    ) => Effect.Effect<
        DiagnosticBundleRecord | null,
        StorageFailure,
        DatabasePort
    >

    /**
     * Ledger one upload attempt and move the bundle's upload columns to match,
     * in one transaction: the ledger is the history, the columns the latest.
     * Returns the updated row, or null when the bundle is gone.
     */
    readonly recordUpload: (
        input: RecordDiagnosticUpload
    ) => Effect.Effect<DiagnosticBundleRow | null, StorageFailure, DatabasePort>

    /** The newest deployment rows, for the bundle's deployments section. */
    readonly listRecentDeployments: (
        limit: number
    ) => Effect.Effect<
        readonly RecentDeploymentRow[],
        StorageFailure,
        DatabasePort
    >

    /** The newest platform audit events, for the bundle's activity section. */
    readonly listRecentActivity: (
        limit: number
    ) => Effect.Effect<
        readonly RecentActivityRow[],
        StorageFailure,
        DatabasePort
    >
}

async function withLastAttempted(
    db: Parameters<Parameters<typeof storage>[1]>[0],
    bundles: readonly DiagnosticBundleRow[]
): Promise<readonly DiagnosticBundleRecord[]> {
    if (bundles.length === 0) return []
    const ids = bundles.map((bundle) => bundle.id)
    const latest = await db
        .select({
            bundleId: diagnosticBundleUploads.bundleId,
            attemptedAt: max(diagnosticBundleUploads.attemptedAt),
        })
        .from(diagnosticBundleUploads)
        .where(inArray(diagnosticBundleUploads.bundleId, ids))
        .groupBy(diagnosticBundleUploads.bundleId)
    const byBundle = new Map(
        latest.map((row) => [row.bundleId, row.attemptedAt])
    )
    return bundles.map((bundle) => ({
        bundle,
        lastAttemptedAt: byBundle.get(bundle.id) ?? null,
    }))
}

export class DiagnosticBundleRepository extends Context.Service<
    DiagnosticBundleRepository,
    DiagnosticBundleRepositoryShape
>()('bff/DiagnosticBundleRepository') {
    static readonly live = class DiagnosticBundleRepositoryImpl implements DiagnosticBundleRepositoryShape {
        createBundle(
            input: CreateDiagnosticBundle
        ): ReturnType<DiagnosticBundleRepositoryShape['createBundle']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const row = yield* storage(database, async (db) => {
                    const rows = await db
                        .insert(diagnosticBundles)
                        .values({
                            supportReference: input.supportReference,
                            schemaVersion: input.schemaVersion,
                            status: input.status,
                            createdBy: input.createdBy,
                            createdByLabel: input.createdByLabel,
                            manifest: input.manifest,
                            sections: [...input.sections],
                            archive: input.archive,
                            archiveFilename: input.archiveFilename,
                            contentType: 'application/gzip',
                            sizeBytes: input.sizeBytes,
                            sha256: input.sha256,
                            error: safeText(input.error),
                        })
                        .returning()
                    const written = rows[0]
                    if (written === undefined) {
                        throw new Error(
                            'The diagnostic bundle insert returned no row'
                        )
                    }
                    return written
                })
                return { bundle: row, lastAttemptedAt: null }
            })
        }

        listBundles(
            limit: number
        ): ReturnType<DiagnosticBundleRepositoryShape['listBundles']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(diagnosticBundles)
                        .orderBy(
                            desc(diagnosticBundles.createdAt),
                            desc(diagnosticBundles.id)
                        )
                        .limit(
                            Math.min(
                                Math.max(1, Math.trunc(limit)),
                                DIAGNOSTIC_BUNDLE_LIST_LIMIT_MAX
                            )
                        )
                    return withLastAttempted(db, rows)
                })
            })
        }

        findBundle(
            id: string
        ): ReturnType<DiagnosticBundleRepositoryShape['findBundle']> {
            return this.findWhere(eq(diagnosticBundles.id, id))
        }

        findBySupportReference(
            supportReference: string
        ): ReturnType<
            DiagnosticBundleRepositoryShape['findBySupportReference']
        > {
            return this.findWhere(
                eq(diagnosticBundles.supportReference, supportReference)
            )
        }

        private findWhere(
            condition: ReturnType<typeof eq>
        ): ReturnType<DiagnosticBundleRepositoryShape['findBundle']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(diagnosticBundles)
                        .where(condition)
                        .limit(1)
                    const row = rows[0]
                    if (row === undefined) return null
                    const [record] = await withLastAttempted(db, [row])
                    return record ?? null
                })
            })
        }

        recordUpload(
            input: RecordDiagnosticUpload
        ): ReturnType<DiagnosticBundleRepositoryShape['recordUpload']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    db.transaction(async (tx) => {
                        await tx.insert(diagnosticBundleUploads).values({
                            bundleId: input.bundleId,
                            destination: input.destination,
                            status: input.status,
                            detail: safeText(input.detail),
                            actorId: input.actorId,
                            attemptedAt: input.attemptedAt,
                        })
                        const rows = await tx
                            .update(diagnosticBundles)
                            .set({
                                uploadDestination: input.destination,
                                uploadStatus: input.status,
                                uploadDetail: safeText(input.detail),
                                ...(input.uploadedAt === null
                                    ? {}
                                    : { uploadedAt: input.uploadedAt }),
                            })
                            .where(eq(diagnosticBundles.id, input.bundleId))
                            .returning()
                        return rows[0] ?? null
                    })
                )
            })
        }

        listRecentDeployments(
            limit: number
        ): ReturnType<
            DiagnosticBundleRepositoryShape['listRecentDeployments']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    db
                        .select({
                            id: deployments.id,
                            serviceId: deployments.serviceId,
                            environment: deployments.environment,
                            status: deployments.status,
                            createdAt: deployments.createdAt,
                            deployCompletedAt: deployments.deployCompletedAt,
                            buildCompletedAt: deployments.buildCompletedAt,
                        })
                        .from(deployments)
                        .orderBy(
                            desc(deployments.createdAt),
                            desc(deployments.id)
                        )
                        .limit(Math.max(1, Math.trunc(limit)))
                )
            })
        }

        listRecentActivity(
            limit: number
        ): ReturnType<DiagnosticBundleRepositoryShape['listRecentActivity']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) =>
                    db
                        .select({
                            id: platformAuditEvents.id,
                            occurredAt: platformAuditEvents.occurredAt,
                            actorUserId: platformAuditEvents.actorUserId,
                            action: platformAuditEvents.action,
                            resourceType: platformAuditEvents.resourceType,
                            resourceId: platformAuditEvents.resourceId,
                        })
                        .from(platformAuditEvents)
                        .orderBy(
                            desc(platformAuditEvents.occurredAt),
                            desc(platformAuditEvents.id)
                        )
                        .limit(Math.max(1, Math.trunc(limit)))
                )
            })
        }
    }
}
