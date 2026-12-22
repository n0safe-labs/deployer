import { and, desc, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    ScheduleExecutorMapping,
    ScheduleExecutorMappingStatus,
    ScheduleExecutorOperation,
    ScheduleExecutorOperationAction,
    ScheduleExecutorOperationStatus,
    ScheduleExecutorProvider,
} from '@deployer/runtime-contracts/modules/schedule-executors/schemas'
import { services } from '@deployer/schema/global/project/deployment'
import { serviceSchedules } from '@deployer/schema/global/runtime/schedule'
import {
    scheduleExecutorOperations,
    scheduleExternalResources,
    type ScheduleExecutorOperationRow,
    type ScheduleExternalResourceRow,
} from '@deployer/schema/global/runtime/schedule-executor'

import { RuntimeDatabasePort, RuntimeDb } from '../../core/database/runtime-db'
import { RuntimeConflict, RuntimeInvalid } from '../../core/runtime.errors'

import type { ExecutorSchedule } from './schedule-executor.rules'

export type ScheduleExecutorRepositoryRequirements =
    RuntimeDb | RuntimeDatabasePort

export type ScheduleScopeRecord = {
    readonly schedule: ExecutorSchedule
    readonly organizationId: string
    readonly projectId: string
}

export type MappingInsertInput = {
    readonly id: string
    readonly scheduleId: string
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly provider: ScheduleExecutorProvider
    readonly clusterId: string
    readonly namespace: string
    readonly externalUid: string | null
    readonly externalName: string | null
    readonly jobName: string
    readonly datacenter: string
    readonly status: ScheduleExecutorMappingStatus
    readonly specHash: string
    readonly lastSyncedAt: string | null
    readonly lastError: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly idempotencyKey: string | null
}

export type MappingPatch = {
    readonly clusterId?: string
    readonly namespace?: string
    readonly datacenter?: string
    readonly jobName?: string
    readonly externalUid?: string | null
    readonly externalName?: string | null
    readonly status?: ScheduleExecutorMappingStatus
    readonly specHash?: string
    readonly lastSyncedAt?: string | null
    readonly lastError?: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly idempotencyKey?: string | null
}

export type OperationInsertInput = {
    readonly id: string
    readonly scheduleId: string
    readonly organizationId: string
    readonly projectId: string
    readonly serviceId: string
    readonly provider: ScheduleExecutorProvider
    readonly operation: ScheduleExecutorOperationAction
    readonly idempotencyKey: string
    readonly requestHash: string
    readonly status: ScheduleExecutorOperationStatus
    readonly externalUid: string | null
    readonly externalName: string | null
    readonly error: string | null
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly detail: Record<string, unknown> | null
    readonly actorId: string
}

export type OperationPatch = {
    readonly status?: ScheduleExecutorOperationStatus
    readonly externalUid?: string | null
    readonly externalName?: string | null
    readonly error?: string | null
    readonly refusalCode?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly detail?: Record<string, unknown> | null
    readonly finishedAt?: string | null
}

