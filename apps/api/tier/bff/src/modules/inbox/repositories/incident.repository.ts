import { Context, Effect } from 'effect'

import {
    identityInternalContract,
    type IdentityIncidentAuditEntry,
    type IdentityIncidentDelivery,
    type IdentityIncidentRow,
} from '@deployer/identity-contracts'
import { identityInternalToken } from '@deployer/shared/core/authz/identity-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

import type { IncidentRowView } from '../incident-read-model/incident-read-model'

/**
 * The stores an incident is read from, and the writes that make it durable.
 *
 * ── WHY IDENTITY OWNS THE INCIDENT/ALERT ROWS ───────────────────────────────
 * The incident, escalation, audit, alert-rule and escalation-policy rows are
 * identity-owned platform bookkeeping; identity's internal admin reads return the raw
 * rows and the BFF composes the screen model. Every write goes through identity's
 * internal contract too, with no direct BFF fallback. A failure is a `StorageFailure`.
 *
 * ── WHY NOTES ARE AUDIT ROWS ────────────────────────────────────────────────
 * `incident-note` is an append-only entry with the actor and the server timestamp, which
 * is exactly what a note is. A second store would make the postmortem ask two sources
 * the same question and let them disagree.
 */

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

const toRowView = (row: IdentityIncidentRow): IncidentRowView => ({
    id: row.id,
    channelId: row.channelId,
    resourceKey: row.resourceKey,
    eventType: row.eventType,
    state: row.state,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    notifyCount: row.notifyCount,
})

const toDeliveryView = (
    row: IdentityIncidentDelivery
): IncidentDeliveryView => ({
    id: row.id,
    channelId: row.channelId,
    channelName: row.channelName ?? null,
    status: row.status,
    statusCode: row.statusCode,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
})

