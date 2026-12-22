import { and, count, desc, eq, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    composeStackOperations,
    composeStacks,
    type ComposeStackOperationRow,
    type ComposeStackRow,
} from '@deployer/schema/global/runtime/compose-stack'
import type {
    ComposeStack,
    ComposeStackList,
    ComposeStackListQuery,
    ComposeStackOperation,
    ComposeStackOperationStatus,
    ComposeStackOrigin,
    ComposeStackServiceResult,
    ComposeStackSourceKind,
    ComposeStackStatus,
} from '@deployer/runtime-contracts/modules/docker/stacks/schemas'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import {
    RuntimeConflict,
    RuntimeInvalid,
} from '../../../../core/runtime.errors'
import { ComposeStackStore } from './compose-stack.store'

import type {
    ComposeStackInsert,
    ComposeStackOperationInsert,
    ComposeStackOperationPatch,
    ComposeStackPatch,
    ComposeStackStoreShape,
} from './compose-stack.store'

type DatabaseRequirements = RuntimeDb | RuntimeDatabasePort

function iso(value: Date | string | null): string | null {
    if (value === null) return null
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

function isoTimestamp(value: Date | string): string {
    return value instanceof Date
        ? value.toISOString()
        : new Date(value).toISOString()
}

function messageOf(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    if (typeof cause === 'object' && cause !== null) {
        const text = (cause as { message?: unknown }).message
        if (typeof text === 'string') return text
    }
    return String(cause)
}

function isUniqueViolation(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null) return false
    const code = (cause as { code?: unknown }).code
    if (code === '23505') return true
    return /duplicate key|unique constraint/i.test(messageOf(cause))
}

function mapStack(row: ComposeStackRow): ComposeStack {
    return {
        id: row.id,
        projectId: row.projectId,
        environment: row.environment,
        name: row.name,
        origin: row.origin as ComposeStackOrigin,
        composePath: row.composePath,
        composeContent: row.composeContent,
        composeHash: row.composeHash,
        deployedHash: row.deployedHash,
        profiles: Array.isArray(row.profiles) ? [...row.profiles] : [],
        envRefs: Array.isArray(row.envRefs) ? [...row.envRefs] : [],
        sourceKind: row.sourceKind as ComposeStackSourceKind,
        sourceProvider: row.sourceProvider,
        sourceConnectionId: row.sourceConnectionId,
        sourceRepository: row.sourceRepository,
        sourceBranch: row.sourceBranch,
        sourcePath: row.sourcePath,
        sourceCommit: row.sourceCommit,
        status: row.status as ComposeStackStatus,
        lastOperationId: row.lastOperationId,
        lastError: row.lastError,
        rowVersion: row.rowVersion,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: isoTimestamp(row.createdAt),
        updatedAt: isoTimestamp(row.updatedAt),
    }
}

function mapOperation(row: ComposeStackOperationRow): ComposeStackOperation {
    return {
        id: row.id,
        stackId: row.stackId,
        action: row.action as ComposeStackOperation['action'],
        status: row.status as ComposeStackOperationStatus,
        idempotencyKey: row.idempotencyKey,
        actorId: row.actorId,
        actorLabel: row.actorLabel,
        serviceResults: (row.serviceResults ?? {}) as Record<
            string,
            ComposeStackServiceResult
        >,
        errorCode: row.errorCode,
        errorMessage: row.errorMessage,
        logExcerpt: row.logExcerpt,
        startedAt: isoTimestamp(row.startedAt),
        finishedAt: iso(row.finishedAt),
        createdAt: isoTimestamp(row.createdAt),
        updatedAt: isoTimestamp(row.updatedAt),
    }
}

function wrap<A>(
    label: string,
    effect: Effect.Effect<A, unknown, DatabaseRequirements>
): Effect.Effect<A, RuntimeInvalid, DatabaseRequirements> {
    return effect.pipe(
        Effect.catch((cause) =>
            Effect.fail(
                new RuntimeInvalid({ reason: `${label}: ${messageOf(cause)}` })
            )
        )
    )
}

/**
 * Drizzle implementation of the compose stack lifecycle store. Every read and
 * write carries `organization_id` from the caller's request tenant.
 */
