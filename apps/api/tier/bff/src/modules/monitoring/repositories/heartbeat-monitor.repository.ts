import {
    and,
    asc,
    desc,
    eq,
    gt,
    isNull,
    lte,
    or,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    heartbeatEvaluatorState,
    heartbeatMonitorEvents,
    heartbeatMonitors,
    heartbeatPings,
} from '@deployer/schema/global/platform/heartbeat-monitor'
import type {
    HeartbeatEvaluatorStateRow,
    HeartbeatMonitorEventKind,
    HeartbeatMonitorEventRow,
    HeartbeatMonitorRow,
    HeartbeatMonitorState,
    HeartbeatMonitorStatus,
    HeartbeatPingRow,
} from '@deployer/schema/global/platform/heartbeat-monitor'
import { projects, services } from '@deployer/schema/global/project/deployment'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    HEARTBEAT_EVENT_DETAIL_MAX_BYTES,
    HEARTBEAT_PING_HISTORY_CAP,
    HEARTBEAT_PING_RATE_WINDOW_MS,
    isHeartbeatPingRateLimited,
    recoveryAfterPing,
    type HeartbeatEvaluatorTransitionKind,
} from '../rules/heartbeat.rules'

export type HeartbeatMonitorRecord = HeartbeatMonitorRow
export type HeartbeatPingRecord = HeartbeatPingRow
export type HeartbeatMonitorEventRecord = HeartbeatMonitorEventRow
export type HeartbeatEvaluatorStateRecord = HeartbeatEvaluatorStateRow

export type NewHeartbeatMonitorRecord = {
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly name: string
    readonly description: string | null
    readonly expectedIntervalSeconds: number
    readonly graceSeconds: number
    readonly tokenHash: string
    readonly createdBy: string | null
}

export type HeartbeatMonitorPatch = {
    readonly name?: string
    readonly description?: string | null
    readonly projectId?: string | null
    readonly serviceId?: string | null
    readonly expectedIntervalSeconds?: number
    readonly graceSeconds?: number
    readonly updatedBy: string | null
}

export type HeartbeatEventWrite = {
    readonly kind: HeartbeatMonitorEventKind
    readonly previousState: HeartbeatMonitorState | null
    readonly nextState: HeartbeatMonitorState | null
    readonly occurredAt: Date
    readonly detail?: Record<string, unknown>
    readonly dedupeKey?: string | null
}

export type HeartbeatStatusWrite = {
    readonly expectedStatus: HeartbeatMonitorStatus
    readonly nextStatus: HeartbeatMonitorStatus
    readonly at: Date
    readonly pausedAt: Date | null
    readonly revokedAt: Date | null
    readonly actorId: string | null
    readonly event: HeartbeatEventWrite
}

export type HeartbeatPingWriteResult =
    | {
          readonly kind: 'ok'
          readonly monitor: HeartbeatMonitorRecord
          readonly pingId: number
          readonly previousState: HeartbeatMonitorState
          readonly nextState: HeartbeatMonitorState
          readonly eventKind: 'ping' | 'recovered'
          readonly eventId: string | null
          readonly receivedAt: Date
      }
    | { readonly kind: 'rate_limited' }
    | { readonly kind: 'rejected' }

export type HeartbeatScopeOwnership = {
    readonly projectExists: boolean
    readonly serviceExists: boolean
}

export type HeartbeatStateTransitionResult = {
    readonly applied: boolean
    readonly eventId: string | null
}

