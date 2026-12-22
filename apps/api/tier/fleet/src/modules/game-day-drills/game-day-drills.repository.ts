import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    fleetSafeFaultAuditEvents,
    fleetSafeFaultDrills,
    fleetSafeFaultInjections,
    fleetSafeFaultTimeline,
    type FleetSafeFaultAuditEventRow,
    type FleetSafeFaultDrillRow,
    type FleetSafeFaultInjectionRow,
    type FleetSafeFaultTimelineRow,
    type NewFleetSafeFaultAuditEventRow,
    type NewFleetSafeFaultDrillRow,
    type NewFleetSafeFaultInjectionRow,
    type NewFleetSafeFaultTimelineRow,
} from '@deployer/schema/global/fleet/game-day-drills'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '../../core/database/fleet-db'

import { SafeFaultDrillConflictError } from './game-day-drills.errors'

function mapStorageFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, StorageFailure, R> {
    return Effect.mapError(effect, (cause) => new StorageFailure({ cause }))
}

export type SafeFaultDrillListFilter = {
    readonly organizationId: string
    readonly limit: number
}

export type UpdateSafeFaultDrillInput = {
    readonly organizationId: string
    readonly id: string
    readonly expectedRowVersion: number
    readonly patch: Partial<NewFleetSafeFaultDrillRow>
}

export type UpdateSafeFaultInjectionInput = {
    readonly drillId: string
    readonly id: string
    readonly patch: Partial<NewFleetSafeFaultInjectionRow>
}

export type SafeFaultDrillsRepositoryShape = {
    readonly insertDrill: (
        values: NewFleetSafeFaultDrillRow
    ) => Effect.Effect<
        FleetSafeFaultDrillRow,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly findDrill: (
        organizationId: string,
        id: string
    ) => Effect.Effect<
        FleetSafeFaultDrillRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly listDrills: (
        filter: SafeFaultDrillListFilter
    ) => Effect.Effect<
        FleetSafeFaultDrillRow[],
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly updateDrill: (
        input: UpdateSafeFaultDrillInput
    ) => Effect.Effect<
        FleetSafeFaultDrillRow,
        StorageFailure | SafeFaultDrillConflictError,
        FleetDb | DatabasePort
    >
    readonly insertInjections: (
        values: readonly NewFleetSafeFaultInjectionRow[]
    ) => Effect.Effect<
        FleetSafeFaultInjectionRow[],
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly listInjections: (
        drillId: string
    ) => Effect.Effect<
        FleetSafeFaultInjectionRow[],
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly updateInjection: (
        input: UpdateSafeFaultInjectionInput
    ) => Effect.Effect<
        FleetSafeFaultInjectionRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly appendTimeline: (
        values: NewFleetSafeFaultTimelineRow
    ) => Effect.Effect<
        FleetSafeFaultTimelineRow,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly listTimeline: (
        drillId: string
    ) => Effect.Effect<
        FleetSafeFaultTimelineRow[],
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly appendAudit: (
        values: NewFleetSafeFaultAuditEventRow
    ) => Effect.Effect<
        FleetSafeFaultAuditEventRow,
        StorageFailure,
        FleetDb | DatabasePort
    >
}

/**
 * The single Drizzle data-access layer for safe-fault drills, injections,
 * timeline events and audit rows. Every drill query filters by
 * `organization_id`; updates use row-version CAS. No business rules live here.
 */
