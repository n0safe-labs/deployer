import { and, desc, eq, lt } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    previewDependencyModeSchema,
    previewDependencySeedSchema,
} from '@deployer/runtime-contracts'
import { previewEnvironments } from '@deployer/schema/global/fleet/deployment'
import { resolvePreviewPolicy } from '@deployer/shared/core/modules/deployment/preview-policy'
import { storage } from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
    runtimeInternalReadsContract,
} from '@deployer/shared/core/modules/peer-reads/index'

import { FleetDb } from '@/core/database/fleet-db'
import type { PreviewDependencyEdge } from '@/modules/previews/preview-run-plan'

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
    const value: unknown = Reflect.get(metadata, 'runId')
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
    const status = record.provisioningStatus
    const error = record.provisioningError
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
        config.link !== null && typeof config.link === 'object'
            ? (config.link as Record<string, unknown>)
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
                .parse(config.mode),
            seed: previewDependencySeedSchema.catch('none').parse(config.seed),
            link: Object.fromEntries(
                Object.entries(rawLink).filter(
                    (entry): entry is [string, string] =>
                        typeof entry[1] === 'string'
                )
            ),
        },
    }
}

type RuntimeDeploymentFact = {
    readonly id: string
    readonly serviceId: string
    readonly status: string
    readonly containerName: string | null
    readonly containerImage: string | null
}

function fetchDeploymentsByIds(peer: PeerReads, ids: readonly string[]) {
    const unique = [...new Set(ids)]
    return Effect.gen(function* () {
        const byId = new Map<string, RuntimeDeploymentFact>()
        for (let index = 0; index < unique.length; index += 500) {
            const { rows } = yield* peer.call(
                'runtime',
                runtimeInternalReadsContract,
                (client) =>
                    client.deploymentsByIds({
                        ids: unique.slice(index, index + 500),
                    })
            )
            for (const row of rows) byId.set(row.id, row)
        }
        return byId
    })
}

/**
 * Data access for the preview environment lifecycle (`preview_environments` + `deployments`).
 * Drizzle only: every method yields `FleetDb` when it reads the preview table.
 */
export class PreviewEnvironmentStoreImpl {
    constructor(private readonly peer?: PeerReads) {}