export class ComposeStackRepository extends ComposeStackStore {
    static readonly live = class ComposeStackRepositoryImpl implements ComposeStackStoreShape {
        list(
            organizationId: string,
            query: ComposeStackListQuery
        ): Effect.Effect<
            ComposeStackList,
            RuntimeInvalid,
            DatabaseRequirements
        > {
            return wrap(
                'Failed to list compose stacks',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const conditions = [
                        eq(composeStacks.organizationId, organizationId),
                    ]
                    if (query.projectId !== undefined) {
                        conditions.push(
                            eq(composeStacks.projectId, query.projectId)
                        )
                    }
                    if (query.environment !== undefined) {
                        conditions.push(
                            eq(composeStacks.environment, query.environment)
                        )
                    }
                    if (query.status !== undefined) {
                        conditions.push(eq(composeStacks.status, query.status))
                    }
                    const where = and(...conditions)
                    const result = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(composeStacks)
                            .where(where)
                            .orderBy(desc(composeStacks.updatedAt))
                            .limit(query.limit)
                            .offset(query.offset)
                        const totals = await db
                            .select({ total: count() })
                            .from(composeStacks)
                            .where(where)
                        return { rows, total: Number(totals[0]?.total ?? 0) }
                    })
                    return {
                        items: result.rows.map((row) => {
                            const stack = mapStack(row)
                            const {
                                composeContent: _content,
                                envRefs: _refs,
                                ...summary
                            } = stack
                            return summary
                        }),
                        total: result.total,
                        limit: query.limit,
                        offset: query.offset,
                    }
                })
            )
        }

        get(
            organizationId: string,
            stackId: string
        ): Effect.Effect<
            ComposeStack | null,
            RuntimeInvalid,
            DatabaseRequirements
        > {
            return wrap(
                'Failed to read compose stack',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(composeStacks)
                            .where(
                                and(
                                    eq(
                                        composeStacks.organizationId,
                                        organizationId
                                    ),
                                    eq(composeStacks.id, stackId)
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : mapStack(row)
                })
            )
        }

        findByName(
            organizationId: string,
            projectId: string,
            environment: string,
            name: string
        ): Effect.Effect<
            ComposeStack | null,
            RuntimeInvalid,
            DatabaseRequirements
        > {
            return wrap(
                'Failed to look up compose stack by name',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(composeStacks)
                            .where(
                                and(
                                    eq(
                                        composeStacks.organizationId,
                                        organizationId
                                    ),
                                    eq(composeStacks.projectId, projectId),
                                    eq(composeStacks.environment, environment),
                                    eq(composeStacks.name, name)
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : mapStack(row)
                })
            )
        }

        insertStack(
            input: ComposeStackInsert
        ): Effect.Effect<
            ComposeStack,
            RuntimeConflict | RuntimeInvalid,
            DatabaseRequirements
        > {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database
                    .use(async (db) => {
                        const rows = await db
                            .insert(composeStacks)
                            .values({
                                id: input.id,
                                organizationId: input.organizationId,
                                projectId: input.projectId,
                                environment: input.environment,
                                name: input.name,
                                origin: input.origin,
                                composePath: input.composePath,
                                composeContent: input.composeContent,
                                composeHash: input.composeHash,
                                deployedHash: input.deployedHash,
                                profiles: [...input.profiles],
                                envRefs: [...input.envRefs],
                                sourceKind: input.sourceKind,
                                sourceProvider: input.sourceProvider,
                                sourceConnectionId: input.sourceConnectionId,
                                sourceRepository: input.sourceRepository,
                                sourceBranch: input.sourceBranch,
                                sourcePath: input.sourcePath,
                                sourceCommit: input.sourceCommit,
                                status: input.status,
                                lastOperationId: input.lastOperationId,
                                lastError: input.lastError,
                                createdBy: input.createdBy,
                                updatedBy: input.updatedBy,
                            })
                            .returning()
                        return rows[0]
                    })
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                isUniqueViolation(cause)
                                    ? new RuntimeConflict({
                                          reason: 'A compose stack with this project, environment and name already exists',
                                      })
                                    : new RuntimeInvalid({
                                          reason: `Failed to insert compose stack: ${messageOf(cause)}`,
                                      })
                            )
                        )
                    )
                if (row === undefined) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'Compose stack insert returned no row',
                        })
                    )
                }
                return mapStack(row)
            })
        }

        updateStack(
            organizationId: string,
            stackId: string,
            expectedRowVersion: number,
            patch: ComposeStackPatch
        ): Effect.Effect<
            ComposeStack | null,
            RuntimeInvalid,
            DatabaseRequirements
        > {
            return wrap(
                'Failed to update compose stack',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const values: Partial<typeof composeStacks.$inferInsert> = {
                        rowVersion:
                            sql`${composeStacks.rowVersion} + 1` as unknown as number,
                        updatedBy: patch.updatedBy,
                        updatedAt: new Date(),
                    }
                    if (patch.name !== undefined) values.name = patch.name
                    if (patch.composePath !== undefined)
                        values.composePath = patch.composePath
                    if (patch.composeContent !== undefined)
                        values.composeContent = patch.composeContent
                    if (patch.composeHash !== undefined)
                        values.composeHash = patch.composeHash
                    if (patch.deployedHash !== undefined)
                        values.deployedHash = patch.deployedHash
                    if (patch.profiles !== undefined)
                        values.profiles = [...patch.profiles]
                    if (patch.envRefs !== undefined)
                        values.envRefs = [...patch.envRefs]
                    if (patch.sourceProvider !== undefined)
                        values.sourceProvider = patch.sourceProvider
                    if (patch.sourceConnectionId !== undefined)
                        values.sourceConnectionId = patch.sourceConnectionId
                    if (patch.sourceRepository !== undefined)
                        values.sourceRepository = patch.sourceRepository
                    if (patch.sourceBranch !== undefined)
                        values.sourceBranch = patch.sourceBranch
                    if (patch.sourcePath !== undefined)
                        values.sourcePath = patch.sourcePath
                    if (patch.sourceCommit !== undefined)
                        values.sourceCommit = patch.sourceCommit
                    if (patch.status !== undefined) values.status = patch.status
                    if (patch.lastOperationId !== undefined)
                        values.lastOperationId = patch.lastOperationId
                    if (patch.lastError !== undefined)
                        values.lastError = patch.lastError
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .update(composeStacks)
                            .set(values)
                            .where(
                                and(
                                    eq(
                                        composeStacks.organizationId,
                                        organizationId
                                    ),
                                    eq(composeStacks.id, stackId),
                                    eq(
                                        composeStacks.rowVersion,
                                        expectedRowVersion
                                    )
                                )
                            )
                            .returning()
                        return rows[0] ?? null
                    })
                    return row === null ? null : mapStack(row)
                })
            )
        }

        getOperation(
            organizationId: string,
            operationId: string
        ): Effect.Effect<
            ComposeStackOperation | null,
            RuntimeInvalid,
            DatabaseRequirements
        > {
            return wrap(
                'Failed to read compose stack operation',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(composeStackOperations)
                            .where(
                                and(
                                    eq(
                                        composeStackOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(composeStackOperations.id, operationId)
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : mapOperation(row)
                })
            )
        }

        findOperationByKey(
            organizationId: string,
            stackId: string,
            idempotencyKey: string
        ): Effect.Effect<
            ComposeStackOperation | null,
            RuntimeInvalid,
            DatabaseRequirements
        > {
            return wrap(
                'Failed to read compose stack operation by idempotency key',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(composeStackOperations)
                            .where(
                                and(
                                    eq(
                                        composeStackOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(composeStackOperations.stackId, stackId),
                                    eq(
                                        composeStackOperations.idempotencyKey,
                                        idempotencyKey
                                    )
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : mapOperation(row)
                })
            )
        }

        findActiveOperation(
            organizationId: string,
            stackId: string
        ): Effect.Effect<
            ComposeStackOperation | null,
            RuntimeInvalid,
            DatabaseRequirements
        > {
            return wrap(
                'Failed to read active compose stack operation',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select()
                            .from(composeStackOperations)
                            .where(
                                and(
                                    eq(
                                        composeStackOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(composeStackOperations.stackId, stackId),
                                    eq(composeStackOperations.status, 'running')
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row === null ? null : mapOperation(row)
                })
            )
        }

        getOperationFingerprint(
            organizationId: string,
            operationId: string
        ): Effect.Effect<string | null, RuntimeInvalid, DatabaseRequirements> {
            return wrap(
                'Failed to read compose stack operation fingerprint',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .select({
                                fingerprint:
                                    composeStackOperations.requestFingerprint,
                            })
                            .from(composeStackOperations)
                            .where(
                                and(
                                    eq(
                                        composeStackOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(composeStackOperations.id, operationId)
                                )
                            )
                            .limit(1)
                        return rows[0] ?? null
                    })
                    return row?.fingerprint ?? null
                })
            )
        }

        listOperations(
            organizationId: string,
            stackId: string,
            limit: number
        ): Effect.Effect<
            ComposeStackOperation[],
            RuntimeInvalid,
            DatabaseRequirements
        > {
            return wrap(
                'Failed to list compose stack operations',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const rows = yield* database.use(async (db) =>
                        db
                            .select()
                            .from(composeStackOperations)
                            .where(
                                and(
                                    eq(
                                        composeStackOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(composeStackOperations.stackId, stackId)
                                )
                            )
                            .orderBy(desc(composeStackOperations.createdAt))
                            .limit(limit)
                    )
                    return rows.map(mapOperation)
                })
            )
        }

        insertOperation(
            input: ComposeStackOperationInsert
        ): Effect.Effect<
            ComposeStackOperation,
            RuntimeConflict | RuntimeInvalid,
            DatabaseRequirements
        > {
            return Effect.gen(function* () {
                const database = yield* RuntimeDb
                const row = yield* database
                    .use(async (db) => {
                        const rows = await db
                            .insert(composeStackOperations)
                            .values({
                                id: input.id,
                                stackId: input.stackId,
                                organizationId: input.organizationId,
                                action: input.action,
                                status: input.status,
                                idempotencyKey: input.idempotencyKey,
                                requestFingerprint:
                                    input.requestFingerprint ?? null,
                                actorId: input.actorId,
                                actorLabel: input.actorLabel,
                                serviceResults: {
                                    ...(input.serviceResults ?? {}),
                                },
                                errorCode: input.errorCode ?? null,
                                errorMessage: input.errorMessage ?? null,
                                logExcerpt: input.logExcerpt ?? null,
                                startedAt:
                                    input.startedAt === undefined ||
                                    input.startedAt === null
                                        ? new Date()
                                        : new Date(input.startedAt),
                                finishedAt:
                                    input.finishedAt === undefined ||
                                    input.finishedAt === null
                                        ? null
                                        : new Date(input.finishedAt),
                            })
                            .returning()
                        return rows[0]
                    })
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                isUniqueViolation(cause)
                                    ? new RuntimeConflict({
                                          reason: 'Compose stack operation conflicts with an active operation or idempotency key',
                                      })
                                    : new RuntimeInvalid({
                                          reason: `Failed to insert compose stack operation: ${messageOf(cause)}`,
                                      })
                            )
                        )
                    )
                if (row === undefined) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'Compose stack operation insert returned no row',
                        })
                    )
                }
                return mapOperation(row)
            })
        }

        updateOperation(
            organizationId: string,
            operationId: string,
            patch: ComposeStackOperationPatch
        ): Effect.Effect<
            ComposeStackOperation | null,
            RuntimeInvalid,
            DatabaseRequirements
        > {
            return wrap(
                'Failed to update compose stack operation',
                Effect.gen(function* () {
                    const database = yield* RuntimeDb
                    const values: Partial<
                        typeof composeStackOperations.$inferInsert
                    > = {
                        updatedAt: new Date(),
                    }
                    if (patch.status !== undefined) values.status = patch.status
                    if (patch.serviceResults !== undefined) {
                        values.serviceResults = { ...patch.serviceResults }
                    }
                    if (patch.errorCode !== undefined)
                        values.errorCode = patch.errorCode
                    if (patch.errorMessage !== undefined)
                        values.errorMessage = patch.errorMessage
                    if (patch.logExcerpt !== undefined)
                        values.logExcerpt = patch.logExcerpt
                    if (patch.finishedAt !== undefined) {
                        values.finishedAt =
                            patch.finishedAt === null
                                ? null
                                : new Date(patch.finishedAt)
                    }
                    const row = yield* database.use(async (db) => {
                        const rows = await db
                            .update(composeStackOperations)
                            .set(values)
                            .where(
                                and(
                                    eq(
                                        composeStackOperations.organizationId,
                                        organizationId
                                    ),
                                    eq(composeStackOperations.id, operationId)
                                )
                            )
                            .returning()
                        return rows[0] ?? null
                    })
                    return row === null ? null : mapOperation(row)
                })
            )
        }
    }
}
