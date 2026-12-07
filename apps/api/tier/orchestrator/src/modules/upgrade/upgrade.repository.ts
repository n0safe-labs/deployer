import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    upgradeRun,
    type UpgradeRunRow,
    type UpgradeRunStatus,
} from '@deployer/nest-schema/local'
import type { LocalDatabaseShape } from '@deployer/node-state'

export type NewUpgradeRun = typeof upgradeRun.$inferInsert
export type UpgradeRunPatch = Partial<Omit<NewUpgradeRun, 'planId'>>

export type UpgradeRepositoryShape = {
    readonly latest: () => Effect.Effect<UpgradeRunRow | null>
    readonly find: (planId: string) => Effect.Effect<UpgradeRunRow | null>
    readonly findByOperation: (
        operationId: string
    ) => Effect.Effect<UpgradeRunRow | null>
    readonly create: (row: NewUpgradeRun) => Effect.Effect<UpgradeRunRow>
    readonly update: (
        planId: string,
        patch: UpgradeRunPatch
    ) => Effect.Effect<UpgradeRunRow | null>
}

const now = (): string => new Date().toISOString()

/**
 * Drizzle-only persistence for the upgrade journal.
 *
 * Every method is total: the coordinator turns a read failure into `null` and
 * a write failure into a typed upgrade failure, so a corrupt local database
 * cannot crash the control plane.
 */
class UpgradeRepositoryImpl implements UpgradeRepositoryShape {
    constructor(private readonly database: LocalDatabaseShape) {}

    latest(): ReturnType<UpgradeRepositoryShape['latest']> {
        return this.database
            .use('read latest upgrade_run', (db) => {
                return (
                    db
                        .select()
                        .from(upgradeRun)
                        .orderBy(
                            desc(upgradeRun.updatedAt),
                            desc(upgradeRun.createdAt)
                        )
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    find(planId: string): ReturnType<UpgradeRepositoryShape['find']> {
        return this.database
            .use('read upgrade_run', (db) => {
                return (
                    db
                        .select()
                        .from(upgradeRun)
                        .where(eq(upgradeRun.planId, planId))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    findByOperation(
        operationId: string
    ): ReturnType<UpgradeRepositoryShape['findByOperation']> {
        return this.database
            .use('read upgrade_run by operation', (db) => {
                return (
                    db
                        .select()
                        .from(upgradeRun)
                        .where(eq(upgradeRun.operationId, operationId))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    create(row: NewUpgradeRun): ReturnType<UpgradeRepositoryShape['create']> {
        return Effect.gen({ self: this }, function* () {
            const timestamp = now()
            yield* this.database
                .use('create upgrade_run', (db) => {
                    db.insert(upgradeRun)
                        .values({
                            ...row,
                            createdAt: row.createdAt,
                            updatedAt: timestamp,
                        })
                        .run()
                })
                .pipe(Effect.catch(() => Effect.void))
            return (
                (yield* this.find(row.planId)) ?? {
                    planId: row.planId,
                    operationId: row.operationId ?? null,
                    status: row.status ?? 'planned',
                    currentVersion: row.currentVersion ?? null,
                    targetVersion: row.targetVersion,
                    imageSource: row.imageSource,
                    imagesJson: row.imagesJson,
                    detail: row.detail ?? null,
                    createdAt: row.createdAt,
                    updatedAt: timestamp,
                }
            )
        })
    }

    update(
        planId: string,
        patch: UpgradeRunPatch
    ): ReturnType<UpgradeRepositoryShape['update']> {
        return Effect.gen({ self: this }, function* () {
            yield* this.database
                .use('update upgrade_run', (db) => {
                    db.update(upgradeRun)
                        .set({ ...patch, updatedAt: now() })
                        .where(eq(upgradeRun.planId, planId))
                        .run()
                })
                .pipe(Effect.catch(() => Effect.void))
            return yield* this.find(planId)
        })
    }
}

export class UpgradeRepository extends Context.Service<
    UpgradeRepository,
    UpgradeRepositoryShape
>()('orchestrator/UpgradeRepository') {
    static readonly live = UpgradeRepositoryImpl
}

export type { UpgradeRunRow, UpgradeRunStatus }