    /** The active preview row for a preview name (subdomain), if any. */
    findActiveBySubdomain(subdomain: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const database = yield* FleetDb
            const [row] = yield* storage(database, (db) =>
                db
                    .select({
                        id: previewEnvironments.id,
                        deploymentId: previewEnvironments.deploymentId,
                        fullDomain: previewEnvironments.fullDomain,
                        metadata: previewEnvironments.metadata,
                    })
                    .from(previewEnvironments)
                    .where(
                        and(
                            eq(previewEnvironments.subdomain, subdomain),
                            eq(previewEnvironments.isActive, true)
                        )
                    )
                    .limit(1)
            )
            if (row === undefined) return null
            const peer = yield* requirePeerReads(peerReads)
            const { rows } = yield* peer.call(
                'runtime',
                runtimeInternalReadsContract,
                (client) =>
                    client.deploymentsByIds({ ids: [row.deploymentId] })
            )
            const deployment = rows.find(
                (candidate) => candidate.id === row.deploymentId
            )
            if (deployment === undefined) return null
            return {
                id: row.id,
                deploymentId: row.deploymentId,
                serviceId: deployment.serviceId,
                fullDomain: row.fullDomain,
                metadata: row.metadata,
                runId: runIdOf(row.metadata),
            }
        })
    }

    /** A preview row by id, whatever its state (destroy is idempotent). */
    findById(previewId: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const database = yield* FleetDb
            const [row] = yield* storage(database, (db) =>
                db
                    .select({
                        id: previewEnvironments.id,
                        deploymentId: previewEnvironments.deploymentId,
                        subdomain: previewEnvironments.subdomain,
                        fullDomain: previewEnvironments.fullDomain,
                        expiresAt: previewEnvironments.expiresAt,
                        isActive: previewEnvironments.isActive,
                        metadata: previewEnvironments.metadata,
                    })
                    .from(previewEnvironments)
                    .where(eq(previewEnvironments.id, previewId))
                    .limit(1)
            )
            if (row === undefined) return null
            const peer = yield* requirePeerReads(peerReads)
            const { rows } = yield* peer.call(
                'runtime',
                runtimeInternalReadsContract,
                (client) =>
                    client.deploymentsByIds({ ids: [row.deploymentId] })
            )
            const deployment = rows.find(
                (candidate) => candidate.id === row.deploymentId
            )
            if (deployment === undefined) return null
            return {
                id: row.id,
                deploymentId: row.deploymentId,
                serviceId: deployment.serviceId,
                subdomain: row.subdomain,
                fullDomain: row.fullDomain,
                expiresAt: row.expiresAt,
                isActive: row.isActive,
                metadata: row.metadata,
                runId: runIdOf(row.metadata),
            }
        })
    }

    /** Push a preview's expiry out (extend). Returns null when the row is gone. */
    extendExpiry(previewId: string, expiresAt: Date) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .update(previewEnvironments)
                        .set({ expiresAt, updatedAt: new Date() })
                        .where(eq(previewEnvironments.id, previewId))
                        .returning({ id: previewEnvironments.id })
                    return row ?? null
                })
            )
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
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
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
                    yield* db
                        .update(previewEnvironments)
                        .set({ metadata, updatedAt: new Date() })
                        .where(eq(previewEnvironments.id, row.id))
                    return row.id
                })
            )
        })
    }

    /** Mark one preview inactive (destroy). Idempotent. */
    deactivateById(previewId: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            yield* storage(database, (db) =>
                db
                    .update(previewEnvironments)
                    .set({ isActive: false, updatedAt: new Date() })
                    .where(eq(previewEnvironments.id, previewId))
            )
        })
    }

    /** Mark every active preview row matching a full domain inactive. */
    deactivateByFullDomain(fullDomain: string) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            yield* storage(database, (db) =>
                db
                    .update(previewEnvironments)
                    .set({ isActive: false, updatedAt: new Date() })
                    .where(eq(previewEnvironments.fullDomain, fullDomain))
            )
        })
    }

    /** Active preview environments that have expired (expiresAt < now). */
    findExpired(now: Date = new Date()) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const database = yield* FleetDb
            const rows = yield* storage(database, (db) =>
                db
                    .select({
                        id: previewEnvironments.id,
                        deploymentId: previewEnvironments.deploymentId,
                        subdomain: previewEnvironments.subdomain,
                        fullDomain: previewEnvironments.fullDomain,
                    })
                    .from(previewEnvironments)
                    .where(
                        and(
                            eq(previewEnvironments.isActive, true),
                            lt(previewEnvironments.expiresAt, now)
                        )
                    )
            )
            if (rows.length === 0) return []
            const deployments = yield* fetchDeploymentsByIds(
                peer,
                rows.map((row) => row.deploymentId)
            )
            return rows.flatMap((row) => {
                const deployment = deployments.get(row.deploymentId)
                if (deployment === undefined) return []
                return [
                    {
                        id: row.id,
                        serviceId: deployment.serviceId,
                        subdomain: row.subdomain,
                        fullDomain: row.fullDomain,
                    },
                ]
            })
        })
    }

    /**
     * DEPLOY-104: active rows nothing serves any more — their deployment failed
     * or was cancelled, or the row never got an expiry (so the TTL sweep, which
     * only looks at `expiresAt`, can never see it). Asks for no `now`: unlike
     * expiry, orphanhood is not a point in time.
     */
    findOrphaned() {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const database = yield* FleetDb
            const rows = yield* storage(database, (db) =>
                db
                    .select({
                        id: previewEnvironments.id,
                        deploymentId: previewEnvironments.deploymentId,
                        subdomain: previewEnvironments.subdomain,
                        fullDomain: previewEnvironments.fullDomain,
                        expiresAt: previewEnvironments.expiresAt,
                    })
                    .from(previewEnvironments)
                    .where(eq(previewEnvironments.isActive, true))
            )
            if (rows.length === 0) return []
            const deployments = yield* fetchDeploymentsByIds(
                peer,
                rows.map((row) => row.deploymentId)
            )
            return rows.flatMap((row) => {
                const deployment = deployments.get(row.deploymentId)
                if (deployment === undefined) return []
                if (
                    deployment.status !== 'failed' &&
                    deployment.status !== 'cancelled' &&
                    row.expiresAt !== null
                ) {
                    return []
                }
                return [
                    {
                        id: row.id,
                        serviceId: deployment.serviceId,
                        subdomain: row.subdomain,
                        fullDomain: row.fullDomain,
                    },
                ]
            })
        })
    }

    /** Latest deployment for a service (used to attach preview rows). */
    findLatestDeploymentByService(serviceId: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { rows } = yield* peer.call(
                'runtime',
                runtimeInternalReadsContract,
                (client) =>
                    client.latestDeploymentsByService({
                        serviceIds: [serviceId],
                    })
            )
            const deployment = rows[0]
            return deployment === undefined ? null : { id: deployment.id }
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
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { graph } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.previewGraph({ serviceId })
            )
            if (graph === null || graph.projectId === null) return null
            return {
                projectId: graph.projectId,
                edges: graph.dependencies.map((row) => edgeOf(row)),
            }
        })
    }

    /** Insert (or upsert on subdomain conflict) a preview environment row. */ upsertPreview(input: {
        deploymentId: string
        subdomain: string
        fullDomain: string
        branchName?: string
        pullRequestUrl?: string
        /** TTL from the project's preview policy (PROJ-071). */
        ttlHours: number
        /** PROJ-164: the preview RUN this row belongs to, so teardown releases the whole run. */
        runId?: string
        /** DEPLOY-107: the state the row starts in, before its steps run. */
        provisioningStatus?: PreviewProvisioningStatus
    }) {
        return Effect.gen(function* () {
            const database = yield* FleetDb
            yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const now = new Date()
                    const expiresAt = new Date(
                        now.getTime() + input.ttlHours * 3_600_000
                    )
                    const metadata = {
                        branchName: input.branchName ?? undefined,
                        pullRequestUrl: input.pullRequestUrl ?? undefined,
                        provisioningStatus:
                            input.provisioningStatus ?? 'provisioning',
                        ...(input.runId === undefined
                            ? {}
                            : { runId: input.runId }),
                    } as PreviewMetadata

                    yield* db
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
            )
        })
    }

    /**
     * The project's preview policy: `settings.autoCleanupDays` drives the TTL and
     * `settings.maxPreviewEnvironments` caps the number of active previews
     * (PROJ-071). `resolvePreviewPolicy` is the same function the project API
     * uses for the values it shows, so the stored settings are what runs.
     */
    findPolicyForService(serviceId: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceRefs({ ids: [serviceId] })
            )
            const owner = services[0]
            if (owner === undefined) return resolvePreviewPolicy(null)
            const { projects } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.projectRefs({ ids: [owner.projectId] })
            )
            const settings = projects[0]?.settings ?? null
            return resolvePreviewPolicy(settings)
        })
    }

    /** Active previews of the project that owns `serviceId` (quota check). */
    countActiveForServiceProject(serviceId: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services: owners } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceRefs({ ids: [serviceId] })
            )
            const owner = owners[0]
            if (owner === undefined) return 0
            const database = yield* FleetDb
            const rows = yield* storage(database, (db) =>
                db
                    .select({ deploymentId: previewEnvironments.deploymentId })
                    .from(previewEnvironments)
                    .where(eq(previewEnvironments.isActive, true))
            )
            if (rows.length === 0) return 0
            const deployments = yield* fetchDeploymentsByIds(
                peer,
                rows.map((row) => row.deploymentId)
            )
            const serviceIds = [
                ...new Set(
                    [...deployments.values()].map(
                        (deployment) => deployment.serviceId
                    )
                ),
            ]
            const projectByService = new Map<string, string>()
            for (let index = 0; index < serviceIds.length; index += 500) {
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.serviceRefs({
                            ids: serviceIds.slice(index, index + 500),
                        })
                )
                for (const service of services) {
                    projectByService.set(service.id, service.projectId)
                }
            }
            let count = 0
            for (const row of rows) {
                const deployment = deployments.get(row.deploymentId)
                if (deployment === undefined) continue
                if (
                    projectByService.get(deployment.serviceId) !==
                    owner.projectId
                ) {
                    continue
                }
                count += 1
            }
            return count
        })
    }

    /**
     * The project's previews with the runtime facts the UI needs: TTL, PR
     * link, branch, deployment status and the container name/image (resource
     * chip). Read-only projection; the lifecycle stays in the services.
     */
    listByProject(projectId: string) {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services: projectServices } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) =>
                    client.serviceRefs({ projectId, limit: 500 })
            )
            const serviceNames = new Map(
                projectServices.map((service) => [
                    service.id,
                    service.name,
                ])
            )
            const database = yield* FleetDb
            const rows = yield* storage(database, (db) =>
                db
                    .select({
                        id: previewEnvironments.id,
                        subdomain: previewEnvironments.subdomain,
                        fullDomain: previewEnvironments.fullDomain,
                        isActive: previewEnvironments.isActive,
                        webhookTriggered: previewEnvironments.webhookTriggered,
                        expiresAt: previewEnvironments.expiresAt,
                        deploymentId: previewEnvironments.deploymentId,
                        previewMetadata: previewEnvironments.metadata,
                        createdAt: previewEnvironments.createdAt,
                        updatedAt: previewEnvironments.updatedAt,
                    })
                    .from(previewEnvironments)
                    .orderBy(desc(previewEnvironments.createdAt))
            )
            if (rows.length === 0) return []
            const deployments = yield* fetchDeploymentsByIds(
                peer,
                rows.map((row) => row.deploymentId)
            )
            return rows.flatMap((row): ProjectPreviewRow[] => {
                const deployment = deployments.get(row.deploymentId)
                if (deployment === undefined) return []
                const serviceName = serviceNames.get(deployment.serviceId)
                if (serviceName === undefined) return []
                const provisioning = provisioningOf(row.previewMetadata)
                return [
                    {
                        id: row.id,
                        subdomain: row.subdomain,
                        fullDomain: row.fullDomain,
                        isActive: row.isActive,
                        webhookTriggered: row.webhookTriggered,
                        expiresAt: row.expiresAt,
                        deploymentId: row.deploymentId,
                        serviceId: deployment.serviceId,
                        serviceName,
                        branchName: row.previewMetadata?.branchName ?? null,
                        pullRequestUrl:
                            row.previewMetadata?.pullRequestUrl ?? null,
                        deploymentStatus: deployment.status,
                        provisioningStatus: provisioning.status,
                        provisioningError: provisioning.error,
                        containerName: deployment.containerName ?? null,
                        containerImage: deployment.containerImage ?? null,
                        createdAt: row.createdAt,
                        updatedAt: row.updatedAt,
                    },
                ]
            })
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
