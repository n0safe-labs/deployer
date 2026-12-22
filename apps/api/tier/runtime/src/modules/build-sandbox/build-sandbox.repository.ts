import { and, asc, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    buildAttestations,
    buildSandboxJobs,
    buildWorkers,
    type BuildAttestationInsert,
    type BuildAttestationRow,
    type BuildSandboxJobInsert,
    type BuildWorkerInsert,
} from '@deployer/schema/global/runtime/build-sandbox'

import { RuntimeDb } from '../../core/database/runtime-db'

import {
    BUILD_SANDBOX_STORE_DEPENDENCY,
    BUILD_SANDBOX_STORE_MANUAL_PATH,
    BuildSandboxStoreUnavailable,
} from './build-sandbox.errors'

import type {
    BuildJobCancelRecord,
    BuildJobClaimInput,
    BuildJobCompleteRecord,
    BuildJobFailRecord,
    BuildSandboxRepositoryRequirements,
    BuildSandboxRepositoryShape,
    BuildWorkerClaimInput,
    BuildWorkerHeartbeatPatch,
    BuildWorkerReleaseInput,
} from './build-sandbox.ports'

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

function errorDetail(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}

/**
 * Drizzle implementation of the isolated build sandbox pool store.
 *
 * The database handle is injected through `RuntimeDb` (the runtime's lazy
 * Postgres handle). Job claims use a transaction with `FOR UPDATE SKIP LOCKED`
 * so two dispatchers never lease the same queued job; completion, failure and
 * lease fields are fenced by `lease_owner`.
 */
export class BuildSandboxRepository extends Context.Service<
    BuildSandboxRepository,
    BuildSandboxRepositoryShape
