import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    ReleaseGateCandidateTarget,
    ReleaseGateCheckResult,
    ReleaseGateRun,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'
import { services } from '@deployer/schema/global/project/deployment'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    releaseGateRuns,
    type ReleaseGateCheckResult as StoredCheckResult,
    type ReleaseGateRunStatus,
} from '@deployer/schema/global/runtime/release-gate'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    releaseGateStorageFailed,
    type ReleaseGateStorageFailed,
} from './release-gate.errors'

export type ReleaseGateDeploymentScope = {
    readonly organizationId: string
    readonly projectId: string
    readonly deploymentId: string
    readonly serviceId: string
    readonly environment: string
    readonly servicePort: number | null
}

export type ReleaseGateRunInsert = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string
    readonly deploymentId: string
    readonly serviceId: string
    readonly environment: string
    readonly status: ReleaseGateRunStatus
    readonly candidate: ReleaseGateCandidateTarget
    readonly checks: readonly ReleaseGateCheckResult[]
    readonly refusalCode: string | null
    readonly error: string | null
    readonly startedAt: Date
    readonly finishedAt: Date | null
    readonly durationMs: number | null
    readonly actorId: string | null
}

export type ReleaseGateRunFinish = {
    readonly id: string
    readonly organizationId: string
    readonly status: ReleaseGateRunStatus
    readonly checks: readonly ReleaseGateCheckResult[]
    readonly refusalCode: string | null
    readonly error: string | null
    readonly finishedAt: Date
    readonly durationMs: number
}

export type ReleaseGateRepositoryShape = {
    readonly findDeploymentScope: (
        deploymentId: string
    ) => Effect.Effect<
        ReleaseGateDeploymentScope | null,
        ReleaseGateStorageFailed
    >
    readonly insertRun: (
        input: ReleaseGateRunInsert
    ) => Effect.Effect<ReleaseGateRun, ReleaseGateStorageFailed>
    readonly finishRun: (
        input: ReleaseGateRunFinish
    ) => Effect.Effect<ReleaseGateRun, ReleaseGateStorageFailed>
    readonly findLatestRun: (
        organizationId: string,
        deploymentId: string
    ) => Effect.Effect<ReleaseGateRun | null, ReleaseGateStorageFailed>
    readonly listRuns: (
        organizationId: string,
        deploymentId: string,
        limit: number
    ) => Effect.Effect<ReleaseGateRun[], ReleaseGateStorageFailed>
}

