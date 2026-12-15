/**
 * Durable store for pull-request previews (`pull_request_previews`).
 *
 * Drizzle only: no lifecycle decision lives here. The row is the state machine
 * (`queued → provisioning → ready | failed → destroying → destroyed`, plus
 * `skipped`), and every read the console needs is a projection over the same
 * row plus the service, connection and deployment it names. The list does not
 * fan out one status-check query per preview: the newest check for the page is
 * read in ONE bounded query and joined in memory.
 */
import {
    and,
    count,
    desc,
    eq,
    inArray,
    isNotNull,
    lt,
    type SQL,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { previewEnvironments } from '@deployer/schema/global/fleet/deployment'
import { gitProviderConnections } from '@deployer/schema/global/platform/git-provider-connection'
import {
    pullRequestPreviews,
    type PullRequestPreviewRow,
    type PullRequestPreviewStatus,
} from '@deployer/schema/global/platform/preview-environment'
import { previewStatusChecks } from '@deployer/schema/global/platform/preview-status-check'
import type { PreviewStatusCheckState } from '@deployer/schema/global/platform/preview-status-check'
import { services } from '@deployer/schema/global/project/deployment'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import { FleetDb } from '@/core/database/fleet-db'
import type { GitProviderName } from '@/modules/git-providers/services/git-provider.types'

/** The status-check facts the preview list chip shows, flattened for the contract. */
export type PreviewStatusCheckSummary = {
    id: string
    state: PreviewStatusCheckState
    context: string
    commitSha: string
    targetUrl: string | null
    externalCheckId: string | null
    refusalReason: string | null
    updatedAt: Date
}

/** One preview + the names and runtime state the console renders. */
export type PullRequestPreviewListRow = PullRequestPreviewRow & {
    serviceName: string
    connectionName: string
    deploymentStatus: string | null
    statusCheck: PreviewStatusCheckSummary | null
}

export type PullRequestPreviewFilters = {
    projectId?: string
    serviceId?: string
    provider?: GitProviderName
    status?: PullRequestPreviewStatus
    connectionId?: string
    limit: number
    offset?: number
}

type PullRequestPreviewConditionFilters = Omit<
    PullRequestPreviewFilters,
    'limit' | 'offset'
>

function previewConditions(filters: PullRequestPreviewConditionFilters): SQL[] {
    const conditions: SQL[] = []
    if (filters.projectId !== undefined) {
        conditions.push(eq(pullRequestPreviews.projectId, filters.projectId))
    }
    if (filters.serviceId !== undefined) {
        conditions.push(eq(pullRequestPreviews.serviceId, filters.serviceId))
    }
    if (filters.provider !== undefined) {
        conditions.push(eq(pullRequestPreviews.provider, filters.provider))
    }
    if (filters.status !== undefined) {
        conditions.push(eq(pullRequestPreviews.status, filters.status))
    }
    if (filters.connectionId !== undefined) {
        conditions.push(
            eq(pullRequestPreviews.connectionId, filters.connectionId)
        )
    }
    return conditions
}

export type UpsertPullRequestPreviewInput = {
    connectionId: string
    provider: GitProviderName
    repositoryExternalId: string | null
    repositoryFullName: string
    repositoryUrl: string
    pullRequestNumber: number
    headSha: string
    headBranch: string | null
    baseBranch: string
    baseSha: string | null
    serviceId: string
    projectId: string
    previewName: string
    status: PullRequestPreviewStatus
    deliveryId: string
    ttlAt: Date | null
}

export type MarkProvisioningInput = {
    status: PullRequestPreviewStatus
    detail: string | null
    deploymentId?: string | null
    previewName?: string
    previewDomain?: string | null
    previewUrl?: string | null
    legacyPreviewId?: string | null
    ttlAt?: Date | null
}

export type MarkDestroyedInput = {
    detail?: string | null
    resourceRemoved?: boolean
}

/** A legacy `preview_environments` row, as the new lifecycle reads it back. */
export type LegacyPreviewRow = {
    id: string
    deploymentId: string
    expiresAt: Date | null
    isActive: boolean
}

/** A service whose stored source URL is this repository (one service is one preview). */
export type LinkedServiceRow = {
    id: string
    projectId: string
    name: string
    repositoryUrl: string
}

/**
 * Canonical `host/owner/repo` for a repository URL, so the service's stored
 * clone URL and the provider's payload URL compare regardless of scheme,
 * `.git`, a trailing slash or a `git@host:` prefix.
 */
export function canonicalRepositoryUrl(value: string): string {
    let url = value.trim().toLowerCase()
    url = url.replace(/^git\+/, '')
    url = url.replace(/^ssh:\/\//, '')
    url = url.replace(/^https?:\/\//, '')
    url = url.replace(/^git@([^:/]+)[:/]/, '$1/')
    url = url.replace(/\/+$/, '')
    url = url.replace(/\.git$/, '')
    return url
}

/** One preview row + its names, built by the same projection as `list`. */
const listProjection = {
    id: pullRequestPreviews.id,
    connectionId: pullRequestPreviews.connectionId,
    provider: pullRequestPreviews.provider,
    repositoryExternalId: pullRequestPreviews.repositoryExternalId,
    repositoryFullName: pullRequestPreviews.repositoryFullName,
    repositoryUrl: pullRequestPreviews.repositoryUrl,
    pullRequestNumber: pullRequestPreviews.pullRequestNumber,
    headSha: pullRequestPreviews.headSha,
    headBranch: pullRequestPreviews.headBranch,
    baseBranch: pullRequestPreviews.baseBranch,
    baseSha: pullRequestPreviews.baseSha,
    serviceId: pullRequestPreviews.serviceId,
    projectId: pullRequestPreviews.projectId,
    environmentName: pullRequestPreviews.environmentName,
    status: pullRequestPreviews.status,
    statusDetail: pullRequestPreviews.statusDetail,
    previewName: pullRequestPreviews.previewName,
    previewDomain: pullRequestPreviews.previewDomain,
    previewUrl: pullRequestPreviews.previewUrl,
    deploymentId: pullRequestPreviews.deploymentId,
    legacyPreviewId: pullRequestPreviews.legacyPreviewId,
    ttlAt: pullRequestPreviews.ttlAt,
    closedAt: pullRequestPreviews.closedAt,
    deliveryId: pullRequestPreviews.deliveryId,
    lastDeliveryId: pullRequestPreviews.lastDeliveryId,
    metadata: pullRequestPreviews.metadata,
    createdAt: pullRequestPreviews.createdAt,
    updatedAt: pullRequestPreviews.updatedAt,
    serviceName: services.name,
    connectionName: gitProviderConnections.name,
    deploymentStatus: deployments.status,
} as const

function statusCheckSummary(
    row: typeof previewStatusChecks.$inferSelect
): PreviewStatusCheckSummary {
    return {
        id: row.id,
        state: row.state,
        context: row.context,
        commitSha: row.commitSha,
        targetUrl: row.targetUrl,
        externalCheckId: row.externalCheckId,
        refusalReason: row.refusalReason,
        updatedAt: row.updatedAt,
    }
}

/**
 * Data access for the pull-request preview lifecycle and its console read.
 * Drizzle only: no constructor DI, every method yields `FleetDb` when it runs.
 */
export class PullRequestPreviewsStoreImpl {
    /**
     * Insert or refresh one preview, keyed by the unique
     * `(connection, repository, pull request, service)`.
     *
     * A row that was `destroyed` is revived as a NEW lifecycle when a later
     * synchronize/reopen event names it again: the status is the caller's
     * (explicitly `queued`), and the closed timestamp is cleared. Nothing else
     * writes an active row over a destroyed one.
     */
    upsert(input: UpsertPullRequestPreviewInput) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const owner = and(
                    eq(pullRequestPreviews.connectionId, input.connectionId),
                    eq(
                        pullRequestPreviews.repositoryFullName,
                        input.repositoryFullName
                    ),
                    eq(
                        pullRequestPreviews.pullRequestNumber,
                        input.pullRequestNumber
                    ),
                    eq(pullRequestPreviews.serviceId, input.serviceId)
                )
                const [existing] = await db
                    .select({ id: pullRequestPreviews.id })
                    .from(pullRequestPreviews)
                    .where(owner)
                    .limit(1)

                const now = new Date()
                const values = {
                    connectionId: input.connectionId,
                    provider: input.provider,
                    repositoryExternalId: input.repositoryExternalId,
                    repositoryFullName: input.repositoryFullName,
                    repositoryUrl: input.repositoryUrl,
                    pullRequestNumber: input.pullRequestNumber,
                    headSha: input.headSha,
                    headBranch: input.headBranch,
                    baseBranch: input.baseBranch,
                    baseSha: input.baseSha,
                    serviceId: input.serviceId,
                    projectId: input.projectId,
                    previewName: input.previewName,
                    status: input.status,
                    statusDetail: null,
                    ttlAt: input.ttlAt,
                    deliveryId: input.deliveryId,
                    lastDeliveryId: input.deliveryId,
                    closedAt: null,
                    updatedAt: now,
                }
                const [row] = await db
                    .insert(pullRequestPreviews)
                    .values({ ...values, createdAt: now })
                    .onConflictDoUpdate({
                        target: [
                            pullRequestPreviews.connectionId,
                            pullRequestPreviews.repositoryFullName,
                            pullRequestPreviews.pullRequestNumber,
                            pullRequestPreviews.serviceId,
                        ],
                        set: values,
                    })
                    .returning()
                if (row === undefined) {
                    throw new Error(
                        'pull_request_previews upsert returned no row'
                    )
                }
                return {
                    row,
                    created: existing === undefined,
                }
            })
        })
    }

    /** One service by id, with its stored repository URL (null when none is valid). */
    findServiceById(serviceId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .select({
                        id: services.id,
                        projectId: services.projectId,
                        name: services.name,
                        providerConfig: services.providerConfig,
                    })
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
                if (row === undefined) return null
                const config =
                    row.providerConfig !== null &&
                    typeof row.providerConfig === 'object'
                        ? row.providerConfig
                        : {}
                const source = config.sourceUrl ?? config.repositoryUrl
                if (typeof source !== 'string' || source.length === 0) {
                    return null
                }
                return {
                    id: row.id,
                    projectId: row.projectId,
                    name: row.name,
                    repositoryUrl: source,
                } satisfies LinkedServiceRow
            })
        })
    }

    /** One row by id, whatever its state (destroy is idempotent). */
    findById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .select()
                    .from(pullRequestPreviews)
                    .where(eq(pullRequestPreviews.id, id))
                    .limit(1)
                return row ?? null
            })
        })
    }

    /** The console read: previews + names + deployment state + newest status check. */
    list(filters: PullRequestPreviewFilters) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const conditions = previewConditions(filters)

                const rows = await db
                    .select(listProjection)
                    .from(pullRequestPreviews)
                    .innerJoin(
                        services,
                        eq(services.id, pullRequestPreviews.serviceId)
                    )
                    .innerJoin(
                        gitProviderConnections,
                        eq(
                            gitProviderConnections.id,
                            pullRequestPreviews.connectionId
                        )
                    )
                    .leftJoin(
                        deployments,
                        eq(deployments.id, pullRequestPreviews.deploymentId)
                    )
                    .where(
                        conditions.length > 0 ? and(...conditions) : undefined
                    )
                    .orderBy(
                        desc(pullRequestPreviews.updatedAt),
                        desc(pullRequestPreviews.id)
                    )
                    .limit(filters.limit)
                    .offset(filters.offset ?? 0)

                return withStatusChecks(db, rows)
            })
        })
    }

    /** Total rows matching the same filters as `list`, for pagination. */
    count(filters: PullRequestPreviewConditionFilters) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const conditions = previewConditions(filters)
                const rows = await db
                    .select({ count: count() })
                    .from(pullRequestPreviews)
                    .innerJoin(
                        services,
                        eq(services.id, pullRequestPreviews.serviceId)
                    )
                    .innerJoin(
                        gitProviderConnections,
                        eq(
                            gitProviderConnections.id,
                            pullRequestPreviews.connectionId
                        )
                    )
                    .where(
                        conditions.length > 0 ? and(...conditions) : undefined
                    )
                return Number(rows[0]?.count ?? 0)
            })
        })
    }

    /** One preview with the same projection as `list`, or null. */
    findView(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .select(listProjection)
                    .from(pullRequestPreviews)
                    .innerJoin(
                        services,
                        eq(services.id, pullRequestPreviews.serviceId)
                    )
                    .innerJoin(
                        gitProviderConnections,
                        eq(
                            gitProviderConnections.id,
                            pullRequestPreviews.connectionId
                        )
                    )
                    .leftJoin(
                        deployments,
                        eq(deployments.id, pullRequestPreviews.deploymentId)
                    )
                    .where(eq(pullRequestPreviews.id, id))
                    .limit(1)
                if (row === undefined) return null
                const [withCheck] = await withStatusChecks(db, [row])
                return withCheck ?? null
            })
        })
    }

    /** The preview a deployment backs, for the `deployment.status.updated` consumer. */
    findByDeploymentId(deploymentId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .select()
                    .from(pullRequestPreviews)
                    .where(eq(pullRequestPreviews.deploymentId, deploymentId))
                    .orderBy(desc(pullRequestPreviews.updatedAt))
                    .limit(1)
                return row ?? null
            })
        })
    }

    /** Every service's preview of one pull request (close/merge tears all of them down). */
    findByPullRequest(
        connectionId: string,
        repositoryFullName: string,
        pullRequestNumber: number
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) =>
                db
                    .select()
                    .from(pullRequestPreviews)
                    .where(
                        and(
                            eq(pullRequestPreviews.connectionId, connectionId),
                            eq(
                                pullRequestPreviews.repositoryFullName,
                                repositoryFullName
                            ),
                            eq(
                                pullRequestPreviews.pullRequestNumber,
                                pullRequestNumber
                            )
                        )
                    )
            )
        })
    }

    /** Record the state a lifecycle step reached; returns the updated row. */
    markProvisioning(id: string, input: MarkProvisioningInput) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const updates: Partial<
                    typeof pullRequestPreviews.$inferInsert
                > = {
                    status: input.status,
                    statusDetail: input.detail,
                    updatedAt: new Date(),
                }
                if (input.deploymentId !== undefined) {
                    updates.deploymentId = input.deploymentId
                }
                if (input.previewName !== undefined) {
                    updates.previewName = input.previewName
                }
                if (input.previewDomain !== undefined) {
                    updates.previewDomain = input.previewDomain
                }
                if (input.previewUrl !== undefined) {
                    updates.previewUrl = input.previewUrl
                }
                if (input.legacyPreviewId !== undefined) {
                    updates.legacyPreviewId = input.legacyPreviewId
                }
                if (input.ttlAt !== undefined) {
                    updates.ttlAt = input.ttlAt
                }
                if (input.status === 'destroying') {
                    updates.closedAt = new Date()
                }
                const [row] = await db
                    .update(pullRequestPreviews)
                    .set(updates)
                    .where(eq(pullRequestPreviews.id, id))
                    .returning()
                return row ?? null
            })
        })
    }

    /** Settle a torn-down preview. `resourceRemoved` is kept in metadata for audit. */
    markDestroyed(id: string, input: MarkDestroyedInput = {}) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [existing] = await db
                    .select({ metadata: pullRequestPreviews.metadata })
                    .from(pullRequestPreviews)
                    .where(eq(pullRequestPreviews.id, id))
                    .limit(1)
                if (existing === undefined) return null
                const metadata: Record<string, unknown> = {
                    ...(existing.metadata ?? {}),
                    destroyedAt: new Date().toISOString(),
                    ...(input.resourceRemoved === undefined
                        ? {}
                        : { resourceRemoved: input.resourceRemoved }),
                }
                const [row] = await db
                    .update(pullRequestPreviews)
                    .set({
                        status: 'destroyed',
                        statusDetail: input.detail ?? null,
                        metadata,
                        updatedAt: new Date(),
                    })
                    .where(eq(pullRequestPreviews.id, id))
                    .returning()
                return row ?? null
            })
        })
    }

    /** A refused preview: the reason is the row's detail, never an invented success. */
    markSkipped(id: string, reason: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .update(pullRequestPreviews)
                    .set({
                        status: 'skipped',
                        statusDetail: reason,
                        updatedAt: new Date(),
                    })
                    .where(eq(pullRequestPreviews.id, id))
                    .returning()
                return row ?? null
            })
        })
    }

    /** Keep the delivery/facts current on a preview that needs no new deployment. */
    touchDelivery(
        id: string,
        deliveryId: string,
        headSha: string,
        headBranch: string | null,
        baseBranch: string
    ) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .update(pullRequestPreviews)
                    .set({
                        lastDeliveryId: deliveryId,
                        headSha,
                        headBranch,
                        baseBranch,
                        updatedAt: new Date(),
                    })
                    .where(eq(pullRequestPreviews.id, id))
                    .returning()
                return row ?? null
            })
        })
    }

    /** Active previews whose TTL has passed, oldest first. */
    findExpired(now: Date, limit: number) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) =>
                db
                    .select()
                    .from(pullRequestPreviews)
                    .where(
                        and(
                            isNotNull(pullRequestPreviews.ttlAt),
                            lt(pullRequestPreviews.ttlAt, now),
                            inArray(pullRequestPreviews.status, [
                                'queued',
                                'provisioning',
                                'ready',
                                'failed',
                            ])
                        )
                    )
                    .orderBy(pullRequestPreviews.ttlAt)
                    .limit(limit)
            )
        })
    }

    /** The legacy `preview_environments` row a provisioning step wrote, by preview name. */
    findLegacyPreviewBySubdomain(subdomain: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const [row] = await db
                    .select({
                        id: previewEnvironments.id,
                        deploymentId: previewEnvironments.deploymentId,
                        expiresAt: previewEnvironments.expiresAt,
                        isActive: previewEnvironments.isActive,
                    })
                    .from(previewEnvironments)
                    .where(eq(previewEnvironments.subdomain, subdomain))
                    .orderBy(desc(previewEnvironments.createdAt))
                    .limit(1)
                return row ?? null
            })
        })
    }

    /**
     * Services linked to a provider repository. The stored `provider_config`
     * may name the clone URL under either key; the comparison normalizes both
     * sides in JS because the JSONB value is not a canonical URL.
     */
    findServicesByRepository(provider: GitProviderName, repositoryUrl: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* database.use(async (db) => {
                const rows = await db
                    .select({
                        id: services.id,
                        projectId: services.projectId,
                        name: services.name,
                        providerConfig: services.providerConfig,
                    })
                    .from(services)
                    .where(eq(services.providerId, provider))
                    .limit(50)
                const wanted = canonicalRepositoryUrl(repositoryUrl)
                return rows
                    .map((row): LinkedServiceRow | null => {
                        const config =
                            row.providerConfig !== null &&
                            typeof row.providerConfig === 'object'
                                ? row.providerConfig
                                : {}
                        const source = config.sourceUrl ?? config.repositoryUrl
                        if (typeof source !== 'string' || source.length === 0) {
                            return null
                        }
                        if (canonicalRepositoryUrl(source) !== wanted)
                            return null
                        return {
                            id: row.id,
                            projectId: row.projectId,
                            name: row.name,
                            repositoryUrl: source,
                        }
                    })
                    .filter((row): row is LinkedServiceRow => row !== null)
            })
        })
    }
}

