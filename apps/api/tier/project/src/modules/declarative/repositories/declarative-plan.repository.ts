import { and, count, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { user } from '@deployer/schema/global/identity/auth'
import { declarativePlans } from '@deployer/schema/global/project/declarative-plan'

import { attempt } from '@/modules/project/project-effects'

import { DatabasePort } from '@project/core/database/database.port'
import { ProjectDb } from '@project/core/database/project-db'

/**
 * `declarative_plans` — the durable plan/apply log.
 *
 * Reads use the shared `DatabasePort` (a screen lists history beside other
 * project reads); writes use `ProjectDb`, whose `use` joins the caller's
 * transaction when there is one. The table carries no `organization_id`: its
 * tenant boundary is the project FK.
 */

export type DeclarativePlanOperation = 'plan' | 'apply'
export type DeclarativePlanStatus =
    'planned' | 'running' | 'applied' | 'refused' | 'failed'

export type DeclarativePlanInsert = {
    projectId: string
    actorId: string | null
    operation: DeclarativePlanOperation
    status: DeclarativePlanStatus
    manifestHash: string
    planHash: string
    expectedPlanHash?: string | null
    summary: Record<string, number>
    changes: Array<Record<string, unknown>>
    diagnostics: Array<Record<string, unknown>>
    secretReferences: Array<Record<string, unknown>>
}

export type DeclarativePlanRecord = {
    id: string
    projectId: string
    operation: DeclarativePlanOperation
    status: DeclarativePlanStatus
    actorId: string | null
    actorName: string | null
    manifestHash: string
    planHash: string
    expectedPlanHash: string | null
    summary: Record<string, number>
    changes: Array<Record<string, unknown>>
    diagnostics: Array<Record<string, unknown>>
    secretReferences: Array<Record<string, unknown>>
    createdAt: string
}

export type DeclarativePlanListQuery = {
    limit: number
    offset: number
    operation?: DeclarativePlanOperation
}

const historyColumns = {
    id: declarativePlans.id,
    projectId: declarativePlans.projectId,
    operation: declarativePlans.operation,
    status: declarativePlans.status,
    actorId: declarativePlans.actorId,
    manifestHash: declarativePlans.manifestHash,
    planHash: declarativePlans.planHash,
    expectedPlanHash: declarativePlans.expectedPlanHash,
    summary: declarativePlans.summary,
    changes: declarativePlans.changes,
    diagnostics: declarativePlans.diagnostics,
    secretReferences: declarativePlans.secretReferences,
    createdAt: declarativePlans.createdAt,
} as const

type HistoryRow = {
    id: string
    projectId: string
    operation: DeclarativePlanOperation
    status: DeclarativePlanStatus
    actorId: string | null
    manifestHash: string
    planHash: string
    expectedPlanHash: string | null
    summary: Record<string, number>
    changes: Array<Record<string, unknown>>
    diagnostics: Array<Record<string, unknown>>
    secretReferences: Array<Record<string, unknown>>
    createdAt: Date
}

function toRecord(
    row: HistoryRow,
    actorName: string | null = null
): DeclarativePlanRecord {
    return {
        id: row.id,
        projectId: row.projectId,
        operation: row.operation,
        status: row.status,
        actorId: row.actorId,
        actorName,
        manifestHash: row.manifestHash,
        planHash: row.planHash,
        expectedPlanHash: row.expectedPlanHash,
        summary: row.summary,
        changes: row.changes,
        diagnostics: row.diagnostics,
        secretReferences: row.secretReferences,
        createdAt: row.createdAt.toISOString(),
    }
}

export class DeclarativePlanRepositoryImpl {
    /** Append one row and return its id. */
    insert(input: DeclarativePlanInsert) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((db) =>
                db
                    .insert(declarativePlans)
                    .values({
                        projectId: input.projectId,
                        actorId: input.actorId,
                        operation: input.operation,
                        status: input.status,
                        manifestHash: input.manifestHash,
                        planHash: input.planHash,
                        expectedPlanHash: input.expectedPlanHash ?? null,
                        summary: input.summary,
                        changes: input.changes,
                        diagnostics: input.diagnostics,
                        secretReferences: input.secretReferences,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .returning({ id: declarativePlans.id })
            )
            return row?.id ?? null
        })
    }

    /** Move a row through its lifecycle; absent fields keep what was stored. */
    updateStatus(
        id: string,
        status: DeclarativePlanStatus,
        patch: {
            changes?: Array<Record<string, unknown>>
            diagnostics?: Array<Record<string, unknown>>
        } = {}
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.use((db) =>
                db
                    .update(declarativePlans)
                    .set({
                        status,
                        ...(patch.changes === undefined
                            ? {}
                            : { changes: patch.changes }),
                        ...(patch.diagnostics === undefined
                            ? {}
                            : { diagnostics: patch.diagnostics }),
                        updatedAt: new Date(),
                    })
                    .where(eq(declarativePlans.id, id))
            )
        })
    }

    /** Newest first; `total` counts the whole filtered set, not the page. */
    list(projectId: string, query: DeclarativePlanListQuery) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const where = and(
                    eq(declarativePlans.projectId, projectId),
                    ...(query.operation === undefined
                        ? []
                        : [eq(declarativePlans.operation, query.operation)])
                )
                const [totalRow] = await db
                    .select({ value: count() })
                    .from(declarativePlans)
                    .where(where)
                const rows = await db
                    .select({ ...historyColumns, actorName: user.name })
                    .from(declarativePlans)
                    .leftJoin(user, eq(user.id, declarativePlans.actorId))
                    .where(where)
                    .orderBy(desc(declarativePlans.createdAt))
                    .limit(query.limit)
                    .offset(query.offset)
                return {
                    items: rows.map((row) => toRecord(row, row.actorName)),
                    total: totalRow?.value ?? 0,
                }
            })
        })
    }

    /** The row whose stored secret hashes drift compares against. */
    latestApplied(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select(historyColumns)
                    .from(declarativePlans)
                    .where(
                        and(
                            eq(declarativePlans.projectId, projectId),
                            eq(declarativePlans.operation, 'apply'),
                            eq(declarativePlans.status, 'applied')
                        )
                    )
                    .orderBy(desc(declarativePlans.createdAt))
                    .limit(1)
                return row === undefined ? null : toRecord(row)
            })
        })
    }
}

/** The repository's public surface is exactly the implementation's methods. */
export type DeclarativePlanRepositoryShape = DeclarativePlanRepositoryImpl

/** Effect key = NestJS token. */
export class DeclarativePlanRepository extends Context.Service<
    DeclarativePlanRepository,
    DeclarativePlanRepositoryShape
>()('project/DeclarativePlanRepository') {
    static readonly live: DeclarativePlanRepositoryShape =
        new DeclarativePlanRepositoryImpl()
}
