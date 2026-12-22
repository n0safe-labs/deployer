import { and, asc, desc, eq, gt, gte, lt, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { AuthAuditAction } from '@deployer/auth/audit'
import { authAuditEvents } from '@deployer/schema/global/identity/audit'
import { organizationMember } from '@deployer/schema/global/identity/organization'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import type { PlatformAuditAction } from './platform-audit-events/platform-audit-events'

/** The closed vocabulary a row's action comes from: the auth catalog, plus the platform actions the consumer maps. */
export type AuditAction = AuthAuditAction | PlatformAuditAction

/** Did the action succeed, or was it refused? Stored in `detail` so the trail stays one append-only table. */
export type AuditResult = 'success' | 'refused'

const resultOf = (detail: Record<string, unknown>): AuditResult =>
    detail.result === 'refused' ? 'refused' : 'success'

// ── Action classification ────────────────────────────────────────────────────
//
// The auth-audit screen groups actions into a verb family and a resource noun with
// heuristics on the action name. Those heuristics live here as pure functions and as
// SQL predicates built from the same patterns, so the server-side filters agree with
// the old client-side ones for every action.

export const AUDIT_ACTION_PATTERNS = {
    signIn: '(login|log-in|sign-?in|sign-?out|logout|passkey|auth)',
    removed: '(delete|remove|revoke|disable)',
    created: '(create|issue|invite|mint|add|accept)',
    changed: '(change|update|set|suspen|reinstate|rotate|edit|reset)',
} as const

export const AUDIT_RESOURCE_PATTERNS = {
    keys: '(api-?key|apikey|key)',
    people: '(user|account|person|password|suspen|login|sign)',
} as const

export type AuditGroup = 'sign-in' | 'created' | 'changed' | 'removed' | 'other'
export type AuditResource =
    'people' | 'roles' | 'invitations' | 'keys' | 'sessions' | 'other'

const signInPattern = new RegExp(AUDIT_ACTION_PATTERNS.signIn)
const removedPattern = new RegExp(AUDIT_ACTION_PATTERNS.removed)
const createdPattern = new RegExp(AUDIT_ACTION_PATTERNS.created)
const changedPattern = new RegExp(AUDIT_ACTION_PATTERNS.changed)
const keysPattern = new RegExp(AUDIT_RESOURCE_PATTERNS.keys)
const peoplePattern = new RegExp(AUDIT_RESOURCE_PATTERNS.people)

/** The verb family of an action name ("role-change" is `changed`). Heuristic on the name. */
export function actionGroupOf(action: string): AuditGroup {
    const name = action.toLowerCase()
    if (signInPattern.test(name)) return 'sign-in'
    if (removedPattern.test(name)) return 'removed'
    if (createdPattern.test(name)) return 'created'
    if (changedPattern.test(name)) return 'changed'
    return 'other'
}

/** The noun family of an action name ("invitation-create" is `invitations`). */
export function resourceOf(action: string): AuditResource {
    const name = action.toLowerCase()
    if (name.includes('invit')) return 'invitations'
    if (name.includes('role')) return 'roles'
    if (keysPattern.test(name)) return 'keys'
    if (name.includes('session')) return 'sessions'
    if (peoplePattern.test(name)) return 'people'
    return 'other'
}

const lowerAction = sql`lower(${authAuditEvents.action})`

function matchesActionPattern(pattern: string) {
    return sql`${lowerAction} ~ ${pattern}`
}

function actionContains(fragment: string) {
    return sql`strpos(${lowerAction}, ${fragment}) > 0`
}

function actionGroupCondition(group: AuditGroup) {
    const signIn = matchesActionPattern(AUDIT_ACTION_PATTERNS.signIn)
    const removed = matchesActionPattern(AUDIT_ACTION_PATTERNS.removed)
    const created = matchesActionPattern(AUDIT_ACTION_PATTERNS.created)
    const changed = matchesActionPattern(AUDIT_ACTION_PATTERNS.changed)
    switch (group) {
        case 'sign-in':
            return signIn
        case 'removed':
            return sql`NOT (${signIn}) AND ${removed}`
        case 'created':
            return sql`NOT (${signIn}) AND NOT (${removed}) AND ${created}`
        case 'changed':
            return sql`NOT (${signIn}) AND NOT (${removed}) AND NOT (${created}) AND ${changed}`
        case 'other':
            return sql`NOT (${signIn}) AND NOT (${removed}) AND NOT (${created}) AND NOT (${changed})`
    }
}

function resourceCondition(resource: AuditResource) {
    const invitations = actionContains('invit')
    const roles = actionContains('role')
    const keys = matchesActionPattern(AUDIT_RESOURCE_PATTERNS.keys)
    const sessions = actionContains('session')
    const people = matchesActionPattern(AUDIT_RESOURCE_PATTERNS.people)
    switch (resource) {
        case 'invitations':
            return invitations
        case 'roles':
            return sql`NOT (${invitations}) AND ${roles}`
        case 'keys':
            return sql`NOT (${invitations}) AND NOT (${roles}) AND ${keys}`
        case 'sessions':
            return sql`NOT (${invitations}) AND NOT (${roles}) AND NOT (${keys}) AND ${sessions}`
        case 'people':
            return sql`NOT (${invitations}) AND NOT (${roles}) AND NOT (${keys}) AND NOT (${sessions}) AND ${people}`
        case 'other':
            return sql`NOT (${invitations}) AND NOT (${roles}) AND NOT (${keys}) AND NOT (${sessions}) AND NOT (${people})`
    }
}

const dateOf = (value: string | Date): Date =>
    value instanceof Date ? value : new Date(value)

function actionPrefixCondition(prefix: string) {
    const normalized = prefix.trim().toLowerCase()
    if (normalized === '') return sql`true`
    // Exact prefix match via left(): no LIKE wildcard escaping to get wrong.
    return sql`left(lower(${authAuditEvents.action}), ${normalized.length}) = ${normalized}`
}

const rowOf = (row: typeof authAuditEvents.$inferSelect): AuditRow => ({
    id: row.id,
    action: row.action,
    organizationId: row.organizationId,
    actorId: row.actorId,
    targetId: row.targetId,
    result: resultOf(row.detail),
    ip: row.ip,
    userAgent: row.userAgent,
    detail: row.detail,
    correlationId: row.correlationId,
    requestId: row.requestId,
    traceparent: row.traceparent,
    createdAt: row.createdAt,
})

/** One audit row, as the viewer reads it. */
export type AuditRow = {
    readonly id: number
    readonly action: string
    /** The tenant the event is attributed to; null for platform-wide or unattributed rows. */
    readonly organizationId: string | null
    readonly actorId: string | null
    readonly targetId: string | null
    /** `success` unless the producer recorded a refusal. */
    readonly result: AuditResult
    readonly ip: string | null
    readonly userAgent: string | null
    readonly detail: Record<string, unknown>
    readonly correlationId: string | null
    readonly requestId: string | null
    readonly traceparent: string | null
    readonly createdAt: Date
}

export type AuditQuery = {
    readonly action?: string
    readonly organizationId?: string
    readonly actorId?: string
    readonly targetId?: string
    readonly group?: AuditGroup
    readonly resource?: AuditResource
    readonly outcome?: AuditResult
    readonly from?: string | Date
    readonly to?: string | Date
    readonly correlationId?: string
    readonly requestId?: string
    readonly traceparent?: string
    readonly limit: number
    readonly beforeId?: number
}

export type AuditPage = {
    readonly data: AuditRow[]
    readonly meta: { readonly limit: number; readonly hasMore: boolean }
}

/** Ascending cursor query for the org-scoped SIEM feed. `organizationId` is always required. */
export type AuditOrgFeedQuery = {
    readonly organizationId: string
    readonly afterId?: number
    readonly limit: number
    readonly actionPrefix?: string
    readonly outcome?: AuditResult
    readonly from?: string | Date
    readonly to?: string | Date
}

/** One event to append. `action` comes from the catalog in `@deployer/auth/audit`. */
export type NewAuditEvent = {
    readonly action: AuditAction
    /** The tenant the event is attributed to; null when platform-wide or unattributed. */
    readonly organizationId?: string | null | undefined
    readonly actorId?: string | undefined
    readonly targetId?: string | undefined
    readonly result?: AuditResult | undefined
    readonly ip?: string | undefined
    readonly userAgent?: string | undefined
    readonly detail?: Record<string, unknown> | undefined
    readonly correlationId?: string | null | undefined
    readonly requestId?: string | null | undefined
    readonly traceparent?: string | null | undefined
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
    /** Read one page of the ascending org-attributed feed (filters `organization_id = org` and `id > afterId`). */
    readonly orgFeed: (
        query: AuditOrgFeedQuery
    ) => Effect.Effect<readonly AuditRow[], never, DatabasePort>
    /** The caller's membership in one organization, or null when they are not a member. */
    readonly membershipOf: (
        organizationId: string,
        userId: string
    ) => Effect.Effect<{ readonly role: string } | null, never, DatabasePort>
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
                        organizationId: event.organizationId ?? null,
                        actorId: event.actorId ?? null,
                        targetId: event.targetId ?? null,
                        ip: event.ip ?? null,
                        userAgent: event.userAgent ?? null,
                        correlationId: event.correlationId ?? null,
                        requestId: event.requestId ?? null,
                        traceparent: event.traceparent ?? null,
                        // The result lives in `detail`: adding a column would need a migration for a
                        // value the reader can already derive, and the table stays append-only.
                        detail: {
                            ...(event.detail ?? {}),
                            result: event.result ?? 'success',
                        },
                    })
                })
            })
        }

        list(query: AuditQuery): ReturnType<AuditRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const conditions = [
                        ...(query.action === undefined
                            ? []
                            : [eq(authAuditEvents.action, query.action)]),
                        ...(query.organizationId === undefined
                            ? []
                            : [
                                  eq(
                                      authAuditEvents.organizationId,
                                      query.organizationId
                                  ),
                              ]),
                        ...(query.actorId === undefined
                            ? []
                            : [eq(authAuditEvents.actorId, query.actorId)]),
                        ...(query.targetId === undefined
                            ? []
                            : [eq(authAuditEvents.targetId, query.targetId)]),
                        ...(query.group === undefined
                            ? []
                            : [actionGroupCondition(query.group)]),
                        ...(query.resource === undefined
                            ? []
                            : [resourceCondition(query.resource)]),
                        ...(query.outcome === undefined
                            ? []
                            : [
                                  sql`COALESCE(${authAuditEvents.detail}->>'result', 'success') = ${query.outcome}`,
                              ]),
                        ...(query.from === undefined
                            ? []
                            : [
                                  gte(
                                      authAuditEvents.createdAt,
                                      dateOf(query.from)
                                  ),
                              ]),
                        ...(query.to === undefined
                            ? []
                            : [
                                  lte(
                                      authAuditEvents.createdAt,
                                      dateOf(query.to)
                                  ),
                              ]),
                        ...(query.correlationId === undefined
                            ? []
                            : [
                                  eq(
                                      authAuditEvents.correlationId,
                                      query.correlationId
                                  ),
                              ]),
                        ...(query.requestId === undefined
                            ? []
                            : [eq(authAuditEvents.requestId, query.requestId)]),
                        ...(query.traceparent === undefined
                            ? []
                            : [
                                  eq(
                                      authAuditEvents.traceparent,
                                      query.traceparent
                                  ),
                              ]),
                        ...(query.beforeId === undefined
                            ? []
                            : [lt(authAuditEvents.id, query.beforeId)]),
                    ]
                    const rows = await database.db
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
                        data: (hasMore ? rows.slice(0, query.limit) : rows).map(
                            rowOf
                        ),
                        meta: { limit: query.limit, hasMore },
                    }
                })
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

        orgFeed(
            query: AuditOrgFeedQuery
        ): ReturnType<AuditRepositoryShape['orgFeed']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const conditions = [
                        // Equality on a non-null column: NULL rows never match a tenant filter.
                        eq(
                            authAuditEvents.organizationId,
                            query.organizationId
                        ),
                        ...(query.afterId === undefined
                            ? []
                            : [gt(authAuditEvents.id, query.afterId)]),
                        ...(query.actionPrefix === undefined
                            ? []
                            : [actionPrefixCondition(query.actionPrefix)]),
                        ...(query.outcome === undefined
                            ? []
                            : [
                                  sql`COALESCE(${authAuditEvents.detail}->>'result', 'success') = ${query.outcome}`,
                              ]),
                        ...(query.from === undefined
                            ? []
                            : [
                                  gte(
                                      authAuditEvents.createdAt,
                                      dateOf(query.from)
                                  ),
                              ]),
                        ...(query.to === undefined
                            ? []
                            : [
                                  lte(
                                      authAuditEvents.createdAt,
                                      dateOf(query.to)
                                  ),
                              ]),
                    ]
                    const rows = await database.db
                        .select()
                        .from(authAuditEvents)
                        .where(and(...conditions))
                        .orderBy(asc(authAuditEvents.id))
                        .limit(query.limit + 1)
                    return rows.map(rowOf)
                })
            })
        }

        membershipOf(
            organizationId: string,
            userId: string
        ): ReturnType<AuditRepositoryShape['membershipOf']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const rows = await database.db
                        .select({ role: organizationMember.role })
                        .from(organizationMember)
                        .where(
                            and(
                                eq(
                                    organizationMember.organizationId,
                                    organizationId
                                ),
                                eq(organizationMember.userId, userId)
                            )
                        )
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : { role: row.role }
                })
            })
        }
    }
}
