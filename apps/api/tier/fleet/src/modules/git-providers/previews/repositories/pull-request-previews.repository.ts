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
import { and, desc, eq, inArray, isNotNull, lt, type SQL } from 'drizzle-orm'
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
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
    runtimeInternalReadsContract,
} from '@deployer/shared/core/modules/peer-reads/index'
import {
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'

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
    connectionName: gitProviderConnections.name,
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
    constructor(private readonly peer?: PeerReads) {}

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
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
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
                    const [existing] = yield* db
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
                    const [row] = yield* db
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
                        return yield* Effect.fail(
                            new StorageFailure({
                                cause: new Error(
                                    'pull_request_previews upsert returned no row'
                                ),
                            })
                        )
                    }
                    return {
                        row,
                        created: existing === undefined,
                    }
                })
            )
        })
    }

    /** One row by id, whatever its state (destroy is idempotent). */
    findById(id: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(pullRequestPreviews)
                        .where(eq(pullRequestPreviews.id, id))
                        .limit(1)
                    return row ?? null
                })
            )
        })
    }

    /** The console read: previews + names + deployment state + newest status check. */
    list(filters: PullRequestPreviewFilters) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const conditions: SQL[] = []
                    if (filters.projectId !== undefined) {
                        conditions.push(
                            eq(pullRequestPreviews.projectId, filters.projectId)
                        )
                    }
                    if (filters.serviceId !== undefined) {
                        conditions.push(
                            eq(
                                pullRequestPreviews.serviceId,
                                filters.serviceId
                            )
                        )
                    }
                    if (filters.provider !== undefined) {
                        conditions.push(
                            eq(pullRequestPreviews.provider, filters.provider)
                        )
                    }
                    if (filters.status !== undefined) {
                        conditions.push(
                            eq(pullRequestPreviews.status, filters.status)
                        )
                    }
                    if (filters.connectionId !== undefined) {
                        conditions.push(
                            eq(
                                pullRequestPreviews.connectionId,
                                filters.connectionId
                            )
                        )
                    }

                    const rows = yield* db
                        .select(listProjection)
                        .from(pullRequestPreviews)
                        .innerJoin(
                            gitProviderConnections,
                            eq(
                                gitProviderConnections.id,
                                pullRequestPreviews.connectionId
                            )
                        )
                        .where(
                            conditions.length > 0
                                ? and(...conditions)
                                : undefined
                        )
                        .orderBy(desc(pullRequestPreviews.updatedAt))
                        .limit(filters.limit)
                    const enriched = yield* resolvePreviewRows(peer, rows)
                    return yield* withStatusChecks(db, enriched)
                })
            )
        })
    }

    /** One preview with the same projection as `list`, or null. */
    findView(id: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select(listProjection)
                        .from(pullRequestPreviews)
                        .innerJoin(
                            gitProviderConnections,
                            eq(
                                gitProviderConnections.id,
                                pullRequestPreviews.connectionId
                            )
                        )
                        .where(eq(pullRequestPreviews.id, id))
                        .limit(1)
                    if (row === undefined) return null
                    const peer = yield* requirePeerReads(peerReads)
                    const [enriched] = yield* resolvePreviewRows(peer, [row])
                    if (enriched === undefined) return null
                    const [withCheck] = yield* withStatusChecks(db, [enriched])
                    return withCheck ?? null
                })
            )
        })
    }

    /** The preview a deployment backs, for the `deployment.status.updated` consumer. */
    findByDeploymentId(deploymentId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select()
                        .from(pullRequestPreviews)
                        .where(
                            eq(pullRequestPreviews.deploymentId, deploymentId)
                        )
                        .orderBy(desc(pullRequestPreviews.updatedAt))
                        .limit(1)
                    return row ?? null
                })
            )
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
            return yield* storage(database, (db) =>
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
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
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
                    const [row] = yield* db
                        .update(pullRequestPreviews)
                        .set(updates)
                        .where(eq(pullRequestPreviews.id, id))
                        .returning()
                    return row ?? null
                })
            )
        })
    }

    /** Settle a torn-down preview. `resourceRemoved` is kept in metadata for audit. */
    markDestroyed(id: string, input: MarkDestroyedInput = {}) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [existing] = yield* db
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
                    const [row] = yield* db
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
            )
        })
    }

    /** A refused preview: the reason is the row's detail, never an invented success. */
    markSkipped(id: string, reason: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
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
            )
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
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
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
            )
        })
    }

    /** Active previews whose TTL has passed, oldest first. */
    findExpired(now: Date, limit: number) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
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
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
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
            )
        })
    }

    /**
     * Services linked to a provider repository. The stored `provider_config`
     * may name the clone URL under either key; the comparison normalizes both
     * sides in JS because the JSONB value is not a canonical URL.
     */
    findServicesByRepository(provider: GitProviderName, repositoryUrl: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services: rows } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) =>
                    client.serviceRefs({ providerId: provider, limit: 500 })
            )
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
                    if (canonicalRepositoryUrl(source) !== wanted) return null
                    return {
                        id: row.id,
                        projectId: row.projectId,
                        name: row.name,
                        repositoryUrl: source,
                    }
                })
                .filter((row): row is LinkedServiceRow => row !== null)
                .slice(0, 50)
        })
    }
}

type PreviewBaseRow = PullRequestPreviewRow & {
    connectionName: string
}

function resolvePreviewRows(
    peer: PeerReads,
    rows: readonly PreviewBaseRow[]
): Effect.Effect<PreviewProjectionRow[], StorageFailure> {
    if (rows.length === 0) return Effect.succeed([])
    return Effect.gen(function* () {
        const serviceIds = [...new Set(rows.map((row) => row.serviceId))]
        const deploymentIds = [
            ...new Set(
                rows.flatMap((row) =>
                    row.deploymentId === null ? [] : [row.deploymentId]
                )
            ),
        ]
        const { services } = yield* peer.call(
            'project',
            projectInternalReadsContract,
            (client) => client.serviceRefs({ ids: serviceIds })
        )
        const deploymentStatuses = new Map<string, string>()
        if (deploymentIds.length > 0) {
            const { rows: deployments } = yield* peer.call(
                'runtime',
                runtimeInternalReadsContract,
                (client) => client.deploymentsByIds({ ids: deploymentIds })
            )
            for (const deployment of deployments) {
                deploymentStatuses.set(deployment.id, deployment.status)
            }
        }
        const serviceNames = new Map(
            services.map((service) => [service.id, service.name])
        )
        return rows.flatMap((row): PreviewProjectionRow[] => {
            const serviceName = serviceNames.get(row.serviceId)
            if (serviceName === undefined) return []
            return [
                {
                    ...row,
                    serviceName,
                    deploymentStatus:
                        row.deploymentId === null
                            ? null
                            : (deploymentStatuses.get(row.deploymentId) ??
                              null),
                },
            ]
        })
    })
}

/**
 * Join the newest status check per preview in ONE bounded query. The page is
 * already limited; `selectDistinctOn` keeps one row per preview at the
 * database, so the JS side is a map lookup, not a filter over every commit.
 */
function withStatusChecks(
    db: GlobalDatabase,
    rows: PreviewProjectionRow[]
): Effect.Effect<PullRequestPreviewListRow[], unknown> {
    if (rows.length === 0) return Effect.succeed([])
    return Effect.gen(function* () {
        const checks = yield* db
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
    })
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
