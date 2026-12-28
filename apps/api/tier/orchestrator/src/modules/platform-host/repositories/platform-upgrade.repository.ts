import { desc, eq, sql, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    OrchestratorAppliedMigrationJournal,
    OrchestratorUpgradePreflight,
    OrchestratorUpgradeRunMirrorInput,
    OrchestratorUpgradeRunPatch,
    OrchestratorUpgradeRunRecord,
    OrchestratorUpgradeRunUpsertInput,
    OrchestratorUpgradeRunsOutput,
    OrchestratorUpgradeStep,
} from '@deployer/orchestrator-contracts'
import {
    upgradeRuns,
    type UpgradeRunInsert,
    type UpgradeRunPreflightRecord,
    type UpgradeRunRow,
    type UpgradeRunStatus,
    type UpgradeRunStepRecord,
} from '@deployer/schema/global/platform/upgrade-run'
import {
    PlatformDatabasePort,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

const MIGRATION_JOURNAL = 'drizzle.__drizzle_migrations'

const stepRecord = (step: OrchestratorUpgradeStep): UpgradeRunStepRecord => ({
    id: step.id,
    label: step.label,
    state: step.state,
    detail: step.detail,
    // The contract exposes the observed state, not per-step timestamps. The
    // table keeps the columns for a future writer and writes NULL today.
    startedAt: null,
    finishedAt: null,
})

const toRecord = (row: UpgradeRunRow): OrchestratorUpgradeRunRecord => ({
    id: row.id,
    planId: row.planId,
    operationId: row.operationId,
    status: row.status,
    channel: row.channel,
    currentVersion: row.currentVersion,
    targetVersion: row.targetVersion,
    imageSource: row.imageSource,
    preflight: {
        ready: row.preflight.ready,
        currentVersion: row.preflight.currentVersion,
        targetVersion: row.preflight.targetVersion,
        checks: row.preflight.checks.map((check) => ({
            id: check.id,
            label: check.label,
            outcome: check.outcome,
            detail: check.detail,
            fix: check.fix,
        })),
        checkedAt: row.preflight.checkedAt,
    },
    steps: row.steps.map((step) => ({
        id: step.id,
        label: step.label,
        state: step.state,
        detail: step.detail,
    })),
    attempts: row.attempts,
    detail: row.detail,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    backupId: row.backupId,
    backupVerifiedAt: row.backupVerifiedAt?.toISOString() ?? null,
})

/**
 * The preflight a run observed through `status` gets: no check was performed,
 * and the one row says exactly that. It is never `ready` — an observation is
 * not a verification.
 */
function observedPreflight(input: {
    readonly currentVersion: string | null
    readonly targetVersion: string
    readonly checkedAt: string
}): OrchestratorUpgradePreflight {
    return {
        ready: false,
        currentVersion: input.currentVersion,
        targetVersion: input.targetVersion,
        checks: [
            {
                id: 'version',
                label: 'Target version',
                outcome: 'unknown',
                detail: 'This run was started outside the console; no preflight was recorded.',
                fix: null,
            },
        ],
        checkedAt: input.checkedAt,
    }
}

type UpgradeRunUpdateSet = {
    updatedAt: Date
    operationId?: string | null
    status?: UpgradeRunStatus
    steps?: UpgradeRunStepRecord[]
    detail?: string | null
    preflight?: UpgradeRunPreflightRecord
    backupId?: string | null
    backupVerifiedAt?: Date | null
    attempts?: number | SQL
}

export type PlatformUpgradeRepositoryShape = {
    readonly latest: () => Effect.Effect<
        OrchestratorUpgradeRunRecord | null,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly findByPlan: (
        planId: string
    ) => Effect.Effect<
        OrchestratorUpgradeRunRecord | null,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly findByOperation: (
        operationId: string
    ) => Effect.Effect<
        OrchestratorUpgradeRunRecord | null,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly list: (
        limit: number
    ) => Effect.Effect<
        OrchestratorUpgradeRunsOutput,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly upsertFromPlan: (
        input: OrchestratorUpgradeRunUpsertInput
    ) => Effect.Effect<
        OrchestratorUpgradeRunRecord,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly updateByPlan: (input: {
        readonly planId: string
        readonly patch: OrchestratorUpgradeRunPatch
    }) => Effect.Effect<
        OrchestratorUpgradeRunRecord | null,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly mirrorObserved: (
        input: OrchestratorUpgradeRunMirrorInput
    ) => Effect.Effect<
        OrchestratorUpgradeRunRecord,
        StorageFailure,
        PlatformDatabasePort
    >
    readonly readAppliedMigrations: () => Effect.Effect<
        OrchestratorAppliedMigrationJournal,
        never,
        PlatformDatabasePort
    >
}

/**
 * Drizzle access for `upgrade_runs` and the platform database migration
 * journal. The orchestrator platform host owns these rows; peers reach them
 * through the internal platform contract.
 */
export class PlatformUpgradeRepository extends Context.Service<
    PlatformUpgradeRepository,
    PlatformUpgradeRepositoryShape
>()('orchestrator/PlatformUpgradeRepository') {
    static readonly live = class PlatformUpgradeRepositoryImpl implements PlatformUpgradeRepositoryShape {
        latest(): ReturnType<PlatformUpgradeRepositoryShape['latest']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(upgradeRuns)
                            .orderBy(
                                desc(upgradeRuns.createdAt),
                                desc(upgradeRuns.id)
                            )
                            .limit(1)
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        }

        findByPlan(
            planId: string
        ): ReturnType<PlatformUpgradeRepositoryShape['findByPlan']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(upgradeRuns)
                            .where(eq(upgradeRuns.planId, planId))
                            .limit(1)
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        }

        findByOperation(
            operationId: string
        ): ReturnType<PlatformUpgradeRepositoryShape['findByOperation']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(upgradeRuns)
                            .where(eq(upgradeRuns.operationId, operationId))
                            .limit(1)
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        }

        list(
            limit: number
        ): ReturnType<PlatformUpgradeRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(upgradeRuns)
                            .orderBy(
                                desc(upgradeRuns.createdAt),
                                desc(upgradeRuns.id)
                            )
                            .limit(limit)
                        return { runs: rows.map(toRecord) }
                    })
                )
            })
        }

        upsertFromPlan(
            input: OrchestratorUpgradeRunUpsertInput
        ): ReturnType<PlatformUpgradeRepositoryShape['upsertFromPlan']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                const now = new Date()
                const values: UpgradeRunInsert = {
                    planId: input.planId,
                    operationId: input.operationId,
                    status: input.status,
                    channel: input.channel,
                    currentVersion: input.currentVersion,
                    targetVersion: input.targetVersion,
                    imageSource: input.imageSource,
                    preflight: input.preflight,
                    steps: input.steps.map(stepRecord),
                    createdBy: input.createdBy,
                    createdAt: now,
                    updatedAt: now,
                }
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(upgradeRuns)
                            .values(values)
                            .onConflictDoUpdate({
                                target: upgradeRuns.planId,
                                set: {
                                    status: input.status,
                                    channel: input.channel,
                                    currentVersion: input.currentVersion,
                                    targetVersion: input.targetVersion,
                                    imageSource: input.imageSource,
                                    preflight: input.preflight,
                                    steps: input.steps.map(stepRecord),
                                    updatedAt: now,
                                },
                            })
                            .returning()
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'upgrade run upsert returned no row'
                                    ),
                                })
                            )
                        }
                        return toRecord(row)
                    })
                )
            })
        }

        updateByPlan(input: {
            readonly planId: string
            readonly patch: OrchestratorUpgradeRunPatch
        }): ReturnType<PlatformUpgradeRepositoryShape['updateByPlan']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                const { patch } = input
                const set: UpgradeRunUpdateSet = {
                    updatedAt: new Date(),
                }
                if (patch.operationId !== undefined) {
                    set.operationId = patch.operationId
                }
                if (patch.status !== undefined) set.status = patch.status
                if (patch.steps !== undefined) {
                    set.steps = patch.steps.map(stepRecord)
                }
                if (patch.detail !== undefined) set.detail = patch.detail
                if (patch.preflight !== undefined) {
                    set.preflight = patch.preflight
                }
                if (patch.backupId !== undefined) {
                    set.backupId = patch.backupId
                }
                if (patch.backupVerifiedAt !== undefined) {
                    set.backupVerifiedAt = patch.backupVerifiedAt
                }
                if (patch.incrementAttempts === true) {
                    set.attempts = sql`${upgradeRuns.attempts} + 1`
                }
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .update(upgradeRuns)
                            .set(set)
                            .where(eq(upgradeRuns.planId, input.planId))
                            .returning()
                        return row === undefined ? null : toRecord(row)
                    })
                )
            })
        }

        mirrorObserved(
            input: OrchestratorUpgradeRunMirrorInput
        ): ReturnType<PlatformUpgradeRepositoryShape['mirrorObserved']> {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                const now = new Date()
                const preflight = observedPreflight({
                    currentVersion: input.currentVersion,
                    targetVersion: input.targetVersion,
                    checkedAt: now.toISOString(),
                })
                const values: UpgradeRunInsert = {
                    planId: input.planId,
                    operationId: input.operationId,
                    status: input.status,
                    channel: null,
                    currentVersion: input.currentVersion,
                    targetVersion: input.targetVersion,
                    imageSource: null,
                    preflight,
                    steps: input.steps.map(stepRecord),
                    detail: input.detail,
                    createdBy: null,
                    createdAt: now,
                    updatedAt: now,
                    backupId: input.backupId ?? null,
                    backupVerifiedAt: input.backupVerifiedAt ?? null,
                }
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .insert(upgradeRuns)
                            .values(values)
                            .onConflictDoUpdate({
                                target: upgradeRuns.planId,
                                set: {
                                    operationId: input.operationId,
                                    status: input.status,
                                    currentVersion: input.currentVersion,
                                    targetVersion: input.targetVersion,
                                    steps: input.steps.map(stepRecord),
                                    detail: input.detail,
                                    updatedAt: now,
                                    ...(input.backupId === undefined
                                        ? {}
                                        : { backupId: input.backupId }),
                                    ...(input.backupVerifiedAt === undefined
                                        ? {}
                                        : {
                                              backupVerifiedAt:
                                                  input.backupVerifiedAt,
                                          }),
                                },
                            })
                            .returning()
                        if (row === undefined) {
                            return yield* Effect.fail(
                                new StorageFailure({
                                    cause: new Error(
                                        'upgrade run mirror returned no row'
                                    ),
                                })
                            )
                        }
                        return toRecord(row)
                    })
                )
            })
        }

        readAppliedMigrations(): ReturnType<
            PlatformUpgradeRepositoryShape['readAppliedMigrations']
        > {
            return Effect.gen(function* () {
                const database = yield* PlatformDatabasePort
                const result = yield* Effect.try({
                    try: () =>
                        database.db.execute(sql`
                            SELECT
                                count(*)::int AS applied,
                                max(created_at)::text AS latest
                            FROM ${sql.raw(MIGRATION_JOURNAL)}
                        `),
                    catch: (cause) => cause,
                }).pipe(Effect.flatten)
                const row: unknown = result.rows[0]
                const appliedRaw =
                    typeof row === 'object' && row !== null && 'applied' in row
                        ? row.applied
                        : undefined
                const latestRaw =
                    typeof row === 'object' && row !== null && 'latest' in row
                        ? row.latest
                        : undefined
                const applied = Number(appliedRaw ?? 0)
                const latest =
                    latestRaw === null || latestRaw === undefined
                        ? null
                        : Number(latestRaw)
                return {
                    applied: Number.isFinite(applied) ? applied : 0,
                    latestMillis:
                        latest !== null && Number.isFinite(latest)
                            ? latest
                            : null,
                }
            }).pipe(
                Effect.match({
                    onFailure: (cause) => ({
                        ok: false as const,
                        reason:
                            cause instanceof Error
                                ? cause.message
                                : String(cause),
                    }),
                    onSuccess: (journal) => ({ ok: true as const, ...journal }),
                })
            )
        }
    }
}
