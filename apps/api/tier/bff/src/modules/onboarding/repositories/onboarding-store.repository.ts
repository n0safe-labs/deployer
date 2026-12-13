import { and, desc, eq, sql } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    healthSweepRuns,
    type HealthSweepRunRow,
} from '@deployer/schema/global/platform/health-sweep'
import {
    onboardingProgress,
    type OnboardingProgressRow,
} from '@deployer/schema/global/platform/onboarding-progress'
import {
    HEALTH_SWEEP_ITEM_IDS,
    type HealthSweepItemId,
} from '@deployer/bff-contracts/modules/onboarding'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import type {
    OnboardingStore,
    ProgressRecord,
    ProgressUpsert,
    SweepInsert,
    SweepRecord,
} from '../onboarding.ports'

const toProgress = (row: OnboardingProgressRow): ProgressRecord => ({
    id: row.id,
    organizationId: row.organizationId,
    userId: row.userId,
    status: row.status,
    projectId: row.projectId,
    serviceId: row.serviceId,
    environmentId: row.environmentId,
    sampleTemplateRef: row.sampleTemplateRef,
    steps: row.steps,
    lastError: row.lastError,
    completedAt: row.completedAt,
    dismissedAt: row.dismissedAt,
    rowVersion: row.rowVersion,
    updatedAt: row.updatedAt,
})

const toSweep = (row: HealthSweepRunRow): SweepRecord => ({
    id: row.id,
    overall: row.overall,
    items: row.items.flatMap((item) =>
        HEALTH_SWEEP_ITEM_IDS.includes(item.id as HealthSweepItemId)
            ? [
                  {
                      ...item,
                      id: item.id as HealthSweepItemId,
                      status: item.status,
                  },
              ]
            : []
    ),
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
})

class OnboardingStoreRepositoryImpl implements OnboardingStore {
    loadProgress(
        organizationId: string,
        userId: string
    ): ReturnType<OnboardingStore['loadProgress']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(onboardingProgress)
                    .where(
                        and(
                            eq(
                                onboardingProgress.organizationId,
                                organizationId
                            ),
                            eq(onboardingProgress.userId, userId)
                        )
                    )
                    .limit(1)
            )
            return row === undefined ? null : toProgress(row)
        })
    }

    upsertProgress(
        input: ProgressUpsert
    ): ReturnType<OnboardingStore['upsertProgress']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const now = new Date()
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(onboardingProgress)
                    .values({
                        organizationId: input.organizationId,
                        userId: input.userId,
                        status: input.status,
                        projectId: input.projectId,
                        serviceId: input.serviceId,
                        environmentId: input.environmentId,
                        sampleTemplateRef: input.sampleTemplateRef,
                        steps: [...input.steps],
                        lastError: input.lastError,
                        completedAt: input.completedAt,
                        dismissedAt: input.dismissedAt,
                        updatedAt: now,
                    })
                    .onConflictDoUpdate({
                        target: [
                            onboardingProgress.organizationId,
                            onboardingProgress.userId,
                        ],
                        set: {
                            status: input.status,
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            environmentId: input.environmentId,
                            sampleTemplateRef: input.sampleTemplateRef,
                            steps: [...input.steps],
                            lastError: input.lastError,
                            completedAt: input.completedAt,
                            dismissedAt: input.dismissedAt,
                            rowVersion: sql`${onboardingProgress.rowVersion} + 1`,
                            updatedAt: now,
                        },
                    })
                    .returning()
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error('onboarding progress upsert returned no row')
                )
            }
            return toProgress(row)
        })
    }

    latestSweep(
        organizationId: string
    ): ReturnType<OnboardingStore['latestSweep']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .select()
                    .from(healthSweepRuns)
                    .where(eq(healthSweepRuns.organizationId, organizationId))
                    .orderBy(desc(healthSweepRuns.createdAt))
                    .limit(1)
            )
            return row === undefined ? null : toSweep(row)
        })
    }

    insertSweep(
        input: SweepInsert
    ): ReturnType<OnboardingStore['insertSweep']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            const [row] = yield* storage(database, (db) =>
                db
                    .insert(healthSweepRuns)
                    .values({
                        organizationId: input.organizationId,
                        initiatedBy: input.initiatedBy,
                        overall: input.overall,
                        items: [...input.items],
                        startedAt: input.startedAt,
                        finishedAt: input.finishedAt,
                    })
                    .returning()
            )
            if (row === undefined) {
                return yield* Effect.die(
                    new Error('health sweep insert returned no row')
                )
            }
            return toSweep(row)
        })
    }
}

export class OnboardingStoreRepository {
    static readonly live = OnboardingStoreRepositoryImpl
}
