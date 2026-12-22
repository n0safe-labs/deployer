import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    fleetFailoverAuditEvents,
    fleetFailoverExecutionSteps,
    fleetFailoverExecutions,
    fleetFailoverIdempotencyKeys,
    fleetGameDayDrills,
    type FailoverDrillStatus,
    type FailoverExecutionMode,
    type FailoverExecutionStatus,
    type FailoverOperation,
    type FailoverStepStatus,
    type FleetFailoverAuditEventRow,
    type FleetFailoverExecutionRow,
    type FleetFailoverExecutionStepRow,
    type FleetFailoverIdempotencyRow,
    type FleetGameDayDrillRow,
    type NewFleetFailoverAuditEventRow,
    type NewFleetFailoverExecutionRow,
    type NewFleetFailoverExecutionStepRow,
    type NewFleetFailoverIdempotencyRow,
    type NewFleetGameDayDrillRow,
} from '@deployer/schema/global/fleet/failover-execution'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { FleetDb } from '../../core/database/fleet-db'

import { FailoverExecutionConflictError } from './failover-execution.errors'

function isUniqueViolation(error: unknown): boolean {
    let current: unknown = error
    for (let depth = 0; depth < 5; depth += 1) {
        if (current === null || typeof current !== 'object') return false
        const record = current as Record<string, unknown>
        if (record.code === '23505') return true
        const message = typeof record.message === 'string' ? record.message : ''
        if (
            message.includes('duplicate key value violates unique constraint')
        ) {
            return true
        }
        current = record.cause
    }
    return false
}

function mapStorageFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, StorageFailure, R> {
    return Effect.mapError(effect, (cause) => new StorageFailure({ cause }))
}

export type FailoverExecutionListFilter = {
    readonly organizationId: string
    readonly environmentId?: string | undefined
    readonly mode?: FailoverExecutionMode | undefined
    readonly status?: FailoverExecutionStatus | undefined
    readonly limit: number
}

export type FailoverDrillListFilter = {
    readonly organizationId: string
    readonly environmentId?: string | undefined
    readonly status?: FailoverDrillStatus | undefined
    readonly limit: number
}

export type UpdateExecutionInput = {
    readonly organizationId: string
    readonly id: string
    readonly expectedRowVersion: number
    readonly patch: Partial<NewFleetFailoverExecutionRow>
}

export type UpdateStepInput = {
    readonly executionId: string
    readonly stepKey: string
    readonly expectedStatus?: FailoverStepStatus | undefined
    readonly patch: Partial<NewFleetFailoverExecutionStepRow>
}

export type UpdateDrillInput = {
    readonly organizationId: string
    readonly id: string
    readonly patch: Partial<NewFleetGameDayDrillRow>
}

export type FailoverExecutionRepositoryShape = {
    readonly insertExecution: (
        values: NewFleetFailoverExecutionRow
    ) => Effect.Effect<
        FleetFailoverExecutionRow,
        StorageFailure | FailoverExecutionConflictError,
        FleetDb | DatabasePort
    >
    readonly findExecution: (
        organizationId: string,
        id: string
    ) => Effect.Effect<
        FleetFailoverExecutionRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly findActiveExecution: (
        organizationId: string,
        scopeKey: string
    ) => Effect.Effect<
        FleetFailoverExecutionRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly listExecutions: (
        filter: FailoverExecutionListFilter
    ) => Effect.Effect<
        FleetFailoverExecutionRow[],
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly updateExecution: (
        input: UpdateExecutionInput
    ) => Effect.Effect<
        FleetFailoverExecutionRow,
        StorageFailure | FailoverExecutionConflictError,
        FleetDb | DatabasePort
    >
    readonly insertSteps: (
        values: readonly NewFleetFailoverExecutionStepRow[]
    ) => Effect.Effect<
        FleetFailoverExecutionStepRow[],
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly listSteps: (
        executionId: string
    ) => Effect.Effect<
        FleetFailoverExecutionStepRow[],
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly updateStep: (
        input: UpdateStepInput
    ) => Effect.Effect<
        FleetFailoverExecutionStepRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly findIdempotency: (
        organizationId: string,
        operation: FailoverOperation,
        idempotencyKey: string
    ) => Effect.Effect<
        FleetFailoverIdempotencyRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly insertIdempotency: (
        values: NewFleetFailoverIdempotencyRow
    ) => Effect.Effect<
        FleetFailoverIdempotencyRow,
        StorageFailure | FailoverExecutionConflictError,
        FleetDb | DatabasePort
    >
    readonly appendAudit: (
        values: NewFleetFailoverAuditEventRow
    ) => Effect.Effect<
        FleetFailoverAuditEventRow,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly insertDrill: (
        values: NewFleetGameDayDrillRow
    ) => Effect.Effect<
        FleetGameDayDrillRow,
        StorageFailure | FailoverExecutionConflictError,
        FleetDb | DatabasePort
    >
    readonly findDrill: (
        organizationId: string,
        id: string
    ) => Effect.Effect<
        FleetGameDayDrillRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly listDrills: (
        filter: FailoverDrillListFilter
    ) => Effect.Effect<
        FleetGameDayDrillRow[],
        StorageFailure,
        FleetDb | DatabasePort
    >
    readonly updateDrill: (
        input: UpdateDrillInput
    ) => Effect.Effect<
        FleetGameDayDrillRow | null,
        StorageFailure,
        FleetDb | DatabasePort
    >
}