>()('runtime/BuildSandboxRepository') {
    static readonly live = class BuildSandboxRepositoryImpl implements BuildSandboxRepositoryShape {
        private storeError(
            operation: string,
            cause: unknown
        ): BuildSandboxStoreUnavailable {
            if (cause instanceof BuildSandboxStoreUnavailable) return cause
            return new BuildSandboxStoreUnavailable({
                operation,
                reason: `Build sandbox store could not ${operation}: ${errorDetail(cause)}`,
                dependency: BUILD_SANDBOX_STORE_DEPENDENCY,
                manualPath: BUILD_SANDBOX_STORE_MANUAL_PATH,
            })
        }

        private mapStore<A>(
            operation: string,
            effect: Effect.Effect<
                A,
                unknown,
                BuildSandboxRepositoryRequirements
            >
        ): Effect.Effect<
            A,
            BuildSandboxStoreUnavailable,
            BuildSandboxRepositoryRequirements
        > {
            return effect.pipe(
                Effect.mapError((cause) => this.storeError(operation, cause))
            )
        }

        findWorkerByNode(
            organizationId: string,
            nodeId: string
        ): ReturnType<BuildSandboxRepositoryShape['findWorkerByNode']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'findWorkerByNode',
                    database.use(async (db) => {
                        const [row] = await db
                            .select()
                            .from(buildWorkers)
                            .where(
                                and(
                                    eq(
                                        buildWorkers.organizationId,
                                        organizationId
                                    ),
                                    eq(buildWorkers.nodeId, nodeId)
                                )
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        }

        findWorkerById(
            organizationId: string,
            workerId: string
        ): ReturnType<BuildSandboxRepositoryShape['findWorkerById']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'findWorkerById',
                    database.use(async (db) => {
                        const [row] = await db
                            .select()
                            .from(buildWorkers)
                            .where(
                                and(
                                    eq(
                                        buildWorkers.organizationId,
                                        organizationId
                                    ),
                                    eq(buildWorkers.id, workerId)
                                )
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        }

        listWorkers(
            organizationId: string
        ): ReturnType<BuildSandboxRepositoryShape['listWorkers']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'listWorkers',
                    database.use(async (db) => {
                        return db
                            .select()
                            .from(buildWorkers)
                            .where(
                                eq(buildWorkers.organizationId, organizationId)
                            )
                            .orderBy(
                                asc(buildWorkers.nodeId),
                                asc(buildWorkers.id)
                            )
                    })
                )
            })
        }

        upsertWorker(
            values: BuildWorkerInsert
        ): ReturnType<BuildSandboxRepositoryShape['upsertWorker']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                const updatedAt = values.updatedAt ?? new Date()
                return yield* this.mapStore(
                    'upsertWorker',
                    database.use(async (db) => {
                        const [row] = await db
                            .insert(buildWorkers)
                            .values(values)
                            .onConflictDoUpdate({
                                target: [
                                    buildWorkers.organizationId,
                                    buildWorkers.nodeId,
                                ],
                                set: {
                                    memberKind: values.memberKind ?? 'builder',
                                    displayName: values.displayName ?? null,
                                    capabilities: values.capabilities ?? [],
                                    status: values.status ?? 'offline',
                                    rootless: values.rootless ?? true,
                                    buildkitVersion:
                                        values.buildkitVersion ?? null,
                                    endpoint: values.endpoint ?? null,
                                    labels: values.labels ?? {},
                                    maxJobs: values.maxJobs ?? 1,
                                    activeJobs: values.activeJobs ?? 0,
                                    lastHeartbeatAt:
                                        values.lastHeartbeatAt ?? null,
                                    updatedAt,
                                    rowVersion: sql`${buildWorkers.rowVersion} + 1`,
                                },
                            })
                            .returning()
                        if (row === undefined) {
                            throw new Error(
                                'Build worker upsert returned no row'
                            )
                        }
                        return row
                    })
                )
            })
        }

        updateWorkerHeartbeat(
            input: BuildWorkerHeartbeatPatch
        ): ReturnType<BuildSandboxRepositoryShape['updateWorkerHeartbeat']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'updateWorkerHeartbeat',
                    database.use(async (db) => {
                        const [row] = await db
                            .update(buildWorkers)
                            .set({
                                capabilities: [...input.capabilities],
                                status: input.status,
                                activeJobs: input.activeJobs,
                                buildkitVersion: input.buildkitVersion,
                                endpoint: input.endpoint,
                                labels: { ...input.labels },
                                lastHeartbeatAt: input.now,
                                updatedAt: input.now,
                                rowVersion: sql`${buildWorkers.rowVersion} + 1`,
                            })
                            .where(
                                and(
                                    eq(
                                        buildWorkers.organizationId,
                                        input.organizationId
                                    ),
                                    eq(buildWorkers.id, input.workerId),
                                    ne(buildWorkers.status, 'revoked')
                                )
                            )
                            .returning()
                        return row ?? null
                    })
                )
            })
        }

        claimWorkerSlot(
            input: BuildWorkerClaimInput
        ): ReturnType<BuildSandboxRepositoryShape['claimWorkerSlot']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'claimWorkerSlot',
                    database.use(async (db) => {
                        const [row] = await db
                            .update(buildWorkers)
                            .set({
                                activeJobs: sql`${buildWorkers.activeJobs} + 1`,
                                updatedAt: input.now,
                                rowVersion: sql`${buildWorkers.rowVersion} + 1`,
                            })
                            .where(
                                and(
                                    eq(
                                        buildWorkers.organizationId,
                                        input.organizationId
                                    ),
                                    eq(buildWorkers.id, input.workerId),
                                    eq(buildWorkers.status, 'online'),
                                    sql`${buildWorkers.activeJobs} < ${buildWorkers.maxJobs}`
                                )
                            )
                            .returning()
                        return row ?? null
                    })
                )
            })
        }

        releaseWorkerSlot(
            input: BuildWorkerReleaseInput
        ): ReturnType<BuildSandboxRepositoryShape['releaseWorkerSlot']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'releaseWorkerSlot',
                    database.use(async (db) => {
                        const [row] = await db
                            .update(buildWorkers)
                            .set({
                                activeJobs: sql`GREATEST(${buildWorkers.activeJobs} - 1, 0)`,
                                updatedAt: input.now,
                                rowVersion: sql`${buildWorkers.rowVersion} + 1`,
                            })
                            .where(
                                and(
                                    eq(
                                        buildWorkers.organizationId,
                                        input.organizationId
                                    ),
                                    eq(buildWorkers.id, input.workerId),
                                    sql`${buildWorkers.activeJobs} > 0`
                                )
                            )
                            .returning()
                        return row ?? null
                    })
                )
            })
        }

        findJobByAttempt(
            organizationId: string,
            buildAttemptId: string
        ): ReturnType<BuildSandboxRepositoryShape['findJobByAttempt']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'findJobByAttempt',
                    database.use(async (db) => {
                        const [row] = await db
                            .select()
                            .from(buildSandboxJobs)
                            .where(
                                and(
                                    eq(
                                        buildSandboxJobs.organizationId,
                                        organizationId
                                    ),
                                    eq(
                                        buildSandboxJobs.buildAttemptId,
                                        buildAttemptId
                                    )
                                )
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        }

        findJobById(
            organizationId: string,
            jobId: string
        ): ReturnType<BuildSandboxRepositoryShape['findJobById']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'findJobById',
                    database.use(async (db) => {
                        const [row] = await db
                            .select()
                            .from(buildSandboxJobs)
                            .where(
                                and(
                                    eq(
                                        buildSandboxJobs.organizationId,
                                        organizationId
                                    ),
                                    eq(buildSandboxJobs.id, jobId)
                                )
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        }

        insertJob(
            values: BuildSandboxJobInsert
        ): ReturnType<BuildSandboxRepositoryShape['insertJob']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'insertJob',
                    database.use(async (db) => {
                        const [row] = await db
                            .insert(buildSandboxJobs)
                            .values(values)
                            .returning()
                        if (row === undefined) {
                            throw new Error('Build job insert returned no row')
                        }
                        return row
                    })
                )
            })
        }

        findNextQueuedJob(
            organizationId: string
        ): ReturnType<BuildSandboxRepositoryShape['findNextQueuedJob']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'findNextQueuedJob',
                    database.use(async (db) => {
                        const [row] = await db
                            .select()
                            .from(buildSandboxJobs)
                            .where(
                                and(
                                    eq(
                                        buildSandboxJobs.organizationId,
                                        organizationId
                                    ),
                                    eq(buildSandboxJobs.status, 'queued')
                                )
                            )
                            .orderBy(
                                desc(buildSandboxJobs.priority),
                                asc(buildSandboxJobs.createdAt),
                                asc(buildSandboxJobs.id)
                            )
                            .limit(1)
                        return row ?? null
                    })
                )
            })
        }

        claimNextQueuedJob(
            input: BuildJobClaimInput
        ): ReturnType<BuildSandboxRepositoryShape['claimNextQueuedJob']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'claimNextQueuedJob',
                    database.transaction(
                        database.use(async (tx) => {
                            const where =
                                input.jobId === undefined
                                    ? and(
                                          eq(
                                              buildSandboxJobs.organizationId,
                                              input.organizationId
                                          ),
                                          eq(buildSandboxJobs.status, 'queued')
                                      )
                                    : and(
                                          eq(
                                              buildSandboxJobs.organizationId,
                                              input.organizationId
                                          ),
                                          eq(buildSandboxJobs.status, 'queued'),
                                          eq(buildSandboxJobs.id, input.jobId)
                                      )
                            const [candidate] = await tx
                                .select()
                                .from(buildSandboxJobs)
                                .where(where)
                                .orderBy(
                                    desc(buildSandboxJobs.priority),
                                    asc(buildSandboxJobs.createdAt),
                                    asc(buildSandboxJobs.id)
                                )
                                .limit(1)
                                .for('update', { skipLocked: true })
                            if (candidate === undefined) return null
                            const [updated] = await tx
                                .update(buildSandboxJobs)
                                .set({
                                    status: 'dispatched',
                                    workerId: input.workerId,
                                    leaseOwner: input.leaseOwner,
                                    leaseExpiresAt: input.leaseExpiresAt,
                                    attempts: input.attempt,
                                    updatedAt: input.now,
                                    rowVersion: sql`${buildSandboxJobs.rowVersion} + 1`,
                                })
                                .where(
                                    and(
                                        eq(buildSandboxJobs.id, candidate.id),
                                        eq(buildSandboxJobs.status, 'queued')
                                    )
                                )
                                .returning()
                            return updated ?? null
                        })
                    )
                )
            })
        }

        completeJob(
            input: BuildJobCompleteRecord
        ): ReturnType<BuildSandboxRepositoryShape['completeJob']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'completeJob',
                    database.transaction(
                        database.use(async (tx) => {
                            const [updated] = await tx
                                .update(buildSandboxJobs)
                                .set({
                                    status: 'succeeded',
                                    result: input.result,
                                    errorCode: null,
                                    errorMessage: null,
                                    leaseOwner: null,
                                    leaseExpiresAt: null,
                                    updatedAt: input.now,
                                    rowVersion: sql`${buildSandboxJobs.rowVersion} + 1`,
                                })
                                .where(
                                    and(
                                        eq(
                                            buildSandboxJobs.organizationId,
                                            input.organizationId
                                        ),
                                        eq(buildSandboxJobs.id, input.jobId),
                                        eq(
                                            buildSandboxJobs.leaseOwner,
                                            input.leaseOwner
                                        ),
                                        inArray(buildSandboxJobs.status, [
                                            'dispatched',
                                            'running',
                                        ]),
                                        gt(
                                            buildSandboxJobs.leaseExpiresAt,
                                            input.now
                                        )
                                    )
                                )
                                .returning()
                            if (updated === undefined) return null
                            await tx.insert(buildAttestations).values({
                                ...input.attestation,
                                organizationId: input.organizationId,
                                jobId: input.jobId,
                            })
                            return updated
                        })
                    )
                )
            })
        }

        failJob(
            input: BuildJobFailRecord
        ): ReturnType<BuildSandboxRepositoryShape['failJob']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'failJob',
                    database.use(async (db) => {
                        const [row] = await db
                            .update(buildSandboxJobs)
                            .set({
                                status: 'failed',
                                errorCode: input.errorCode,
                                errorMessage: input.errorMessage,
                                result: null,
                                leaseOwner: null,
                                leaseExpiresAt: null,
                                updatedAt: input.now,
                                rowVersion: sql`${buildSandboxJobs.rowVersion} + 1`,
                            })
                            .where(
                                and(
                                    eq(
                                        buildSandboxJobs.organizationId,
                                        input.organizationId
                                    ),
                                    eq(buildSandboxJobs.id, input.jobId),
                                    eq(
                                        buildSandboxJobs.leaseOwner,
                                        input.leaseOwner
                                    ),
                                    inArray(buildSandboxJobs.status, [
                                        'dispatched',
                                        'running',
                                    ]),
                                    gt(
                                        buildSandboxJobs.leaseExpiresAt,
                                        input.now
                                    )
                                )
                            )
                            .returning()
                        return row ?? null
                    })
                )
            })
        }

        cancelJob(
            input: BuildJobCancelRecord
        ): ReturnType<BuildSandboxRepositoryShape['cancelJob']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'cancelJob',
                    database.use(async (db) => {
                        const [row] = await db
                            .update(buildSandboxJobs)
                            .set({
                                status: 'cancelled',
                                errorCode: 'cancelled',
                                errorMessage: input.reason,
                                leaseOwner: null,
                                leaseExpiresAt: null,
                                updatedAt: input.now,
                                rowVersion: sql`${buildSandboxJobs.rowVersion} + 1`,
                            })
                            .where(
                                and(
                                    eq(
                                        buildSandboxJobs.organizationId,
                                        input.organizationId
                                    ),
                                    eq(buildSandboxJobs.id, input.jobId),
                                    inArray(buildSandboxJobs.status, [
                                        'queued',
                                        'dispatched',
                                        'running',
                                    ])
                                )
                            )
                            .returning()
                        return row ?? null
                    })
                )
            })
        }

        createAttestation(
            values: BuildAttestationInsert
        ): ReturnType<BuildSandboxRepositoryShape['createAttestation']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'createAttestation',
                    database.use(async (db) => {
                        try {
                            const [row] = await db
                                .insert(buildAttestations)
                                .values(values)
                                .returning()
                            if (row === undefined) {
                                throw new Error(
                                    'Build attestation insert returned no row'
                                )
                            }
                            return row
                        } catch (cause) {
                            if (isUniqueViolation(cause)) {
                                throw new Error(
                                    'Build attestation already exists for this job'
                                )
                            }
                            throw cause
                        }
                    })
                )
            })
        }

        getAttestationByJob(
            organizationId: string,
            jobId: string
        ): ReturnType<BuildSandboxRepositoryShape['getAttestationByJob']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* RuntimeDb
                return yield* this.mapStore(
                    'getAttestationByJob',
                    database.use(async (db) => {
                        const [row] = await db
                            .select()
                            .from(buildAttestations)
                            .where(
                                and(
                                    eq(
                                        buildAttestations.organizationId,
                                        organizationId
                                    ),
                                    eq(buildAttestations.jobId, jobId)
                                )
                            )
                            .limit(1)
                        return (row as BuildAttestationRow | undefined) ?? null
                    })
                )
            })
        }
    }
}
