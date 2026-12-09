import { and, eq, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    serviceComposeReviews,
    type ServiceComposeReviewRow,
} from '@deployer/nest-schema/global/project/service-compose-review'
import { services } from '@deployer/nest-schema/global/project/deployment'

import { attempt, type AttemptFailure } from '@/modules/project/project-effects'

import { DatabasePort } from '@project/core/database/database.port'

import type {
    ComposeReviewRowFacts,
    ComposeSourceIdentity,
} from '../domain/compose-review'
import type {
    ComposeDiff,
    ComposeSnapshot,
} from '../domain/compose-snapshot'

/** What a service row says about its compose configuration. */
export type ComposeReviewServiceFacts = {
    readonly projectId: string
    readonly builderId: string | null
    readonly builderConfig: Record<string, unknown> | null
}

/** A stored review with its service id and a stable (string-dated) shape. */
export type ServiceComposeReviewRecord = ComposeReviewRowFacts & {
    readonly serviceId: string
}

export type ComposeReviewPlanWrite = {
    readonly source: ComposeSourceIdentity
    readonly fingerprint: string
    readonly serviceConfigHash: string
    readonly checkedAt: string
    readonly pending: {
        readonly snapshot: ComposeSnapshot
        readonly diff: ComposeDiff
        readonly fingerprint: string
        readonly at: string
    }
}

export type ComposeReviewCheckedWrite = {
    readonly source: ComposeSourceIdentity
    readonly fingerprint: string
    readonly serviceConfigHash: string
    readonly checkedAt: string
}

export type ComposeReviewBaselineWrite = {
    readonly source: ComposeSourceIdentity
    readonly snapshot: ComposeSnapshot
    readonly fingerprint: string
    readonly serviceConfigHash: string
    readonly reviewedBy: string | null
    readonly at: string
}

export type ServiceComposeReviewRepositoryShape = {
    readonly serviceFacts: (
        serviceId: string
    ) => Effect.Effect<
        ComposeReviewServiceFacts | null,
        AttemptFailure,
        DatabasePort
    >
    readonly read: (
        serviceId: string
    ) => Effect.Effect<
        ServiceComposeReviewRecord | null,
        AttemptFailure,
        DatabasePort
    >
    /** Update an existing row with a fresh read and its pending plan. */
    readonly upsertPlan: (
        serviceId: string,
        write: ComposeReviewPlanWrite
    ) => Effect.Effect<
        ServiceComposeReviewRecord,
        AttemptFailure,
        DatabasePort
    >
    /** Update an existing row with a fresh read that matches the baseline. */
    readonly setChecked: (
        serviceId: string,
        write: ComposeReviewCheckedWrite
    ) => Effect.Effect<
        ServiceComposeReviewRecord,
        AttemptFailure,
        DatabasePort
    >
    /**
     * Make a snapshot the reviewed baseline. `expectedVersion` is the optimistic
     * token; 0 inserts the first row. Returns null when the version moved.
     */
    readonly applyBaseline: (
        serviceId: string,
        expectedVersion: number,
        write: ComposeReviewBaselineWrite
    ) => Effect.Effect<
        ServiceComposeReviewRecord | null,
        AttemptFailure,
        DatabasePort
    >
}

function iso(value: Date | null): string | null {
    return value === null ? null : value.toISOString()
}

function recordOf(row: ServiceComposeReviewRow): ServiceComposeReviewRecord {
    return {
        serviceId: row.serviceId,
        provider: row.provider,
        appId: row.appId,
        owner: row.owner,
        repo: row.repo,
        branch: row.branch,
        path: row.path,
        fingerprint: row.fingerprint,
        reviewedFingerprint: row.reviewedFingerprint,
        serviceConfigHash: row.serviceConfigHash,
        baselineSnapshot: row.baselineSnapshot as ComposeSnapshot,
        pendingSnapshot: (row.pendingSnapshot ?? null) as ComposeSnapshot | null,
        pendingDiff: (row.pendingDiff ?? null) as ComposeDiff | null,
        pendingFingerprint: row.pendingFingerprint,
        pendingAt: iso(row.pendingAt),
        version: row.version,
        checkedAt: iso(row.checkedAt),
        reviewedAt: iso(row.reviewedAt),
        reviewedBy: row.reviewedBy,
    }
}

/**
 * The `service_compose_reviews` rows. Drizzle only; the review rules live in
 * `ComposeReviewService` and the pure domain module.
 */
export class ServiceComposeReviewRepository extends Context.Service<
    ServiceComposeReviewRepository,
    ServiceComposeReviewRepositoryShape