class SafeFaultDrillsRepositoryImpl implements SafeFaultDrillsRepositoryShape {
    insertDrill(
        values: NewFleetSafeFaultDrillRow
    ): ReturnType<SafeFaultDrillsRepositoryShape['insertDrill']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetSafeFaultDrillRow> => {
                        const rows = await db
                            .insert(fleetSafeFaultDrills)
                            .values(values)
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            throw new Error(
                                'fleet_safe_fault_drills insert returned no row'
                            )
                        }
                        return row
                    }
                )
            })
        )
    }

    findDrill(
        organizationId: string,
        id: string
    ): ReturnType<SafeFaultDrillsRepositoryShape['findDrill']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetSafeFaultDrillRow | null> => {
                        const rows = await db
                            .select()
                            .from(fleetSafeFaultDrills)
                            .where(
                                and(
                                    eq(
                                        fleetSafeFaultDrills.organizationId,
                                        organizationId
                                    ),
                                    eq(fleetSafeFaultDrills.id, id)
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    listDrills(
        filter: SafeFaultDrillListFilter
    ): ReturnType<SafeFaultDrillsRepositoryShape['listDrills']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetSafeFaultDrillRow[]> =>
                        db
                            .select()
                            .from(fleetSafeFaultDrills)
                            .where(
                                eq(
                                    fleetSafeFaultDrills.organizationId,
                                    filter.organizationId
                                )
                            )
                            .orderBy(desc(fleetSafeFaultDrills.createdAt))
                            .limit(filter.limit)
                )
            })
        )
    }

    updateDrill(
        input: UpdateSafeFaultDrillInput
    ): ReturnType<SafeFaultDrillsRepositoryShape['updateDrill']> {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            const rows = yield* database
                .use(async (db): Promise<FleetSafeFaultDrillRow[]> =>
                    db
                        .update(fleetSafeFaultDrills)
                        .set({
                            ...input.patch,
                            rowVersion: input.expectedRowVersion + 1,
                        })
                        .where(
                            and(
                                eq(
                                    fleetSafeFaultDrills.organizationId,
                                    input.organizationId
                                ),
                                eq(fleetSafeFaultDrills.id, input.id),
                                eq(
                                    fleetSafeFaultDrills.rowVersion,
                                    input.expectedRowVersion
                                )
                            )
                        )
                        .returning()
                )
                .pipe(Effect.mapError((cause) => new StorageFailure({ cause })))
            const row = rows[0]
            if (row === undefined) {
                return yield* Effect.fail(
                    new SafeFaultDrillConflictError({
                        code: 'row_version_conflict',
                        reason: 'The safe-fault game day drill changed concurrently; reload and retry.',
                    })
                )
            }
            return row
        })
    }

    insertInjections(
        values: readonly NewFleetSafeFaultInjectionRow[]
    ): ReturnType<SafeFaultDrillsRepositoryShape['insertInjections']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                if (values.length === 0) return []
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetSafeFaultInjectionRow[]> =>
                        db
                            .insert(fleetSafeFaultInjections)
                            .values([...values])
                            .returning()
                )
            })
        )
    }

    listInjections(
        drillId: string
    ): ReturnType<SafeFaultDrillsRepositoryShape['listInjections']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetSafeFaultInjectionRow[]> =>
                        db
                            .select()
                            .from(fleetSafeFaultInjections)
                            .where(
                                eq(fleetSafeFaultInjections.drillId, drillId)
                            )
                            .orderBy(
                                fleetSafeFaultInjections.sequence,
                                fleetSafeFaultInjections.id
                            )
                )
            })
        )
    }

    updateInjection(
        input: UpdateSafeFaultInjectionInput
    ): ReturnType<SafeFaultDrillsRepositoryShape['updateInjection']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetSafeFaultInjectionRow | null> => {
                        const rows = await db
                            .update(fleetSafeFaultInjections)
                            .set(input.patch)
                            .where(
                                and(
                                    eq(
                                        fleetSafeFaultInjections.drillId,
                                        input.drillId
                                    ),
                                    eq(fleetSafeFaultInjections.id, input.id)
                                )
                            )
                            .returning()
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    appendTimeline(
        values: NewFleetSafeFaultTimelineRow
    ): ReturnType<SafeFaultDrillsRepositoryShape['appendTimeline']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetSafeFaultTimelineRow> => {
                        const rows = await db
                            .insert(fleetSafeFaultTimeline)
                            .values(values)
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            throw new Error(
                                'fleet_safe_fault_timeline insert returned no row'
                            )
                        }
                        return row
                    }
                )
            })
        )
    }

    listTimeline(
        drillId: string
    ): ReturnType<SafeFaultDrillsRepositoryShape['listTimeline']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetSafeFaultTimelineRow[]> =>
                        db
                            .select()
                            .from(fleetSafeFaultTimeline)
                            .where(eq(fleetSafeFaultTimeline.drillId, drillId))
                            .orderBy(
                                fleetSafeFaultTimeline.sequence,
                                fleetSafeFaultTimeline.at
                            )
                )
            })
        )
    }

    appendAudit(
        values: NewFleetSafeFaultAuditEventRow
    ): ReturnType<SafeFaultDrillsRepositoryShape['appendAudit']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetSafeFaultAuditEventRow> => {
                        const rows = await db
                            .insert(fleetSafeFaultAuditEvents)
                            .values(values)
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            throw new Error(
                                'fleet_safe_fault_audit_events insert returned no row'
                            )
                        }
                        return row
                    }
                )
            })
        )
    }
}

export class SafeFaultDrillsRepository extends Context.Service<
    SafeFaultDrillsRepository,
    SafeFaultDrillsRepositoryShape
>()('fleet/SafeFaultDrillsRepository') {
    static readonly live = SafeFaultDrillsRepositoryImpl
}
