import { and, eq, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    IdentityIncidentEscalationUpdateOutput,
    IdentityIncidentResolveRowsOutput,
} from '@deployer/identity-contracts'
import {
    notificationIncidentEscalations,
    notificationIncidents,
} from '@deployer/schema/global/platform/notifications'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

export type IncidentWriteRepositoryShape = {
    resolveIncidentRows: (
        incidentRowIds: readonly string[]
    ) => Effect.Effect<
        IdentityIncidentResolveRowsOutput,
        StorageFailure,
        DatabasePort
    >
    acknowledgeIncidentEscalations: (
        resourceKey: string,
        userId: string,
        at: Date
    ) => Effect.Effect<
        IdentityIncidentEscalationUpdateOutput,
        StorageFailure,
        DatabasePort
    >
    resolveIncidentEscalations: (
        resourceKey: string,
        at: Date
    ) => Effect.Effect<
        IdentityIncidentEscalationUpdateOutput,
        StorageFailure,
        DatabasePort
    >
}

/**
 * Writes to the identity-owned incident and escalation tables.
 *
 * The BFF delegates these updates through `identityInternalContract`; each method
 * keeps the exact predicates of the former direct BFF write.
 */
export class IncidentWriteRepository extends Context.Service<
    IncidentWriteRepository,
    IncidentWriteRepositoryShape
>()('identity/IncidentWriteRepository') {
    static readonly live = class IncidentWriteRepositoryImpl implements IncidentWriteRepositoryShape {
        resolveIncidentRows(
            incidentRowIds: readonly string[]
        ): ReturnType<IncidentWriteRepositoryShape['resolveIncidentRows']> {
            return Effect.gen(function* () {
                if (incidentRowIds.length === 0) {
                    return { updated: 0 }
                }
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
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
                            .returning({ id: notificationIncidents.id })
                        return { updated: rows.length }
                    })
                )
            })
        }

        acknowledgeIncidentEscalations(
            resourceKey: string,
            userId: string,
            at: Date
        ): ReturnType<
            IncidentWriteRepositoryShape['acknowledgeIncidentEscalations']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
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
                        return { updated: rows.length }
                    })
                )
            })
        }

        resolveIncidentEscalations(
            resourceKey: string,
            at: Date
        ): ReturnType<
            IncidentWriteRepositoryShape['resolveIncidentEscalations']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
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
                        return { updated: rows.length }
                    })
                )
            })
        }
    }
}
