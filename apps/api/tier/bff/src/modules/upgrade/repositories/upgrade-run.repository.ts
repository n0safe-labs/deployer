import { desc, eq, sql, type SQL } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    UpgradeChannel,
    UpgradePreflight,
    UpgradeRunRecord,
    UpgradeRunStatus,
    UpgradeStep,
} from '@deployer/bff-contracts'
import {
    upgradeRuns,
    type UpgradeRunInsert,
    type UpgradeRunRow,
    type UpgradeRunStepRecord,
} from '@deployer/nest-schema/global/platform/upgrade-run'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/**
 * The control plane's durable upgrade history.
 *
 * ── WHY THE REPOSITORY WRITES TIMESTAMPS, NOT THE CALLER ───────────────────
 * `createdAt`/`updatedAt` are server facts. A request never supplies them, and
 * every write here stamps `new Date()` itself, so a replayed or hand-built
 * payload cannot backdate a run.
 *
 * ── WHY MIRRORING EXISTS ────────────────────────────────────────────────────
 * `deployer upgrade` can drive the orchestrator without the console. The
 * console still reads that run through `status`, and history must not silently
 * lose it. `mirrorObserved` inserts it with `channel`/`imageSource` NULL and a
 * preflight that says no preflight was recorded — the honest answer, not a
 * guessed `stable`.
 */

/** `idle` is the absence of a run; it is never persisted as one. */
type PersistedUpgradeRunStatus = Exclude<UpgradeRunStatus, 'idle'>

export type UpsertUpgradeRunInput = {
    readonly planId: string
    readonly operationId: string | null
    readonly status: PersistedUpgradeRunStatus
    readonly channel: UpgradeChannel
    readonly currentVersion: string | null
    readonly targetVersion: string
    readonly imageSource: 'registry' | 'local-build'
    readonly preflight: UpgradePreflight
    readonly steps: readonly UpgradeStep[]
    readonly createdBy: string | null
}

export type UpgradeRunPatch = {
    readonly operationId?: string | null
    readonly status?: PersistedUpgradeRunStatus
    readonly steps?: readonly UpgradeStep[]
    readonly detail?: string | null
    readonly preflight?: UpgradePreflight
    readonly backupId?: string | null
    readonly backupVerifiedAt?: Date | null
    /** A retried begin/apply increments the attempt count in the database. */
    readonly incrementAttempts?: boolean
}

/**
 * The update-set shape the Drizzle handle accepts. It is written out rather
 * than `Partial<UpgradeRunInsert>` because the attempt counter is an SQL
 * expression (`attempts + 1`), not an inserted value.
 */
type UpgradeRunUpdateSet = {
    updatedAt: Date
    operationId?: string | null
    status?: PersistedUpgradeRunStatus
    steps?: UpgradeRunStepRecord[]
    detail?: string | null
    preflight?: UpgradePreflight
    backupId?: string | null
    backupVerifiedAt?: Date | null
    attempts?: number | SQL
}

export type MirrorObservedRunInput = {
    readonly planId: string
    readonly operationId: string | null
    readonly status: PersistedUpgradeRunStatus
    readonly currentVersion: string | null
    readonly targetVersion: string
    readonly steps: readonly UpgradeStep[]
    readonly detail: string | null
    /** Present when begin mirrored a plan whose row was missing. */
    readonly backupId?: string | null
    readonly backupVerifiedAt?: Date | null
}

export type UpgradeRunRepositoryShape = {
    readonly latest: () => Effect.Effect<
        UpgradeRunRecord | null,
        StorageFailure,
        DatabasePort
    >
    readonly findByPlan: (
        planId: string
    ) => Effect.Effect<UpgradeRunRecord | null, StorageFailure, DatabasePort>
    readonly findByOperation: (
        operationId: string
    ) => Effect.Effect<UpgradeRunRecord | null, StorageFailure, DatabasePort>
    readonly list: (
        limit: number
    ) => Effect.Effect<
        readonly UpgradeRunRecord[],
        StorageFailure,
        DatabasePort
    >
    readonly upsertFromPlan: (
        input: UpsertUpgradeRunInput
    ) => Effect.Effect<UpgradeRunRecord, StorageFailure, DatabasePort>
    readonly updateByPlan: (
        planId: string,
        patch: UpgradeRunPatch
    ) => Effect.Effect<UpgradeRunRecord | null, StorageFailure, DatabasePort>
    readonly mirrorObserved: (
        input: MirrorObservedRunInput
    ) => Effect.Effect<UpgradeRunRecord, StorageFailure, DatabasePort>
}

const stepRecord = (step: UpgradeStep): UpgradeRunStepRecord => ({
    id: step.id,
    label: step.label,
    state: step.state,
    detail: step.detail,
    // The contract exposes the observed state, not per-step timestamps. The
    // table keeps the columns for a future writer and writes NULL today.
    startedAt: null,
    finishedAt: null,
})

const toRecord = (row: UpgradeRunRow): UpgradeRunRecord => ({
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
            id: check.id as UpgradeRunRecord['preflight']['checks'][number]['id'],
            label: check.label,
            outcome: check.outcome,
            detail: check.detail,
            fix: check.fix,
        })),
        checkedAt: row.preflight.checkedAt,
    },
    steps: row.steps.map((step) => ({
        id: step.id as UpgradeStep['id'],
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
}): UpgradePreflight {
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

export class UpgradeRunRepository extends Context.Service<
    UpgradeRunRepository,
    UpgradeRunRepositoryShape
>()('bff/UpgradeRunRepository') {
    static readonly live = class UpgradeRunRepositoryImpl implements UpgradeRunRepositoryShape {
        latest(): ReturnType<UpgradeRunRepositoryShape['latest']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(upgradeRuns)
                        .orderBy(
                            desc(upgradeRuns.createdAt),
                            desc(upgradeRuns.id)
                        )
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        findByPlan(
            planId: string
        ): ReturnType<UpgradeRunRepositoryShape['findByPlan']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(upgradeRuns)
                        .where(eq(upgradeRuns.planId, planId))
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        findByOperation(
            operationId: string
        ): ReturnType<UpgradeRunRepositoryShape['findByOperation']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(upgradeRuns)
                        .where(eq(upgradeRuns.operationId, operationId))
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        list(limit: number): ReturnType<UpgradeRunRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const rows = await db
                        .select()
                        .from(upgradeRuns)
                        .orderBy(
                            desc(upgradeRuns.createdAt),
                            desc(upgradeRuns.id)
                        )
                        .limit(limit)
                    return rows.map(toRecord)
                })
            })
        }

        upsertFromPlan(
            input: UpsertUpgradeRunInput
        ): ReturnType<UpgradeRunRepositoryShape['upsertFromPlan']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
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
                return yield* storage(database, async (db) => {
                    const [row] = await db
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
                        throw new Error('upgrade run upsert returned no row')
                    }
                    return toRecord(row)
                })
            })
        }

        updateByPlan(
            planId: string,
            patch: UpgradeRunPatch
        ): ReturnType<UpgradeRunRepositoryShape['updateByPlan']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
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
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .update(upgradeRuns)
                        .set(set)
                        .where(eq(upgradeRuns.planId, planId))
                        .returning()
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        mirrorObserved(
            input: MirrorObservedRunInput
        ): ReturnType<UpgradeRunRepositoryShape['mirrorObserved']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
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
                return yield* storage(database, async (db) => {
                    const [row] = await db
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
                        throw new Error('upgrade run mirror returned no row')
                    }
                    return toRecord(row)
                })
            })
        }
    }
}