export type ScheduleExecutorRepositoryShape = {
    readonly findScheduleScope: (
        scheduleId: string
    ) => Effect.Effect<
        ScheduleScopeRecord | null,
        RuntimeInvalid,
        ScheduleExecutorRepositoryRequirements
    >
    readonly listMappings: (
        organizationId: string,
        scheduleId: string,
        provider?: ScheduleExecutorProvider
    ) => Effect.Effect<
        ScheduleExecutorMapping[],
        RuntimeInvalid,
        ScheduleExecutorRepositoryRequirements
    >
    readonly findMapping: (
        organizationId: string,
        scheduleId: string,
        provider: ScheduleExecutorProvider
    ) => Effect.Effect<
        ScheduleExecutorMapping | null,
        RuntimeInvalid,
        ScheduleExecutorRepositoryRequirements
    >
    readonly findMappingByExternalName: (
        provider: ScheduleExecutorProvider,
        clusterId: string,
        namespace: string,
        jobName: string
    ) => Effect.Effect<
        ScheduleExecutorMapping | null,
        RuntimeInvalid,
        ScheduleExecutorRepositoryRequirements
    >
    readonly insertMapping: (
        input: MappingInsertInput
    ) => Effect.Effect<
        ScheduleExecutorMapping,
        RuntimeConflict | RuntimeInvalid,
        ScheduleExecutorRepositoryRequirements
    >
    readonly updateMapping: (
        organizationId: string,
        scheduleId: string,
        provider: ScheduleExecutorProvider,
        expectedRowVersion: number,
        patch: MappingPatch
    ) => Effect.Effect<
        ScheduleExecutorMapping | null,
        RuntimeInvalid,
        ScheduleExecutorRepositoryRequirements
    >
    readonly findOperation: (
        organizationId: string,
        scheduleId: string,
        operation: ScheduleExecutorOperationAction,
        idempotencyKey: string
    ) => Effect.Effect<
        ScheduleExecutorOperation | null,
        RuntimeInvalid,
        ScheduleExecutorRepositoryRequirements
    >
    readonly insertOperation: (
        input: OperationInsertInput
    ) => Effect.Effect<
        ScheduleExecutorOperation,
        RuntimeConflict | RuntimeInvalid,
        ScheduleExecutorRepositoryRequirements
    >
    readonly updateOperation: (
        organizationId: string,
        id: string,
        patch: OperationPatch
    ) => Effect.Effect<
        ScheduleExecutorOperation | null,
        RuntimeInvalid,
        ScheduleExecutorRepositoryRequirements
    >
    readonly listOperations: (
        organizationId: string,
        scheduleId: string,
        input: {
            readonly provider?: ScheduleExecutorProvider
            readonly limit: number
        }
    ) => Effect.Effect<
        ScheduleExecutorOperation[],
        RuntimeInvalid,
        ScheduleExecutorRepositoryRequirements
    >
}

function messageOf(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    if (typeof cause === 'object' && cause !== null) {
        const message = (cause as { readonly message?: unknown }).message
        if (typeof message === 'string') return message
    }
    return String(cause)
}

function isUniqueViolation(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null) return false
    const code = (cause as { readonly code?: unknown }).code
    if (code === '23505') return true
    return /duplicate key|unique constraint/i.test(messageOf(cause))
}

function iso(value: Date | string | null): string | null {
    if (value === null) return null
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

function isoRequired(value: Date | string): string {
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

function toMapping(row: ScheduleExternalResourceRow): ScheduleExecutorMapping {
    return {
        id: row.id,
        scheduleId: row.scheduleId,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        provider: row.provider,
        clusterId: row.clusterId,
        namespace: row.namespace,
        externalUid: row.externalUid,
        externalName: row.externalName,
        jobName: row.jobName,
        datacenter: row.datacenter,
        status: row.status,
        specHash: row.specHash,
        lastSyncedAt: iso(row.lastSyncedAt),
        lastError: row.lastError,
        refusalCode: row.refusalCode,
        dependency: row.dependency,
        idempotencyKey: row.idempotencyKey,
        rowVersion: row.rowVersion,
        createdAt: isoRequired(row.createdAt),
        updatedAt: isoRequired(row.updatedAt),
    }
}

function toOperation(
    row: ScheduleExecutorOperationRow
): ScheduleExecutorOperation {
    return {
        id: row.id,
        scheduleId: row.scheduleId,
        organizationId: row.organizationId,
        projectId: row.projectId,
        serviceId: row.serviceId,
        provider: row.provider,
        operation: row.operation,
        idempotencyKey: row.idempotencyKey,
        requestHash: row.requestHash,
        status: row.status,
        externalUid: row.externalUid,
        externalName: row.externalName,
        error: row.error,
        refusalCode: row.refusalCode,
        dependency: row.dependency,
        manualPath: row.manualPath,
        detail: row.detail ?? null,
        actorId: row.actorId,
        startedAt: isoRequired(row.startedAt),
        finishedAt: iso(row.finishedAt),
        createdAt: isoRequired(row.createdAt),
        updatedAt: isoRequired(row.updatedAt),
    }
}

function toSchedule(
    row: typeof serviceSchedules.$inferSelect
): ExecutorSchedule {
    return {
        id: row.id,
        serviceId: row.serviceId,
        name: row.name,
        enabled: row.enabled,
        kind: row.scheduleKind,
        expression: row.expression,
        timezone: row.timezone,
        overlap: row.overlap,
        command: row.command,
        steps: row.steps ?? null,
        placement: row.placement,
        retries: row.retries,
        timeoutSeconds: row.timeoutSeconds,
        ttlSeconds: row.ttlSeconds,
        rowVersion: row.rowVersion,
    }
}

function wrap<A, R>(
    label: string,
    effect: Effect.Effect<A, unknown, R>
): Effect.Effect<A, RuntimeInvalid, R> {
    return effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeInvalid({
                    reason: `${label}: ${messageOf(cause)}`,
                })
            )
        )
    )
}

