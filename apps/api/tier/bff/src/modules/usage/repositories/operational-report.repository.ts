import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { operationalReports } from '@deployer/nest-schema/global/platform/incident-postmortem'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

/**
 * The generated SLO/incident reports.
 *
 * This table is separate from identity's report ledger on purpose: identity stores
 * what IT measured, while these rows are the BFF's render of evidence it composes
 * (the SLO summary and the incident ledger). The screen merges the two lists, but a
 * report id only resolves in the store that wrote it, which is what keeps `delete` and
 * `file` from answering another producer's id.
 */

export type OperationalReportView = {
    readonly id: string
    readonly kind: 'slo' | 'incident'
    readonly format: 'json' | 'csv'
    readonly status: 'completed' | 'failed'
    readonly title: string
    readonly periodStart: string
    readonly periodEnd: string
    readonly content: string | null
    readonly sizeBytes: number | null
    readonly generatedBy: string | null
    readonly error: string | null
    readonly createdAt: string
}

export type NewOperationalReport = {
    readonly kind: 'slo' | 'incident'
    readonly format: 'json' | 'csv'
    readonly status: 'completed' | 'failed'
    readonly title: string
    readonly periodStart: Date
    readonly periodEnd: Date
    readonly content: string | null
    readonly sizeBytes: number | null
    readonly generatedBy: string | null
    readonly error: string | null
}

/** A PostgreSQL uuid: identity ids are text, so a non-uuid can never be a local row. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const toView = (
    row: typeof operationalReports.$inferSelect
): OperationalReportView => ({
    id: row.id,
    kind: row.kind,
    format: row.format,
    status: row.status,
    title: row.title,
    periodStart: row.periodStart.toISOString(),
    periodEnd: row.periodEnd.toISOString(),
    content: row.content,
    sizeBytes: row.sizeBytes,
    generatedBy: row.generatedBy,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
})

export type OperationalReportRepositoryShape = {
    readonly list: (
        limit: number
    ) => Effect.Effect<OperationalReportView[], unknown, DatabasePort>
    readonly find: (
        id: string
    ) => Effect.Effect<OperationalReportView | null, unknown, DatabasePort>
    readonly insert: (
        input: NewOperationalReport
    ) => Effect.Effect<OperationalReportView, unknown, DatabasePort>
    readonly delete: (
        id: string
    ) => Effect.Effect<boolean, unknown, DatabasePort>
}

export class OperationalReportRepository extends Context.Service<
    OperationalReportRepository,
    OperationalReportRepositoryShape
>()('bff/OperationalReportRepository') {
    static readonly live = class OperationalReportRepositoryImpl implements OperationalReportRepositoryShape {
        list(
            limit: number
        ): ReturnType<OperationalReportRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .select()
                        .from(operationalReports)
                        .orderBy(desc(operationalReports.createdAt))
                        .limit(Math.max(1, Math.trunc(limit)))
                    return rows.map(toView)
                })
            })
        }

        find(id: string): ReturnType<OperationalReportRepositoryShape['find']> {
            if (!UUID.test(id)) return Effect.succeed(null)
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select()
                        .from(operationalReports)
                        .where(eq(operationalReports.id, id))
                        .limit(1)
                    return row === undefined ? null : toView(row)
                })
            })
        }

        insert(
            input: NewOperationalReport
        ): ReturnType<OperationalReportRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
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
                        throw new Error(
                            'operational report insert returned no row'
                        )
                    }
                    return toView(row)
                })
            })
        }

        delete(
            id: string
        ): ReturnType<OperationalReportRepositoryShape['delete']> {
            if (!UUID.test(id)) return Effect.succeed(false)
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .delete(operationalReports)
                        .where(eq(operationalReports.id, id))
                        .returning({ id: operationalReports.id })
                    return rows.length > 0
                })
            })
        }
    }
}
