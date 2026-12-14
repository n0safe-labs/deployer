import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { LocalDatabaseShape } from '@deployer/node-state'
import {
    DEPLOYED_RELEASE_KEY,
    deployedRelease,
    upgradeRun,
    type DeployedReleaseRow,
    type DeployedServiceRecord,
    type UpgradeRunRow,
    type UpgradeRunStatus,
} from '@deployer/schema/local'

export type NewUpgradeRun = typeof upgradeRun.$inferInsert
export type UpgradeRunPatch = Partial<Omit<NewUpgradeRun, 'planId'>>

export type SaveDeployedReleaseInput = {
    readonly releaseVersion: string
    readonly services: readonly DeployedServiceRecord[]
}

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
    /** The one `deployed_release` row; a read failure is "nothing recorded". */
    readonly deployedRelease: () => Effect.Effect<DeployedReleaseRow | null>
    /** Upsert the one `deployed_release` row; a write failure is `null`, never a throw. */
    readonly saveDeployedRelease: (
        input: SaveDeployedReleaseInput
    ) => Effect.Effect<DeployedReleaseRow | null>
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
                    servicesJson: row.servicesJson ?? null,
                    previousServicesJson: row.previousServicesJson ?? null,
                    detail: row.detail ?? null,
                    createdAt: row.createdAt,
                    updatedAt: timestamp,
                }
            )
        })
    }

    deployedRelease(): ReturnType<UpgradeRepositoryShape['deployedRelease']> {
        return this.database
            .use('read deployed_release', (db) => {
                return (
                    db
                        .select()
                        .from(deployedRelease)
                        .where(eq(deployedRelease.key, DEPLOYED_RELEASE_KEY))
                        .limit(1)
                        .all()[0] ?? null
                )
            })
            .pipe(Effect.catch(() => Effect.succeed(null)))
    }

    saveDeployedRelease(
        input: SaveDeployedReleaseInput
    ): ReturnType<UpgradeRepositoryShape['saveDeployedRelease']> {
        return Effect.gen({ self: this }, function* () {
            const written = yield* this.database
                .use('save deployed_release', (db) => {
                    const timestamp = now()
                    const servicesJson = [...input.services]
                    db.insert(deployedRelease)
                        .values({
                            key: DEPLOYED_RELEASE_KEY,
                            releaseVersion: input.releaseVersion,
                            servicesJson,
                            updatedAt: timestamp,
                        })
                        .onConflictDoUpdate({
                            target: deployedRelease.key,
                            set: {
                                releaseVersion: input.releaseVersion,
                                servicesJson,
                                updatedAt: timestamp,
                            },
                        })
                        .run()
                })
                .pipe(
                    Effect.match({
                        onFailure: () => false,
                        onSuccess: () => true,
                    })
                )
            // A failed write must not report the stale row as the saved release.
            return written ? yield* this.deployedRelease() : null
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