/**
 * Join the newest status check per preview in ONE bounded query. The page is
 * already limited; `selectDistinctOn` keeps one row per preview at the
 * database, so the JS side is a map lookup, not a filter over every commit.
 */
async function withStatusChecks(
    db: GlobalDatabase,
    rows: PreviewProjectionRow[]
): Promise<PullRequestPreviewListRow[]> {
    if (rows.length === 0) return []
    const checks = await db
        .selectDistinctOn([previewStatusChecks.previewId])
        .from(previewStatusChecks)
        .where(
            inArray(
                previewStatusChecks.previewId,
                rows.map((row) => row.id)
            )
        )
        .orderBy(
            previewStatusChecks.previewId,
            desc(previewStatusChecks.createdAt)
        )
    const newest = new Map(
        checks.map((check) => [check.previewId, statusCheckSummary(check)])
    )
    return rows.map((row) => ({
        ...row,
        statusCheck: newest.get(row.id) ?? null,
    }))
}

type PreviewProjectionRow = PullRequestPreviewRow & {
    serviceName: string
    connectionName: string
    deploymentStatus: string | null
}

/** The store's public surface is exactly the implementation's methods. */
export type PullRequestPreviewsStoreShape = PullRequestPreviewsStoreImpl

/** Effect key = NestJS token. */
export class PullRequestPreviewsStore extends Context.Service<
    PullRequestPreviewsStore,
    PullRequestPreviewsStoreShape
>()('fleet/PullRequestPreviewsStore') {
    /** Resolves the requirements the methods name when a call runs. */
    static readonly live: PullRequestPreviewsStoreShape =
        new PullRequestPreviewsStoreImpl()
}
