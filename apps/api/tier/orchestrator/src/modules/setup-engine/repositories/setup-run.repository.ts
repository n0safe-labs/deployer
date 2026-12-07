import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    setupRun,
    setupRunOperation,
    setupRunStep,
    type SetupRunOperationRow,
    type SetupRunRow,
    type SetupRunStepRow,
} from '@deployer/nest-schema/local'
import type {
    LocalDatabaseError,
    LocalDatabaseShape,
} from '@deployer/node-state'

export type NewSetupRun = typeof setupRun.$inferInsert
export type SetupRunPatch = Partial<Omit<NewSetupRun, 'runId'>>
export type NewSetupRunOperation = typeof setupRunOperation.$inferInsert
export type SetupRunOperationPatch = Partial<
    Omit<NewSetupRunOperation, 'operationId'>
>
export type NewSetupRunStep = typeof setupRunStep.$inferInsert

export type SetupRunRepositoryShape = {
    /** The most recently touched run, or null before setup ever started. */
    readonly latest: () => Effect.Effect<SetupRunRow | null, LocalDatabaseError>
    readonly find: (
        runId: string
    ) => Effect.Effect<SetupRunRow | null, LocalDatabaseError>
    readonly create: (
        row: NewSetupRun
    ) => Effect.Effect<SetupRunRow, LocalDatabaseError>
    readonly update: (
        runId: string,
        patch: SetupRunPatch
    ) => Effect.Effect<SetupRunRow | null, LocalDatabaseError>
    readonly findOperation: (
        operationId: string
    ) => Effect.Effect<SetupRunOperationRow | null, LocalDatabaseError>
    readonly createOperation: (
        row: NewSetupRunOperation
    ) => Effect.Effect<SetupRunOperationRow, LocalDatabaseError>
    readonly updateOperation: (
        operationId: string,
        patch: SetupRunOperationPatch
    ) => Effect.Effect<SetupRunOperationRow | null, LocalDatabaseError>
    readonly listSteps: (
        runId: string
    ) => Effect.Effect<SetupRunStepRow[], LocalDatabaseError>
    readonly upsertStep: (
        row: NewSetupRunStep
    ) => Effect.Effect<SetupRunStepRow, LocalDatabaseError>
}

const now = (): string => new Date().toISOString()

/**
 * The Drizzle-only home of the setup journal.
 *
 * The journal is not the decision source — `node_config.setupState` remains
 * that — but it is what makes a run honest across a browser/CLI disconnect and
 * across a process restart. Every method is a plain table operation; the state
 * rules live in `SetupRunService`.
 */
class SetupRunRepositoryImpl implements SetupRunRepositoryShape {
    constructor(private readonly database: LocalDatabaseShape) {}

    latest(): ReturnType<SetupRunRepositoryShape['latest']> {
        return this.database.use('read latest setup_run', (db) => {
            return (
                db
                    .select()
                    .from(setupRun)
                    .orderBy(desc(setupRun.updatedAt), desc(setupRun.createdAt))
                    .limit(1)
                    .all()[0] ?? null
            )
        })
    }

    find(runId: string): ReturnType<SetupRunRepositoryShape['find']> {
        return this.database.use('read setup_run', (db) => {
            return (
                db
                    .select()
                    .from(setupRun)
                    .where(eq(setupRun.runId, runId))
                    .limit(1)
                    .all()[0] ?? null
            )
        })
    }

    create(row: NewSetupRun): ReturnType<SetupRunRepositoryShape['create']> {
        return Effect.gen({ self: this }, function* () {
            const timestamp = now()
            yield* this.database.use('create setup_run', (db) => {
                db.insert(setupRun)
                    .values({
                        ...row,
                        createdAt: row.createdAt,
                        updatedAt: timestamp,
                    })
                    .run()
            })
            const created = yield* this.find(row.runId)
            if (created === null) {
                return yield* Effect.die(
                    new Error('setup_run was inserted but not found')
                )
            }
            return created
        })
    }

    update(
        runId: string,
        patch: SetupRunPatch
    ): ReturnType<SetupRunRepositoryShape['update']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.database.use('update setup_run', (db) => {
                db.update(setupRun)
                    .set({ ...patch, updatedAt: now() })
                    .where(eq(setupRun.runId, runId))
                    .run()
            })
            return yield* this.find(runId)
        })
    }

    findOperation(
        operationId: string
    ): ReturnType<SetupRunRepositoryShape['findOperation']> {
        return this.database.use('read setup_run_operation', (db) => {
            return (
                db
                    .select()
                    .from(setupRunOperation)
                    .where(eq(setupRunOperation.operationId, operationId))
                    .limit(1)
                    .all()[0] ?? null
            )
        })
    }

    createOperation(
        row: NewSetupRunOperation
    ): ReturnType<SetupRunRepositoryShape['createOperation']> {
        return Effect.gen({ self: this }, function* () {
            const timestamp = now()
            yield* this.database.use('create setup_run_operation', (db) => {
                db.insert(setupRunOperation)
                    .values({
                        ...row,
                        createdAt: row.createdAt,
                        updatedAt: timestamp,
                    })
                    .run()
            })
            const created = yield* this.findOperation(row.operationId)
            if (created === null) {
                return yield* Effect.die(
                    new Error('setup_run_operation was inserted but not found')
                )
            }
            return created
        })
    }

    updateOperation(
        operationId: string,
        patch: SetupRunOperationPatch
    ): ReturnType<SetupRunRepositoryShape['updateOperation']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.database.use('update setup_run_operation', (db) => {
                db.update(setupRunOperation)
                    .set({ ...patch, updatedAt: now() })
                    .where(eq(setupRunOperation.operationId, operationId))
                    .run()
            })
            return yield* this.findOperation(operationId)
        })
    }

    listSteps(runId: string): ReturnType<SetupRunRepositoryShape['listSteps']> {
        return this.database.use('read setup_run_step', (db) => {
            return db
                .select()
                .from(setupRunStep)
                .where(eq(setupRunStep.runId, runId))
                .orderBy(setupRunStep.seq)
                .all()
        })
    }

    upsertStep(
        row: NewSetupRunStep
    ): ReturnType<SetupRunRepositoryShape['upsertStep']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.database.use('upsert setup_run_step', (db) => {
                db.insert(setupRunStep)
                    .values(row)
                    .onConflictDoUpdate({
                        target: setupRunStep.id,
                        set: {
                            status: row.status ?? 'pending',
                            logs: row.logs ?? null,
                            durationMs: row.durationMs ?? null,
                            error: row.error ?? null,
                            seq: row.seq ?? 0,
                        },
                    })
                    .run()
            })
            const stored = yield* this.database.use(
                'read setup_run_step',
                (db) =>
                    db
                        .select()
                        .from(setupRunStep)
                        .where(eq(setupRunStep.id, row.id))
                        .limit(1)
                        .all()[0] ?? null
            )
            if (stored === null) {
                return yield* Effect.die(
                    new Error('setup_run_step was upserted but not found')
                )
            }
            return stored
        })
    }
}

/** The setup journal: `setup_run` / `setup_run_step` / `setup_run_operation`. */
export class SetupRunRepository extends Context.Service<
    SetupRunRepository,
    SetupRunRepositoryShape
>()('orchestrator/SetupRunRepository') {
    static readonly live = SetupRunRepositoryImpl
}