const toAuditView = (
    row: IdentityIncidentAuditEntry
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
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Every row of one resource, so the generation fold sees the whole history. */
    readonly findRowsByResourceKey: (
        resourceKey: string
    ) => Effect.Effect<
        IncidentRowView[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** Delivery attempts of the generation's rows, newest first. */
    readonly listDeliveries: (
        incidentRowIds: readonly string[]
    ) => Effect.Effect<
        IncidentDeliveryView[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /** The incident actions for one or more incident ids, oldest first. */
    readonly listAuditEntries: (
        targetIds: readonly string[]
    ) => Effect.Effect<
        IncidentAuditEntryView[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    /**
     * Append one incident action through identity's internal contract; answers the
     * new audit row id. A failure is a `StorageFailure` and fails the request — there
     * is no direct BFF insert fallback, so exactly one write is attempted.
     */
    readonly recordAuditEntry: (
        entry: NewIncidentAuditEntry
    ) => Effect.Effect<number, StorageFailure, ServiceClients | PlatformSecret>
    /**
     * Resolve exactly these campaign rows (the ones the generation read) through
     * identity's internal contract. A failure is a `StorageFailure` with no direct
     * BFF update fallback.
     */
    readonly resolveRows: (
        incidentRowIds: readonly string[]
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    /**
     * Stop escalation for a resource through identity's internal contract. The
     * escalation worker reads this state on its next pass; the BFF is the authority
     * for an operator's acknowledgement. A failure is a `StorageFailure` with no
     * local fallback.
     */
    readonly acknowledgeEscalations: (
        resourceKey: string,
        userId: string,
        at: Date
    ) => Effect.Effect<number, StorageFailure, ServiceClients | PlatformSecret>
    /**
     * Recovery/close: no later escalation step may fire. Routed through identity's
     * internal contract with no direct BFF update fallback.
     */
    readonly resolveEscalations: (
        resourceKey: string,
        at: Date
    ) => Effect.Effect<number, StorageFailure, ServiceClients | PlatformSecret>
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
                const clients = yield* ServiceClients
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                })
                const result = yield* clients
                    .systemActorEffectFor(
                        'identity',
                        identityInternalContract,
                        token
                    )
                    .listIncidentRows({
                        since:
                            input.since === null
                                ? null
                                : new Date(input.since),
                        ...(input.serviceIds === undefined
                            ? {}
                            : { serviceIds: [...input.serviceIds] }),
                    })
                return {
                    rows: result.rows.map(toRowView),
                    truncated: result.truncated,
                }
            }).pipe(
                Effect.mapError((cause) =>
                    cause instanceof StorageFailure
                        ? cause
                        : new StorageFailure({ cause })
                )
            )
        }

        findRowsByResourceKey(
            resourceKey: string
        ): ReturnType<IncidentRepositoryShape['findRowsByResourceKey']> {
            return Effect.gen(function* () {
                const clients = yield* ServiceClients
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                })
                const result = yield* clients
                    .systemActorEffectFor(
                        'identity',
                        identityInternalContract,
                        token
                    )
                    .findIncidentRowsByResourceKey({ resourceKey })
                return result.rows.map(toRowView)
            }).pipe(
                Effect.mapError((cause) =>
                    cause instanceof StorageFailure
                        ? cause
                        : new StorageFailure({ cause })
                )
            )
        }

        listDeliveries(
            incidentRowIds: readonly string[]
        ): ReturnType<IncidentRepositoryShape['listDeliveries']> {
            if (incidentRowIds.length === 0) return Effect.succeed([])
            return Effect.gen(function* () {
                const clients = yield* ServiceClients
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                })
                const result = yield* clients
                    .systemActorEffectFor(
                        'identity',
                        identityInternalContract,
                        token
                    )
                    .listIncidentDeliveries({
                        incidentRowIds: [...incidentRowIds],
                    })
                return result.deliveries.map(toDeliveryView)
            }).pipe(
                Effect.mapError((cause) =>
                    cause instanceof StorageFailure
                        ? cause
                        : new StorageFailure({ cause })
                )
            )
        }

        listAuditEntries(
            targetIds: readonly string[]
        ): ReturnType<IncidentRepositoryShape['listAuditEntries']> {
            if (targetIds.length === 0) return Effect.succeed([])
            return Effect.gen(function* () {
                const clients = yield* ServiceClients
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                })
                const result = yield* clients
                    .systemActorEffectFor(
                        'identity',
                        identityInternalContract,
                        token
                    )
                    .listIncidentAuditEntries({
                        targetIds: [...targetIds],
                    })
                return result.entries.map(toAuditView)
            }).pipe(
                Effect.mapError((cause) =>
                    cause instanceof StorageFailure
                        ? cause
                        : new StorageFailure({ cause })
                )
            )
        }

        recordAuditEntry(
            entry: NewIncidentAuditEntry
        ): ReturnType<IncidentRepositoryShape['recordAuditEntry']> {
            return Effect.gen(function* () {
                const clients = yield* ServiceClients
                // Identity owns auth_audit_events: append the exact incident row there,
                // never locally. Any failure propagates as StorageFailure (the request
                // fails, with no direct-insert fallback) so no write is silently lost.
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                })
                const { id } = yield* clients
                    .systemActorEffectFor(
                        'identity',
                        identityInternalContract,
                        token
                    )
                    .appendAuditEvent({
                        action: entry.action,
                        actorId: entry.actorId,
                        targetId: entry.targetId,
                        detail: entry.detail,
                    })
                return id
            }).pipe(
                Effect.mapError((cause) =>
                    cause instanceof StorageFailure
                        ? cause
                        : new StorageFailure({ cause })
                )
            )
        }

        resolveRows(
            incidentRowIds: readonly string[]
        ): ReturnType<IncidentRepositoryShape['resolveRows']> {
            if (incidentRowIds.length === 0) return Effect.void
            return Effect.gen(function* () {
                const clients = yield* ServiceClients
                // Identity owns notification_incidents: resolve the exact rows there,
                // never locally. A failure propagates as StorageFailure with no fallback.
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                })
                return yield* clients
                    .systemActorEffectFor(
                        'identity',
                        identityInternalContract,
                        token
                    )
                    .resolveIncidentRows({
                        incidentRowIds: [...incidentRowIds],
                    })
                    .pipe(Effect.asVoid)
            }).pipe(
                Effect.mapError((cause) =>
                    cause instanceof StorageFailure
                        ? cause
                        : new StorageFailure({ cause })
                )
            )
        }

        acknowledgeEscalations(
            resourceKey: string,
            userId: string,
            at: Date
        ): ReturnType<IncidentRepositoryShape['acknowledgeEscalations']> {
            return Effect.gen(function* () {
                const clients = yield* ServiceClients
                // Identity owns notification_incident_escalations: stop escalation through
                // its internal contract, never locally, with no fallback.
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                })
                const result = yield* clients
                    .systemActorEffectFor(
                        'identity',
                        identityInternalContract,
                        token
                    )
                    .acknowledgeIncidentEscalations({
                        resourceKey,
                        userId,
                        at: at.toISOString(),
                    })
                return result.updated
            }).pipe(
                Effect.mapError((cause) =>
                    cause instanceof StorageFailure
                        ? cause
                        : new StorageFailure({ cause })
                )
            )
        }

        resolveEscalations(
            resourceKey: string,
            at: Date
        ): ReturnType<IncidentRepositoryShape['resolveEscalations']> {
            return Effect.gen(function* () {
                const clients = yield* ServiceClients
                // Identity owns notification_incident_escalations: resolve for recovery
                // through its internal contract, never locally, with no fallback.
                const token = yield* identityInternalToken({
                    source: 'svc-bff',
                })
                const result = yield* clients
                    .systemActorEffectFor(
                        'identity',
                        identityInternalContract,
                        token
                    )
                    .resolveIncidentEscalations({
                        resourceKey,
                        at: at.toISOString(),
                    })
                return result.updated
            }).pipe(
                Effect.mapError((cause) =>
                    cause instanceof StorageFailure
                        ? cause
                        : new StorageFailure({ cause })
                )
            )
        }
    }
}
