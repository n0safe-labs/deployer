import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityOperationalReport,
    IdentityOperationalReportDeleteInput,
    IdentityOperationalReportDeleteOutput,
    IdentityOperationalReportFindInput,
    IdentityOperationalReportInsertInput,
    IdentityOperationalReportListInput,
    IdentityOperationalReportListOutput,
} from '@deployer/identity-contracts'
import { operationalReports } from '@deployer/schema/global/platform/incident-postmortem'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const toReport = (
    row: typeof operationalReports.$inferSelect
): IdentityOperationalReport => ({
    id: row.id,
    kind: row.kind,
    format: row.format,
    status: row.status,
    title: row.title,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    content: row.content,
    sizeBytes: row.sizeBytes,
    generatedBy: row.generatedBy,
    error: row.error,
    createdAt: row.createdAt,
})

export type OperationalReportRepositoryShape = {
    readonly list: (
        input: IdentityOperationalReportListInput
    ) => Effect.Effect<
        IdentityOperationalReportListOutput,
        StorageFailure,
        DatabasePort
    >
    readonly findById: (
        input: IdentityOperationalReportFindInput
    ) => Effect.Effect<
        IdentityOperationalReport | null,
        StorageFailure,
        DatabasePort
    >
    readonly insert: (
        input: IdentityOperationalReportInsertInput
    ) => Effect.Effect<
        IdentityOperationalReport,
        StorageFailure,
        DatabasePort
    >
    readonly delete: (
        input: IdentityOperationalReportDeleteInput
    ) => Effect.Effect<
        IdentityOperationalReportDeleteOutput,
        StorageFailure,
        DatabasePort
    >
}

/** Identity owns the stored operational SLO/incident report rows. */
export class OperationalReportRepository extends Context.Service<
    OperationalReportRepository,
    OperationalReportRepositoryShape
>()('identity/OperationalReportRepository') {
    static readonly live = class OperationalReportRepositoryImpl implements OperationalReportRepositoryShape {
        list(
            input: IdentityOperationalReportListInput
        ): ReturnType<OperationalReportRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(operationalReports)
                            .orderBy(desc(operationalReports.createdAt))
                            .limit(Math.max(1, Math.trunc(input.limit)))
                        return { items: rows.map(toReport) }
                    })
                )
            })
        }

        findById(
            input: IdentityOperationalReportFindInput
        ): ReturnType<OperationalReportRepositoryShape['findById']> {
            if (!UUID.test(input.id)) return Effect.succeed(null)
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(operationalReports)
                            .where(
                                eq(operationalReports.id, input.id)
                            )
                            .limit(1)
                        return row === undefined ? null : toReport(row)
                    })
                )
            })
        }

        insert(
            input: IdentityOperationalReportInsertInput
        ): ReturnType<OperationalReportRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(operationalReports)
                            .values({
                                kind: input.kind,
                                format: input.format,
                                status: input.status,
                                title: input.title,
                                periodStart: input.periodStart,
                                periodEnd: input.periodEnd,
                                content: input.content,
                                sizeBytes: input.sizeBytes,
                                generatedBy: input.generatedBy,
                                error: input.error,
                            })
                            .returning()
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new Error(
                                    'operational report insert returned no row'
                                )
                            )
                        }
                        return toReport(row)
                    })
                )
            })
        }

        delete(
            input: IdentityOperationalReportDeleteInput
        ): ReturnType<OperationalReportRepositoryShape['delete']> {
            if (!UUID.test(input.id)) return Effect.succeed({ deleted: false })
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .delete(operationalReports)
                            .where(
                                eq(operationalReports.id, input.id)
                            )
                            .returning({
                                id: operationalReports.id,
                            })
                        return { deleted: rows.length > 0 }
                    })
                )
            })
        }
    }
}
