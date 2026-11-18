import { and, desc, eq, inArray, isNull, lt, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { previewEnvironments } from '@deployer/nest-schema/global/fleet/deployment'
import {
    projects,
    serviceDependencies,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import { deployments } from '@deployer/nest-schema/global/runtime/deployment'
import {
    previewDependencyModeSchema,
    previewDependencySeedSchema,
} from '@deployer/runtime-contracts'

import { FleetDb } from '@/core/database/fleet-db'
import type { PreviewDependencyEdge } from '@/modules/previews/preview-run-plan'

/** Fallback only: the project's `autoCleanupDays` wins when it is set (PROJ-071). */
const DEFAULT_PREVIEW_TTL_HOURS = 7 * 24

/** DEPLOY-107: how a preview's own provisioning ended (the deployment is a separate status). */
export type PreviewProvisioningStatus = 'provisioning' | 'ready' | 'failed'

/** One row of the project previews read model (WEB-048 / PROJ-073). */
export type ProjectPreviewRow = {
    id: string
    subdomain: string
    fullDomain: string
    isActive: boolean
    webhookTriggered: boolean
    expiresAt: Date | null
    deploymentId: string
    serviceId: string
    serviceName: string
    branchName: string | null
    pullRequestUrl: string | null
    /** Runtime state of the deployment behind the preview (resource chip). */
    deploymentStatus: string
    /** Provisioning state of the preview itself: DNS + route + row. */
    provisioningStatus: PreviewProvisioningStatus
    /** Why provisioning failed, when it did. */
    provisioningError: string | null
    containerName: string | null
    containerImage: string | null
    createdAt: Date
    updatedAt: Date
}

/** The project-level preview policy (from the flat project settings blob). */
export type PreviewPolicy = {
    ttlHours: number
    maxPreviews: number | null
}

/** The `preview_environments.metadata` column as this repository writes it. */
type PreviewMetadata = NonNullable<
    typeof previewEnvironments.$inferInsert.metadata
>

/**
 * PROJ-164: the preview RUN a row was provisioned as, when it was one.
 *
 * `runId` rides in the row's metadata: the column's declared type predates run
 * previews, and widening it belongs to the schema package, not to this read.
 */
function runIdOf(metadata: unknown): string | null {
    if (metadata === null || typeof metadata !== 'object') return null
    const value = Reflect.get(metadata, 'runId')
    return typeof value === 'string' ? value : null
}

/**
 * DEPLOY-107: the provisioning state stored in the row's metadata. Rows written
 * before this existed were provisioned best effort, so an absent status reads
 * as `ready` instead of inventing a failure.
 */
function provisioningOf(metadata: unknown): {
    status: PreviewProvisioningStatus
    error: string | null
} {
    const record =
        metadata !== null && typeof metadata === 'object'
            ? (metadata as Record<string, unknown>)
            : {}
    const status = record['provisioningStatus']
    const error = record['provisioningError']
    return {
        status:
            status === 'provisioning' || status === 'failed' ? status : 'ready',
        error: typeof error === 'string' ? error : null,
    }
}

/** One stored edge, narrowed from JSONB so a legacy/partial `target_config` cannot reach the planner. */
function edgeOf(row: {
    serviceId: string
    dependsOnServiceId: string
    isRequired: boolean
    dependsOnProjectId: string
    targetConfig: unknown
}): PreviewDependencyEdge {
    const config =
        row.targetConfig !== null && typeof row.targetConfig === 'object'
            ? (row.targetConfig as Record<string, unknown>)
            : {}
    const rawLink =
        config['link'] !== null && typeof config['link'] === 'object'
            ? (config['link'] as Record<string, unknown>)
            : {}
    return {
        serviceId: row.serviceId,
        dependsOnServiceId: row.dependsOnServiceId,
        isRequired: row.isRequired,
        dependsOnProjectId: row.dependsOnProjectId,
        targetConfig: {
            // Pre-164 edges stored `{}`: they mean "shared, no link injected".
            mode: previewDependencyModeSchema
                .catch('shared')
                .parse(config['mode']),
            seed: previewDependencySeedSchema
                .catch('none')
                .parse(config['seed']),
            link: Object.fromEntries(
                Object.entries(rawLink).filter(
                    (entry): entry is [string, string] =>
                        typeof entry[1] === 'string'
                )
            ),
        },
    }
}

/**
 * Data access for the preview environment lifecycle (`preview_environments` + `deployments`).
 * Drizzle only: no constructor DI, every method yields `FleetDb` when it runs.
 */
export class PreviewEnvironmentStoreImpl {
    /** The active preview row for a preview name (subdomain), if any. */
    findActiveBySubdomain(subdomain: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .select({
                        id: previewEnvironments.id,
                        deploymentId: previewEnvironments.deploymentId,
                        serviceId: deployments.serviceId,
                        fullDomain: previewEnvironments.fullDomain,
                        metadata: previewEnvironments.metadata,
                    })
                    .from(previewEnvironments)
                    .innerJoin(
                        deployments,
                        eq(deployments.id, previewEnvironments.deploymentId)
                    )
                    .where(
                        and(
                            eq(previewEnvironments.subdomain, subdomain),
                            eq(previewEnvironments.isActive, true)
                        )
                    )
                    .limit(1)
                return row === undefined
                    ? null
                    : { ...row, runId: runIdOf(row.metadata) }
            })
        })
    }

    /** A preview row by id, whatever its state (destroy is idempotent). */
    findById(previewId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .select({
                        id: previewEnvironments.id,
                        deploymentId: previewEnvironments.deploymentId,
                        serviceId: deployments.serviceId,
                        subdomain: previewEnvironments.subdomain,
                        fullDomain: previewEnvironments.fullDomain,
                        expiresAt: previewEnvironments.expiresAt,
                        isActive: previewEnvironments.isActive,
                        metadata: previewEnvironments.metadata,
                    })
                    .from(previewEnvironments)
                    .innerJoin(
                        deployments,
                        eq(deployments.id, previewEnvironments.deploymentId)
                    )
                    .where(eq(previewEnvironments.id, previewId))
                    .limit(1)
                return row === undefined
                    ? null
                    : { ...row, runId: runIdOf(row.metadata) }
            })
        })
    }

    /** Push a preview's expiry out (extend). Returns null when the row is gone. */
    extendExpiry(previewId: string, expiresAt: Date) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .update(previewEnvironments)
                    .set({ expiresAt, updatedAt: new Date() })
                    .where(eq(previewEnvironments.id, previewId))
                    .returning({ id: previewEnvironments.id })
                return row ?? null
            })
        })
    }

    /**
     * DEPLOY-107: settle a preview row's provisioning state. The webhook answers
     * before the queued job runs, so this is how its outcome becomes visible.
     * Merges the metadata: the branch, PR link and run id stay.
     */
    markProvisioningStatus(
        subdomain: string,
        status: PreviewProvisioningStatus,
        error?: string
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .select({
                        id: previewEnvironments.id,
                        metadata: previewEnvironments.metadata,
                    })
                    .from(previewEnvironments)
                    .where(eq(previewEnvironments.subdomain, subdomain))
                    .limit(1)
                if (row === undefined) return null
                const metadata: PreviewMetadata = {
                    ...(row.metadata ?? {}),
                    provisioningStatus: status,
                }
                if (error === undefined) {
                    delete metadata.provisioningError
                } else {
                    metadata.provisioningError = error
                }
                await db
                    .update(previewEnvironments)
                    .set({ metadata, updatedAt: new Date() })
                    .where(eq(previewEnvironments.id, row.id))
                return row.id
            })
        })
    }

    /** Mark one preview inactive (destroy). Idempotent. */
    deactivateById(previewId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            yield* database.use(async (db) => {
                await db
                    .update(previewEnvironments)
                    .set({ isActive: false, updatedAt: new Date() })
                    .where(eq(previewEnvironments.id, previewId))
            })
        })
    }

    /** Mark every active preview row matching a full domain inactive. */
    deactivateByFullDomain(fullDomain: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            yield* database.use(async (db) => {
                await db
                    .update(previewEnvironments)
                    .set({ isActive: false, updatedAt: new Date() })
                    .where(eq(previewEnvironments.fullDomain, fullDomain))
            })
        })
    }

    /** Active preview environments that have expired (expiresAt < now). */
    findExpired(now: Date = new Date()) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) =>
                db
                    .select({
                        id: previewEnvironments.id,
                        serviceId: deployments.serviceId,
                        subdomain: previewEnvironments.subdomain,
                        fullDomain: previewEnvironments.fullDomain,
                    })
                    .from(previewEnvironments)
                    .innerJoin(
                        deployments,
                        eq(deployments.id, previewEnvironments.deploymentId)
                    )
                    .where(
                        and(
                            eq(previewEnvironments.isActive, true),
                            lt(previewEnvironments.expiresAt, now)
                        )
                    )
            )
        })
    }

    /**
     * DEPLOY-104: active rows nothing serves any more — their deployment failed
     * or was cancelled, or the row never got an expiry (so the TTL sweep, which
     * only looks at `expiresAt`, can never see it). Asks for no `now`: unlike
     * expiry, orphanhood is not a point in time.
     */
    findOrphaned() {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) =>
                db
                    .select({
                        id: previewEnvironments.id,
                        serviceId: deployments.serviceId,
                        subdomain: previewEnvironments.subdomain,
                        fullDomain: previewEnvironments.fullDomain,
                    })
                    .from(previewEnvironments)
                    .innerJoin(
                        deployments,
                        eq(deployments.id, previewEnvironments.deploymentId)
                    )
                    .where(
                        and(
                            eq(previewEnvironments.isActive, true),
                            or(
                                inArray(deployments.status, [
                                    'failed',
                                    'cancelled',
                                ]),
                                isNull(previewEnvironments.expiresAt)
                            )
                        )
                    )
            )
        })
    }

    /** Latest deployment for a service (used to attach preview rows). */
    findLatestDeploymentByService(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [deployment] = await db
                    .select({ id: deployments.id })
                    .from(deployments)
                    .where(eq(deployments.serviceId, serviceId))
                    .orderBy(desc(deployments.createdAt))
                    .limit(1)
                return deployment ?? null
            })
        })
    }

    /**
     * PROJ-164: the stored dependency graph a preview of `serviceId` would run.
     *
     * One query for the project's edges: the graph is small, and a walk that fetched hop by hop
     * would be one round trip per dependency. The target's project comes with each row, so a
     * cross-project edge is refused by the planner instead of being silently dropped here.
     */
    findDependencyGraphForService(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [root] = await db
                    .select({ projectId: services.projectId })
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
                if (!root) return null

                const siblings = await db
                    .select({ id: services.id })
                    .from(services)
                    .where(eq(services.projectId, root.projectId))
                if (siblings.length === 0) {
                    return { projectId: root.projectId, edges: [] }
                }

                const rows = await db
                    .select({
                        serviceId: serviceDependencies.serviceId,
                        dependsOnServiceId:
                            serviceDependencies.dependsOnServiceId,
                        isRequired: serviceDependencies.isRequired,
                        dependsOnProjectId: services.projectId,
                        targetConfig: serviceDependencies.targetConfig,
                    })
                    .from(serviceDependencies)
                    .innerJoin(
                        services,
                        eq(services.id, serviceDependencies.dependsOnServiceId)
                    )
                    .where(
                        inArray(
                            serviceDependencies.serviceId,
                            siblings.map((sibling) => sibling.id)
                        )
                    )

                return {
                    projectId: root.projectId,
                    edges: rows.map((row) => edgeOf(row)),
                }
            })
        })
    }

    /** Insert (or upsert on subdomain conflict) a preview environment row. */ upsertPreview(input: {
        deploymentId: string
        subdomain: string
        fullDomain: string
        branchName?: string
        pullRequestUrl?: string
        /** TTL from the project settings; the platform default when absent. */
        ttlHours?: number
        /** PROJ-164: the preview RUN this row belongs to, so teardown releases the whole run. */
        runId?: string
        /** DEPLOY-107: the state the row starts in, before its steps run. */
        provisioningStatus?: PreviewProvisioningStatus
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            yield* database.use(async (db) => {
                const now = new Date()
                const ttlHours = input.ttlHours ?? DEFAULT_PREVIEW_TTL_HOURS
                const expiresAt = new Date(now.getTime() + ttlHours * 3_600_000)
                const metadata = {
                    branchName: input.branchName ?? undefined,
                    pullRequestUrl: input.pullRequestUrl ?? undefined,
                    provisioningStatus:
                        input.provisioningStatus ?? 'provisioning',
                    ...(input.runId === undefined
                        ? {}
                        : { runId: input.runId }),
                } as PreviewMetadata

                await db
                    .insert(previewEnvironments)
                    .values({
                        deploymentId: input.deploymentId,
                        subdomain: input.subdomain,
                        fullDomain: input.fullDomain,
                        sslEnabled: true,
                        isActive: true,
                        webhookTriggered: true,
                        expiresAt,
                        metadata,
                        createdAt: now,
                        updatedAt: now,
                    })
                    .onConflictDoUpdate({
                        target: previewEnvironments.subdomain,
                        set: {
                            fullDomain: input.fullDomain,
                            sslEnabled: true,
                            isActive: true,
                            webhookTriggered: true,
                            expiresAt,
                            metadata,
                            updatedAt: now,
                        },
                    })
            })
        })
    }

    /**
     * The project's preview policy: `settings.autoCleanupDays` drives the TTL and
     * `settings.maxPreviewEnvironments` caps the number of active previews
     * (PROJ-071). Settings are a flat JSONB blob, so an absent key means the
     * platform default.
     */
    findPolicyForService(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .select({ settings: projects.settings })
                    .from(services)
                    .innerJoin(projects, eq(projects.id, services.projectId))
                    .where(eq(services.id, serviceId))
                    .limit(1)
                const settings =
                    row && typeof row.settings === 'object' && row.settings
                        ? (row.settings as Record<string, unknown>)
                        : {}
                const autoCleanupDays = settings['autoCleanupDays']
                const maxPreviews = settings['maxPreviewEnvironments']
                return {
                    ttlHours:
                        typeof autoCleanupDays === 'number' &&
                        Number.isFinite(autoCleanupDays) &&
                        autoCleanupDays > 0
                            ? Math.round(autoCleanupDays * 24)
                            : DEFAULT_PREVIEW_TTL_HOURS,
                    maxPreviews:
                        typeof maxPreviews === 'number' &&
                        Number.isFinite(maxPreviews) &&
                        maxPreviews > 0
                            ? Math.floor(maxPreviews)
                            : null,
                } satisfies PreviewPolicy
            })
        })
    }

    /** Active previews of the project that owns `serviceId` (quota check). */
    countActiveForServiceProject(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [owner] = await db
                    .select({ projectId: services.projectId })
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
                if (!owner) return 0
                const rows = await db
                    .select({ id: previewEnvironments.id })
                    .from(previewEnvironments)
                    .innerJoin(
                        deployments,
                        eq(deployments.id, previewEnvironments.deploymentId)
                    )
                    .innerJoin(services, eq(services.id, deployments.serviceId))
                    .where(
                        and(
                            eq(previewEnvironments.isActive, true),
                            eq(services.projectId, owner.projectId)
                        )
                    )
                return rows.length
            })
        })
    }

    /**
     * The project's previews with the runtime facts the UI needs: TTL, PR
     * link, branch, deployment status and the container name/image (resource
     * chip). Read-only projection; the lifecycle stays in the services.
     */
    listByProject(projectId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(
                async (db): Promise<ProjectPreviewRow[]> => {
                    const rows = await db
                        .select({
                            id: previewEnvironments.id,
                            subdomain: previewEnvironments.subdomain,
                            fullDomain: previewEnvironments.fullDomain,
                            isActive: previewEnvironments.isActive,
                            webhookTriggered:
                                previewEnvironments.webhookTriggered,
                            expiresAt: previewEnvironments.expiresAt,
                            deploymentId: previewEnvironments.deploymentId,
                            serviceId: deployments.serviceId,
                            serviceName: services.name,
                            previewMetadata: previewEnvironments.metadata,
                            deploymentStatus: deployments.status,
                            containerName: deployments.containerName,
                            containerImage: deployments.containerImage,
                            createdAt: previewEnvironments.createdAt,
                            updatedAt: previewEnvironments.updatedAt,
                        })
                        .from(previewEnvironments)
                        .innerJoin(
                            deployments,
                            eq(deployments.id, previewEnvironments.deploymentId)
                        )
                        .innerJoin(
                            services,
                            eq(services.id, deployments.serviceId)
                        )
                        .where(eq(services.projectId, projectId))
                        .orderBy(desc(previewEnvironments.createdAt))

                    return rows.map((row) => {
                        const provisioning = provisioningOf(row.previewMetadata)
                        return {
                            id: row.id,
                            subdomain: row.subdomain,
                            fullDomain: row.fullDomain,
                            isActive: row.isActive,
                            webhookTriggered: row.webhookTriggered,
                            expiresAt: row.expiresAt,
                            deploymentId: row.deploymentId,
                            serviceId: row.serviceId,
                            serviceName: row.serviceName,
                            branchName: row.previewMetadata?.branchName ?? null,
                            pullRequestUrl:
                                row.previewMetadata?.pullRequestUrl ?? null,
                            deploymentStatus: row.deploymentStatus,
                            provisioningStatus: provisioning.status,
                            provisioningError: provisioning.error,
                            containerName: row.containerName ?? null,
                            containerImage: row.containerImage ?? null,
                            createdAt: row.createdAt,
                            updatedAt: row.updatedAt,
                        }
                    })
                }
            )
        })
    }
}

/** The store's public surface is exactly the implementation's methods. */
export type PreviewEnvironmentStoreShape = PreviewEnvironmentStoreImpl

/** Effect key = NestJS token. */
export class PreviewEnvironmentStore extends Context.Service<
    PreviewEnvironmentStore,
    PreviewEnvironmentStoreShape
>()('fleet/PreviewEnvironmentStore') {
    /** Resolves the requirements the methods name when a call runs. */
    static readonly live: PreviewEnvironmentStoreShape =
        new PreviewEnvironmentStoreImpl()
}