function toRun(row: typeof releaseGateRuns.$inferSelect): ReleaseGateRun {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        deploymentId: row.deploymentId,
        serviceId: row.serviceId,
        environment: row.environment,
        status: row.status,
        candidate: row.candidate,
        checks: row.checks,
        refusalCode: row.refusalCode,
        error: row.error,
        startedAt: row.startedAt.toISOString(),
        finishedAt: row.finishedAt?.toISOString() ?? null,
        durationMs: row.durationMs,
        actorId: row.actorId,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * Drizzle access for smoke-gate runs. Every read/write is scoped by the
 * organization resolved from the stored deployment row (never from input).
 */
export class ReleaseGateRepository extends Context.Service<
    ReleaseGateRepository,
    ReleaseGateRepositoryShape
>()('runtime/ReleaseGateRepository') {
    static readonly live = class ReleaseGateRepositoryImpl implements ReleaseGateRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        findDeploymentScope(
            deploymentId: string
        ): ReturnType<ReleaseGateRepositoryShape['findDeploymentScope']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await this.databaseService.db
                        .select({
                            organizationId: deployments.organizationId,
                            projectId: services.projectId,
                            deploymentId: deployments.id,
                            serviceId: deployments.serviceId,
                            environment: deployments.environment,
                            servicePort: services.port,
                        })
                        .from(deployments)
                        .innerJoin(
                            services,
                            eq(deployments.serviceId, services.id)
                        )
                        .where(eq(deployments.id, deploymentId))
                        .limit(1)
                    return rows[0] ?? null
                },
                catch: (cause) =>
                    releaseGateStorageFailed(
                        `Failed to read the deployment scope: ${cause instanceof Error ? cause.message : String(cause)}`
                    ),
            })
        }

        insertRun(
            input: ReleaseGateRunInsert
        ): ReturnType<ReleaseGateRepositoryShape['insertRun']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await this.databaseService.db
                        .insert(releaseGateRuns)
                        .values({
                            id: input.id,
                            organizationId: input.organizationId,
                            projectId: input.projectId,
                            deploymentId: input.deploymentId,
                            serviceId: input.serviceId,
                            environment: input.environment,
                            status: input.status,
                            candidate: input.candidate,
                            checks: input.checks as StoredCheckResult[],
                            refusalCode: input.refusalCode,
                            error: input.error,
                            startedAt: input.startedAt,
                            finishedAt: input.finishedAt,
                            durationMs: input.durationMs,
                            actorId: input.actorId,
                        })
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'release_gate_runs insert returned no row'
                        )
                    }
                    return toRun(row)
                },
                catch: (cause) =>
                    releaseGateStorageFailed(
                        `Failed to persist the smoke gate run: ${cause instanceof Error ? cause.message : String(cause)}`
                    ),
            })
        }

        finishRun(
            input: ReleaseGateRunFinish
        ): ReturnType<ReleaseGateRepositoryShape['finishRun']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await this.databaseService.db
                        .update(releaseGateRuns)
                        .set({
                            status: input.status,
                            checks: input.checks as StoredCheckResult[],
                            refusalCode: input.refusalCode,
                            error: input.error,
                            finishedAt: input.finishedAt,
                            durationMs: input.durationMs,
                            updatedAt: new Date(),
                        })
                        .where(
                            and(
                                eq(releaseGateRuns.id, input.id),
                                eq(
                                    releaseGateRuns.organizationId,
                                    input.organizationId
                                )
                            )
                        )
                        .returning()
                    const row = rows[0]
                    if (row === undefined) {
                        throw new Error(
                            'release_gate_runs update matched no row'
                        )
                    }
                    return toRun(row)
                },
                catch: (cause) =>
                    releaseGateStorageFailed(
                        `Failed to finish the smoke gate run: ${cause instanceof Error ? cause.message : String(cause)}`
                    ),
            })
        }

        findLatestRun(
            organizationId: string,
            deploymentId: string
        ): ReturnType<ReleaseGateRepositoryShape['findLatestRun']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await this.databaseService.db
                        .select()
                        .from(releaseGateRuns)
                        .where(
                            and(
                                eq(
                                    releaseGateRuns.organizationId,
                                    organizationId
                                ),
                                eq(releaseGateRuns.deploymentId, deploymentId)
                            )
                        )
                        .orderBy(
                            desc(releaseGateRuns.createdAt),
                            desc(releaseGateRuns.id)
                        )
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : toRun(row)
                },
                catch: (cause) =>
                    releaseGateStorageFailed(
                        `Failed to read the latest smoke gate run: ${cause instanceof Error ? cause.message : String(cause)}`
                    ),
            })
        }

        listRuns(
            organizationId: string,
            deploymentId: string,
            limit: number
        ): ReturnType<ReleaseGateRepositoryShape['listRuns']> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const rows = await this.databaseService.db
                        .select()
                        .from(releaseGateRuns)
                        .where(
                            and(
                                eq(
                                    releaseGateRuns.organizationId,
                                    organizationId
                                ),
                                eq(releaseGateRuns.deploymentId, deploymentId)
                            )
                        )
                        .orderBy(
                            desc(releaseGateRuns.createdAt),
                            desc(releaseGateRuns.id)
                        )
                        .limit(limit)
                    return rows.map(toRun)
                },
                catch: (cause) =>
                    releaseGateStorageFailed(
                        `Failed to list smoke gate runs: ${cause instanceof Error ? cause.message : String(cause)}`
                    ),
            })
        }
    }
}
