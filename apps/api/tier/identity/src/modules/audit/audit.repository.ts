import {
    and,
    asc,
    count,
    desc,
    eq,
    gte,
    ilike,
    lt,
    lte,
    or,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { authAuditEvents } from '@deployer/nest-schema/global/identity/audit'

import {
    DatabasePort,
    type DatabaseShape,
} from '@identity/core/database/database.port'

/** One audit row, as the viewer reads it. */
export type AuditRow = {
    readonly id: number
    readonly action: string
    readonly actorId: string | null
    readonly targetId: string | null
    readonly ip: string | null
    readonly userAgent: string | null
    readonly detail: Record<string, unknown>
    readonly createdAt: Date
}

export type AuditQuery = {
    readonly q?: string
    readonly action?: string
    readonly actorId?: string
    readonly targetId?: string
    readonly from?: Date
    readonly to?: Date
    readonly sortBy?: 'createdAt' | 'action'
    readonly sortDirection?: 'asc' | 'desc'
    readonly limit: number
    readonly offset?: number
}

export type AuditPage = {
    readonly data: AuditRow[]
    readonly meta: {
        readonly total: number
        readonly page: number
        readonly pageSize: number
        readonly hasMore: boolean
    }
}

/** One event to append. `action` comes from the catalog in `@deployer/auth/audit`. */
export type NewAuditEvent = {
    readonly action: string
    readonly actorId?: string | undefined
    readonly targetId?: string | undefined
    readonly ip?: string | undefined
    readonly userAgent?: string | undefined
    readonly detail?: Record<string, unknown> | undefined
}

export type AuditRepositoryShape = {
    readonly list: (
        query: AuditQuery
    ) => Effect.Effect<AuditPage, never, DatabasePort>
    /** Append one event. Writes never read back; the trail is append-only by construction. */
    readonly append: (
        event: NewAuditEvent
    ) => Effect.Effect<void, never, DatabasePort>
}

/**
 * Append-only auth audit reads.
 *
 * The database is yielded inside the method that queries with it, so this is a class the module provides
 * with `useClass` — no `serviceOver` closure and no factory holding the queries.
 */
export class AuditRepository extends Context.Service<
    AuditRepository,
    AuditRepositoryShape
>()('identity/AuditRepository') {
    static readonly live = class AuditRepositoryImpl implements AuditRepositoryShape {
        append(
            event: NewAuditEvent
        ): ReturnType<AuditRepositoryShape['append']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    await database.db.insert(authAuditEvents).values({
                        action: event.action,
                        actorId: event.actorId ?? null,
                        targetId: event.targetId ?? null,
                        ip: event.ip ?? null,
                        userAgent: event.userAgent ?? null,
                        detail: event.detail ?? {},
                    })
                })
            })
        }

        list(query: AuditQuery): ReturnType<AuditRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const offset = query.offset ?? 0
                    const direction =
                        query.sortDirection === 'asc' ? asc : desc
                    const sortColumn =
                        query.sortBy === 'action'
                            ? authAuditEvents.action
                            : authAuditEvents.createdAt
                    const conditions = [
                        ...(query.action === undefined
                            ? []
                            : [eq(authAuditEvents.action, query.action)]),
                        ...(query.actorId === undefined
                            ? []
                            : [eq(authAuditEvents.actorId, query.actorId)]),
                        ...(query.targetId === undefined
                            ? []
                            : [eq(authAuditEvents.targetId, query.targetId)]),
                        ...(query.from === undefined
                            ? []
                            : [gte(authAuditEvents.createdAt, query.from)]),
                        ...(query.to === undefined
                            ? []
                            : [lte(authAuditEvents.createdAt, query.to)]),
                        ...(query.q === undefined || query.q.trim() === ''
                            ? []
                            : [
                                  or(
                                      ilike(
                                          authAuditEvents.action,
                                          `%${query.q.trim()}%`
                                      ),
                                      ilike(
                                          authAuditEvents.actorId,
                                          `%${query.q.trim()}%`
                                      ),
                                      ilike(
                                          authAuditEvents.targetId,
                                          `%${query.q.trim()}%`
                                      )
                                  ),
                              ]),
                    ]
                    const where =
                        conditions.length === 0 ? undefined : and(...conditions)
                    const [rows, counted] = await Promise.all([
                        database.db
                            .select()
                            .from(authAuditEvents)
                            .where(where)
                            .orderBy(direction(sortColumn))
                            .limit(query.limit + 1)
                            .offset(offset),
                        database.db
                            .select({ value: count() })
                            .from(authAuditEvents)
                            .where(where),
                    ])

                    const hasMore = rows.length > query.limit
                    const total = counted[0]?.value ?? 0
                    return {
                        data: (hasMore ? rows.slice(0, query.limit) : rows).map(
                            (row) => ({
                                id: row.id,
                                action: row.action,
                                actorId: row.actorId,
                                targetId: row.targetId,
                                ip: row.ip,
                                userAgent: row.userAgent,
                                detail: row.detail,
                                createdAt: row.createdAt,
                            })
                        ),
                        meta: {
                            total,
                            page: Math.floor(offset / query.limit) + 1,
                            pageSize: query.limit,
                            hasMore,
                        },
                    }
                })
            })
        }
    }
}
