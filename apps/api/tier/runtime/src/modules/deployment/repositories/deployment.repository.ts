import { randomUUID } from 'crypto'

import {
    and,
    asc,
    count,
    desc,
    eq,
    inArray,
    notInArray,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Cause, Effect, Exit } from 'effect'

import {
    deploymentStreamSchema,
    type DeploymentStream,
} from '@deployer/contracts-entities'
import { DbError, type DbShape } from '@deployer/effect-infra'
import { resolveNodeId } from '@deployer/env'
import { resourceOwnershipIndex } from '@deployer/nest-schema/global/fleet/cluster'
import { previewEnvironments } from '@deployer/nest-schema/global/fleet/deployment'
import {
    projects,
    serviceDependencies,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import { environments } from '@deployer/nest-schema/global/project/environment'
import {
    deployments,
    deploymentLogs,
    deploymentRollbacks,
    deploymentStreams,
} from '@deployer/nest-schema/global/runtime/deployment'
import { localEventOutbox } from '@deployer/nest-schema/global/runtime/runtime'
import { deploymentTriggerSourceSchema } from '@deployer/runtime-contracts/modules/deployment/crud'
import type { DeploymentTriggerSource } from '@deployer/runtime-contracts/modules/deployment/crud'
import type { DeploymentListInput } from '@deployer/runtime-contracts/modules/deployment/list'
import type { DeploymentStreamListInput } from '@deployer/runtime-contracts/modules/deployment/stream'
import {
    type GlobalDatabaseServiceShape,
    type GlobalDatabase,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { listBuilder } from '@deployer/shared/core/utils/drizzle-filter.utils'
import {
    decodeKeysetCursor,
    encodeKeysetCursor,
} from '@deployer/shared/core/utils/keyset-cursor.utils'
import { isRecord } from '@n0safe-labs/type-guards'

import { runtimeDbOver } from '../../../core/database/runtime-db'
import { RuntimeConflict } from '../../../core/runtime.errors'

// ─── Local types ─────────────────────────────────────────────────────────────

export type DeploymentRow = typeof deployments.$inferSelect
type DeploymentLogRow = typeof deploymentLogs.$inferSelect
type DeploymentRollbackRow = typeof deploymentRollbacks.$inferSelect
type DeploymentStreamRow = typeof deploymentStreams.$inferSelect

type DeploymentStatus = DeploymentRow['status']
type DeploymentPhase = DeploymentRow['phase']

/**
 * DEPLOY-018: a status write may only leave a live row for a terminal state. Every status UPDATE carries this
 * predicate, so a cancel-vs-complete race can never resurrect `cancelled` and a stale worker cannot overwrite
 * `success`. The write returns null (0 rows) when it is refused — callers treat that as a handled no-op.
 */
export const TERMINAL_DEPLOYMENT_STATUSES = [
    'success',
    'failed',
    'cancelled',
] as const

/** The `WHERE` fragment that refuses any write to a deployment already in a terminal state. */
export function deploymentNotTerminal(): SQL {
    return notInArray(deployments.status, [...TERMINAL_DEPLOYMENT_STATUSES])
}

type DeploymentCreateInput = {
    /** Pre-generated so the release manifest can carry the id before the insert. */
    id?: string
    serviceId: string
    triggeredBy: string | null
    environment: DeploymentRow['environment']
    /** The environment primitive this deployment is created FROM (resolved by name). */
    environmentId?: string | null
    sourceType: DeploymentRow['sourceType']
    sourceConfig?: DeploymentTriggerSource
    /** DEPLOY-003: persisted before the job is enqueued. */
    releaseManifest?: DeploymentRow['releaseManifest']
    metadata?: DeploymentRow['metadata']
}

type StreamFilters = {
    deploymentId?: string
    serviceId?: string
    projectId?: string
    status?: DeploymentStatus
    environment?: DeploymentRow['environment']
}

type DeploymentLogFilters = {
    level?: DeploymentLogRow['level']
    phase?: string
    step?: string
}

type CreateRollbackInput = {
    fromDeploymentId: string
    toDeploymentId: string
    triggeredBy: string | null
    reason?: string | null
    metadata?: DeploymentRollbackRow['metadata']
}

type UpdateRollbackStatusInput = {
    startedAt?: Date | null
    completedAt?: Date | null
    failedAt?: Date | null
    errorMessage?: string | null
    metadata?: DeploymentRollbackRow['metadata']
}

// ─── Transform helpers ────────────────────────────────────────────────────────

function toDto(row: DeploymentRow) {
    return {
        ...row,
        sourceConfig: coerceSourceConfig(row.sourceConfig),
        observability: null,
        progress: null,
        connectivityStatus: null,
        buildStartedAt: row.buildStartedAt?.toISOString() ?? null,
        buildCompletedAt: row.buildCompletedAt?.toISOString() ?? null,
        deployStartedAt: row.deployStartedAt?.toISOString() ?? null,
        deployCompletedAt: row.deployCompletedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

/**
 * Validate a stored sourceConfig through the SSOT discriminated-union schema.
 * Returns null when the row is absent or malformed.
 */
function coerceSourceConfig(
    raw: DeploymentRow['sourceConfig']
): DeploymentTriggerSource | null {
    if (!raw) {
        return null
    }
    const parsed = deploymentTriggerSourceSchema.safeParse(raw)
    return parsed.success ? parsed.data : null
}

/**
 * Safely extract an optional string value from a record-like metadata object.
 * The DB column only declares `duration`, `exitCode`, `containerLogs`, and
 * `errorStack` but the actual JSON can contain additional fields (correlationId,
 * traceId, spanId) stored by the event emitter.
 */
function getMetaString(
    record: Record<string, unknown> | null,
    key: string
): string | null {
    if (!record) return null
    const val = record[key]
    return typeof val === 'string' ? val : null
}

function toLogDto(row: DeploymentLogRow) {
    const metadataRecord = isRecord(row.metadata) ? row.metadata : null

    const correlationId = getMetaString(metadataRecord, 'correlationId')
    const traceId = getMetaString(metadataRecord, 'traceId')
    const spanId = getMetaString(metadataRecord, 'spanId')

    return {
        ...row,
        correlationId,
        traceId,
        spanId,
        timestamp: row.timestamp.toISOString(),
    }
}

function toRollbackDto(row: DeploymentRollbackRow) {
    return {
        ...row,
        startedAt: row.startedAt?.toISOString() ?? null,
        completedAt: row.completedAt?.toISOString() ?? null,
        failedAt: row.failedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    }
}

function toStreamDto(row: DeploymentStreamRow) {
    return deploymentStreamSchema.parse({
        ...row,
        coreStreamId: row.coreStreamId,
        description: row.description ?? null,
        deploymentId: row.deploymentId ?? null,
        serviceId: row.serviceId ?? null,
        projectId: row.projectId ?? null,
        statusFilter: row.statusFilter ?? null,
        environmentFilter: row.environmentFilter ?? null,
        eventTypes: row.eventTypes ?? null,
        createdBy: row.createdBy ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    })
}

// ─── Repository ───────────────────────────────────────────────────────────────

export class DeploymentRepository {
    constructor(private readonly databaseService: GlobalDatabaseServiceShape) {}

    private runtimeDb: DbShape<GlobalDatabase> | undefined

    /**
     * Run `body` in ONE transaction on ONE dedicated connection (commit on success, rollback on
     * failure), through the shared `makePgDb` layer. A failure is rethrown as the driver raised it, so
     * callers see the same error they did before the transaction moved off Drizzle's own callback.
     */
    private async inTransaction<A>(
        body: (tx: GlobalDatabase) => Promise<A>
    ): Promise<A> {
        this.runtimeDb ??= runtimeDbOver(this.databaseService)
        const database = this.runtimeDb
        const exit = await Effect.runPromiseExit(
            database.transaction(database.use((tx) => body(tx)))
        )
        if (Exit.isSuccess(exit)) return exit.value
        const failure = Cause.squash(exit.cause)
        throw failure instanceof DbError ? failure.cause : failure
    }

    /**
     * Preview environments for a service (join preview_environments →
     * deployments by serviceId).
     */
    async findPreviewsByServiceId(serviceId: string) {
        const db = this.databaseService.db
        return db
            .select({
                id: previewEnvironments.id,
                subdomain: previewEnvironments.subdomain,
                fullDomain: previewEnvironments.fullDomain,
                sslEnabled: previewEnvironments.sslEnabled,
                isActive: previewEnvironments.isActive,
                webhookTriggered: previewEnvironments.webhookTriggered,
                expiresAt: previewEnvironments.expiresAt,
                deploymentId: previewEnvironments.deploymentId,
                metadata: previewEnvironments.metadata,
                createdAt: previewEnvironments.createdAt,
                updatedAt: previewEnvironments.updatedAt,
            })
            .from(previewEnvironments)
            .innerJoin(
                deployments,
                eq(deployments.id, previewEnvironments.deploymentId)
            )
            .where(eq(deployments.serviceId, serviceId))
            .orderBy(desc(previewEnvironments.createdAt))
    }

    async findMany(input: DeploymentListInput = {} as DeploymentListInput) {
        const db = this.databaseService.db
        const filter = input.filter ?? {}
        const sort = input.sortBy ?? 'createdAt'
        const direction = input.sortDirection ?? 'desc'

        const conditions: SQL[] = []

        if (
            filter.serviceId?.operator === 'eq' &&
            typeof filter.serviceId.value === 'string'
        ) {
            conditions.push(eq(deployments.serviceId, filter.serviceId.value))
        }

        if (
            filter.status?.operator === 'eq' &&
            typeof filter.status.value === 'string'
        ) {
            conditions.push(eq(deployments.status, filter.status.value))
        }

        if (
            filter.environment?.operator === 'eq' &&
            typeof filter.environment.value === 'string'
        ) {
            conditions.push(
                eq(deployments.environment, filter.environment.value)
            )
        }

        if (
            filter.sourceType?.operator === 'eq' &&
            typeof filter.sourceType.value === 'string'
        ) {
            conditions.push(eq(deployments.sourceType, filter.sourceType.value))
        }

        if (
            filter.projectId?.operator === 'eq' &&
            typeof filter.projectId.value === 'string'
        ) {
            conditions.push(eq(services.projectId, filter.projectId.value))
        }

        if (
            filter.nodeId?.operator === 'eq' &&
            typeof filter.nodeId.value === 'string'
        ) {
            conditions.push(
                eq(resourceOwnershipIndex.ownerNodeId, filter.nodeId.value)
            )
            conditions.push(
                eq(resourceOwnershipIndex.resourceKind, 'deployment')
            )
        }

        const sortColumn =
            sort === 'updatedAt'
                ? deployments.updatedAt
                : sort === 'status'
                  ? deployments.status
                  : deployments.createdAt
        const orderClause =
            direction === 'asc' ? asc(sortColumn) : desc(sortColumn)

        // Keyset page: `(sortColumn, id)` strictly after the cursor. A cursor minted for another
        // sort field (or not decodable) is ignored, so the offset path below still answers.
        const decoded = decodeKeysetCursor(input.cursor)
        const keysetValue =
            decoded && sort !== 'status' ? new Date(decoded.value) : null
        const keyset =
            decoded &&
            decoded.sortBy === sort &&
            (!keysetValue || !Number.isNaN(keysetValue.getTime()))
                ? decoded
                : null
        const keysetBound = keyset
            ? sort === 'status'
                ? keyset.value
                : keysetValue
            : null

        // Count what the filters match, not just what remains after the cursor: `meta.total` means
        // the same thing on every page.
        const filterClause =
            conditions.length === 0
                ? undefined
                : conditions.length === 1
                  ? conditions[0]
                  : and(...conditions)

        if (keyset && keysetBound !== null) {
            const cmp = direction === 'asc' ? sql.raw('>') : sql.raw('<')
            conditions.push(
                sql`(${sortColumn} ${cmp} ${keysetBound} OR (${sortColumn} = ${keysetBound} AND ${deployments.id} ${cmp} ${keyset.id}))`
            )
        }

        const whereClause =
            conditions.length === 0
                ? undefined
                : conditions.length === 1
                  ? conditions[0]
                  : and(...conditions)

        const dataQuery =
            filter.nodeId?.operator === 'eq' &&
            typeof filter.nodeId.value === 'string'
                ? db
                      .select({ deployment: deployments })
                      .from(deployments)
                      .innerJoin(
                          resourceOwnershipIndex,
                          sql`${resourceOwnershipIndex.resourceKey} = ${deployments.id}::text`
                      )
                      .leftJoin(
                          services,
                          eq(services.id, deployments.serviceId)
                      )
                : db
                      .select({ deployment: deployments })
                      .from(deployments)
                      .leftJoin(
                          services,
                          eq(services.id, deployments.serviceId)
                      )

        const countQuery =
            filter.nodeId?.operator === 'eq' &&
            typeof filter.nodeId.value === 'string'
                ? db
                      .select({ count: count() })
                      .from(deployments)
                      .innerJoin(
                          resourceOwnershipIndex,
                          sql`${resourceOwnershipIndex.resourceKey} = ${deployments.id}::text`
                      )
                      .leftJoin(
                          services,
                          eq(services.id, deployments.serviceId)
                      )
                : db
                      .select({ count: count() })
                      .from(deployments)
                      .leftJoin(
                          services,
                          eq(services.id, deployments.serviceId)
                      )

        const pageLimit = keyset ? input.limit + 1 : input.limit

        const [rows, totalResult] = await Promise.all([
            (whereClause ? dataQuery.where(whereClause) : dataQuery)
                .orderBy(
                    orderClause,
                    direction === 'asc'
                        ? asc(deployments.id)
                        : desc(deployments.id)
                )
                .limit(pageLimit)
                .offset(keyset ? 0 : input.offset),
            filterClause ? countQuery.where(filterClause) : countQuery,
        ])

        const total = totalResult[0]?.count ?? 0
        const page = keyset ? rows.slice(0, input.limit) : rows
        const hasMore = keyset
            ? rows.length > input.limit
            : input.offset + input.limit < total
        const lastRow = page[page.length - 1]?.deployment

        return {
            data: page.map((row) => toDto(row.deployment)),
            meta: {
                total,
                limit: input.limit,
                offset: input.offset,
                hasMore,
                nextCursor:
                    keyset && hasMore && lastRow
                        ? encodeKeysetCursor({
                              sortBy: sort,
                              value:
                                  sort === 'status'
                                      ? lastRow.status
                                      : sort === 'updatedAt'
                                        ? lastRow.updatedAt.toISOString()
                                        : lastRow.createdAt.toISOString(),
                              id: lastRow.id,
                          })
                        : null,
            },
        }
    }

    async findById(id: string) {
        const db = this.databaseService.db
        const [row] = await db
            .select()
            .from(deployments)
            .where(eq(deployments.id, id))
            .limit(1)
        return row ? toDto(row) : null
    }

    async getServiceProjectId(serviceId: string): Promise<string | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select({ projectId: services.projectId })
            .from(services)
            .where(eq(services.id, serviceId))
            .limit(1)
        return row?.projectId ?? null
    }

    /**
     * The service whose configured `providerConfig.sourceUrl` is this repository URL.
     *
     * Compared normalised (trimmed, lowercased, no trailing slash) because the URL a webhook
     * reports and the one an operator typed rarely agree on case or a trailing `/`. Selects
     * only what the trigger path needs rather than the whole service row.
     */
    async findServiceBySourceUrl(
        sourceUrl: string
    ): Promise<{ id: string; providerConfig: unknown } | null> {
        const normalize = (value: string) =>
            value.trim().toLowerCase().replace(/\/+$/, '')
        const target = normalize(sourceUrl)
        const rows = await this.databaseService.db
            .select({
                id: services.id,
                providerConfig: services.providerConfig,
            })
            .from(services)
        const match = rows.find((row) => {
            const source = isRecord(row.providerConfig)
                ? row.providerConfig.sourceUrl
                : undefined
            return typeof source === 'string' && normalize(source) === target
        })
        return match ?? null
    }

    async getRuntimeConfigurationSeed(serviceId: string): Promise<{
        projectId: string
        projectSettings: Record<string, unknown> | null
        service: {
            providerId: string | null
            providerConfig: Record<string, unknown> | null
            builderId: string | null
            builderConfig: Record<string, unknown> | null
            port: number | null
            healthCheckPath: string | null
            healthCheckInterval: number | null
            healthCheckTimeout: number | null
            healthCheckRetries: number | null
            customDomains: string[] | null
            environmentVariables: Record<string, string> | null
            resourceLimits: {
                memory?: string | null
                cpu?: string | null
            } | null
            metadata?: Record<string, unknown> | null
        }
    } | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select({
                projectId: services.projectId,
                projectSettings: projects.settings,
                providerId: services.providerId,
                providerConfig: services.providerConfig,
                builderId: services.builderId,
                builderConfig: services.builderConfig,
                port: services.port,
                healthCheckPath: services.healthCheckPath,
                healthCheckInterval: services.healthCheckInterval,
                healthCheckTimeout: services.healthCheckTimeout,
                healthCheckRetries: services.healthCheckRetries,
                customDomains: services.customDomains,
                environmentVariables: services.environmentVariables,
                resourceLimits: services.resourceLimits,
                metadata: services.metadata,
            })
            .from(services)
            .innerJoin(projects, eq(projects.id, services.projectId))
            .where(eq(services.id, serviceId))
            .limit(1)

        if (!row) {
            return null
        }

        return {
            projectId: row.projectId,
            projectSettings: row.projectSettings ?? null,
            service: {
                providerId: row.providerId,
                builderId: row.builderId,
                customDomains: row.customDomains ?? null,
                environmentVariables: row.environmentVariables ?? null,
                resourceLimits: row.resourceLimits ?? null,
                metadata: row.metadata ?? null,
                providerConfig: isRecord(row.providerConfig)
                    ? row.providerConfig
                    : null,
                builderConfig: isRecord(row.builderConfig)
                    ? row.builderConfig
                    : null,
                port: row.port ?? null,
                healthCheckPath: row.healthCheckPath ?? null,
                healthCheckInterval: row.healthCheckInterval ?? null,
                healthCheckTimeout: row.healthCheckTimeout ?? null,
                healthCheckRetries: row.healthCheckRetries ?? null,
            },
        }
    }

    async getServiceDependencies(serviceId: string): Promise<
        {
            dependsOnServiceId: string
            isRequired: boolean
            dependsOnProjectId: string
            targetConfig: unknown
        }[]
    > {
        const db = this.databaseService.db
        const rows = await db
            .select({
                dependsOnServiceId: serviceDependencies.dependsOnServiceId,
                isRequired: serviceDependencies.isRequired,
                dependsOnProjectId: services.projectId,
                targetConfig: serviceDependencies.targetConfig,
            })
            .from(serviceDependencies)
            .innerJoin(
                services,
                eq(services.id, serviceDependencies.dependsOnServiceId)
            )
            .where(eq(serviceDependencies.serviceId, serviceId))

        return rows
    }

    /**
     * Resolve the environment primitive for a service + legacy env name.
     * A deployment is created FROM an environment (its rules/kind/trigger were
     * active). Falls back to null (no env row) instead of failing.
     */
    async resolveEnvironmentId(
        serviceId: string,
        environment: string
    ): Promise<string | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select({ envId: environments.id })
            .from(environments)
            .innerJoin(services, eq(services.id, serviceId))
            .where(
                and(
                    eq(environments.projectId, services.projectId),
                    eq(environments.name, environment)
                )
            )
            .limit(1)
        return row?.envId ?? null
    }

    async create(data: DeploymentCreateInput) {
        const [row] = await this.inTransaction(async (tx: GlobalDatabase) => {
            const [created] = await tx
                .insert(deployments)
                .values({
                    ...(data.id ? { id: data.id } : {}),
                    serviceId: data.serviceId,
                    triggeredBy: data.triggeredBy,
                    status: 'queued',
                    environment: data.environment,
                    environmentId: data.environmentId ?? null,
                    sourceType: data.sourceType,
                    sourceConfig: data.sourceConfig ?? null,
                    releaseManifest: data.releaseManifest ?? null,
                    metadata: data.metadata ?? null,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                })
                .returning()

            if (!created) {
                return []
            }

            await tx.insert(localEventOutbox).values({
                id: randomUUID(),
                nodeId: resolveNodeId(),
                topic: 'deployment.created',
                payload: this.buildDomainEventEnvelope({
                    aggregateType: 'deployment',
                    aggregateId: created.id,
                    eventType: 'deployment.created',
                    payload: {
                        deploymentId: created.id,
                        serviceId: created.serviceId,
                        status: created.status,
                    },
                }),
                state: 'pending',
                retryCount: 0,
                nextRetryAt: new Date(),
                createdAt: new Date(),
                updatedAt: new Date(),
            })

            return [created]
        })
        if (!row)
            throw new RuntimeConflict({ reason: 'Failed to create deployment' })
        return toDto(row)
    }

    async updateStatus(
        id: string,
        status: DeploymentStatus,
        metadata?: DeploymentRow['metadata']
    ) {
        const updates: Partial<typeof deployments.$inferInsert> = {
            status,
            updatedAt: new Date(),
        }
        if (metadata !== undefined) {
            updates.metadata = metadata
        }
        const [row] = await this.inTransaction(async (tx: GlobalDatabase) => {
            const [updated] = await tx
                .update(deployments)
                .set(updates)
                .where(and(eq(deployments.id, id), deploymentNotTerminal()))
                .returning()

            if (!updated) {
                return []
            }

            await tx.insert(localEventOutbox).values({
                id: randomUUID(),
                nodeId: resolveNodeId(),
                topic: 'deployment.status.updated',
                payload: this.buildDomainEventEnvelope({
                    aggregateType: 'deployment',
                    aggregateId: updated.id,
                    eventType: 'deployment.status.updated',
                    payload: {
                        deploymentId: updated.id,
                        serviceId: updated.serviceId,
                        status: updated.status,
                    },
                }),
                state: 'pending',
                retryCount: 0,
                nextRetryAt: new Date(),
                createdAt: new Date(),
                updatedAt: new Date(),
            })

            return [updated]
        })
        return row ? toDto(row) : null
    }

    async updatePhase(
        id: string,
        phase: DeploymentPhase,
        progress: number,
        metadata?: DeploymentRow['phaseMetadata']
    ) {
        const db = this.databaseService.db
        const updates: Partial<typeof deployments.$inferInsert> = {
            phase,
            phaseProgress: progress,
            phaseUpdatedAt: new Date(),
            updatedAt: new Date(),
        }
        if (metadata !== undefined) {
            updates.phaseMetadata = metadata
        }
        const [row] = await db
            .update(deployments)
            .set(updates)
            .where(eq(deployments.id, id))
            .returning()
        return row ? toDto(row) : null
    }

    async persistBuildArtifacts(
        id: string,
        data: {
            buildStartedAt?: Date
            buildCompletedAt?: Date
            deployStartedAt?: Date
            deployCompletedAt?: Date
            containerImage?: string | null
            containerName?: string | null
            domainUrl?: string | null
            healthCheckUrl?: string | null
            status?: DeploymentStatus
            phase?: DeploymentPhase
            phaseProgress?: number
            metadata?: DeploymentRow['metadata']
        }
    ) {
        const db = this.databaseService.db
        const updates: Partial<typeof deployments.$inferInsert> = {
            updatedAt: new Date(),
        }

        if (data.buildStartedAt !== undefined) {
            updates.buildStartedAt = data.buildStartedAt
        }
        if (data.buildCompletedAt !== undefined) {
            updates.buildCompletedAt = data.buildCompletedAt
        }
        if (data.deployStartedAt !== undefined) {
            updates.deployStartedAt = data.deployStartedAt
        }
        if (data.deployCompletedAt !== undefined) {
            updates.deployCompletedAt = data.deployCompletedAt
        }
        if (data.containerImage !== undefined) {
            updates.containerImage = data.containerImage
        }
        if (data.containerName !== undefined) {
            updates.containerName = data.containerName
        }
        if (data.domainUrl !== undefined) {
            updates.domainUrl = data.domainUrl
        }
        if (data.healthCheckUrl !== undefined) {
            updates.healthCheckUrl = data.healthCheckUrl
        }
        if (data.status !== undefined) {
            updates.status = data.status
        }
        if (data.phase !== undefined) {
            updates.phase = data.phase
            updates.phaseUpdatedAt = new Date()
        }
        if (data.phaseProgress !== undefined) {
            updates.phaseProgress = data.phaseProgress
        }
        if (data.metadata !== undefined) {
            updates.metadata = data.metadata
        }

        const [row] = await db
            .update(deployments)
            .set(updates)
            .where(
                data.status === undefined
                    ? eq(deployments.id, id)
                    : and(eq(deployments.id, id), deploymentNotTerminal())
            )
            .returning()

        return row ? toDto(row) : null
    }

    /**
     * Replace the deployment's metadata without touching its status.
     *
     * DEPLOY-074: a rollback's row is already `success` when the completed rollback metadata is merged (the
     * container lifecycle wrote it), and `deploymentNotTerminal()` correctly refuses a second status write.
     * The metadata is what records that the revert completed, so it is written on its own.
     */
    async updateMetadata(
        id: string,
        metadata: DeploymentRow['metadata']
    ): Promise<void> {
        await this.databaseService.db
            .update(deployments)
            .set({ metadata, updatedAt: new Date() })
            .where(eq(deployments.id, id))
    }

    /**
     * Record the pushed artifact's digest inside the deployment's release manifest.
     *
     * The manifest is sealed before the build (DEPLOY-003), so the digest cannot be
     * part of it then. It is merged here, after the push, so a rollback or an
     * audit can read the exact `repo@sha256:…` that ran — the tag alone would not
     * identify which image that was.
     */
    async recordReleaseArtifact(
        id: string,
        artifact: { image: string; digest: string; recordedAt: string }
    ): Promise<void> {
        const db = this.databaseService.db
        const [row] = await db
            .select({ releaseManifest: deployments.releaseManifest })
            .from(deployments)
            .where(eq(deployments.id, id))
            .limit(1)
        if (!row) {
            return
        }
        const manifest = isRecord(row.releaseManifest)
            ? row.releaseManifest
            : {}
        await db
            .update(deployments)
            .set({
                releaseManifest: { ...manifest, artifact },
                updatedAt: new Date(),
            })
            .where(eq(deployments.id, id))
    }

    async delete(id: string) {
        await this.inTransaction(async (tx: GlobalDatabase) => {
            const [existing] = await tx
                .select()
                .from(deployments)
                .where(eq(deployments.id, id))
                .limit(1)

            await tx.delete(deployments).where(eq(deployments.id, id))

            if (!existing) {
                return
            }

            await tx.insert(localEventOutbox).values({
                id: randomUUID(),
                nodeId: resolveNodeId(),
                topic: 'deployment.deleted',
                payload: this.buildDomainEventEnvelope({
                    aggregateType: 'deployment',
                    aggregateId: existing.id,
                    eventType: 'deployment.deleted',
                    payload: {
                        deploymentId: existing.id,
                        serviceId: existing.serviceId,
                    },
                }),
                state: 'pending',
                retryCount: 0,
                nextRetryAt: new Date(),
                createdAt: new Date(),
                updatedAt: new Date(),
            })
        })
    }

    private buildDomainEventEnvelope(input: {
        aggregateType: string
        aggregateId: string
        eventType: string
        payload: Record<string, unknown>
    }): Record<string, unknown> {
        return {
            eventId: randomUUID(),
            aggregateType: input.aggregateType,
            aggregateId: input.aggregateId,
            eventType: input.eventType,
            version: '1',
            occurredAt: new Date().toISOString(),
            payload: input.payload,
            metadata: {
                source: 'deployment.repository',
            },
        }
    }

    async findLogs(
        deploymentId: string,
        limit: number,
        offset: number,
        filters?: DeploymentLogFilters
    ) {
        const db = this.databaseService.db
        const conditions: SQL[] = [
            eq(deploymentLogs.deploymentId, deploymentId),
        ]

        if (filters?.level) {
            conditions.push(eq(deploymentLogs.level, filters.level))
        }
        if (filters?.phase) {
            conditions.push(eq(deploymentLogs.phase, filters.phase))
        }
        if (filters?.step) {
            conditions.push(eq(deploymentLogs.step, filters.step))
        }

        const whereClause =
            conditions.length === 1 ? conditions[0] : and(...conditions)

        const rows = await db
            .select()
            .from(deploymentLogs)
            .where(whereClause)
            .limit(limit)
            .offset(offset)
            .orderBy(deploymentLogs.timestamp)
        return rows.map(toLogDto)
    }

    async countLogs(deploymentId: string, filters?: DeploymentLogFilters) {
        const db = this.databaseService.db
        const conditions: SQL[] = [
            eq(deploymentLogs.deploymentId, deploymentId),
        ]

        if (filters?.level) {
            conditions.push(eq(deploymentLogs.level, filters.level))
        }
        if (filters?.phase) {
            conditions.push(eq(deploymentLogs.phase, filters.phase))
        }
        if (filters?.step) {
            conditions.push(eq(deploymentLogs.step, filters.step))
        }

        const whereClause =
            conditions.length === 1 ? conditions[0] : and(...conditions)

        const [row] = await db
            .select({ count: count() })
            .from(deploymentLogs)
            .where(whereClause)
        return row?.count ?? 0
    }

    async insertLog(
        deploymentId: string,
        data: {
            level?: DeploymentLogRow['level']
            message: string
            phase?: string | null
            step?: string | null
            service?: string | null
            stage?: string | null
            correlationId?: string | null
            traceId?: string | null
            spanId?: string | null
            metadata?: Record<string, unknown> | null
        }
    ) {
        const baseMetadata =
            data.metadata &&
            typeof data.metadata === 'object' &&
            !Array.isArray(data.metadata)
                ? { ...data.metadata }
                : {}

        const metadata = {
            ...baseMetadata,
            ...(data.correlationId
                ? { correlationId: data.correlationId }
                : {}),
            ...(data.traceId ? { traceId: data.traceId } : {}),
            ...(data.spanId ? { spanId: data.spanId } : {}),
        }

        const now = new Date()

        const [row] = await this.inTransaction(async (tx: GlobalDatabase) => {
            const [created] = await tx
                .insert(deploymentLogs)
                .values({
                    id: randomUUID(),
                    deploymentId,
                    level: data.level ?? 'info',
                    message: data.message,
                    phase: data.phase ?? null,
                    step: data.step ?? null,
                    service: data.service ?? null,
                    stage: data.stage ?? null,
                    metadata:
                        Object.keys(metadata).length > 0 ? metadata : null,
                    timestamp: now,
                })
                .returning()

            if (!created) {
                return []
            }

            const lifecycleEventType = this.buildLifecycleEventType({
                stage: created.stage,
                step: created.step,
                level: created.level,
            })

            await tx.insert(localEventOutbox).values({
                id: randomUUID(),
                nodeId: resolveNodeId(),
                topic: 'deployment.lifecycle',
                payload: this.buildDomainEventEnvelope({
                    aggregateType: 'deployment',
                    aggregateId: deploymentId,
                    eventType: lifecycleEventType,
                    payload: {
                        deploymentId,
                        logId: created.id,
                        level: created.level,
                        message: created.message,
                        phase: created.phase,
                        step: created.step,
                        stage: created.stage,
                        timestamp: created.timestamp.toISOString(),
                        metadata: created.metadata ?? null,
                    },
                }),
                state: 'pending',
                retryCount: 0,
                nextRetryAt: now,
                createdAt: now,
                updatedAt: now,
            })

            return [created]
        })
        if (!row)
            throw new RuntimeConflict({
                reason: 'Failed to insert deployment log',
            })
        return toLogDto(row)
    }

    private buildLifecycleEventType(input: {
        stage: string | null
        step: string | null
        level: string
    }): string {
        const sanitize = (value: string | null | undefined): string | null => {
            if (!value) {
                return null
            }
            const normalized = value
                .trim()
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '_')
                .replace(/^_+|_+$/g, '')
            return normalized.length > 0 ? normalized : null
        }

        const stage = sanitize(input.stage) ?? 'general'
        const step = sanitize(input.step) ?? sanitize(input.level) ?? 'event'
        return `deployment.lifecycle.${stage}.${step}`
    }

    async findRollbacks(fromDeploymentId: string) {
        const db = this.databaseService.db
        const rows = await db
            .select()
            .from(deploymentRollbacks)
            .where(eq(deploymentRollbacks.fromDeploymentId, fromDeploymentId))
            .orderBy(deploymentRollbacks.createdAt)
        return rows.map(toRollbackDto)
    }

    async createRollback(input: CreateRollbackInput) {
        const db = this.databaseService.db
        const [row] = await db
            .insert(deploymentRollbacks)
            .values({
                id: randomUUID(),
                fromDeploymentId: input.fromDeploymentId,
                toDeploymentId: input.toDeploymentId,
                triggeredBy: input.triggeredBy,
                status: 'pending',
                reason: input.reason ?? null,
                metadata: input.metadata ?? null,
                createdAt: new Date(),
                updatedAt: new Date(),
            })
            .returning()

        if (!row) {
            throw new RuntimeConflict({
                reason: 'Failed to create deployment rollback',
            })
        }

        return toRollbackDto(row)
    }

    async updateRollbackStatus(
        rollbackId: string,
        status: DeploymentRollbackRow['status'],
        input?: UpdateRollbackStatusInput
    ) {
        const db = this.databaseService.db
        const updates: Partial<typeof deploymentRollbacks.$inferInsert> = {
            status,
            updatedAt: new Date(),
        }

        if (input?.startedAt !== undefined) {
            updates.startedAt = input.startedAt
        }
        if (input?.completedAt !== undefined) {
            updates.completedAt = input.completedAt
        }
        if (input?.failedAt !== undefined) {
            updates.failedAt = input.failedAt
        }
        if (input?.errorMessage !== undefined) {
            updates.errorMessage = input.errorMessage
        }
        if (input?.metadata !== undefined) {
            updates.metadata = input.metadata
        }

        const [row] = await db
            .update(deploymentRollbacks)
            .set(updates)
            .where(eq(deploymentRollbacks.id, rollbackId))
            .returning()

        return row ? toRollbackDto(row) : null
    }

    async findServiceIdsByProject(projectId: string) {
        const db = this.databaseService.db
        const rows = await db
            .select({ id: services.id })
            .from(services)
            .where(eq(services.projectId, projectId))
        return rows.map((row) => row.id)
    }

    async findRecentDeployments(filters: StreamFilters, limit: number) {
        const db = this.databaseService.db
        const conditions: SQL[] = []

        if (filters.deploymentId) {
            conditions.push(eq(deployments.id, filters.deploymentId))
        }
        if (filters.serviceId) {
            conditions.push(eq(deployments.serviceId, filters.serviceId))
        }
        if (filters.status) {
            conditions.push(eq(deployments.status, filters.status))
        }
        if (filters.environment) {
            conditions.push(eq(deployments.environment, filters.environment))
        }
        if (filters.projectId) {
            conditions.push(eq(services.projectId, filters.projectId))
        }

        const baseQuery = db
            .select({
                deployment: deployments,
                projectId: services.projectId,
            })
            .from(deployments)
            .leftJoin(services, eq(services.id, deployments.serviceId))

        const whereClause =
            conditions.length === 0
                ? undefined
                : conditions.length === 1
                  ? conditions[0]
                  : and(...conditions)

        const rows = await (
            whereClause ? baseQuery.where(whereClause) : baseQuery
        )
            .orderBy(desc(deployments.createdAt))
            .limit(limit)

        return rows.map((row) => ({
            deployment: toDto(row.deployment),
            projectId: row.projectId ?? null,
        }))
    }

    /**
     * The latest successful row for a service: the deployment that owns the live
     * workload. Used by scaling, which addresses the swarm service, not a run.
     */
    async findLatestSuccessfulDeployment(serviceId: string) {
        const db = this.databaseService.db
        const [row] = await db
            .select()
            .from(deployments)
            .where(
                and(
                    eq(deployments.serviceId, serviceId),
                    eq(deployments.status, 'success')
                )
            )
            .orderBy(desc(deployments.createdAt))
            .limit(1)
        return row ? toDto(row) : null
    }

    /** Services carrying a retention policy, for the retention sweep (FEAT-050). */
    async findRetentionTargets(): Promise<
        {
            id: string
            deploymentRetention:
                (typeof services.$inferSelect)['deploymentRetention'] | null
        }[]
    > {
        const rows = await this.databaseService.db
            .select({
                id: services.id,
                deploymentRetention: services.deploymentRetention,
            })
            .from(services)
        return rows
    }

    /** Every deployment of a service, newest first: what the retention policy chooses between. */
    async findRetentionCandidates(serviceId: string) {
        const rows = await this.databaseService.db
            .select({
                id: deployments.id,
                status: deployments.status,
                createdAt: deployments.createdAt,
                containerImage: deployments.containerImage,
            })
            .from(deployments)
            .where(eq(deployments.serviceId, serviceId))
            .orderBy(desc(deployments.createdAt))
        return rows
    }

    /** Which of `ids` still have a deployment row (orphan reconciliation, FEAT-052). */
    async findExistingDeploymentIds(ids: readonly string[]): Promise<string[]> {
        if (ids.length === 0) return []
        const rows = await this.databaseService.db
            .select({ id: deployments.id })
            .from(deployments)
            .where(inArray(deployments.id, [...ids]))
        return rows.map((row) => row.id)
    }

    async findRecentLogs(filters: StreamFilters, limit: number) {
        const db = this.databaseService.db
        const conditions: SQL[] = []

        if (filters.deploymentId) {
            conditions.push(
                eq(deploymentLogs.deploymentId, filters.deploymentId)
            )
        }
        if (filters.serviceId) {
            conditions.push(eq(deployments.serviceId, filters.serviceId))
        }
        if (filters.projectId) {
            conditions.push(eq(services.projectId, filters.projectId))
        }
        if (filters.status) {
            conditions.push(eq(deployments.status, filters.status))
        }
        if (filters.environment) {
            conditions.push(eq(deployments.environment, filters.environment))
        }

        const baseQuery = db
            .select({
                log: deploymentLogs,
                deploymentId: deployments.id,
                serviceId: deployments.serviceId,
                projectId: services.projectId,
            })
            .from(deploymentLogs)
            .innerJoin(
                deployments,
                eq(deployments.id, deploymentLogs.deploymentId)
            )
            .leftJoin(services, eq(services.id, deployments.serviceId))

        const whereClause =
            conditions.length === 0
                ? undefined
                : conditions.length === 1
                  ? conditions[0]
                  : and(...conditions)

        const rows = await (
            whereClause ? baseQuery.where(whereClause) : baseQuery
        )
            .orderBy(desc(deploymentLogs.timestamp))
            .limit(limit)

        return rows.map((row) => ({
            log: toLogDto(row.log),
            deploymentId: row.deploymentId,
            serviceId: row.serviceId,
            projectId: row.projectId ?? null,
        }))
    }

    async findStreamMany(
        input: DeploymentStreamListInput | undefined
    ): Promise<{
        data: DeploymentStream[]
        meta: {
            total: number
            limit: number
            offset: number
            hasMore: boolean
        }
    }> {
        const db = this.databaseService.db
        const filter = input?.filter ?? {}
        const sort = input?.sortBy ?? 'createdAt'
        const direction = input?.sortDirection ?? 'desc'

        const result = await listBuilder(filter)
            .filter({
                name: (entry) => {
                    switch (entry.operator) {
                        case 'eq':
                            return entry.common.eq(deploymentStreams.name)
                        case 'like':
                            return entry.common.like(deploymentStreams.name)
                        case 'ilike':
                            return entry.common.ilike(deploymentStreams.name)
                    }
                },
                isActive: (entry) =>
                    entry.common.eq(deploymentStreams.isActive),
                deploymentId: (entry) =>
                    entry.common.eq(deploymentStreams.deploymentId),
                serviceId: (entry) =>
                    entry.common.eq(deploymentStreams.serviceId),
                projectId: (entry) =>
                    entry.common.eq(deploymentStreams.projectId),
                statusFilter: (entry) =>
                    entry.common.eq(deploymentStreams.statusFilter),
                environmentFilter: (entry) =>
                    entry.common.eq(deploymentStreams.environmentFilter),
                createdBy: (entry) =>
                    entry.common.eq(deploymentStreams.createdBy),
            })
            .order(
                sort,
                direction,
                {
                    createdAt: deploymentStreams.createdAt,
                    updatedAt: deploymentStreams.updatedAt,
                    name: deploymentStreams.name,
                },
                deploymentStreams.createdAt
            )
            .pagination({
                limit: input?.limit ?? 20,
                offset: input?.offset ?? 0,
            })
            .execute(db, deploymentStreams)

        return {
            data: result.data.map(toStreamDto),
            meta: result.meta,
        }
    }

    async findStreamById(id: string): Promise<DeploymentStream | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select()
            .from(deploymentStreams)
            .where(eq(deploymentStreams.id, id))
            .limit(1)

        return row ? toStreamDto(row) : null
    }
}
