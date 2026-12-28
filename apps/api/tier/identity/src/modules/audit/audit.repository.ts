import { and, desc, eq, lt } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { AuthAuditAction } from '@deployer/auth/audit'
import { authAuditEvents } from '@deployer/schema/global/identity/audit'

import {
    DatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { PlatformAuditAction } from './platform-audit-events/platform-audit-events'

/** The closed vocabulary a row's action comes from: the auth catalog, plus the platform actions the consumer maps. */
export type AuditAction = AuthAuditAction | PlatformAuditAction

/** Did the action succeed, or was it refused? Stored in `detail` so the trail stays one append-only table. */
export type AuditResult = 'success' | 'refused'

const resultOf = (detail: Record<string, unknown>): AuditResult =>
    detail.result === 'refused' ? 'refused' : 'success'

/** One audit row, as the viewer reads it. */
export type AuditRow = {
    readonly id: number
    readonly action: string
    readonly actorId: string | null
    readonly targetId: string | null
    /** `success` unless the producer recorded a refusal. */
    readonly result: AuditResult
    readonly ip: string | null
    readonly userAgent: string | null
    readonly detail: Record<string, unknown>
    readonly createdAt: Date
}

export type AuditQuery = {
    readonly action?: string
    readonly actorId?: string
    readonly targetId?: string
    readonly limit: number
    readonly beforeId?: number
}

export type AuditPage = {
    readonly data: AuditRow[]
    readonly meta: { readonly limit: number; readonly hasMore: boolean }
}

/** One event to append. `action` comes from the catalog in `@deployer/auth/audit`. */
export type NewAuditEvent = {
    readonly action: AuditAction
    readonly actorId?: string | undefined
    readonly targetId?: string | undefined
    readonly result?: AuditResult | undefined
    readonly ip?: string | undefined
    readonly userAgent?: string | undefined
    readonly detail?: Record<string, unknown> | undefined
}

/** One peer-supplied audit row: identity stores exactly these fields and adds nothing. */
export type NewExactAuditEvent = {
    readonly action: string
    readonly actorId: string
    readonly targetId: string
    readonly detail: Record<string, unknown>
}

export type AuditRepositoryShape = {
    readonly list: (
        query: AuditQuery
    ) => Effect.Effect<AuditPage, never, DatabasePort>
    /**
     * Rows the filters match, drained page by page up to `maxRows` when given. Export uses
     * this so a cap on the request's `limit` bounds one page, not the whole trail.
     */
    readonly listAll: (
        query: AuditQuery,
        maxRows?: number
    ) => Effect.Effect<readonly AuditRow[], never, DatabasePort>
    /** Append one event. Writes never read back; the trail is append-only by construction. */
    readonly append: (
        event: NewAuditEvent
    ) => Effect.Effect<void, never, DatabasePort>
    /**
     * Append one exact peer event and return its id.
     *
     * Unlike `append`, this adds no request IP/user-agent and no `detail.result`;
     * a failure is a typed `StorageFailure` that reaches the caller.
     */
    readonly appendExact: (
        event: NewExactAuditEvent
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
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
                return yield* storage(database, (db) =>
                    db.insert(authAuditEvents).values({
                        action: event.action,
                        actorId: event.actorId ?? null,
                        targetId: event.targetId ?? null,
                        ip: event.ip ?? null,
                        userAgent: event.userAgent ?? null,
                        // The result lives in `detail`: adding a column would need a migration for a
                        // value the reader can already derive, and the table stays append-only.
                        detail: {
                            ...(event.detail ?? {}),
                            result: event.result ?? 'success',
                        },
                    })
                ).pipe(Effect.asVoid, Effect.orDie)
            })
        }

        appendExact(
            event: NewExactAuditEvent
        ): ReturnType<AuditRepositoryShape['appendExact']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(authAuditEvents)
                            .values({
                                action: event.action,
                                actorId: event.actorId,
                                targetId: event.targetId,
                                detail: event.detail,
                            })
                            .returning({ id: authAuditEvents.id })
                        if (row === undefined) {
                            return yield* new StorageFailure({
                                cause: new Error(
                                    'audit row insert returned no row'
                                ),
                            })
                        }
                        return row.id
                    })
                )
            })
        }

        list(query: AuditQuery): ReturnType<AuditRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const conditions = [
                            ...(query.action === undefined
                                ? []
                                : [eq(authAuditEvents.action, query.action)]),
                            ...(query.actorId === undefined
                                ? []
                                : [eq(authAuditEvents.actorId, query.actorId)]),
                            ...(query.targetId === undefined
                                ? []
                                : [
                                      eq(
                                          authAuditEvents.targetId,
                                          query.targetId
                                      ),
                                  ]),
                            ...(query.beforeId === undefined
                                ? []
                                : [lt(authAuditEvents.id, query.beforeId)]),
                        ]
                        const rows = yield* db
                            .select()
                            .from(authAuditEvents)
                            .where(
                                conditions.length === 0
                                    ? undefined
                                    : and(...conditions)
                            )
                            .orderBy(desc(authAuditEvents.id))
                            .limit(query.limit + 1)

                        const hasMore = rows.length > query.limit
                        return {
                            data: (
                                hasMore ? rows.slice(0, query.limit) : rows
                            ).map((row) => ({
                                id: row.id,
                                action: row.action,
                                actorId: row.actorId,
                                targetId: row.targetId,
                                result: resultOf(row.detail),
                                ip: row.ip,
                                userAgent: row.userAgent,
                                detail: row.detail,
                                createdAt: row.createdAt,
                            })),
                            meta: { limit: query.limit, hasMore },
                        }
                    })
                ).pipe(Effect.orDie)
            })
        }

        listAll(
            query: AuditQuery,
            maxRows?: number
        ): ReturnType<AuditRepositoryShape['listAll']> {
            return Effect.gen({ self: this }, function* () {
                const data: AuditRow[] = []
                const ceiling =
                    maxRows === undefined
                        ? Number.POSITIVE_INFINITY
                        : Math.max(0, maxRows)
                let beforeId = query.beforeId
                // Cursor on the id, not an offset: rows are append-only, so an export that runs for a
                // while never skips or repeats one.
                while (data.length < ceiling) {
                    const remaining = ceiling - data.length
                    const page = yield* this.list({
                        ...query,
                        limit: Math.min(query.limit, remaining),
                        ...(beforeId === undefined ? {} : { beforeId }),
                    })
                    data.push(...page.data)
                    if (!page.meta.hasMore) return data
                    const last = page.data[page.data.length - 1]
                    if (last === undefined) return data
                    beforeId = last.id
                }
                return data
            })
        }
    }
}