export type HeartbeatMonitorRepositoryShape = {
    // ── Tenant-scoped management / reads ──────────────────────────────────
    readonly list: () => Effect.Effect<
        HeartbeatMonitorRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly findById: (
        id: string
    ) => Effect.Effect<
        HeartbeatMonitorRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findByName: (
        name: string
    ) => Effect.Effect<
        HeartbeatMonitorRecord | null,
        StorageFailure,
        DatabasePort
    >
    /**
     * Verify caller-supplied scope ids belong to `currentOrganizationId()`.
     * Missing/other-tenant ids are reported false and refused by the service.
     */
    readonly checkScopeOwnership: (input: {
        readonly projectId: string | null
        readonly serviceId: string | null
    }) => Effect.Effect<HeartbeatScopeOwnership, StorageFailure, DatabasePort>
    /** Returns `null` when the unique org+name or token hash conflicts. */
    readonly insert: (
        input: NewHeartbeatMonitorRecord,
        event: HeartbeatEventWrite
    ) => Effect.Effect<
        HeartbeatMonitorRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly update: (
        id: string,
        patch: HeartbeatMonitorPatch,
        event: HeartbeatEventWrite
    ) => Effect.Effect<
        HeartbeatMonitorRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly remove: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly setStatus: (
        id: string,
        input: HeartbeatStatusWrite
    ) => Effect.Effect<
        HeartbeatMonitorRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly rotateToken: (
        id: string,
        tokenHash: string,
        event: HeartbeatEventWrite,
        actorId: string | null
    ) => Effect.Effect<
        HeartbeatMonitorRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly listPings: (
        monitorId: string,
        limit: number
    ) => Effect.Effect<HeartbeatPingRecord[], StorageFailure, DatabasePort>
    readonly listEvents: (
        monitorId: string,
        limit: number
    ) => Effect.Effect<
        HeartbeatMonitorEventRecord[],
        StorageFailure,
        DatabasePort
    >

    // ── Public ping (token credential, cross-tenant by hash) ──────────────
    readonly findByTokenHash: (
        tokenHash: string
    ) => Effect.Effect<
        HeartbeatMonitorRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly recordPing: (input: {
        readonly tokenHash: string
        readonly receivedAt: Date
        readonly source: string | null
        readonly userAgent: string | null
    }) => Effect.Effect<HeartbeatPingWriteResult, StorageFailure, DatabasePort>

    // ── Background evaluator (singleton lease, cross-tenant active scan) ──
    readonly listActiveMonitors: (input: {
        readonly limit: number
        readonly afterId?: string | null
    }) => Effect.Effect<HeartbeatMonitorRecord[], StorageFailure, DatabasePort>
    readonly applyStateTransition: (input: {
        readonly monitorId: string
        readonly expectedState: HeartbeatMonitorState
        readonly expectedLastPingAt: Date | null
        readonly nextState: HeartbeatMonitorState
        readonly occurredAt: Date
        readonly kind: HeartbeatEvaluatorTransitionKind
        readonly dedupeKey: string
        readonly detail: Record<string, unknown>
    }) => Effect.Effect<
        HeartbeatStateTransitionResult,
        StorageFailure,
        DatabasePort
    >
    readonly attachNotificationOutcome: (
        eventId: string,
        outcome: Readonly<Record<string, unknown>>
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly claimEvaluatorLease: (input: {
        readonly owner: string
        readonly ttlMs: number
        readonly now: Date
    }) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly finishEvaluatorRun: (input: {
        readonly owner: string
        readonly startedAt: Date
        readonly finishedAt: Date
        readonly error: string | null
        readonly evaluatedMonitors: number
        readonly transitions: number
    }) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly readEvaluatorState: () => Effect.Effect<
        HeartbeatEvaluatorStateRecord | null,
        StorageFailure,
        DatabasePort
    >
}

/**
 * Bound event detail to the migration's 4096-byte CHECK using real UTF-8 byte
 * length, never UTF-16 string length. When the detail does not fit, keep a
 * bounded JSON preview truncated by whole Unicode code points (safe for
 * multibyte/surrogate content) plus `truncated: true`; the result always fits.
 */
export function boundedHeartbeatEventDetail(
    detail: Record<string, unknown> | undefined
): Record<string, unknown> {
    const value = detail ?? {}
    const encoded = JSON.stringify(value)
    if (
        Buffer.byteLength(encoded, 'utf8') <= HEARTBEAT_EVENT_DETAIL_MAX_BYTES
    ) {
        return value
    }
    // Fallback truncation leaves a small headroom for PostgreSQL's jsonb::text
    // spacing so the CHECK on octet_length(detail::text) never trips.
    const fallbackBudget = HEARTBEAT_EVENT_DETAIL_MAX_BYTES - 64
    const marker = { truncated: true as const }
    const chars = Array.from(encoded)
    let low = 0
    let high = chars.length
    let preview = ''
    while (low <= high) {
        const mid = Math.floor((low + high) / 2)
        const candidate = chars.slice(0, mid).join('')
        const bytes = Buffer.byteLength(
            JSON.stringify({ ...marker, preview: candidate }),
            'utf8'
        )
        if (bytes <= fallbackBudget) {
            preview = candidate
            low = mid + 1
        } else {
            high = mid - 1
        }
    }
    return { ...marker, preview }
}

/** Deterministic keep-last-N ping rows for one monitor (keyset order, bounded). */
export function heartbeatPingPruneSql(
    monitorId: string,
    keep: number = HEARTBEAT_PING_HISTORY_CAP
): SQL {
    const limit = Math.max(1, Math.trunc(keep))
    return sql`
        DELETE FROM "heartbeat_pings"
        WHERE "monitor_id" = ${monitorId}
          AND "id" NOT IN (
              SELECT "id" FROM "heartbeat_pings"
              WHERE "monitor_id" = ${monitorId}
              ORDER BY "received_at" DESC, "id" DESC
              LIMIT ${limit}
          )
    `
}

function eventValues(monitorId: string, event: HeartbeatEventWrite) {
    return {
        monitorId,
        kind: event.kind,
        previousState: event.previousState,
        nextState: event.nextState,
        occurredAt: event.occurredAt,
        detail: boundedHeartbeatEventDetail(event.detail),
        dedupeKey: event.dedupeKey ?? null,
    }
}

export class HeartbeatMonitorRepository extends Context.Service<
    HeartbeatMonitorRepository,
    HeartbeatMonitorRepositoryShape
>()('bff/HeartbeatMonitorRepository') {
    static readonly live = class HeartbeatMonitorRepositoryImpl implements HeartbeatMonitorRepositoryShape {
        list(): ReturnType<HeartbeatMonitorRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, () =>
                    database.db
                        .select()
                        .from(heartbeatMonitors)
                        .where(
                            eq(heartbeatMonitors.organizationId, organizationId)
                        )
                        .orderBy(
                            asc(heartbeatMonitors.name),
                            asc(heartbeatMonitors.id)
                        )
                )
            })
        }

        findById(
            id: string
        ): ReturnType<HeartbeatMonitorRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select()
                        .from(heartbeatMonitors)
                        .where(
                            and(
                                eq(heartbeatMonitors.id, id),
                                eq(
                                    heartbeatMonitors.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            })
        }

        findByName(
            name: string
        ): ReturnType<HeartbeatMonitorRepositoryShape['findByName']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select()
                        .from(heartbeatMonitors)
                        .where(
                            and(
                                eq(heartbeatMonitors.name, name),
                                eq(
                                    heartbeatMonitors.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row ?? null
                })
            })
        }

        checkScopeOwnership(
            input: Parameters<
                HeartbeatMonitorRepositoryShape['checkScopeOwnership']
            >[0]
        ): ReturnType<HeartbeatMonitorRepositoryShape['checkScopeOwnership']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async () => {
                    let projectExists = true
                    if (input.projectId !== null) {
                        const [project] = await database.db
                            .select({ id: projects.id })
                            .from(projects)
                            .where(
                                and(
                                    eq(projects.id, input.projectId),
                                    eq(projects.organizationId, organizationId)
                                )
                            )
                            .limit(1)
                        projectExists = project !== undefined
                    }
                    let serviceExists = true
                    if (input.serviceId !== null) {
                        const [service] = await database.db
                            .select({ id: services.id })
                            .from(services)
                            .where(
                                and(
                                    eq(services.id, input.serviceId),
                                    eq(services.organizationId, organizationId)
                                )
                            )
                            .limit(1)
                        serviceExists = service !== undefined
                    }
                    return { projectExists, serviceExists }
                })
            })
        }

        insert(
            input: NewHeartbeatMonitorRecord,
            event: HeartbeatEventWrite
        ): ReturnType<HeartbeatMonitorRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                const now = new Date()
                return yield* storage(database, () =>
                    database.db.transaction(async (tx) => {
                        const [row] = await tx
                            .insert(heartbeatMonitors)
                            .values({
                                organizationId,
                                projectId: input.projectId,
                                serviceId: input.serviceId,
                                name: input.name,
                                description: input.description,
                                expectedIntervalSeconds:
                                    input.expectedIntervalSeconds,
                                graceSeconds: input.graceSeconds,
                                tokenHash: input.tokenHash,
                                state: 'unknown',
                                status: 'active',
                                createdBy: input.createdBy,
                                updatedBy: input.createdBy,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .onConflictDoNothing()
                            .returning()
                        if (row === undefined) return null
                        await tx
                            .insert(heartbeatMonitorEvents)
                            .values(eventValues(row.id, event))
                        return row
                    })
                )
            })
        }

        update(
            id: string,
            patch: HeartbeatMonitorPatch,
            event: HeartbeatEventWrite
        ): ReturnType<HeartbeatMonitorRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, () =>
                    database.db.transaction(async (tx) => {
                        const [current] = await tx
                            .select()
                            .from(heartbeatMonitors)
                            .where(
                                and(
                                    eq(heartbeatMonitors.id, id),
                                    eq(
                                        heartbeatMonitors.organizationId,
                                        organizationId
                                    )
                                )
                            )
                            .limit(1)
                            .for('update')
                        if (current === undefined) return null
                        const [row] = await tx
                            .update(heartbeatMonitors)
                            .set({
                                name: patch.name ?? current.name,
                                description:
                                    patch.description === undefined
                                        ? current.description
                                        : patch.description,
                                projectId:
                                    patch.projectId === undefined
                                        ? current.projectId
                                        : patch.projectId,
                                serviceId:
                                    patch.serviceId === undefined
                                        ? current.serviceId
                                        : patch.serviceId,
                                expectedIntervalSeconds:
                                    patch.expectedIntervalSeconds ??
                                    current.expectedIntervalSeconds,
                                graceSeconds:
                                    patch.graceSeconds ?? current.graceSeconds,
                                updatedBy: patch.updatedBy,
                                updatedAt: event.occurredAt,
                            })
                            .where(
                                and(
                                    eq(heartbeatMonitors.id, id),
                                    eq(
                                        heartbeatMonitors.organizationId,
                                        organizationId
                                    )
                                )
                            )
                            .returning()
                        if (row === undefined) return null
                        await tx
                            .insert(heartbeatMonitorEvents)
                            .values(eventValues(row.id, event))
                        return row
                    })
                )
            })
        }

        remove(
            id: string
        ): ReturnType<HeartbeatMonitorRepositoryShape['remove']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .delete(heartbeatMonitors)
                        .where(
                            and(
                                eq(heartbeatMonitors.id, id),
                                eq(
                                    heartbeatMonitors.organizationId,
                                    organizationId
                                )
                            )
                        )
                        .returning({ id: heartbeatMonitors.id })
                    return rows.length > 0
                })
            })
        }

        setStatus(
            id: string,
            input: HeartbeatStatusWrite
        ): ReturnType<HeartbeatMonitorRepositoryShape['setStatus']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, () =>
                    database.db.transaction(async (tx) => {
                        const [row] = await tx
                            .update(heartbeatMonitors)
                            .set({
                                status: input.nextStatus,
                                pausedAt: input.pausedAt,
                                revokedAt: input.revokedAt,
                                updatedBy: input.actorId,
                                updatedAt: input.at,
                            })
                            .where(
                                and(
                                    eq(heartbeatMonitors.id, id),
                                    eq(
                                        heartbeatMonitors.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        heartbeatMonitors.status,
                                        input.expectedStatus
                                    )
                                )
                            )
                            .returning()
                        if (row === undefined) return null
                        await tx
                            .insert(heartbeatMonitorEvents)
                            .values(eventValues(row.id, input.event))
                        return row
                    })
                )
            })
        }

        rotateToken(
            id: string,
            tokenHash: string,
            event: HeartbeatEventWrite,
            actorId: string | null
        ): ReturnType<HeartbeatMonitorRepositoryShape['rotateToken']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const organizationId = currentOrganizationId()
                return yield* storage(database, () =>
                    database.db.transaction(async (tx) => {
                        const [current] = await tx
                            .select()
                            .from(heartbeatMonitors)
                            .where(
                                and(
                                    eq(heartbeatMonitors.id, id),
                                    eq(
                                        heartbeatMonitors.organizationId,
                                        organizationId
                                    )
                                )
                            )
                            .limit(1)
                            .for('update')
                        if (current === undefined) return null
                        const [row] = await tx
                            .update(heartbeatMonitors)
                            .set({
                                tokenHash,
                                updatedAt: event.occurredAt,
                                updatedBy: actorId ?? current.updatedBy,
                            })
                            .where(
                                and(
                                    eq(heartbeatMonitors.id, id),
                                    eq(
                                        heartbeatMonitors.organizationId,
                                        organizationId
                                    )
                                )
                            )
                            .returning()
                        if (row === undefined) return null
                        await tx
                            .insert(heartbeatMonitorEvents)
                            .values(eventValues(row.id, event))
                        return row
                    })
                )
            })
        }

        listPings(
            monitorId: string,
            limit: number
        ): ReturnType<HeartbeatMonitorRepositoryShape['listPings']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db
                        .select()
                        .from(heartbeatPings)
                        .where(eq(heartbeatPings.monitorId, monitorId))
                        .orderBy(
                            desc(heartbeatPings.receivedAt),
                            desc(heartbeatPings.id)
                        )
                        .limit(limit)
                )
            })
        }

        listEvents(
            monitorId: string,
            limit: number
        ): ReturnType<HeartbeatMonitorRepositoryShape['listEvents']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db
                        .select()
                        .from(heartbeatMonitorEvents)
                        .where(eq(heartbeatMonitorEvents.monitorId, monitorId))
                        .orderBy(
                            desc(heartbeatMonitorEvents.occurredAt),
                            desc(heartbeatMonitorEvents.id)
                        )
                        .limit(limit)
                )
            })
        }

        findByTokenHash(
            tokenHash: string
        ): ReturnType<HeartbeatMonitorRepositoryShape['findByTokenHash']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select()
                        .from(heartbeatMonitors)
                        .where(eq(heartbeatMonitors.tokenHash, tokenHash))
                        .limit(1)
                    return row ?? null
                })
            })
        }

        recordPing(
            input: Parameters<HeartbeatMonitorRepositoryShape['recordPing']>[0]
        ): ReturnType<HeartbeatMonitorRepositoryShape['recordPing']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db.transaction(async (tx) => {
                        const [monitor] = await tx
                            .select()
                            .from(heartbeatMonitors)
                            .where(
                                and(
                                    eq(
                                        heartbeatMonitors.tokenHash,
                                        input.tokenHash
                                    ),
                                    eq(heartbeatMonitors.status, 'active')
                                )
                            )
                            .limit(1)
                            .for('update')
                        if (monitor === undefined) {
                            return { kind: 'rejected' } as const
                        }
                        const windowStart = new Date(
                            input.receivedAt.getTime() -
                                HEARTBEAT_PING_RATE_WINDOW_MS
                        )
                        const [recent] = await tx
                            .select({
                                count: sql<number>`count(*)::int`,
                            })
                            .from(heartbeatPings)
                            .where(
                                and(
                                    eq(heartbeatPings.monitorId, monitor.id),
                                    gt(heartbeatPings.receivedAt, windowStart)
                                )
                            )
                        if (isHeartbeatPingRateLimited(recent?.count ?? 0)) {
                            return { kind: 'rate_limited' } as const
                        }
                        const previousState = monitor.state
                        const recovery = recoveryAfterPing(previousState)
                        const stateChanged = previousState !== 'healthy'
                        const [updated] = await tx
                            .update(heartbeatMonitors)
                            .set({
                                state: recovery.nextState,
                                lastPingAt: input.receivedAt,
                                lastStateChangedAt: stateChanged
                                    ? input.receivedAt
                                    : monitor.lastStateChangedAt,
                                updatedAt: input.receivedAt,
                            })
                            .where(
                                and(
                                    eq(heartbeatMonitors.id, monitor.id),
                                    eq(heartbeatMonitors.status, 'active')
                                )
                            )
                            .returning()
                        if (updated === undefined) {
                            return { kind: 'rejected' } as const
                        }
                        const [ping] = await tx
                            .insert(heartbeatPings)
                            .values({
                                monitorId: monitor.id,
                                receivedAt: input.receivedAt,
                                source: input.source,
                                userAgent: input.userAgent,
                            })
                            .returning({ id: heartbeatPings.id })
                        if (ping === undefined) {
                            throw new Error(
                                'heartbeat ping insert returned no row'
                            )
                        }
                        await tx.execute(heartbeatPingPruneSql(monitor.id))
                        const dedupeKey =
                            recovery.eventKind === 'recovered'
                                ? `transition:${monitor.id}:recovered:${monitor.lastStateChangedAt?.toISOString() ?? 'none'}`
                                : `ping:${String(ping.id)}`
                        const [event] = await tx
                            .insert(heartbeatMonitorEvents)
                            .values({
                                monitorId: monitor.id,
                                kind: recovery.eventKind,
                                previousState,
                                nextState: 'healthy',
                                occurredAt: input.receivedAt,
                                detail: boundedHeartbeatEventDetail({
                                    pingId: ping.id,
                                    source: input.source,
                                }),
                                dedupeKey,
                            })
                            .onConflictDoNothing({
                                target: heartbeatMonitorEvents.dedupeKey,
                            })
                            .returning({ id: heartbeatMonitorEvents.id })
                        return {
                            kind: 'ok' as const,
                            monitor: updated,
                            pingId: ping.id,
                            previousState,
                            nextState: recovery.nextState,
                            eventKind: recovery.eventKind,
                            eventId: event?.id ?? null,
                            receivedAt: input.receivedAt,
                        }
                    })
                )
            })
        }

        listActiveMonitors(
            input: Parameters<
                HeartbeatMonitorRepositoryShape['listActiveMonitors']
            >[0]
        ): ReturnType<HeartbeatMonitorRepositoryShape['listActiveMonitors']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const afterId = input.afterId ?? null
                return yield* storage(database, () =>
                    database.db
                        .select()
                        .from(heartbeatMonitors)
                        .where(
                            afterId === null
                                ? eq(heartbeatMonitors.status, 'active')
                                : and(
                                      eq(heartbeatMonitors.status, 'active'),
                                      gt(heartbeatMonitors.id, afterId)
                                  )
                        )
                        .orderBy(asc(heartbeatMonitors.id))
                        .limit(input.limit)
                )
            })
        }

        applyStateTransition(
            input: Parameters<
                HeartbeatMonitorRepositoryShape['applyStateTransition']
            >[0]
        ): ReturnType<HeartbeatMonitorRepositoryShape['applyStateTransition']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db.transaction(async (tx) => {
                        const lastPingCondition =
                            input.expectedLastPingAt === null
                                ? isNull(heartbeatMonitors.lastPingAt)
                                : eq(
                                      heartbeatMonitors.lastPingAt,
                                      input.expectedLastPingAt
                                  )
                        const [updated] = await tx
                            .update(heartbeatMonitors)
                            .set({
                                state: input.nextState,
                                lastStateChangedAt: input.occurredAt,
                                updatedAt: input.occurredAt,
                            })
                            .where(
                                and(
                                    eq(heartbeatMonitors.id, input.monitorId),
                                    eq(heartbeatMonitors.status, 'active'),
                                    eq(
                                        heartbeatMonitors.state,
                                        input.expectedState
                                    ),
                                    lastPingCondition
                                )
                            )
                            .returning({ id: heartbeatMonitors.id })
                        if (updated === undefined) {
                            return { applied: false, eventId: null }
                        }
                        const [event] = await tx
                            .insert(heartbeatMonitorEvents)
                            .values({
                                monitorId: input.monitorId,
                                kind: input.kind,
                                previousState: input.expectedState,
                                nextState: input.nextState,
                                occurredAt: input.occurredAt,
                                detail: boundedHeartbeatEventDetail(
                                    input.detail
                                ),
                                dedupeKey: input.dedupeKey,
                            })
                            .onConflictDoNothing({
                                target: heartbeatMonitorEvents.dedupeKey,
                            })
                            .returning({ id: heartbeatMonitorEvents.id })
                        return {
                            applied: true,
                            eventId: event?.id ?? null,
                        }
                    })
                )
            })
        }

        attachNotificationOutcome(
            eventId: string,
            outcome: Readonly<Record<string, unknown>>
        ): ReturnType<
            HeartbeatMonitorRepositoryShape['attachNotificationOutcome']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, () =>
                    database.db.transaction(async (tx) => {
                        const [event] = await tx
                            .select({ detail: heartbeatMonitorEvents.detail })
                            .from(heartbeatMonitorEvents)
                            .where(eq(heartbeatMonitorEvents.id, eventId))
                            .limit(1)
                            .for('update')
                        if (event === undefined) return
                        const merged = boundedHeartbeatEventDetail({
                            ...event.detail,
                            notification: outcome,
                        })
                        const bounded =
                            merged.notification === undefined
                                ? boundedHeartbeatEventDetail({
                                      truncated: true,
                                      notification: outcome,
                                  })
                                : merged
                        await tx
                            .update(heartbeatMonitorEvents)
                            .set({ detail: bounded })
                            .where(eq(heartbeatMonitorEvents.id, eventId))
                    })
                )
            })
        }

        claimEvaluatorLease(
            input: Parameters<
                HeartbeatMonitorRepositoryShape['claimEvaluatorLease']
            >[0]
        ): ReturnType<HeartbeatMonitorRepositoryShape['claimEvaluatorLease']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .update(heartbeatEvaluatorState)
                        .set({
                            leaseOwner: input.owner,
                            leaseExpiresAt: new Date(
                                input.now.getTime() + input.ttlMs
                            ),
                            lastStartedAt: input.now,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(heartbeatEvaluatorState.id, 'default'),
                                or(
                                    isNull(
                                        heartbeatEvaluatorState.leaseExpiresAt
                                    ),
                                    lte(
                                        heartbeatEvaluatorState.leaseExpiresAt,
                                        input.now
                                    )
                                )
                            )
                        )
                        .returning({ id: heartbeatEvaluatorState.id })
                    return rows.length > 0
                })
            })
        }

        finishEvaluatorRun(
            input: Parameters<
                HeartbeatMonitorRepositoryShape['finishEvaluatorRun']
            >[0]
        ): ReturnType<HeartbeatMonitorRepositoryShape['finishEvaluatorRun']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const values: Record<string, unknown> = {
                        lastStartedAt: input.startedAt,
                        lastFinishedAt: input.finishedAt,
                        lastError: input.error,
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        updatedAt: input.finishedAt,
                    }
                    if (input.error === null) {
                        values.lastSuccessAt = input.finishedAt
                        values.evaluatedMonitors = input.evaluatedMonitors
                        values.transitions = input.transitions
                    }
                    await database.db
                        .update(heartbeatEvaluatorState)
                        .set(values)
                        .where(
                            and(
                                eq(heartbeatEvaluatorState.id, 'default'),
                                eq(
                                    heartbeatEvaluatorState.leaseOwner,
                                    input.owner
                                )
                            )
                        )
                })
            })
        }

        readEvaluatorState(): ReturnType<
            HeartbeatMonitorRepositoryShape['readEvaluatorState']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .select()
                        .from(heartbeatEvaluatorState)
                        .where(eq(heartbeatEvaluatorState.id, 'default'))
                        .limit(1)
                    return row ?? null
                })
            })
        }
    }
}