>()('project/ServiceComposeReviewRepository') {
    static readonly live =
        class ServiceComposeReviewRepositoryImpl implements ServiceComposeReviewRepositoryShape {
            serviceFacts(
                serviceId: string
            ): ReturnType<ServiceComposeReviewRepositoryShape['serviceFacts']> {
                return Effect.gen(function* () {
                    const { db } = yield* DatabasePort
                    return yield* attempt(async () => {
                        const [row] = await db
                            .select({
                                projectId: services.projectId,
                                builderId: services.builderId,
                                builderConfig: services.builderConfig,
                            })
                            .from(services)
                            .where(eq(services.id, serviceId))
                            .limit(1)
                        if (row === undefined) return null
                        return {
                            projectId: row.projectId,
                            builderId: row.builderId,
                            builderConfig:
                                row.builderConfig !== null &&
                                typeof row.builderConfig === 'object' &&
                                !Array.isArray(row.builderConfig)
                                    ? row.builderConfig
                                    : null,
                        } satisfies ComposeReviewServiceFacts
                    })
                })
            }

            read(
                serviceId: string
            ): ReturnType<ServiceComposeReviewRepositoryShape['read']> {
                return Effect.gen(function* () {
                    const { db } = yield* DatabasePort
                    return yield* attempt(async () => {
                        const [row] = await db
                            .select()
                            .from(serviceComposeReviews)
                            .where(
                                eq(serviceComposeReviews.serviceId, serviceId)
                            )
                            .limit(1)
                        return row === undefined ? null : recordOf(row)
                    })
                })
            }

            upsertPlan(
                serviceId: string,
                write: ComposeReviewPlanWrite
            ): ReturnType<
                ServiceComposeReviewRepositoryShape['upsertPlan']
            > {
                return Effect.gen(function* () {
                    const { db } = yield* DatabasePort
                    return yield* attempt(async () => {
                        const now = new Date(write.checkedAt)
                        const [row] = await db
                            .update(serviceComposeReviews)
                            .set({
                                provider: write.source.provider,
                                appId: write.source.appId,
                                owner: write.source.owner,
                                repo: write.source.repo,
                                branch: write.source.branch,
                                path: write.source.path,
                                fingerprint: write.fingerprint,
                                serviceConfigHash: write.serviceConfigHash,
                                checkedAt: now,
                                pendingSnapshot: write.pending.snapshot,
                                pendingDiff: write.pending.diff,
                                pendingFingerprint: write.pending.fingerprint,
                                pendingAt: new Date(write.pending.at),
                                updatedAt: now,
                                version: sql`${serviceComposeReviews.version} + 1`,
                            })
                            .where(
                                eq(serviceComposeReviews.serviceId, serviceId)
                            )
                            .returning()
                        if (row === undefined) {
                            throw new Error(
                                `compose review row for service '${serviceId}' disappeared during a plan`
                            )
                        }
                        return recordOf(row)
                    })
                })
            }

            setChecked(
                serviceId: string,
                write: ComposeReviewCheckedWrite
            ): ReturnType<
                ServiceComposeReviewRepositoryShape['setChecked']
            > {
                return Effect.gen(function* () {
                    const { db } = yield* DatabasePort
                    return yield* attempt(async () => {
                        const now = new Date(write.checkedAt)
                        const [row] = await db
                            .update(serviceComposeReviews)
                            .set({
                                provider: write.source.provider,
                                appId: write.source.appId,
                                owner: write.source.owner,
                                repo: write.source.repo,
                                branch: write.source.branch,
                                path: write.source.path,
                                fingerprint: write.fingerprint,
                                serviceConfigHash: write.serviceConfigHash,
                                checkedAt: now,
                                pendingSnapshot: null,
                                pendingDiff: null,
                                pendingFingerprint: null,
                                pendingAt: null,
                                updatedAt: now,
                                version: sql`${serviceComposeReviews.version} + 1`,
                            })
                            .where(
                                eq(serviceComposeReviews.serviceId, serviceId)
                            )
                            .returning()
                        if (row === undefined) {
                            throw new Error(
                                `compose review row for service '${serviceId}' disappeared during a check`
                            )
                        }
                        return recordOf(row)
                    })
                })
            }

            applyBaseline(
                serviceId: string,
                expectedVersion: number,
                write: ComposeReviewBaselineWrite
            ): ReturnType<
                ServiceComposeReviewRepositoryShape['applyBaseline']
            > {
                return Effect.gen(function* () {
                    const { db } = yield* DatabasePort
                    return yield* attempt(async () => {
                        const now = new Date(write.at)
                        if (expectedVersion === 0) {
                            const [inserted] = await db
                                .insert(serviceComposeReviews)
                                .values({
                                    serviceId,
                                    provider: write.source.provider,
                                    appId: write.source.appId,
                                    owner: write.source.owner,
                                    repo: write.source.repo,
                                    branch: write.source.branch,
                                    path: write.source.path,
                                    fingerprint: write.fingerprint,
                                    reviewedFingerprint: write.fingerprint,
                                    serviceConfigHash: write.serviceConfigHash,
                                    baselineSnapshot: write.snapshot,
                                    checkedAt: now,
                                    reviewedAt: now,
                                    reviewedBy: write.reviewedBy,
                                    updatedAt: now,
                                })
                                .onConflictDoNothing({
                                    target: serviceComposeReviews.serviceId,
                                })
                                .returning()
                            return inserted === undefined
                                ? null
                                : recordOf(inserted)
                        }
                        const [row] = await db
                            .update(serviceComposeReviews)
                            .set({
                                provider: write.source.provider,
                                appId: write.source.appId,
                                owner: write.source.owner,
                                repo: write.source.repo,
                                branch: write.source.branch,
                                path: write.source.path,
                                fingerprint: write.fingerprint,
                                reviewedFingerprint: write.fingerprint,
                                serviceConfigHash: write.serviceConfigHash,
                                baselineSnapshot: write.snapshot,
                                checkedAt: now,
                                reviewedAt: now,
                                reviewedBy: write.reviewedBy,
                                pendingSnapshot: null,
                                pendingDiff: null,
                                pendingFingerprint: null,
                                pendingAt: null,
                                updatedAt: now,
                                version: sql`${serviceComposeReviews.version} + 1`,
                            })
                            .where(
                                and(
                                    eq(
                                        serviceComposeReviews.serviceId,
                                        serviceId
                                    ),
                                    eq(
                                        serviceComposeReviews.version,
                                        expectedVersion
                                    )
                                )
                            )
                            .returning()
                        return row === undefined ? null : recordOf(row)
                    })
                })
            }
        }
}
