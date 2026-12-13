import { and, asc, desc, eq, gte, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { authAuditEvents } from '@deployer/schema/global/identity/audit'
import {
    notificationChannels,
    notificationDeliveries,
    notificationIncidentEscalations,
    notificationIncidents,
} from '@deployer/schema/global/platform/notifications'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type { IncidentRowView } from '../incident-read-model/incident-read-model'

/**
 * The stores an incident is read from, and the two writes that make it durable.
 *
 * ── WHY THE BFF READS THE NOTIFICATION TABLES DIRECTLY ──────────────────────
 * `notification_incidents` / `notification_deliveries` are platform bookkeeping written
 * by the notification dispatcher; no service contract exposes them, and composing them
 * is this screen's job (the BFF owns screens). The audit table is read and written
 * directly for the same reason the attention module reads `app_config`: the alternative
 * is a new table plus a migration this change does not own.
 *
 * ── WHY NOTES ARE AUDIT ROWS ────────────────────────────────────────────────
 * `incident-note` is an append-only entry with the actor and the server timestamp, which
 * is exactly what a note is. A second store would make the postmortem ask two sources
 * the same question and let them disagree.
 */

/** The incident rows one read returns; the table is one row per channel per outage. */
const LIST_ROW_CAP = 2_000
const KEY_ROW_CAP = 500

/** The audit actions this module owns. No other writer may use these names. */
export const INCIDENT_NOTE_ACTION = 'incident-note'
export const INCIDENT_ACK_ACTION = 'incident-ack'
export const INCIDENT_CLOSE_ACTION = 'incident-close'

export const INCIDENT_ACTIONS = [
    INCIDENT_NOTE_ACTION,
    INCIDENT_ACK_ACTION,
    INCIDENT_CLOSE_ACTION,
] as const

export type IncidentDeliveryView = {
    readonly id: string
    readonly channelId: string
    readonly channelName: string | null
    readonly status: 'delivered' | 'failed' | 'suppressed'
    readonly statusCode: number | null
    readonly error: string | null
    readonly createdAt: string
}

export type IncidentAuditEntryView = {
    readonly id: number
    readonly action: string
    readonly actorId: string | null
    readonly targetId: string | null
    readonly detail: Record<string, unknown>
    readonly createdAt: string
}

export type NewIncidentAuditEntry = {
    readonly action: (typeof INCIDENT_ACTIONS)[number]
    readonly actorId: string
    readonly targetId: string
    readonly detail: Record<string, unknown>
}

const toRowView = (
    row: typeof notificationIncidents.$inferSelect
): IncidentRowView => ({
    id: row.id,
    channelId: row.channelId,
    resourceKey: row.resourceKey,
    eventType: row.eventType,
    state: row.state,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    notifyCount: row.notifyCount,
})

const toAuditView = (
    row: typeof authAuditEvents.$inferSelect
): IncidentAuditEntryView => ({
    id: row.id,
    action: row.action,
    actorId: row.actorId,
    targetId: row.targetId,
    detail: row.detail,
    createdAt: row.createdAt.toISOString(),
})

export type IncidentRepositoryShape = {
    /**
     * Every campaign row in the window, newest first, bounded.
     *
     * `truncated` is true when the row cap was reached: older campaigns may exist and
     * the screen must say so instead of presenting the page as the whole ledger.
     *
     * `serviceIds` is the public page's own scope: when it is set, only incidents whose
     * resource key names one of those services are read. The inbox leaves it undefined and
     * sees the whole tenant.
     */
    readonly listRows: (input: {
        readonly since: string | null
        readonly serviceIds?: readonly string[]
    }) => Effect.Effect<
        { readonly rows: IncidentRowView[]; readonly truncated: boolean },
        unknown,
        DatabasePort
    >
    /** Every row of one resource, so the generation fold sees the whole history. */
    readonly findRowsByResourceKey: (
        resourceKey: string
    ) => Effect.Effect<IncidentRowView[], unknown, DatabasePort>
    /** Delivery attempts of the generation's rows, newest first. */
    readonly listDeliveries: (
        incidentRowIds: readonly string[]
    ) => Effect.Effect<IncidentDeliveryView[], unknown, DatabasePort>
    /** The incident actions for one or more incident ids, oldest first. */
    readonly listAuditEntries: (
        targetIds: readonly string[]
    ) => Effect.Effect<IncidentAuditEntryView[], unknown, DatabasePort>
    /** Append one incident action; answers the new audit row id. */
    readonly recordAuditEntry: (
        entry: NewIncidentAuditEntry
    ) => Effect.Effect<number, unknown, DatabasePort>
    /** Resolve exactly these campaign rows (the ones the generation read). */
    readonly resolveRows: (
        incidentRowIds: readonly string[]
    ) => Effect.Effect<void, unknown, DatabasePort>
    /**
     * Stop escalation for a resource. The escalation worker reads this state on its
     * next pass; the BFF is the authority for an operator's acknowledgement.
     */
    readonly acknowledgeEscalations: (
        resourceKey: string,
        userId: string,
        at: Date
    ) => Effect.Effect<number, unknown, DatabasePort>
    /** Recovery/close: no later escalation step may fire. */
    readonly resolveEscalations: (
        resourceKey: string,
        at: Date
    ) => Effect.Effect<number, unknown, DatabasePort>
}

export class IncidentRepository extends Context.Service<
    IncidentRepository,
    IncidentRepositoryShape
>()('bff/IncidentRepository') {
    static readonly live = class IncidentRepositoryImpl implements IncidentRepositoryShape {
        listRows(input: {
            readonly since: string | null
            readonly serviceIds?: readonly string[]
        }): ReturnType<IncidentRepositoryShape['listRows']> {
            // A page that publishes no service shows no incident. `inArray(col, [])` is already
            // `false`, but answering without a query makes the empty scope explicit.
            if (input.serviceIds?.length === 0) {
                return Effect.succeed({ rows: [], truncated: false })
            }
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .select()
                        .from(notificationIncidents)
                        .where(
                            and(
                                input.since === null
                                    ? undefined
                                    : gte(
                                          notificationIncidents.createdAt,
                                          new Date(input.since)
                                      ),
                                input.serviceIds === undefined
                                    ? undefined
                                    : inArray(
                                          notificationIncidents.resourceKey,
                                          input.serviceIds.map(
                                              (id) => `service:${id}`
                                          )
                                      )
                            )
                        )
                        .orderBy(desc(notificationIncidents.createdAt))
                        .limit(LIST_ROW_CAP)
                    return {
                        rows: rows.map(toRowView),
                        truncated: rows.length === LIST_ROW_CAP,
                    }
                })
            })
        }

        findRowsByResourceKey(
            resourceKey: string
        ): ReturnType<IncidentRepositoryShape['findRowsByResourceKey']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .select()
                        .from(notificationIncidents)
                        .where(
                            eq(notificationIncidents.resourceKey, resourceKey)
                        )
                        .orderBy(
                            asc(notificationIncidents.createdAt),
                            asc(notificationIncidents.id)
                        )
                        .limit(KEY_ROW_CAP)
                    return rows.map(toRowView)
                })
            })
        }

        listDeliveries(
            incidentRowIds: readonly string[]
        ): ReturnType<IncidentRepositoryShape['listDeliveries']> {
            if (incidentRowIds.length === 0) return Effect.succeed([])
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .select({
                            id: notificationDeliveries.id,
                            channelId: notificationDeliveries.channelId,
                            channelName: notificationChannels.name,
                            status: notificationDeliveries.status,
                            statusCode: notificationDeliveries.statusCode,
                            error: notificationDeliveries.error,
                            createdAt: notificationDeliveries.createdAt,
                        })
                        .from(notificationDeliveries)
                        .leftJoin(
                            notificationChannels,
                            eq(
                                notificationChannels.id,
                                notificationDeliveries.channelId
                            )
                        )
                        .where(
                            inArray(notificationDeliveries.incidentId, [
                                ...incidentRowIds,
                            ])
                        )
                        .orderBy(desc(notificationDeliveries.createdAt))
                    return rows.map((row) => ({
                        ...row,
                        channelName: row.channelName ?? null,
                        createdAt: row.createdAt.toISOString(),
                    }))
                })
            })
        }

        listAuditEntries(
            targetIds: readonly string[]
        ): ReturnType<IncidentRepositoryShape['listAuditEntries']> {
            if (targetIds.length === 0) return Effect.succeed([])
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .select()
                        .from(authAuditEvents)
                        .where(
                            and(
                                inArray(authAuditEvents.targetId, [
                                    ...targetIds,
                                ]),
                                inArray(authAuditEvents.action, [
                                    ...INCIDENT_ACTIONS,
                                ])
                            )
                        )
                        .orderBy(asc(authAuditEvents.id))
                    return rows.map(toAuditView)
                })
            })
        }

        recordAuditEntry(
            entry: NewIncidentAuditEntry
        ): ReturnType<IncidentRepositoryShape['recordAuditEntry']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const [row] = await database.db
                        .insert(authAuditEvents)
                        .values({
                            action: entry.action,
                            actorId: entry.actorId,
                            targetId: entry.targetId,
                            detail: entry.detail,
                        })
                        .returning({ id: authAuditEvents.id })
                    if (row === undefined) {
                        throw new Error('audit row insert returned no row')
                    }
                    return row.id
                })
            })
        }

        resolveRows(
            incidentRowIds: readonly string[]
        ): ReturnType<IncidentRepositoryShape['resolveRows']> {
            if (incidentRowIds.length === 0) return Effect.void
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, async () => {
                    await database.db
                        .update(notificationIncidents)
                        .set({ state: 'resolved', updatedAt: new Date() })
                        .where(
                            and(
                                inArray(notificationIncidents.id, [
                                    ...incidentRowIds,
                                ]),
                                eq(notificationIncidents.state, 'open')
                            )
                        )
                })
            })
        }

        acknowledgeEscalations(
            resourceKey: string,
            userId: string,
            at: Date
        ): ReturnType<IncidentRepositoryShape['acknowledgeEscalations']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .update(notificationIncidentEscalations)
                        .set({
                            status: 'acknowledged',
                            acknowledgedAt: at,
                            acknowledgedBy: userId,
                            nextDueAt: null,
                            updatedAt: at,
                        })
                        .where(
                            and(
                                eq(
                                    notificationIncidentEscalations.resourceKey,
                                    resourceKey
                                ),
                                eq(
                                    notificationIncidentEscalations.status,
                                    'active'
                                )
                            )
                        )
                        .returning({
                            id: notificationIncidentEscalations.id,
                        })
                    return rows.length
                })
            })
        }

        resolveEscalations(
            resourceKey: string,
            at: Date
        ): ReturnType<IncidentRepositoryShape['resolveEscalations']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async () => {
                    const rows = await database.db
                        .update(notificationIncidentEscalations)
                        .set({
                            status: 'resolved',
                            resolvedAt: at,
                            nextDueAt: null,
                            updatedAt: at,
                        })
                        .where(
                            and(
                                eq(
                                    notificationIncidentEscalations.resourceKey,
                                    resourceKey
                                ),
                                inArray(
                                    notificationIncidentEscalations.status,
                                    ['active', 'acknowledged']
                                )
                            )
                        )
                        .returning({
                            id: notificationIncidentEscalations.id,
                        })
                    return rows.length
                })
            })
        }
    }
}