/**
 * Drizzle repository for external schedule mappings and the operation ledger.
 * All reads/writes carry verified organization/schedule scope; conditional
 * updates guard rowVersion for optimistic concurrency.
 */
export class ScheduleExecutorRepository extends Context.Service<
    ScheduleExecutorRepository,
    ScheduleExecutorRepositoryShape
>()('runtime/ScheduleExecutorRepository') {
    static readonly live = class ScheduleExecutorRepositoryImpl implements ScheduleExecutorRepositoryShape {
        findScheduleScope(
            scheduleId: string
        ): ReturnType<ScheduleExecutorRepositoryShape['findScheduleScope']> {
            return wrap(
                'Failed to load schedule scope',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select({
                                schedule: serviceSchedules,
                                organizationId: services.organizationId,
                                projectId: services.projectId,
                            })
                            .from(serviceSchedules)
                            .innerJoin(
                                services,
                                eq(services.id, serviceSchedules.serviceId)
                            )
                            .where(eq(serviceSchedules.id, scheduleId))
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null
                        ? null
                        : {
                              schedule: toSchedule(row.schedule),
                              organizationId: row.organizationId,
                              projectId: row.projectId,
                          }
                })
            )
        }

        listMappings(
            organizationId: string,
            scheduleId: string,
            provider?: ScheduleExecutorProvider
        ): ReturnType<ScheduleExecutorRepositoryShape['listMappings']> {
            return wrap(
                'Failed to list schedule executor mappings',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const conditions = [
                        eq(
                            scheduleExternalResources.organizationId,
                            organizationId
                        ),
                        eq(scheduleExternalResources.scheduleId, scheduleId),
                    ]
                    if (provider !== undefined) {
                        conditions.push(
                            eq(scheduleExternalResources.provider, provider)
                        )
                    }
                    const rows = yield* database.use((db) =>
                        db
                            .select()
                            .from(scheduleExternalResources)
                            .where(and(...conditions))
                            .orderBy(desc(scheduleExternalResources.updatedAt))
                    )
                    return rows.map(toMapping)
                })
            )
        }

        findMapping(
            organizationId: string,
            scheduleId: string,
            provider: ScheduleExecutorProvider
        ): ReturnType<ScheduleExecutorRepositoryShape['findMapping']> {
            return wrap(
                'Failed to read schedule executor mapping',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(scheduleExternalResources)
                            .where(
                                and(
                                    eq(
                                        scheduleExternalResources.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        scheduleExternalResources.scheduleId,
                                        scheduleId
                                    ),
                                    eq(
                                        scheduleExternalResources.provider,
                                        provider
                                    )
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : toMapping(row)
                })
            )
        }

        findMappingByExternalName(
            provider: ScheduleExecutorProvider,
            clusterId: string,
            namespace: string,
            jobName: string
        ): ReturnType<
            ScheduleExecutorRepositoryShape['findMappingByExternalName']
        > {
            return wrap(
                'Failed to look up external schedule resource owner',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(scheduleExternalResources)
                            .where(
                                and(
                                    eq(
                                        scheduleExternalResources.provider,
                                        provider
                                    ),
                                    eq(
                                        scheduleExternalResources.clusterId,
                                        clusterId
                                    ),
                                    eq(
                                        scheduleExternalResources.namespace,
                                        namespace
                                    ),
                                    eq(
                                        scheduleExternalResources.jobName,
                                        jobName
                                    )
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : toMapping(row)
                })
            )
        }

        insertMapping(
            input: MappingInsertInput
        ): ReturnType<ScheduleExecutorRepositoryShape['insertMapping']> {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database
                    .use(async (db) => {
                        const [row] = await db
                            .insert(scheduleExternalResources)
                            .values({
                                id: input.id,
                                scheduleId: input.scheduleId,
                                organizationId: input.organizationId,
                                projectId: input.projectId,
                                serviceId: input.serviceId,
                                provider: input.provider,
                                clusterId: input.clusterId,
                                namespace: input.namespace,
                                externalUid: input.externalUid,
                                externalName: input.externalName,
                                jobName: input.jobName,
                                datacenter: input.datacenter,
                                status: input.status,
                                specHash: input.specHash,
                                lastSyncedAt:
                                    input.lastSyncedAt === null
                                        ? null
                                        : new Date(input.lastSyncedAt),
                                lastError: input.lastError,
                                refusalCode: input.refusalCode,
                                dependency: input.dependency,
                                idempotencyKey: input.idempotencyKey,
                            })
                            .returning()
                        if (row === undefined) {
                            throw new Error('schedule mapping wrote no row')
                        }
                        return toMapping(row)
                    })
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                isUniqueViolation(cause)
                                    ? new RuntimeConflict({
                                          reason: 'A schedule executor mapping already exists for this schedule/provider or external job name',
                                      })
                                    : new RuntimeInvalid({
                                          reason: `Failed to persist schedule executor mapping: ${messageOf(cause)}`,
                                      })
                            )
                        )
                    )
            })
        }

        updateMapping(
            organizationId: string,
            scheduleId: string,
            provider: ScheduleExecutorProvider,
            expectedRowVersion: number,
            patch: MappingPatch
        ): ReturnType<ScheduleExecutorRepositoryShape['updateMapping']> {
            return wrap(
                'Failed to update schedule executor mapping',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [row] = await db
                            .update(scheduleExternalResources)
                            .set({
                                ...(patch.clusterId === undefined
                                    ? {}
                                    : { clusterId: patch.clusterId }),
                                ...(patch.namespace === undefined
                                    ? {}
                                    : { namespace: patch.namespace }),
                                ...(patch.datacenter === undefined
                                    ? {}
                                    : { datacenter: patch.datacenter }),
                                ...(patch.jobName === undefined
                                    ? {}
                                    : { jobName: patch.jobName }),
                                ...(patch.externalUid === undefined
                                    ? {}
                                    : { externalUid: patch.externalUid }),
                                ...(patch.externalName === undefined
                                    ? {}
                                    : { externalName: patch.externalName }),
                                ...(patch.status === undefined
                                    ? {}
                                    : { status: patch.status }),
                                ...(patch.specHash === undefined
                                    ? {}
                                    : { specHash: patch.specHash }),
                                ...(patch.lastSyncedAt === undefined
                                    ? {}
                                    : {
                                          lastSyncedAt:
                                              patch.lastSyncedAt === null
                                                  ? null
                                                  : new Date(
                                                        patch.lastSyncedAt
                                                    ),
                                      }),
                                ...(patch.lastError === undefined
                                    ? {}
                                    : { lastError: patch.lastError }),
                                ...(patch.refusalCode === undefined
                                    ? {}
                                    : { refusalCode: patch.refusalCode }),
                                ...(patch.dependency === undefined
                                    ? {}
                                    : { dependency: patch.dependency }),
                                ...(patch.idempotencyKey === undefined
                                    ? {}
                                    : { idempotencyKey: patch.idempotencyKey }),
                                rowVersion: sql`${scheduleExternalResources.rowVersion} + 1`,
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(
                                        scheduleExternalResources.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        scheduleExternalResources.scheduleId,
                                        scheduleId
                                    ),
                                    eq(
                                        scheduleExternalResources.provider,
                                        provider
                                    ),
                                    eq(
                                        scheduleExternalResources.rowVersion,
                                        expectedRowVersion
                                    )
                                )
                            )
                            .returning()
                        return row === undefined ? null : toMapping(row)
                    })
                })
            )
        }

        findOperation(
            organizationId: string,
            scheduleId: string,
            operation: ScheduleExecutorOperationAction,
            idempotencyKey: string
        ): ReturnType<ScheduleExecutorRepositoryShape['findOperation']> {
            return wrap(
                'Failed to read schedule executor operation',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(scheduleExecutorOperations)
                            .where(
                                and(
                                    eq(
                                        scheduleExecutorOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        scheduleExecutorOperations.scheduleId,
                                        scheduleId
                                    ),
                                    eq(
                                        scheduleExecutorOperations.operation,
                                        operation
                                    ),
                                    eq(
                                        scheduleExecutorOperations.idempotencyKey,
                                        idempotencyKey
                                    )
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : toOperation(row)
                })
            )
        }

        insertOperation(
            input: OperationInsertInput
        ): ReturnType<ScheduleExecutorRepositoryShape['insertOperation']> {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                return yield* database
                    .use(async (db) => {
                        const [row] = await db
                            .insert(scheduleExecutorOperations)
                            .values({
                                id: input.id,
                                scheduleId: input.scheduleId,
                                organizationId: input.organizationId,
                                projectId: input.projectId,
                                serviceId: input.serviceId,
                                provider: input.provider,
                                operation: input.operation,
                                idempotencyKey: input.idempotencyKey,
                                requestHash: input.requestHash,
                                status: input.status,
                                externalUid: input.externalUid,
                                externalName: input.externalName,
                                error: input.error,
                                refusalCode: input.refusalCode,
                                dependency: input.dependency,
                                manualPath: input.manualPath,
                                detail: input.detail,
                                actorId: input.actorId,
                            })
                            .returning()
                        if (row === undefined) {
                            throw new Error('schedule operation wrote no row')
                        }
                        return toOperation(row)
                    })
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                isUniqueViolation(cause)
                                    ? new RuntimeConflict({
                                          reason: 'Idempotency key already exists for this schedule operation',
                                      })
                                    : new RuntimeInvalid({
                                          reason: `Failed to persist schedule executor operation: ${messageOf(cause)}`,
                                      })
                            )
                        )
                    )
            })
        }

        updateOperation(
            organizationId: string,
            id: string,
            patch: OperationPatch
        ): ReturnType<ScheduleExecutorRepositoryShape['updateOperation']> {
            return wrap(
                'Failed to update schedule executor operation',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    return yield* database.use(async (db) => {
                        const [row] = await db
                            .update(scheduleExecutorOperations)
                            .set({
                                ...(patch.status === undefined
                                    ? {}
                                    : { status: patch.status }),
                                ...(patch.externalUid === undefined
                                    ? {}
                                    : { externalUid: patch.externalUid }),
                                ...(patch.externalName === undefined
                                    ? {}
                                    : { externalName: patch.externalName }),
                                ...(patch.error === undefined
                                    ? {}
                                    : { error: patch.error }),
                                ...(patch.refusalCode === undefined
                                    ? {}
                                    : { refusalCode: patch.refusalCode }),
                                ...(patch.dependency === undefined
                                    ? {}
                                    : { dependency: patch.dependency }),
                                ...(patch.manualPath === undefined
                                    ? {}
                                    : { manualPath: patch.manualPath }),
                                ...(patch.detail === undefined
                                    ? {}
                                    : { detail: patch.detail }),
                                ...(patch.finishedAt === undefined
                                    ? {}
                                    : {
                                          finishedAt:
                                              patch.finishedAt === null
                                                  ? null
                                                  : new Date(patch.finishedAt),
                                      }),
                                updatedAt: new Date(),
                            })
                            .where(
                                and(
                                    eq(
                                        scheduleExecutorOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(scheduleExecutorOperations.id, id)
                                )
                            )
                            .returning()
                        return row === undefined ? null : toOperation(row)
                    })
                })
            )
        }

        listOperations(
            organizationId: string,
            scheduleId: string,
            input: {
                readonly provider?: ScheduleExecutorProvider
                readonly limit: number
            }
        ): ReturnType<ScheduleExecutorRepositoryShape['listOperations']> {
            return wrap(
                'Failed to list schedule executor operations',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const conditions = [
                        eq(
                            scheduleExecutorOperations.organizationId,
                            organizationId
                        ),
                        eq(scheduleExecutorOperations.scheduleId, scheduleId),
                    ]
                    if (input.provider !== undefined) {
                        conditions.push(
                            eq(
                                scheduleExecutorOperations.provider,
                                input.provider
                            )
                        )
                    }
                    const rows = yield* database.use((db) =>
                        db
                            .select()
                            .from(scheduleExecutorOperations)
                            .where(and(...conditions))
                            .orderBy(desc(scheduleExecutorOperations.startedAt))
                            .limit(input.limit)
                    )
                    return rows.map(toOperation)
                })
            )
        }
    }
}
