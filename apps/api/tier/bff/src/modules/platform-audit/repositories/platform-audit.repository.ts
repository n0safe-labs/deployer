import { and, asc, desc, eq, gte, ilike, lt, lte, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { PlatformAuditListQuery } from '@deployer/bff-contracts'
import { platformAuditEvents } from '@deployer/nest-schema/global/platform/platform-audit'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

/** One stored event, exactly as the table returns it. */
export type PlatformAuditRow = typeof platformAuditEvents.$inferSelect

/** The row the hash chain appends. `prevHash` and `hash` are decided by the caller's builder. */
export type NewPlatformAuditRow = typeof platformAuditEvents.$inferInsert

type ListResult = {
    readonly rows: readonly PlatformAuditRow[]
    readonly hasMore: boolean
}

type WindowInput = {
    readonly fromId?: number | undefined
    readonly toId?: number | undefined
    readonly limit: number
}

type WindowResult = {
    readonly rows: readonly PlatformAuditRow[]
    /** The hash of the row immediately before the window, when one exists. */
    readonly predecessorHash: string | null
}

type ExportInput = {
    readonly query: Omit<PlatformAuditListQuery, 'beforeId' | 'limit'>
    readonly limit: number
}

type ExportResult = {
    /** Oldest first, so the file can be read as a history. */
    readonly rows: readonly PlatformAuditRow[]
    /** True when the cap stopped the walk. */
    readonly truncated: boolean
}

export type PlatformAuditRepositoryShape = {
    /**
     * Append exactly one row, serialized against every other append.
     *
     * The `build` callback runs INSIDE the transaction and after the advisory lock, so the
     * `prevHash` it receives cannot be the head another replica is about to replace. A single
     * chain with two concurrent appends would fork; the lock is what makes "the previous hash"
     * have one answer.
     */
    readonly append: (
        build: (prevHash: string | null) => NewPlatformAuditRow
    ) => Effect.Effect<PlatformAuditRow, unknown, DatabasePort>

    /** One newest-first page, filterable by every column the screen exposes. */
    readonly list: (
        query: PlatformAuditListQuery
    ) => Effect.Effect<ListResult, unknown, DatabasePort>

    /** A chronological window plus the hash just before it, for the verifier. */
    readonly window: (
        input: WindowInput
    ) => Effect.Effect<WindowResult, unknown, DatabasePort>

    /** The oldest rows matching the filters, capped and flagged when the cap stops the walk. */
    readonly exportRows: (
        input: ExportInput
    ) => Effect.Effect<ExportResult, unknown, DatabasePort>
}

/** Postgres `hashtext` gives the advisory lock a stable int key without a magic number in code. */
const AUDIT_CHAIN_LOCK = sql`SELECT pg_advisory_xact_lock(hashtext('platform_audit_events'))`

/** `%` and `_` are ILIKE wildcards; a search term containing one should match it literally. */
function likePattern(text: string): string {
    return `%${text.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
}

function listWhere(query: PlatformAuditListQuery) {
    const text =
        query.text === undefined || query.text.trim() === ''
            ? null
            : likePattern(query.text.trim())
    return and(
        query.from === undefined
            ? undefined
            : gte(platformAuditEvents.occurredAt, new Date(query.from)),
        query.to === undefined
            ? undefined
            : lte(platformAuditEvents.occurredAt, new Date(query.to)),
        query.actorUserId === undefined || query.actorUserId === ''
            ? undefined
            : eq(platformAuditEvents.actorUserId, query.actorUserId),
        query.action === undefined || query.action === ''
            ? undefined
            : eq(platformAuditEvents.action, query.action),
        query.resourceType === undefined || query.resourceType === ''
            ? undefined
            : eq(platformAuditEvents.resourceType, query.resourceType),
        query.resourceId === undefined || query.resourceId === ''
            ? undefined
            : eq(platformAuditEvents.resourceId, query.resourceId),
        query.projectId === undefined || query.projectId === ''
            ? undefined
            : eq(platformAuditEvents.projectId, query.projectId),
        query.serviceId === undefined || query.serviceId === ''
            ? undefined
            : eq(platformAuditEvents.serviceId, query.serviceId),
        query.beforeId === undefined
            ? undefined
            : lt(platformAuditEvents.id, query.beforeId),
        text === null
            ? undefined
            : or(
                  ilike(platformAuditEvents.action, text),
                  ilike(platformAuditEvents.actorLabel, text),
                  ilike(platformAuditEvents.summary, text),
                  ilike(platformAuditEvents.resourceId, text)
              )
    )
}

class PlatformAuditRepositoryImpl implements PlatformAuditRepositoryShape {
    append(
        build: (prevHash: string | null) => NewPlatformAuditRow
    ): ReturnType<PlatformAuditRepositoryShape['append']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, () =>
                database.db.transaction(async (tx) => {
                    await tx.execute(AUDIT_CHAIN_LOCK)
                    const head = await tx
                        .select({ hash: platformAuditEvents.hash })
                        .from(platformAuditEvents)
                        .orderBy(desc(platformAuditEvents.id))
                        .limit(1)
                    const row = build(head[0]?.hash ?? null)
                    const inserted = await tx
                        .insert(platformAuditEvents)
                        .values(row)
                        .returning()
                    const written = inserted[0]
                    if (written === undefined) {
                        throw new Error(
                            'The platform audit insert returned no row'
                        )
                    }
                    return written
                })
            )
        })
    }

    list(
        query: PlatformAuditListQuery
    ): ReturnType<PlatformAuditRepositoryShape['list']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const rows = await database.db
                    .select()
                    .from(platformAuditEvents)
                    .where(listWhere(query))
                    .orderBy(desc(platformAuditEvents.id))
                    .limit(query.limit + 1)
                const hasMore = rows.length > query.limit
                return {
                    rows: hasMore ? rows.slice(0, query.limit) : rows,
                    hasMore,
                }
            })
        })
    }

    window(
        input: WindowInput
    ): ReturnType<PlatformAuditRepositoryShape['window']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const bounds = and(
                    input.fromId === undefined
                        ? undefined
                        : gte(platformAuditEvents.id, input.fromId),
                    input.toId === undefined
                        ? undefined
                        : lte(platformAuditEvents.id, input.toId)
                )
                const rows =
                    input.fromId === undefined
                        ? (
                              await database.db
                                  .select()
                                  .from(platformAuditEvents)
                                  .where(bounds)
                                  .orderBy(desc(platformAuditEvents.id))
                                  .limit(input.limit)
                          ).reverse()
                        : await database.db
                              .select()
                              .from(platformAuditEvents)
                              .where(bounds)
                              .orderBy(asc(platformAuditEvents.id))
                              .limit(input.limit)

                const first = rows[0]
                if (first === undefined) {
                    return { rows: [], predecessorHash: null }
                }
                const predecessor = await database.db
                    .select({ hash: platformAuditEvents.hash })
                    .from(platformAuditEvents)
                    .where(lt(platformAuditEvents.id, first.id))
                    .orderBy(desc(platformAuditEvents.id))
                    .limit(1)
                return {
                    rows,
                    predecessorHash: predecessor[0]?.hash ?? null,
                }
            })
        })
    }

    exportRows(
        input: ExportInput
    ): ReturnType<PlatformAuditRepositoryShape['exportRows']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, async () => {
                const rows = await database.db
                    .select()
                    .from(platformAuditEvents)
                    .where(listWhere({ ...input.query, limit: input.limit }))
                    .orderBy(asc(platformAuditEvents.id))
                    .limit(input.limit + 1)
                return {
                    rows:
                        rows.length > input.limit
                            ? rows.slice(0, input.limit)
                            : rows,
                    truncated: rows.length > input.limit,
                }
            })
        })
    }
}

/**
 * PostgreSQL access for the platform audit trail. The service owns the hashing; this owns the
 * queries, the advisory lock and the row shape so the two concerns can be tested apart.
 */
export class PlatformAuditRepository extends Context.Service<
    PlatformAuditRepository,
    PlatformAuditRepositoryShape
>()('bff/PlatformAuditRepository') {
    static readonly live = PlatformAuditRepositoryImpl
}