/**
 * The single Drizzle data-access layer for failover executions, steps, drills,
 * idempotency keys and audit events. It owns the conditional row-version update
 * and the partial-unique active-execution guard translation, no business rules.
 */
class FailoverExecutionRepositoryImpl implements FailoverExecutionRepositoryShape {
    insertExecution(
        values: NewFleetFailoverExecutionRow
    ): ReturnType<FailoverExecutionRepositoryShape['insertExecution']> {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database
                .use(async (db): Promise<FleetFailoverExecutionRow> => {
                    const rows = await db
                        .insert(fleetFailoverExecutions)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'fleet_failover_executions insert returned no row'
                        )
                    }
                    return row
                })
                .pipe(
                    Effect.mapError((error) =>
                        isUniqueViolation(error)
                            ? new FailoverExecutionConflictError({
                                  code: 'execution_in_progress',
                                  reason: 'An active failover execution already exists for this tenant/environment.',
                                  existingExecutionId: null,
                              })
                            : new StorageFailure({ cause: error })
                    )
                )
        })
    }

    findExecution(
        organizationId: string,
        id: string
    ): ReturnType<FailoverExecutionRepositoryShape['findExecution']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetFailoverExecutionRow | null> => {
                        const rows = await db
                            .select()
                            .from(fleetFailoverExecutions)
                            .where(
                                and(
                                    eq(
                                        fleetFailoverExecutions.organizationId,
                                        organizationId
                                    ),
                                    eq(fleetFailoverExecutions.id, id)
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    findActiveExecution(
        organizationId: string,
        scopeKey: string
    ): ReturnType<FailoverExecutionRepositoryShape['findActiveExecution']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetFailoverExecutionRow | null> => {
                        const rows = await db
                            .select()
                            .from(fleetFailoverExecutions)
                            .where(
                                and(
                                    eq(
                                        fleetFailoverExecutions.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        fleetFailoverExecutions.scopeKey,
                                        scopeKey
                                    ),
                                    eq(
                                        fleetFailoverExecutions.status,
                                        'pending'
                                    )
                                )
                            )
                            .limit(1)
                        if (rows[0] !== undefined) return rows[0]
                        const running = await db
                            .select()
                            .from(fleetFailoverExecutions)
                            .where(
                                and(
                                    eq(
                                        fleetFailoverExecutions.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        fleetFailoverExecutions.scopeKey,
                                        scopeKey
                                    ),
                                    eq(
                                        fleetFailoverExecutions.status,
                                        'running'
                                    )
                                )
                            )
                            .limit(1)
                        return running[0] ?? null
                    }
                )
            })
        )
    }

    listExecutions(
        filter: FailoverExecutionListFilter
    ): ReturnType<FailoverExecutionRepositoryShape['listExecutions']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetFailoverExecutionRow[]> => {
                        const conditions = [
                            eq(
                                fleetFailoverExecutions.organizationId,
                                filter.organizationId
                            ),
                        ]
                        if (filter.environmentId !== undefined) {
                            conditions.push(
                                eq(
                                    fleetFailoverExecutions.environmentId,
                                    filter.environmentId
                                )
                            )
                        }
                        if (filter.mode !== undefined) {
                            conditions.push(
                                eq(fleetFailoverExecutions.mode, filter.mode)
                            )
                        }
                        if (filter.status !== undefined) {
                            conditions.push(
                                eq(
                                    fleetFailoverExecutions.status,
                                    filter.status
                                )
                            )
                        }
                        return db
                            .select()
                            .from(fleetFailoverExecutions)
                            .where(and(...conditions))
                            .orderBy(desc(fleetFailoverExecutions.createdAt))
                            .limit(filter.limit)
                    }
                )
            })
        )
    }

    updateExecution(
        input: UpdateExecutionInput
    ): ReturnType<FailoverExecutionRepositoryShape['updateExecution']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                const rows = yield* database.use(
                    async (db): Promise<FleetFailoverExecutionRow[]> =>
                        db
                            .update(fleetFailoverExecutions)
                            .set({
                                ...input.patch,
                                rowVersion: input.expectedRowVersion + 1,
                            })
                            .where(
                                and(
                                    eq(
                                        fleetFailoverExecutions.organizationId,
                                        input.organizationId
                                    ),
                                    eq(fleetFailoverExecutions.id, input.id),
                                    eq(
                                        fleetFailoverExecutions.rowVersion,
                                        input.expectedRowVersion
                                    )
                                )
                            )
                            .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* Effect.fail(
                        new FailoverExecutionConflictError({
                            code: 'row_version_conflict',
                            reason: 'The failover execution changed concurrently; reload and retry.',
                            existingExecutionId: input.id,
                        })
                    )
                }
                return row
            })
        )
    }

    insertSteps(
        values: readonly NewFleetFailoverExecutionStepRow[]
    ): ReturnType<FailoverExecutionRepositoryShape['insertSteps']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                if (values.length === 0) return []
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetFailoverExecutionStepRow[]> =>
                        db
                            .insert(fleetFailoverExecutionSteps)
                            .values([...values])
                            .returning()
                )
            })
        )
    }

    listSteps(
        executionId: string
    ): ReturnType<FailoverExecutionRepositoryShape['listSteps']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetFailoverExecutionStepRow[]> =>
                        db
                            .select()
                            .from(fleetFailoverExecutionSteps)
                            .where(
                                eq(
                                    fleetFailoverExecutionSteps.executionId,
                                    executionId
                                )
                            )
                            .orderBy(
                                fleetFailoverExecutionSteps.sequence,
                                fleetFailoverExecutionSteps.createdAt
                            )
                )
            })
        )
    }

    updateStep(
        input: UpdateStepInput
    ): ReturnType<FailoverExecutionRepositoryShape['updateStep']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (
                        db
                    ): Promise<FleetFailoverExecutionStepRow | null> => {
                        const conditions = [
                            eq(
                                fleetFailoverExecutionSteps.executionId,
                                input.executionId
                            ),
                            eq(
                                fleetFailoverExecutionSteps.stepKey,
                                input.stepKey
                            ),
                        ]
                        if (input.expectedStatus !== undefined) {
                            conditions.push(
                                eq(
                                    fleetFailoverExecutionSteps.status,
                                    input.expectedStatus
                                )
                            )
                        }
                        const rows = await db
                            .update(fleetFailoverExecutionSteps)
                            .set(input.patch)
                            .where(and(...conditions))
                            .returning()
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    findIdempotency(
        organizationId: string,
        operation: FailoverOperation,
        idempotencyKey: string
    ): ReturnType<FailoverExecutionRepositoryShape['findIdempotency']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetFailoverIdempotencyRow | null> => {
                        const rows = await db
                            .select()
                            .from(fleetFailoverIdempotencyKeys)
                            .where(
                                and(
                                    eq(
                                        fleetFailoverIdempotencyKeys.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        fleetFailoverIdempotencyKeys.operation,
                                        operation
                                    ),
                                    eq(
                                        fleetFailoverIdempotencyKeys.idempotencyKey,
                                        idempotencyKey
                                    )
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    }
                )
            })
        )
    }

    insertIdempotency(
        values: NewFleetFailoverIdempotencyRow
    ): ReturnType<FailoverExecutionRepositoryShape['insertIdempotency']> {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database
                .use(async (db): Promise<FleetFailoverIdempotencyRow> => {
                    const rows = await db
                        .insert(fleetFailoverIdempotencyKeys)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'fleet_failover_idempotency_keys insert returned no row'
                        )
                    }
                    return row
                })
                .pipe(
                    Effect.mapError((error) =>
                        isUniqueViolation(error)
                            ? new FailoverExecutionConflictError({
                                  code: 'idempotency_conflict',
                                  reason: 'That idempotency key was already used for a different request.',
                                  existingExecutionId: null,
                              })
                            : new StorageFailure({ cause: error })
                    )
                )
        })
    }

    appendAudit(
        values: NewFleetFailoverAuditEventRow
    ): ReturnType<FailoverExecutionRepositoryShape['appendAudit']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetFailoverAuditEventRow> => {
                        const rows = await db
                            .insert(fleetFailoverAuditEvents)
                            .values(values)
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            throw new Error(
                                'fleet_failover_audit_events insert returned no row'
                            )
                        }
                        return row
                    }
                )
            })
        )
    }

    insertDrill(
        values: NewFleetGameDayDrillRow
    ): ReturnType<FailoverExecutionRepositoryShape['insertDrill']> {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database
                .use(async (db): Promise<FleetGameDayDrillRow> => {
                    const rows = await db
                        .insert(fleetGameDayDrills)
                        .values(values)
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'fleet_game_day_drills insert returned no row'
                        )
                    }
                    return row
                })
                .pipe(
                    Effect.mapError((error) =>
                        isUniqueViolation(error)
                            ? new FailoverExecutionConflictError({
                                  code: 'idempotency_conflict',
                                  reason: 'That idempotency key was already used for a different drill request.',
                                  existingExecutionId: null,
                              })
                            : new StorageFailure({ cause: error })
                    )
                )
        })
    }

    findDrill(
        organizationId: string,
        id: string
    ): ReturnType<FailoverExecutionRepositoryShape['findDrill']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetGameDayDrillRow | null> => {
                        const rows = await db
                            .select()
                            .from(fleetGameDayDrills)
                            .where(
                                and(
                                    eq(
                                        fleetGameDayDrills.organizationId,
                                        organizationId
                                    ),
                                    eq(fleetGameDayDrills.id, id)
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
        filter: FailoverDrillListFilter
    ): ReturnType<FailoverExecutionRepositoryShape['listDrills']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetGameDayDrillRow[]> => {
                        const conditions = [
                            eq(
                                fleetGameDayDrills.organizationId,
                                filter.organizationId
                            ),
                        ]
                        if (filter.environmentId !== undefined) {
                            conditions.push(
                                eq(
                                    fleetGameDayDrills.environmentId,
                                    filter.environmentId
                                )
                            )
                        }
                        if (filter.status !== undefined) {
                            conditions.push(
                                eq(fleetGameDayDrills.status, filter.status)
                            )
                        }
                        return db
                            .select()
                            .from(fleetGameDayDrills)
                            .where(and(...conditions))
                            .orderBy(desc(fleetGameDayDrills.createdAt))
                            .limit(filter.limit)
                    }
                )
            })
        )
    }

    updateDrill(
        input: UpdateDrillInput
    ): ReturnType<FailoverExecutionRepositoryShape['updateDrill']> {
        return mapStorageFailure(
            Effect.gen(function* () {
                const database = yield* FleetDb
                return yield* database.use(
                    async (db): Promise<FleetGameDayDrillRow | null> => {
                        const rows = await db
                            .update(fleetGameDayDrills)
                            .set(input.patch)
                            .where(
                                and(
                                    eq(
                                        fleetGameDayDrills.organizationId,
                                        input.organizationId
                                    ),
                                    eq(fleetGameDayDrills.id, input.id)
                                )
                            )
                            .returning()
                        return rows[0] ?? null
                    }
                )
            })
        )
    }
}

export class FailoverExecutionRepository extends Context.Service<
    FailoverExecutionRepository,
    FailoverExecutionRepositoryShape
>()('fleet/FailoverExecutionRepository') {
    static readonly live = FailoverExecutionRepositoryImpl
}
