import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import {
    deploymentRunResources,
    deploymentRuns,
} from '@deployer/nest-schema/global/runtime/deployment-run'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'

type RunRow = typeof deploymentRuns.$inferSelect
type ResourceRow = typeof deploymentRunResources.$inferSelect

export type DeploymentRunStatus =
    'running' | 'succeeded' | 'failed' | 'torn_down'

export type DeploymentRun = {
    readonly id: string
    readonly kind: 'cascade' | 'preview'
    readonly rootServiceId: string
    readonly environment: string
    readonly status: DeploymentRunStatus
    readonly plan: Record<string, unknown>
    readonly actor: Record<string, unknown> | null
    readonly error: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type DeploymentRunResource = {
    readonly id: string
    readonly runId: string
    readonly dependencyKey: string
    readonly mode: string
    readonly owned: boolean
    readonly resourceId: string | null
    readonly deploymentId: string | null
    readonly releasedAt: string | null
    readonly createdAt: string
}

const toRun = (row: RunRow): DeploymentRun => ({
    id: row.id,
    kind: row.kind as DeploymentRun['kind'],
    rootServiceId: row.rootServiceId,
    environment: row.environment,
    status: row.status as DeploymentRunStatus,
    plan: row.plan,
    actor: row.actor ?? null,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

const toResource = (row: ResourceRow): DeploymentRunResource => ({
    id: row.id,
    runId: row.runId,
    dependencyKey: row.dependencyKey,
    mode: row.mode,
    owned: row.owned,
    resourceId: row.resourceId,
    deploymentId: row.deploymentId,
    releasedAt: row.releasedAt === null ? null : row.releasedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
})

/**
 * DEPLOY-080 / PROJ-164: the durable RUN ledger.
 *
 * A run row records the resolved plan; a resource row records what the run owns. Teardown is
 * driven by the ledger, so it is idempotent (`released_at`) and works after a restart. Ownership
 * races are settled by the database: the partial unique index on live owned `resource_id` makes it
 * impossible for two previews to be routed to one owned resource, and `claimResource` reports the
 * loser as `null` instead of throwing.
 */
/** The database tags a method yields when it runs. */
export type DeploymentRunRepositoryRequirements =
    RuntimeDb | RuntimeDatabasePort

export type DeploymentRunRepositoryShape = {
    readonly createRun: (input: {
        /** The caller may pin the id: a run's resource names embed it, before the row exists. */
        readonly id?: string
        readonly kind: DeploymentRun['kind']
        readonly rootServiceId: string
        readonly environment: string
        readonly plan: Record<string, unknown>
        readonly actor: Record<string, unknown> | null
    }) => Effect.Effect<
        DeploymentRun,
        DbError,
        DeploymentRunRepositoryRequirements
    >
    /** Null when another live run already owns `resourceId` (the database refused the claim). */
    readonly claimResource: (input: {
        readonly runId: string
        readonly dependencyKey: string
        readonly mode: string
        readonly owned: boolean
        readonly resourceId: string | null
        readonly deploymentId: string | null
    }) => Effect.Effect<
        DeploymentRunResource | null,
        DbError,
        DeploymentRunRepositoryRequirements
    >
    readonly listResources: (
        runId: string
    ) => Effect.Effect<
        DeploymentRunResource[],
        DbError,
        DeploymentRunRepositoryRequirements
    >
    /** Releases every owned resource still held by the run; returns the rows it released. */
    readonly releaseOwnedResources: (
        runId: string
    ) => Effect.Effect<
        DeploymentRunResource[],
        DbError,
        DeploymentRunRepositoryRequirements
    >
    readonly findRun: (
        runId: string
    ) => Effect.Effect<
        DeploymentRun | null,
        DbError,
        DeploymentRunRepositoryRequirements
    >
    readonly updateRun: (
        runId: string,
        patch: {
            readonly status?: DeploymentRunStatus
            readonly error?: string | null
            readonly plan?: Record<string, unknown>
        }
    ) => Effect.Effect<
        DeploymentRun | null,
        DbError,
        DeploymentRunRepositoryRequirements
    >
    /**
     * The release-set wrapper rows, newest first: `kind = 'cascade'` runs whose plan carries
     * `releaseSet: true`. The other cascade runs (a single-service cascade) are not sets.
     */
    readonly listReleaseSetRuns: (input: {
        readonly environment?: string
        readonly limit: number
        readonly offset: number
    }) => Effect.Effect<
        DeploymentRun[],
        DbError,
        DeploymentRunRepositoryRequirements
    >
}

export class DeploymentRunRepositoryImpl implements DeploymentRunRepositoryShape {
    private use<A>(
        run: (db: GlobalDatabase) => Promise<A>
    ): Effect.Effect<A, DbError, DeploymentRunRepositoryRequirements> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database.use(run)
        })
    }

    createRun(
        input: Parameters<DeploymentRunRepositoryShape['createRun']>[0]
    ): ReturnType<DeploymentRunRepositoryShape['createRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .insert(deploymentRuns)
                .values({
                    ...(input.id === undefined ? {} : { id: input.id }),
                    kind: input.kind,
                    rootServiceId: input.rootServiceId,
                    environment: input.environment,
                    plan: input.plan,
                    actor: input.actor,
                })
                .returning()
            if (row === undefined)
                throw new Error('deployment run wrote no row')
            return toRun(row)
        })
    }

    claimResource(
        input: Parameters<DeploymentRunRepositoryShape['claimResource']>[0]
    ): ReturnType<DeploymentRunRepositoryShape['claimResource']> {
        return this.use(async (db) => {
            const rows = await db
                .insert(deploymentRunResources)
                .values({
                    runId: input.runId,
                    dependencyKey: input.dependencyKey,
                    mode: input.mode,
                    owned: input.owned,
                    resourceId: input.resourceId,
                    deploymentId: input.deploymentId,
                })
                // Any unique index (live owned resource, or run+key) refuses a duplicate claim;
                // the row then does not exist, which is the honest "lost the race" answer.
                .onConflictDoNothing()
                .returning()
            const row = rows[0]
            return row === undefined ? null : toResource(row)
        })
    }

    listResources(
        runId: string
    ): ReturnType<DeploymentRunRepositoryShape['listResources']> {
        return this.use(async (db) => {
            const rows = await db
                .select()
                .from(deploymentRunResources)
                .where(eq(deploymentRunResources.runId, runId))
            return rows.map(toResource)
        })
    }

    releaseOwnedResources(
        runId: string
    ): ReturnType<DeploymentRunRepositoryShape['releaseOwnedResources']> {
        return this.use(async (db) => {
            const now = new Date()
            const rows = await db
                .update(deploymentRunResources)
                .set({ releasedAt: now })
                .where(
                    and(
                        eq(deploymentRunResources.runId, runId),
                        eq(deploymentRunResources.owned, true),
                        isNull(deploymentRunResources.releasedAt)
                    )
                )
                .returning()
            return rows.map(toResource)
        })
    }

    findRun(
        runId: string
    ): ReturnType<DeploymentRunRepositoryShape['findRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(deploymentRuns)
                .where(eq(deploymentRuns.id, runId))
                .limit(1)
            return row === undefined ? null : toRun(row)
        })
    }

    updateRun(
        runId: string,
        patch: Parameters<DeploymentRunRepositoryShape['updateRun']>[1]
    ): ReturnType<DeploymentRunRepositoryShape['updateRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .update(deploymentRuns)
                .set({
                    ...(patch.status === undefined
                        ? {}
                        : { status: patch.status }),
                    ...(patch.error === undefined
                        ? {}
                        : { error: patch.error }),
                    ...(patch.plan === undefined ? {} : { plan: patch.plan }),
                    updatedAt: new Date(),
                })
                .where(eq(deploymentRuns.id, runId))
                .returning()
            return row === undefined ? null : toRun(row)
        })
    }

    listReleaseSetRuns(
        input: Parameters<DeploymentRunRepositoryShape['listReleaseSetRuns']>[0]
    ): ReturnType<DeploymentRunRepositoryShape['listReleaseSetRuns']> {
        return this.use(async (db) => {
            const releaseSet = sql`${deploymentRuns.plan}->>'releaseSet' = 'true'`
            const rows = await db
                .select()
                .from(deploymentRuns)
                .where(
                    and(
                        eq(deploymentRuns.kind, 'cascade'),
                        releaseSet,
                        ...(input.environment === undefined
                            ? []
                            : [
                                  eq(
                                      deploymentRuns.environment,
                                      input.environment
                                  ),
                              ])
                    )
                )
                .orderBy(desc(deploymentRuns.createdAt))
                .limit(input.limit)
                .offset(input.offset)
            return rows.map(toRun)
        })
    }
}

export class DeploymentRunRepository extends Context.Service<
    DeploymentRunRepository,
    DeploymentRunRepositoryShape
>()('runtime/DeploymentRunRepository') {
    static readonly live = DeploymentRunRepositoryImpl
}
