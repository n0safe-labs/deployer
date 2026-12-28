import { randomUUID } from 'crypto'

import {
    and,
    asc,
    count,
    desc,
    eq,
    gt,
    gte,
    inArray,
    isNotNull,
    isNull,
    lt,
    lte,
    ne,
    notInArray,
    or,
    sql,
    type SQL,
} from 'drizzle-orm'
import { Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import {
    deploymentStreamSchema,
    type DeploymentQueueJobPayload,
    type DeploymentStream,
    type EnvironmentTrigger,
    type PlanEntitlements,
    type ProjectPlanId,
    type ServicePatch,
    type ServicePortMapping,
    type ServiceProcess,
    type ServiceSidecar,
    type ServiceConfigFile,
    type SupplyChainEvidence,
} from '@deployer/contracts-entities'
import { resolveNodeId } from '@deployer/env'
import { platformPlans } from '@deployer/schema/global/platform/app-config'
import {
    deployments,
    deploymentApprovals,
    deploymentApprovalVotes,
    deploymentLogs,
    deploymentRollbacks,
    deploymentStreams,
    environmentPromotions,
} from '@deployer/schema/global/runtime/deployment'
import { deploymentManifests } from '@deployer/schema/global/runtime/deployment-manifest'
import { deploymentQueueJobs } from '@deployer/schema/global/runtime/deployment-queue'
import { dockerImageSboms } from '@deployer/schema/global/runtime/docker-security-scan'
import { meteringRollups } from '@deployer/schema/global/runtime/metering'
import { localEventOutbox } from '@deployer/schema/global/runtime/runtime'
import type {
    DeploymentApproval,
    DeploymentApprovalStatus,
    DeploymentApprovalVote,
} from '@deployer/runtime-contracts/modules/deployment/approval'
import { deploymentTriggerSourceSchema } from '@deployer/runtime-contracts/modules/deployment/crud'
import type {
    DeploymentHealthProbe,
    DeploymentTriggerSource,
} from '@deployer/runtime-contracts/modules/deployment/crud'
import type { DeploymentListInput } from '@deployer/runtime-contracts/modules/deployment/list'
import type { DeploymentStreamListInput } from '@deployer/runtime-contracts/modules/deployment/stream'
import type { GlobalTransaction } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    databaseTransaction,
    storage,
    type DatabaseShape,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    fleetInternalReadsContract,
    type PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'
import type { PlatformControlStoreShape } from '@deployer/shared/core/modules/platform-control/platform-control.store'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import {
    buildFilterCondition,
    listBuilder,
    type FilterResolvers,
} from '@deployer/shared/core/utils/drizzle-filter/drizzle-filter.utils'
import {
    decodeKeysetCursor,
    encodeKeysetCursor,
} from '@deployer/shared/core/utils/keyset-cursor.utils'

import { RuntimeConflict } from '../../../core/runtime.errors'
import { truncateLogMessage } from '../log-limits'
import { fleetPeerWritesContract } from '../peer-reads/deployment-peer-contracts'
import { toQueueJob } from '../queue/repositories/deployment-queue.repository'
import { environmentPlacementAllows } from '../services/environment-placement/environment-placement'

import { sealDeploymentManifest } from './deployment-manifest.repository'

import type { DeploymentLogSink } from '../log-drains/log-drain/log-drain.sink'
import type { DynamicEnvironmentRow } from '../services/dynamic-environment/dynamic-environment'

// ─── Local types ─────────────────────────────────────────────────────────────

export type DeploymentRow = typeof deployments.$inferSelect
type EnvironmentRow = {
    readonly type: 'production' | 'staging' | 'preview' | 'development'
    readonly kind: 'stable' | 'preview' | 'ephemeral'
}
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

/**
 * DEPLOY-019: one queue attempt owns the deployment row at a time. The claim (queue job id + lock token) is
 * stamped into `metadata.queueClaim` when the job is claimed, and a failure write carries the token the attempt
 * ran under. A late write from an attempt whose lease is gone then matches 0 rows instead of overwriting the
 * retry's `building`.
 */
export function deploymentClaimedBy(lockToken: string): SQL {
    return sql`${deployments.metadata}->'queueClaim'->>'lockToken' = ${lockToken}`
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
    /**
     * C02 replay: a replayed attempt runs the image the source attempt recorded, so the
     * row must carry it before the executor reads the manifest. A build populates these
     * later through `persistBuildArtifacts`, exactly as before.
     */
    containerImage?: string | null
    imageDigest?: string | null
    /**
     * PROJ-089: a production attempt that requires approval is created PARKED; every
     * other attempt starts as `queued` (the queue owns it from here).
     */
    status?: 'queued' | 'awaiting_approval'
    /**
     * Break-glass releases recorded with the attempt itself (a freeze override, for
     * example), persisted to the event outbox in the same transaction as the row.
     */
    auditEvents?: readonly {
        scope: 'freeze'
        reason: string
        actorId: string | null
    }[]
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

/** The row, its ledger entry and its queue job, all written by one transaction. */
type CreateRollbackAttemptInput = {
    deployment: DeploymentCreateInput
    rollback: {
        id: string
        fromDeploymentId: string
        toDeploymentId: string
        triggeredBy: string | null
        reason: string | null
        metadata: Record<string, unknown> | null
    }
    job: {
        idempotencyKey: string
        payload: DeploymentQueueJobPayload
        maxAttempts: number
        metadata: Record<string, unknown> | null
        availableAt?: Date
    }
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

/** PROJ-089: the approval row as the contract names it (ISO strings, like the entity DTOs). */
export function toApprovalDto(
    row: typeof deploymentApprovals.$inferSelect,
    votes: readonly DeploymentApprovalVote[] = []
): DeploymentApproval {
    return {
        id: row.id,
        deploymentId: row.deploymentId,
        status: row.status,
        requestedBy: row.requestedBy,
        requestedBySystem: row.requestedBySystem,
        requiredRole: row.requiredRole,
        requiredApprovals: row.requiredApprovals,
        approvals: votes.filter((vote) => vote.decision === 'approved').length,
        rejected: votes.some((vote) => vote.decision === 'rejected'),
        votes: [...votes],
        decidedBy: row.decidedBy,
        decidedAt: row.decidedAt?.toISOString() ?? null,
        comment: row.comment,
        expiresAt: row.expiresAt.toISOString(),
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

type SeedPlanRow = {
    readonly id: string
    readonly seats: number
    readonly projects: number
    readonly services: number
    readonly concurrency: number
    readonly deploysPerMonth: number
    readonly storageBytes: number
}

function toSeedPlan(
    plan: SeedPlanRow | null
): {
    id: ProjectPlanId
    entitlements: PlanEntitlements
} | null {
    if (plan === null) return null
    return {
        id: plan.id as ProjectPlanId,
        entitlements: {
            seats: plan.seats,
            projects: plan.projects,
            services: plan.services,
            concurrency: plan.concurrency,
            deploysPerMonth: plan.deploysPerMonth,
            storageBytes: plan.storageBytes,
        },
    }
}

// ─── Repository ───────────────────────────────────────────────────────────────

type DeploymentFilter = NonNullable<DeploymentListInput['filter']>

type DeploymentFilterContext = {
    readonly serviceIdsByProject: ReadonlyMap<string, readonly string[]>
    readonly deploymentIdsByNode: ReadonlyMap<string, readonly string[]>
}

/**
 * Exhaustive over the deployment contract's filters. Relation-backed fields
 * (`projectId`, `nodeId`) are resolved through project/fleet peer reads before
 * the query; the rest are plain local columns.
 */
const DEPLOYMENT_FILTERS = (
    context: DeploymentFilterContext
): FilterResolvers<DeploymentFilter> => ({
    serviceId: deployments.serviceId,
    status: deployments.status,
    environment: deployments.environment,
    sourceType: deployments.sourceType,
    projectId: ({ value }) => {
        const serviceIds = context.serviceIdsByProject.get(value)
        return serviceIds === undefined || serviceIds.length === 0
            ? sql`false`
            : inArray(deployments.serviceId, [...serviceIds])
    },
    nodeId: ({ value }) => {
        const deploymentIds = context.deploymentIdsByNode.get(value)
        return deploymentIds === undefined || deploymentIds.length === 0
            ? sql`false`
            : inArray(deployments.id, [...deploymentIds])
    },
})

function collectFilterValues(
    filter: DeploymentFilter | undefined,
    key: 'projectId' | 'nodeId'
): string[] {
    const values = new Set<string>()
    const visit = (node: unknown) => {
        if (!isRecord(node)) return
        for (const logical of ['_and', '_or'] as const) {
            const children = node[logical]
            if (Array.isArray(children)) {
                for (const child of children) visit(child)
            }
        }
        const entry = node[key]
        if (isRecord(entry) && typeof entry.value === 'string') {
            values.add(entry.value)
        }
    }
    visit(filter)
    return [...values]
}

type PeerPreviewRow = {
    readonly id: string
    readonly subdomain: string
    readonly fullDomain: string
    readonly sslEnabled: boolean
    readonly isActive: boolean
    readonly webhookTriggered: boolean
    readonly expiresAt: Date | null
    readonly deploymentId: string
    readonly metadata: {
        readonly pullRequestUrl?: string
        readonly branchName?: string
        readonly lastAccessedAt?: string
        readonly accessCount?: number
        readonly provisioningStatus?: 'provisioning' | 'ready' | 'failed'
        readonly provisioningError?: string
    } | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

type RetentionProjectSettings = {
    autoCleanupDays?: number
    maxPreviewEnvironments?: number
    defaultEnvironmentVariables?: Record<string, string>
    webhookSecret?: string
}

type PeerServiceRef = {
    readonly id: string
    readonly projectId: string
    readonly organizationId: string
    readonly name: string
    readonly isActive: boolean
    readonly groupId: string | null
    readonly port: number | null
    readonly providerId: string
    readonly providerConfig: Record<string, unknown> | null
    readonly builderId: string
    readonly builderConfig: Record<string, unknown> | null
    readonly metadata: Record<string, unknown> | null
    readonly deploymentRetention: {
        maxSuccessfulDeployments?: number
        maxImages?: number
        keepArtifacts?: boolean
        autoCleanup?: boolean
        cleanupSchedule?: string
    } | null
}

export type DeploymentPreviewSleepState = {
    readonly at: string
    readonly image: string | null
    readonly containerName: string | null
    readonly port: number | null
}

/** FEAT-069: one service the image auto-updater may check, with its release in force. */
export type ImageAutoUpdateCandidate = {
    readonly serviceId: string
    readonly providerId: string
    readonly providerConfig: Record<string, unknown> | null
    readonly builderConfig: Record<string, unknown> | null
    readonly metadata: Record<string, unknown> | null
    readonly deployment: ReturnType<typeof toDto> | null
}

export class DeploymentRepository {
    constructor(
        private readonly databaseService: DatabaseShape,
        /** Optional by design: the repository works without a drain pipeline, and the module binds one. */
        private readonly logDrainSink?: DeploymentLogSink,
        /** Optional by design: routes platform-plan reads through the store when present. */
        private readonly platform?: PlatformControlStoreShape,
        /** Optional for tests: the platform-database fallback for platform_plans when no store is present. */
        private readonly platformDatabase?: DatabaseShape,
        /** Optional by design so unit doubles can omit cross-owner peer reads. */
        private readonly peer?: PeerReads
    ) {}

    private serviceRefsByIds(ids: readonly string[]) {
        return Effect.gen({ self: this }, function* () {
            if (ids.length === 0) return [] as PeerServiceRef[]
            const peer = yield* requirePeerReads(this.peer)
            const unique = [...new Set(ids)]
            const refs: PeerServiceRef[] = []
            for (let offset = 0; offset < unique.length; offset += 500) {
                const chunk = unique.slice(offset, offset + 500)
                const result = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.serviceRefs({ ids: chunk, limit: 500 })
                )
                refs.push(...result.services)
            }
            return refs
        })
    }

    private projectServiceIds(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const result = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.projectServices({ projectId })
            )
            return result.services.map((service) => service.id)
        })
    }

    /**
     * Preview environments for a service: the service's local deployment ids are
     * looked up in runtime's deployments table, then fleet returns the previews
     * row(s) pointing at those deployments.
     */
    findPreviewsByServiceId(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const deploymentRows = yield* storage(
                this.databaseService,
                (db) =>
                    db
                        .select({ id: deployments.id })
                        .from(deployments)
                        .where(eq(deployments.serviceId, serviceId))
            )
            if (deploymentRows.length === 0) return []
            const peer = yield* requirePeerReads(this.peer)
            const previews: PeerPreviewRow[] = []
            for (
                let offset = 0;
                offset < deploymentRows.length;
                offset += 500
            ) {
                const chunk = deploymentRows
                    .slice(offset, offset + 500)
                    .map((row) => row.id)
                const result = yield* peer.call(
                    'fleet',
                    fleetInternalReadsContract,
                    (client) =>
                        client.previewsByDeploymentIds({
                            deploymentIds: chunk,
                        })
                )
                for (const preview of result.previews) {
                    previews.push({
                        id: preview.id,
                        subdomain: preview.subdomain,
                        fullDomain: preview.fullDomain,
                        sslEnabled: preview.sslEnabled,
                        isActive: preview.isActive,
                        webhookTriggered: preview.webhookTriggered,
                        expiresAt: preview.expiresAt,
                        deploymentId: preview.deploymentId,
                        metadata: preview.metadata ?? null,
                        createdAt: preview.createdAt,
                        updatedAt: preview.updatedAt,
                    })
                }
            }
            return previews.sort(
                (left, right) =>
                    right.createdAt.getTime() - left.createdAt.getTime()
            )
        })
    }

    findMany(input: DeploymentListInput = {} as DeploymentListInput) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const sort = input.sortBy ?? 'createdAt'
                const direction = input.sortDirection ?? 'desc'

                const serviceIdsByProject = new Map<
                    string,
                    readonly string[]
                >()
                for (const projectId of collectFilterValues(
                    input.filter,
                    'projectId'
                )) {
                    serviceIdsByProject.set(
                        projectId,
                        yield* this.projectServiceIds(projectId)
                    )
                }

                const deploymentIdsByNode = new Map<
                    string,
                    readonly string[]
                >()
                const nodeIds = collectFilterValues(input.filter, 'nodeId')
                if (nodeIds.length > 0) {
                    const candidates = yield* db
                        .select({ id: deployments.id })
                        .from(deployments)
                        .where(
                            eq(
                                deployments.organizationId,
                                currentOrganizationId()
                            )
                        )
                    const ownedByNode = new Map<string, string[]>()
                    if (candidates.length > 0) {
                        const peer = yield* requirePeerReads(this.peer)
                        for (
                            let offset = 0;
                            offset < candidates.length;
                            offset += 500
                        ) {
                            const chunk = candidates
                                .slice(offset, offset + 500)
                                .map((row) => row.id)
                            const result = yield* peer.call(
                                'fleet',
                                fleetInternalReadsContract,
                                (client) =>
                                    client.resourceOwnership({
                                        resourceKind: 'deployment',
                                        resourceKeys: chunk,
                                    })
                            )
                            for (const row of result.rows) {
                                if (row.resourceKind !== 'deployment') continue
                                const list =
                                    ownedByNode.get(row.ownerNodeId) ?? []
                                list.push(row.resourceKey)
                                ownedByNode.set(row.ownerNodeId, list)
                            }
                        }
                    }
                    for (const nodeId of nodeIds) {
                        deploymentIdsByNode.set(
                            nodeId,
                            ownedByNode.get(nodeId) ?? []
                        )
                    }
                }

                // The contract's filter language, resolved with the same targets the
                // repository map declares. Relation-backed fields were resolved above
                // through peer reads; the rest are local columns.
                const filterClause = buildFilterCondition(
                    input.filter,
                    DEPLOYMENT_FILTERS({
                        serviceIdsByProject,
                        deploymentIdsByNode,
                    })
                )
                // The tenant condition is unconditional and applies to BOTH the page
                // and the total: a count that ignored it would leak the existence of
                // another organization's deployments.
                const organizationClause = eq(
                    deployments.organizationId,
                    currentOrganizationId()
                )
                const conditions: SQL[] = [
                    organizationClause,
                    ...(filterClause === undefined ? [] : [filterClause]),
                ]

                const sortColumn =
                    sort === 'updatedAt'
                        ? deployments.updatedAt
                        : sort === 'status'
                          ? deployments.status
                          : sort === 'serviceId'
                            ? deployments.serviceId
                            : deployments.createdAt
                const orderClause =
                    direction === 'asc' ? asc(sortColumn) : desc(sortColumn)

                // Keyset page: `(sortColumn, id)` strictly after the cursor. A cursor minted for another
                // sort field (or not decodable) is ignored, so the offset path below still answers.
                // `status` and `serviceId` are ordered on their raw text value; every other sort is a date.
                const rawSort = sort === 'status' || sort === 'serviceId'
                const decoded = decodeKeysetCursor(input.cursor)
                const keysetValue = decoded && !rawSort ? new Date(decoded.value) : null
                const keyset =
                    decoded?.sortBy === sort &&
                    (!keysetValue || !Number.isNaN(keysetValue.getTime()))
                        ? decoded
                        : null
                const keysetBound = keyset
                    ? rawSort
                        ? keyset.value
                        : keysetValue
                    : null

                // Count what the filters match, not just what remains after the cursor: `meta.total` means
                // the same thing on every page.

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

                const dataQuery = db
                    .select({ deployment: deployments })
                    .from(deployments)
                const countQuery = db
                    .select({ count: count() })
                    .from(deployments)

                const pageLimit = keyset ? input.limit + 1 : input.limit

                const [rows, totalResult] = yield* Effect.all([
                    (whereClause ? dataQuery.where(whereClause) : dataQuery)
                        .orderBy(
                            orderClause,
                            direction === 'asc'
                                ? asc(deployments.id)
                                : desc(deployments.id)
                        )
                        .limit(pageLimit)
                        .offset(keyset ? 0 : input.offset),
                    filterClause
                        ? countQuery.where(and(organizationClause, filterClause))
                        : countQuery.where(organizationClause),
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
                                              : sort === 'serviceId'
                                                ? lastRow.serviceId
                                                : sort === 'updatedAt'
                                                  ? lastRow.updatedAt.toISOString()
                                                  : lastRow.createdAt.toISOString(),
                                      id: lastRow.id,
                                  })
                                : null,
                    },
                }
            })
        )
    }

    /**
     * The deployment behind a preview host. `fullDomain` is the host the lane
     * publishes; the newest active row wins if history left more than one.
     */
    findPreviewDeploymentByHost(host: string) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const peer = yield* requirePeerReads(this.peer)
                const { previews } = yield* peer.call(
                    'fleet',
                    fleetInternalReadsContract,
                    (client) => client.activePreviews({})
                )
                const preview = previews
                    .filter((row) => row.fullDomain === host)
                    .sort(
                        (left, right) =>
                            right.createdAt.getTime() -
                            left.createdAt.getTime()
                    )[0]
                if (preview === undefined) return null
                const [row] = yield* db
                    .select()
                    .from(deployments)
                    .where(eq(deployments.id, preview.deploymentId))
                    .limit(1)
                return row ? toDto(row) : null
            })
        )
    }

    /** The newest deployment for a service/environment, whatever its status. */
    findLatestDeploymentForServiceEnvironment(
        serviceId: string,
        environment: string
    ) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .select()
                    .from(deployments)
                    .where(
                        and(
                            eq(deployments.serviceId, serviceId),
                            eq(deployments.environment, environment)
                        )
                    )
                    .orderBy(desc(deployments.createdAt))
                    .limit(1)
                return row ? toDto(row) : null
            })
        )
    }

    /**
     * The newest SUCCESSFUL deployment for a service/environment.
     *
     * The public service lane (`<serviceId>-<environment>`) resolves through
     * this: a newer failed attempt must not hide the release that is actually
     * serving. The environment label is lowercased by `dnsLabel`, so the lookup
     * is case-insensitive.
     */
    findLatestSuccessfulDeploymentForServiceEnvironment(
        serviceId: string,
        environment: string
    ) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .select()
                    .from(deployments)
                    .where(
                        and(
                            eq(deployments.serviceId, serviceId),
                            eq(deployments.status, 'success'),
                            sql`lower(${deployments.environment}) = ${environment.toLowerCase()}`
                        )
                    )
                    .orderBy(desc(deployments.createdAt))
                    .limit(1)
                return row ? toDto(row) : null
            })
        )
    }

    /**
     * Record a service-lane visit on the deployment itself.
     *
     * A stable deployment's idle clock cannot use `updatedAt`: every status
     * write resets it. `metadata.autoSleepAccess.at` is written only by an
     * actual visit, so the sweeper can tell "nobody asked for it" apart from
     * "its status changed". The merge is atomic, so it cannot drop another
     * writer's metadata keys.
     */
    touchAutoSleepAccess(deploymentId: string): Effect.Effect<void, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                yield* db
                    .update(deployments)
                    .set({
                        metadata: sql`coalesce(${deployments.metadata}, '{}'::jsonb) || jsonb_build_object('autoSleepAccess', jsonb_build_object('at', ${new Date().toISOString()}))`,
                        updatedAt: new Date(),
                    })
                    .where(eq(deployments.id, deploymentId))
            })
        )
    }

    /**
     * The newest successful deployment of every NON-preview service/environment.
     *
     * `DISTINCT ON` keeps this one query for the whole sweep: an N+1 per service
     * would read the deployments table once per candidate. The sealed policy is
     * filtered by the caller, because it lives in the release manifest.
     */
    listLatestSuccessfulNonPreviewDeployments() {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const rows = yield* db
                    .selectDistinctOn(
                        [deployments.serviceId, deployments.environment],
                        { deployment: deployments }
                    )
                    .from(deployments)
                    .where(
                        and(
                            eq(deployments.status, 'success'),
                            ne(deployments.environment, 'preview')
                        )
                    )
                    .orderBy(
                        deployments.serviceId,
                        deployments.environment,
                        desc(deployments.createdAt)
                    )
                return rows.map((row) => toDto(row.deployment))
            })
        )
    }

    /**
     * Point every preview that referenced a slept deployment at the replay
     * that replaced it. The preview row is the lane's source of truth, so this
     * is what makes the preview hostname follow a wake.
     */
    reattachPreviewDeployments(
        fromDeploymentId: string,
        toDeploymentId: string
    ): Effect.Effect<void, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            yield* peer.call('fleet', fleetPeerWritesContract, (client) =>
                client.previewReattachDeployments({
                    fromDeploymentId,
                    toDeploymentId,
                })
            )
        })
    }

    /** The deployment behind a preview id (the local-lane label). */
    findPreviewDeploymentById(previewId: string) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const peer = yield* requirePeerReads(this.peer)
                const { previews } = yield* peer.call(
                    'fleet',
                    fleetInternalReadsContract,
                    (client) => client.activePreviews({})
                )
                const preview = previews
                    .filter((row) => row.id === previewId)
                    .sort(
                        (left, right) =>
                            right.createdAt.getTime() -
                            left.createdAt.getTime()
                    )[0]
                if (preview === undefined) return null
                const [row] = yield* db
                    .select()
                    .from(deployments)
                    .where(eq(deployments.id, preview.deploymentId))
                    .limit(1)
                return row ? toDto(row) : null
            })
        )
    }

    /** Record a visit addressed by preview id (the local lane). */
    touchPreviewAccessById(previewId: string): Effect.Effect<void, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            yield* peer.call('fleet', fleetPeerWritesContract, (client) =>
                client.previewTouchAccess({ previewId })
            )
        })
    }

    /** Record a visit so the idle sweeper knows this preview is still wanted. */
    touchPreviewAccess(host: string): Effect.Effect<void, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            yield* peer.call('fleet', fleetPeerWritesContract, (client) =>
                client.previewTouchAccess({ host })
            )
        })
    }

    /**
     * The newest successful deployment of every service/environment whose saved
     * service config enables autoscaling, with the config that owns the policy.
     *
     * `DISTINCT ON` keeps the loop to one query for the whole sweep instead of
     * one deployments read per service. The filter is on the CURRENT
     * `builderConfig`, so changing the policy takes effect on the next pass;
     * the sealed manifest still supplies the runner identity.
     */
    listAutoscalingCandidates() {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const rows = yield* db
                    .selectDistinctOn(
                        [deployments.serviceId, deployments.environment],
                        { deployment: deployments }
                    )
                    .from(deployments)
                    .where(eq(deployments.status, 'success'))
                    .orderBy(
                        deployments.serviceId,
                        deployments.environment,
                        desc(deployments.createdAt)
                    )
                if (rows.length === 0) return []
                const refs = yield* this.serviceRefsByIds(
                    rows.map((row) => row.deployment.serviceId)
                )
                const builderConfigByService = new Map(
                    refs.map((ref) => [ref.id, ref.builderConfig] as const)
                )
                return rows.flatMap((row) => {
                    const builderConfig =
                        builderConfigByService.get(
                            row.deployment.serviceId
                        ) ?? null
                    const autoscaling = isRecord(builderConfig?.autoscaling)
                        ? builderConfig.autoscaling
                        : null
                    const enabled = autoscaling?.enabled
                    if (enabled !== true && enabled !== 'true') return []
                    return [
                        {
                            deployment: toDto(row.deployment),
                            builderConfig: isRecord(builderConfig)
                                ? builderConfig
                                : null,
                        },
                    ]
                })
            })
        )
    }

    /**
     * FEAT-069: every service whose saved policy enables image auto-update,
     * with its newest successful NON-preview deployment (if one exists).
     *
     * `DISTINCT ON (services.id)` keeps the sweep to one query: the policy is
     * service-level, so a service contributes at most one candidate, and the
     * comparison targets the release that actually owns the stable workload.
     * A service with no successful release is still returned (`deployment:
     * null`) so the sweep can record an honest `unsupported` status instead of
     * leaving the screen blank.
     */
    listImageAutoUpdateCandidates(): Effect.Effect<ImageAutoUpdateCandidate[], StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const peer = yield* requirePeerReads(this.peer)
                const { services: refs } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) => client.serviceRefs({ limit: 500 })
                )
                const enabled = refs
                    .filter((row) => {
                        const autoUpdate = isRecord(
                            row.builderConfig?.autoUpdate
                        )
                            ? row.builderConfig.autoUpdate
                            : null
                        const flag = autoUpdate?.enabled
                        return flag === true || flag === 'true'
                    })
                    .sort((left, right) =>
                        left.id < right.id ? -1 : left.id > right.id ? 1 : 0
                    )
                if (enabled.length === 0) return []
                const deploymentsRows = yield* db
                    .selectDistinctOn([deployments.serviceId], {
                        deployment: deployments,
                    })
                    .from(deployments)
                    .where(
                        and(
                            eq(deployments.status, 'success'),
                            ne(deployments.environment, 'preview'),
                            inArray(
                                deployments.serviceId,
                                enabled.map((row) => row.id)
                            )
                        )
                    )
                    .orderBy(
                        deployments.serviceId,
                        desc(deployments.createdAt)
                    )
                const deploymentByService = new Map(
                    deploymentsRows.map(
                        (row) => [row.deployment.serviceId, row.deployment] as const
                    )
                )
                return enabled.map((row) => {
                    const deployment = deploymentByService.get(row.id)
                    return {
                        serviceId: row.id,
                        providerId: row.providerId,
                        providerConfig: isRecord(row.providerConfig)
                            ? row.providerConfig
                            : null,
                        builderConfig: isRecord(row.builderConfig)
                            ? row.builderConfig
                            : null,
                        metadata: isRecord(row.metadata) ? row.metadata : null,
                        deployment:
                            deployment === undefined
                                ? null
                                : toDto(deployment),
                    }
                })
            })
        )
    }

    /** One service, shaped exactly like a sweep candidate (manual "Check now"). */
    findImageAutoUpdateCandidate(
        serviceId: string
    ): Effect.Effect<ImageAutoUpdateCandidate | null, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const refs = yield* this.serviceRefsByIds([serviceId])
                const row = refs.find((ref) => ref.id === serviceId)
                if (row === undefined) return null
                const [deploymentRow] = yield* db
                    .select({ deployment: deployments })
                    .from(deployments)
                    .where(
                        and(
                            eq(deployments.serviceId, serviceId),
                            eq(deployments.status, 'success'),
                            ne(deployments.environment, 'preview')
                        )
                    )
                    .orderBy(desc(deployments.createdAt))
                    .limit(1)
                return {
                    serviceId: row.id,
                    providerId: row.providerId,
                    providerConfig: isRecord(row.providerConfig)
                        ? row.providerConfig
                        : null,
                    builderConfig: isRecord(row.builderConfig)
                        ? row.builderConfig
                        : null,
                    metadata: isRecord(row.metadata) ? row.metadata : null,
                    deployment: deploymentRow
                        ? toDto(deploymentRow.deployment)
                        : null,
                }
            })
        )
    }

    /** Active previews with their deployment, for the idle sweeper and the gateway. */
    listActivePreviewsWithDeployments() {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const peer = yield* requirePeerReads(this.peer)
                const { previews } = yield* peer.call(
                    'fleet',
                    fleetInternalReadsContract,
                    (client) => client.activePreviews({})
                )
                if (previews.length === 0) return []
                const rows = yield* db
                    .select({ deployment: deployments })
                    .from(deployments)
                    .where(
                        and(
                            inArray(
                                deployments.id,
                                [
                                    ...new Set(
                                        previews.map(
                                            (preview) => preview.deploymentId
                                        )
                                    ),
                                ]
                            ),
                            eq(deployments.status, 'success')
                        )
                    )
                const deploymentById = new Map(
                    rows.map((row) => [
                        row.deployment.id,
                        toDto(row.deployment),
                    ])
                )
                return previews.flatMap((preview) => {
                    const deployment = deploymentById.get(
                        preview.deploymentId
                    )
                    return deployment === undefined
                        ? []
                        : [{ preview, deployment }]
                })
            })
        )
    }

    findServiceName(serviceId: string): Effect.Effect<string | null, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const refs = yield* this.serviceRefsByIds([serviceId])
            const row = refs.find(
                (ref) =>
                    ref.id === serviceId &&
                    ref.organizationId === currentOrganizationId()
            )
            return row?.name ?? null
        })
    }

    findById(id: string) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .select()
                    .from(deployments)
                    .where(
                        and(
                            eq(deployments.id, id),
                            eq(deployments.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
                return row ? toDto(row) : null
            })
        )
    }

    /**
     * Store the last health-probe observation (`36 §4.5`).
     *
     * One atomic jsonb merge, not a read-modify-write: two operators probing at once
     * must not lose each other's metadata, and a terminal deployment (success/failed)
     * still has a serving state worth observing — so this write deliberately carries
     * no terminal-state guard.
     *
     * ponytail: the result rides in `metadata.healthProbe` rather than a typed column,
     * because a column means a migration in a package this change does not own. Add
     * `health_probe jsonb` when the release record starts filtering on the verdict.
     */
    /**
     * Mark a successful deployment asleep, or clear the mark on wake.
     *
     * A terminal deployment cannot use `updateStatus` (its `WHERE` requires a
     * non-terminal state), so this is the one metadata mutation a finished row
     * accepts. The jsonb merge keeps every other metadata key.
     */
    /**
     * Merge one metadata patch atomically. The runner uses this to publish a
     * live canary window without racing the execution workflow's own writes.
     */
    mergeMetadata(id: string, patch: Record<string, unknown>) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .update(deployments)
                    .set({
                        metadata: sql`coalesce(${deployments.metadata}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
                        updatedAt: new Date(),
                    })
                    .where(eq(deployments.id, id))
                    .returning()
                return row ? toDto(row) : null
            })
        )
    }

    /** Remove one metadata key, e.g. a canary window that has closed. */
    removeMetadataKey(id: string, key: string) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .update(deployments)
                    .set({
                        metadata: sql`coalesce(${deployments.metadata}, '{}'::jsonb) - ${key}`,
                        updatedAt: new Date(),
                    })
                    .where(eq(deployments.id, id))
                    .returning()
                return row ? toDto(row) : null
            })
        )
    }

    setPreviewSleep(
        id: string,
        state: DeploymentPreviewSleepState | null
    ) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .update(deployments)
                    .set({
                        metadata:
                            state === null
                                ? sql`coalesce(${deployments.metadata}, '{}'::jsonb) - 'previewSleep'`
                                : sql`coalesce(${deployments.metadata}, '{}'::jsonb) || jsonb_build_object('previewSleep', ${JSON.stringify(state)}::jsonb)`,
                        updatedAt: new Date(),
                    })
                    .where(eq(deployments.id, id))
                    .returning()
                return row ? toDto(row) : null
            })
        )
    }

    recordHealthProbe(id: string, probe: DeploymentHealthProbe) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .update(deployments)
                    .set({
                        metadata: sql`coalesce(${deployments.metadata}, '{}'::jsonb) || jsonb_build_object('healthProbe', ${JSON.stringify(probe)}::jsonb)`,
                        updatedAt: new Date(),
                    })
                    .where(eq(deployments.id, id))
                    .returning()
                return row ? toDto(row) : null
            })
        )
    }

    getServiceProjectId(serviceId: string): Effect.Effect<string | null, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const refs = yield* this.serviceRefsByIds([serviceId])
            const row = refs.find(
                (ref) =>
                    ref.id === serviceId &&
                    ref.organizationId === currentOrganizationId()
            )
            return row?.projectId ?? null
        })
    }

    /**
     * The services whose configured `providerConfig.sourceUrl` is this repository URL.
     *
     * Compared normalised (trimmed, lowercased, no trailing slash) because the URL a webhook
     * reports and the one an operator typed rarely agree on case or a trailing `/`. A repository
     * may be linked to several services (a monorepo), so every match is returned. Selects only
     * what the trigger path needs rather than the whole service row.
     */
    findServicesBySourceUrl(
        sourceUrl: string
    ): Effect.Effect<{ id: string; providerConfig: unknown }[], StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const normalize = (value: string) =>
                value.trim().toLowerCase().replace(/\/+$/, '')
            const target = normalize(sourceUrl)
            const { services: rows } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) =>
                    client.serviceRefs({ sourceUrl, limit: 500 })
            )
            return rows
                .filter((row) => {
                    const source = isRecord(row.providerConfig)
                        ? row.providerConfig.sourceUrl
                        : undefined
                    return (
                        typeof source === 'string' &&
                        normalize(source) === target
                    )
                })
                .map((row) => ({
                    id: row.id,
                    providerConfig: row.providerConfig,
                }))
        })
    }

    /**
     * PROJ-072: the environments in this service's project that declare a trigger.
     *
     * The trigger is the operator's branch/PR → environment mapping. It is stored
     * as typed JSONB, so the filter is the presence of a `source`; matching the
     * pattern is pure (`resolveTriggeredEnvironment`) and tested without a DB.
     * Inactive environments are included on purpose: the trigger policy refuses
     * them with a stated reason instead of silently ignoring the mapping.
     */
    findEnvironmentTriggers(serviceId: string): Effect.Effect<
        {
            id: string
            name: string
            kind: EnvironmentRow['kind']
            trigger: EnvironmentTrigger
        }[], StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { environments: rows } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.runtimeEnvironmentTriggers({ serviceId })
            )
            return rows
        })
    }

    /**
     * DEPLOY-008/DEPLOY-096: what the trigger policy needs to decide whether this service may
     * deploy at all — the target environment's pause switch, kind and rules, and the service's
     * own link to it (`isEnabled` + `overrides`). One row, no N+1. `null` on either side is a
     * fact the policy reasons about, not an error.
     *
     * `reference` is an environment id, slug or name (DEPLOY-007 resolves the trigger's
     * environment the same way), scoped to the service's project.
     */
    getDeploymentEnforcementSeed(
        serviceId: string,
        reference: string
    ): Effect.Effect<{
        environment: {
            id: string
            isActive: boolean
            kind: string
            rules: Record<string, unknown> | null
            deploymentConfig: Record<string, unknown> | null
        } | null
        link: {
            isEnabled: boolean
            overrides: Record<string, unknown> | null
        } | null
    }, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { environment, serviceEnvironment, placementNames } =
                yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.runtimeEnvironmentContext({
                            serviceId,
                            reference,
                        })
                )
            if (environment === null) {
                return { environment: null, link: null }
            }
            // The trigger policy must refuse an environment the service was never
            // placed in, before an automatic trigger can create a deployment. The
            // manual path is refused by `resolveEnvironment` as well.
            if (!environmentPlacementAllows(placementNames, environment.name)) {
                return { environment: null, link: null }
            }
            return {
                environment: {
                    id: environment.id,
                    isActive: environment.isActive,
                    kind: environment.kind,
                    rules: isRecord(environment.rules)
                        ? environment.rules
                        : null,
                    deploymentConfig: isRecord(environment.deploymentConfig)
                        ? environment.deploymentConfig
                        : null,
                },
                link:
                    serviceEnvironment === null
                        ? null
                        : {
                              isEnabled: serviceEnvironment.isEnabled,
                              overrides: isRecord(serviceEnvironment.overrides)
                                  ? serviceEnvironment.overrides
                                  : null,
                          },
            }
        })
    }

    /**
     * Everything the deploy-hook endpoint needs to verify a call: the stored
     * token hash (never the token) and whether the service may be deployed at all.
     *
     * `null` means the service does not exist.
     */
    findServiceDeployHook(serviceId: string): Effect.Effect<{
        id: string
        projectId: string
        isActive: boolean
        deployHookTokenHash: string | null
    } | null, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { hook } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceDeployHook({ serviceId })
            )
            return hook
        })
    }

    getRuntimeConfigurationSeed(
        serviceId: string,
        envKind: string | null = null
    ): Effect.Effect<{
        projectId: string
        /** The project's name, for `project.NAME`-style builtins. */
        projectName: string
        /** The group's name, when the service sits in one. */
        groupName: string | null
        groupId: string | null
        projectSettings: Record<string, unknown> | null
        /**
         * The project's capacity plan, joined here so the deploy and queue paths
         * read the same entitlements the seat/service paths enforce.
         */
        plan: {
            id: ProjectPlanId
            entitlements: PlanEntitlements
        } | null
        /** The service's own registry values (service scope), applied before resolving. Absent on legacy/fake seeds. */
        settings?: Record<string, unknown> | undefined
        service: {
            /** The service's name, for the deployment's builtin variables. */
            name: string
            providerId: string | null
            providerConfig: Record<string, unknown> | null
            builderId: string | null
            builderConfig: Record<string, unknown> | null
            port: number | null
            healthCheckPath: string | null
            healthCheckInterval: number | null
            healthCheckTimeout: number | null
            healthCheckRetries: number | null
            /** PROJ-047 probe fields; optional so pre-existing fakes stay valid. */
            healthCheckMethod?: string | null
            healthCheckScheme?: string | null
            healthCheckHost?: string | null
            healthCheckPort?: number | null
            healthCheckStartPeriod?: number | null
            healthCheckExpectedStatus?: number | null
            healthCheckExpectedText?: string | null
            healthCheckCommand?: string | null
            customDomains: string[] | null
            environmentVariables: Record<string, string> | null
            /** PROJ-025: the build/runtime split of the map above. */
            secretEnvironmentVariables?: string[] | null
            environmentVariableScopes?: Record<
                string,
                'build' | 'runtime' | 'both'
            > | null
            resourceLimits: {
                memory?: string | null
                cpu?: string | null
                reservations?: { memory?: string | null; cpu?: string | null }
            } | null
            /** PROJ-043: the persisted desired count the resolver clamps. */
            replicas?: number | null
            /** PROJ-042: the persisted restart policy (runner mapping). */
            restartPolicy?: {
                condition?: 'none' | 'on-failure' | 'any'
                maxAttempts?: number
                delaySeconds?: number
            } | null
            metadata?: Record<string, unknown> | null
            /** PROJ-048: process roles of a multi-process service. */
            processes?: ServiceProcess[] | null
            /** PROJ-048: extra published ports. */
            portMappings?: ServicePortMapping[] | null
            /** POD: extra containers started beside the primary one. */
            sidecars?: ServiceSidecar[] | null
            /** POD: files bind-mounted read-only into the pod containers. */
            configFiles?: ServiceConfigFile[] | null
            /** FEAT-046: file overlays applied to the checkout before the build. */
            patches?: ServicePatch[] | null
            /** C10: boundary network settings resolved from the group ladder. */
            networkSettings?: {
                egress?: unknown
                range?: unknown
                dnsSuffix?: unknown
            } | null
        }
    } | null, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { seed } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.runtimeDeploymentSeed({ serviceId })
            )
            if (seed === null) return null

            const platform = this.platform
            const planId = seed.project?.planId ?? null
            let loadedPlan: SeedPlanRow | null = null
            if (planId !== null) {
                if (platform !== undefined) {
                    loadedPlan = yield* platform.getPlatformPlan(planId)
                } else if (this.platformDatabase !== undefined) {
                    const [planRow] = yield* storage(
                        this.platformDatabase,
                        (platformDb) =>
                            platformDb
                                .select()
                                .from(platformPlans)
                                .where(eq(platformPlans.id, planId))
                                .limit(1)
                    )
                    loadedPlan = planRow ?? null
                }
            }
            const plan = toSeedPlan(loadedPlan)

            // Group settings are part of the effective configuration: a group value applies to
            // every service below it, and an `enforced` row wins over the service's own value.
            const depthOf = new Map(
                seed.groupLineage.map(
                    (group, depth) => [group.id, depth] as const
                )
            )
            const orderedGroups = [...seed.groupSettings].sort(
                (left, right) =>
                    (depthOf.get(left.groupId) ?? 0) -
                    (depthOf.get(right.groupId) ?? 0)
            )
            // Scoped rows beat unscoped at the SAME level; nearest group wins over an ancestor; an
            // enforced row wins over everything below it. Applying the environment overlay here is
            // what makes a per-environment value reach a deployment.
            const chooseScoped = <T extends { envKind: string | null }>(
                rows: readonly T[]
            ): T | undefined =>
                rows.find((row) => envKind !== null && row.envKind === envKind) ??
                rows.find((row) => row.envKind === null)

            const effective: Record<string, unknown> = {}
            const groupKeys = new Set(
                orderedGroups.map((entry) => entry.key)
            )
            for (const key of groupKeys) {
                const atDepth = orderedGroups.filter(
                    (entry) => entry.key === key
                )
                const enforced = atDepth.filter((entry) => entry.enforced)
                const chosen =
                    enforced.length > 0
                        ? chooseScoped(enforced)
                        : chooseScoped(atDepth)
                if (chosen !== undefined) effective[key] = chosen.value
            }
            const enforcedKeys = new Set(
                orderedGroups
                    .filter((entry) => entry.enforced)
                    .map((entry) => entry.key)
            )
            const serviceKeys = new Set(
                seed.serviceSettings.map((entry) => entry.key)
            )
            for (const key of serviceKeys) {
                if (enforcedKeys.has(key)) continue
                const chosen = chooseScoped(
                    seed.serviceSettings.filter(
                        (entry) => entry.key === key
                    )
                )
                if (chosen !== undefined) effective[key] = chosen.value
            }

            return {
                projectId: seed.service.projectId,
                projectName: seed.service.projectName,
                groupName: seed.service.groupName ?? null,
                groupId: seed.service.groupId ?? null,
                projectSettings:
                    seed.project?.settings ??
                    seed.service.projectSettings ??
                    null,
                plan,
                settings: effective,
                service: {
                    name: seed.service.name,
                    providerId: seed.service.providerId,
                    builderId: seed.service.builderId,
                    customDomains: seed.service.customDomains ?? null,
                    environmentVariables:
                        seed.service.environmentVariables ?? null,
                    secretEnvironmentVariables:
                        seed.service.secretEnvironmentVariables ?? null,
                    environmentVariableScopes:
                        seed.service.environmentVariableScopes ?? null,
                    resourceLimits: seed.service.resourceLimits ?? null,
                    replicas: seed.service.replicas,
                    restartPolicy: seed.service.restartPolicy ?? null,
                    processes: seed.service.processes ?? null,
                    portMappings: seed.service.portMappings ?? null,
                    sidecars: seed.service.sidecars ?? null,
                    configFiles: seed.service.configFiles ?? null,
                    metadata: seed.service.metadata ?? null,
                    // C10: the group boundary decides the workload's egress mode. It travels on
                    // the seed's service (the resolver does not read group tables itself).
                    ...(effective['network.boundary'] === true ||
                    effective['network.egress'] !== undefined ||
                    effective['network.range'] !== undefined ||
                    effective['network.dnsSuffix'] !== undefined
                        ? {
                              networkSettings: {
                                  egress: effective['network.egress'],
                                  range: effective['network.range'],
                                  dnsSuffix: effective['network.dnsSuffix'],
                              },
                          }
                        : {}),
                    providerConfig: isRecord(seed.service.providerConfig)
                        ? seed.service.providerConfig
                        : null,
                    builderConfig: isRecord(seed.service.builderConfig)
                        ? seed.service.builderConfig
                        : null,
                    port: seed.service.port ?? null,
                    healthCheckPath: seed.service.healthCheckPath ?? null,
                    healthCheckInterval:
                        seed.service.healthCheckInterval ?? null,
                    healthCheckTimeout:
                        seed.service.healthCheckTimeout ?? null,
                    healthCheckRetries:
                        seed.service.healthCheckRetries ?? null,
                    healthCheckMethod:
                        seed.service.healthCheckMethod ?? null,
                    healthCheckScheme:
                        seed.service.healthCheckScheme ?? null,
                    healthCheckHost: seed.service.healthCheckHost ?? null,
                    healthCheckPort: seed.service.healthCheckPort ?? null,
                    healthCheckStartPeriod:
                        seed.service.healthCheckStartPeriod ?? null,
                    healthCheckExpectedStatus:
                        seed.service.healthCheckExpectedStatus ?? null,
                    healthCheckExpectedText:
                        seed.service.healthCheckExpectedText ?? null,
                    healthCheckCommand:
                        seed.service.healthCheckCommand ?? null,
                    patches: seed.patches,
                },
            }
        })
    }

    getServiceDependencies(serviceId: string): Effect.Effect<
        {
            dependsOnServiceId: string
            /** The dependency's name: what a `${{<name>.url}}` reference names. */
            dependsOnServiceName: string
            dependsOnPort: number | null
            isRequired: boolean
            dependsOnProjectId: string
            targetConfig: unknown
        }[], StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { dependencies } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.runtimeServiceDependencies({ serviceId })
            )
            return dependencies
        })
    }

    /**
     * Every service of a project, by name: the `services.<name>` builtins reach a sibling
     * whether or not a dependency edge was declared. The deploy still reads only the
     * project's own services (a cross-project reference would leak another tenant).
     */
    getProjectServices(
        projectId: string
    ): Effect.Effect<{ id: string; name: string; port: number | null }[], StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { services: rows } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.projectServices({ projectId })
            )
            return rows
        })
    }

    /**
     * Resolve the environment a deployment request targets (DEPLOY-007).
     *
     * `reference` is free-form: a project environment's id, slug or name. The
     * lookup is scoped to the service's project, so a caller can never deploy
     * into another project's environment. Returns null when nothing matches;
     * the caller turns that into a typed not-found, never a fallback.
     */
    resolveEnvironment(
        serviceId: string,
        reference: string
    ): Effect.Effect<{
        id: string
        name: string
        type: EnvironmentRow['type']
        kind: EnvironmentRow['kind']
        /** The env's own approval gate, read from its JSONB metadata. */
        requireApproval: boolean
        /** The env's deployment rules (traffic policy, profiles) — B05 reads `trafficPolicy`. */
        rules: Record<string, unknown> | null
    } | null, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { environment, placementNames } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.runtimeEnvironmentContext({ serviceId, reference })
            )
            if (environment === null) return null
            // The tree's placement choice is the ONE model for "which environments this
            // service runs in". A service with no placement rows keeps every environment
            // of its project; one with rows may deploy only into the selected ones.
            if (!environmentPlacementAllows(placementNames, environment.name)) {
                return null
            }
            return {
                id: environment.id,
                name: environment.name,
                type: environment.type,
                kind: environment.kind,
                requireApproval: environment.metadata?.requireApproval === true,
                rules: isRecord(environment.rules) ? environment.rules : null,
            }
        })
    }

    /**
     * The environment row's own `requireApproval` flag, or null when the row does
     * not exist. The flag lives in JSONB metadata because no column owns it.
     */
    getEnvironmentRequireApproval(
        environmentId: string
    ): Effect.Effect<boolean | null, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { requireApproval } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceEnvironmentApproval({ environmentId })
            )
            return requireApproval
        })
    }

    /**
     * Record one promotion request in the `environment_promotions` ledger. The ledger
     * captures the decision (pending while a production approval holds the promoted
     * deployment, success once it is accepted) and the two deployments it links, so the
     * promotion trail is readable without decoding deployment metadata.
     */
    recordEnvironmentPromotion(input: {
        sourceEnvironmentId: string
        targetEnvironmentId: string
        serviceId: string
        status: 'pending' | 'success'
        promotedBy: string
        sourceDeploymentId: string
        targetDeploymentId: string
        metadata: {
            reason?: string
            approvalRequired: boolean
        }
    }): Effect.Effect<void, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                yield* db.insert(environmentPromotions).values({
                    sourceEnvironmentId: input.sourceEnvironmentId,
                    targetEnvironmentId: input.targetEnvironmentId,
                    serviceId: input.serviceId,
                    status: input.status,
                    promotedBy: input.promotedBy,
                    sourceDeploymentId: input.sourceDeploymentId,
                    targetDeploymentId: input.targetDeploymentId,
                    metadata: {
                        reason: input.metadata.reason,
                        approvalRequired: input.metadata.approvalRequired,
                    },
                })
            })
        )
    }

    /**
     * DEPLOY-105: the `environment_variables` rows a deployment assembles from,
     * read from the environment row (encrypted at rest; the codec decrypts here, so
     * plaintext never leaves). This is the data layer: it returns the rows and lets
     * `dynamicEnvironmentValues` decide what a workload may start with.
     *
     * `serviceId` scopes the read to the environment layer plus THAT service's
     * overrides. It is optional only for the call paths that genuinely have no
     * service id (an unprepared job), where every row is read. This is a fix: the
     * query used to return EVERY row of the environment, so one service's row
     * reached every sibling service. Passing the service is also what makes a
     * dynamic reference resolve in the scope it was saved for.
     */
    getEnvironmentVariableRows(
        environmentId: string,
        serviceId?: string
    ): Effect.Effect<DynamicEnvironmentRow[], StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { rows } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) =>
                    client.runtimeEnvironmentVariables({
                        environmentId,
                        ...(serviceId === undefined ? {} : { serviceId }),
                        organizationId: currentOrganizationId(),
                    })
            )
            return rows
        })
    }

    create(data: DeploymentCreateInput) {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertDeploymentServiceExists(data.serviceId)
            const row = yield* databaseTransaction(this.databaseService, (tx) => this.insertDeploymentRow(tx, data))
            if (!row)
                return yield* new RuntimeConflict({ reason: 'Failed to create deployment' })
            return toDto(row)
        })
    }

    /**
     * A deployment can only be created for a service of the active organization.
     * Checked through the project peer before opening the transaction so a
     * cross-tenant attempt still becomes a clean "conflict".
     */
    private assertDeploymentServiceExists(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const refs = yield* this.serviceRefsByIds([serviceId])
            const service = refs.find(
                (ref) =>
                    ref.id === serviceId &&
                    ref.organizationId === currentOrganizationId()
            )
            if (service === undefined) {
                return yield* new RuntimeConflict({
                    reason: 'Failed to create deployment',
                })
            }
        })
    }

    /**
     * The deployment row and its `deployment.created` outbox entry, on the caller's transaction.
     * Shared by `create` and `createRollbackAttempt`, so every creation path emits the same event.
     */
    private insertDeploymentRow(
        tx: GlobalTransaction,
        data: DeploymentCreateInput
    ) {
        return Effect.gen({ self: this }, function* () {
            const [created] = yield* tx
                .insert(deployments)
                .values({
                    ...(data.id ? { id: data.id } : {}),
                    organizationId: currentOrganizationId(),
                    serviceId: data.serviceId,
                    triggeredBy: data.triggeredBy,
                    status: data.status ?? 'queued',
                    environment: data.environment,
                    environmentId: data.environmentId ?? null,
                    sourceType: data.sourceType,
                    sourceConfig: data.sourceConfig ?? null,
                    releaseManifest: data.releaseManifest ?? null,
                    containerImage: data.containerImage ?? null,
                    imageDigest: data.imageDigest ?? null,
                    metadata: data.metadata ?? null,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                })
                .returning()

            if (!created) {
                return null
            }

            // C02: the sealed row is written in the SAME transaction as the attempt. A
            // restart between trigger and execution then has a verified manifest, not only
            // the mutable working copy, and a replay never has to rebuild one.
            yield* sealDeploymentManifest(tx, created)

            yield* tx.insert(localEventOutbox).values({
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

            // A break-glass release that bypassed a freeze travels with the attempt: the
            // audit rows commit or roll back with the deployment, never as a side effect.
            if (data.auditEvents !== undefined && data.auditEvents.length > 0) {
                yield* tx.insert(localEventOutbox).values(
                    data.auditEvents.map((audit) => ({
                        id: randomUUID(),
                        nodeId: resolveNodeId(),
                        topic: 'deployment.break_glass',
                        payload: this.buildDomainEventEnvelope({
                            aggregateType: 'deployment',
                            aggregateId: created.id,
                            eventType: 'deployment.break_glass',
                            payload: {
                                deploymentId: created.id,
                                serviceId: created.serviceId,
                                actorId: audit.actorId,
                                scope: audit.scope,
                                reason: audit.reason,
                            },
                        }),
                        state: 'pending' as const,
                        retryCount: 0,
                        nextRetryAt: new Date(),
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    }))
                )
            }

            return created
        })
    }

    /** C02: the sealed manifest of one attempt, or null when the row predates the seal. */
    findDeploymentManifest(deploymentId: string) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .select()
                    .from(deploymentManifests)
                    .where(eq(deploymentManifests.deploymentId, deploymentId))
                    .limit(1)
                return row ?? null
            })
        )
    }

    /** C02: a sealed manifest by its own id, used by rollback-from-manifest. */
    findDeploymentManifestById(manifestId: string) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .select()
                    .from(deploymentManifests)
                    .where(eq(deploymentManifests.id, manifestId))
                    .limit(1)
                return row ?? null
            })
        )
    }

    updateStatus(
        id: string,
        status: DeploymentStatus,
        metadata?: DeploymentRow['metadata'],
        /** Extra `WHERE` clause, e.g. the queue claim that must still own the row (DEPLOY-019). */
        guard?: SQL,
        /** Set when the status itself is the reason (a rejected production approval). */
        errorMessage?: string | null
    ) {
        return Effect.gen({ self: this }, function* () {
            const updates: Partial<typeof deployments.$inferInsert> = {
                status,
                updatedAt: new Date(),
            }
            if (metadata !== undefined) {
                updates.metadata = metadata
            }
            if (errorMessage !== undefined) {
                updates.errorMessage = errorMessage
            }
            const [row] = yield* databaseTransaction(this.databaseService, (tx) =>
                Effect.gen({ self: this }, function* () {
                    const [updated] = yield* tx
                        .update(deployments)
                        .set(updates)
                        .where(
                            and(eq(deployments.id, id), deploymentNotTerminal(), guard)
                        )
                        .returning()

                    if (!updated) {
                        return []
                    }

                    yield* tx.insert(localEventOutbox).values({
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
            )
            return row ? toDto(row) : null
        })
    }

    // ─── PROJ-089: production approvals ─────────────────────────────────────

    /**
     * Record the request for a parked deployment. Idempotent on `deployment_id`:
     * a second trigger of the same attempt cannot ask twice (the trigger resolves
     * a fresh deployment id per attempt, so this is a guard, not a flow).
     */
    createApproval(input: {
        deploymentId: string
        requestedBy: string | null
        requestedBySystem: string | null
        requiredRole: 'owner' | 'maintainer'
        /**
         * How many distinct approvals the resolved policy needs. Optional only for
         * call sites that predate the N-of-M setting; the column default is 1.
         */
        requiredApprovals?: number
        expiresAt: Date
    }): Effect.Effect<DeploymentApproval | null, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .insert(deploymentApprovals)
                    .values({
                        deploymentId: input.deploymentId,
                        requestedBy: input.requestedBy,
                        requestedBySystem: input.requestedBySystem,
                        requiredRole: input.requiredRole,
                        requiredApprovals: input.requiredApprovals ?? 1,
                        expiresAt: input.expiresAt,
                    })
                    .onConflictDoNothing({
                        target: deploymentApprovals.deploymentId,
                    })
                    .returning()
                return row ? toApprovalDto(row) : null
            })
        )
    }

    findApproval(
        deploymentId: string
    ): Effect.Effect<DeploymentApproval | null, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .select()
                    .from(deploymentApprovals)
                    .where(eq(deploymentApprovals.deploymentId, deploymentId))
                    .limit(1)
                if (!row) return null
                const votes = yield* this.listApprovalVotes(deploymentId)
                return toApprovalDto(row, votes)
            })
        )
    }

    /**
     * Every recorded decision for one request, oldest first. The request row and
     * its votes are read separately so the DTO's counts always reflect the rows
     * that exist now rather than a snapshot taken when the request was created.
     */
    listApprovalVotes(
        deploymentId: string
    ): Effect.Effect<DeploymentApprovalVote[], StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const rows = yield* db
                    .select({
                        userId: deploymentApprovalVotes.userId,
                        decision: deploymentApprovalVotes.decision,
                        comment: deploymentApprovalVotes.comment,
                        decidedAt: deploymentApprovalVotes.decidedAt,
                    })
                    .from(deploymentApprovalVotes)
                    .where(eq(deploymentApprovalVotes.deploymentId, deploymentId))
                    .orderBy(asc(deploymentApprovalVotes.decidedAt))
                return rows.map((row) => ({
                    userId: row.userId,
                    decision: row.decision,
                    comment: row.comment,
                    decidedAt: row.decidedAt.toISOString(),
                }))
            })
        )
    }

    /**
     * Append one person's decision. The unique (deployment, user) index is the
     * duplicate-vote guard: a second vote from the same person returns null and
     * writes nothing. A break-glass release also writes its audit event in the
     * same transaction, so the vote can never exist without its record.
     */
    insertApprovalVote(input: {
        deploymentId: string
        userId: string
        decision: 'approved' | 'rejected' | 'break_glass'
        comment: string | null
        decidedAt: string
        audit?: {
            serviceId: string
            scope: 'approval'
            reason: string
        }
    }): Effect.Effect<DeploymentApprovalVote | null, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            return yield* databaseTransaction(this.databaseService, (tx) =>
                Effect.gen({ self: this }, function* () {
                    const [row] = yield* tx
                        .insert(deploymentApprovalVotes)
                        .values({
                            deploymentId: input.deploymentId,
                            userId: input.userId,
                            decision: input.decision,
                            comment: input.comment,
                            decidedAt: new Date(input.decidedAt),
                        })
                        .onConflictDoNothing({
                            target: [
                                deploymentApprovalVotes.deploymentId,
                                deploymentApprovalVotes.userId,
                            ],
                        })
                        .returning()

                    if (!row) return null

                    if (input.audit) {
                        yield* tx.insert(localEventOutbox).values({
                            id: randomUUID(),
                            nodeId: resolveNodeId(),
                            topic: 'deployment.break_glass',
                            payload: this.buildDomainEventEnvelope({
                                aggregateType: 'deployment',
                                aggregateId: input.deploymentId,
                                eventType: 'deployment.break_glass',
                                payload: {
                                    deploymentId: input.deploymentId,
                                    serviceId: input.audit.serviceId,
                                    actorId: input.userId,
                                    scope: input.audit.scope,
                                    reason: input.audit.reason,
                                },
                            }),
                            state: 'pending',
                            retryCount: 0,
                            nextRetryAt: new Date(),
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                    }

                    return {
                        userId: row.userId,
                        decision: row.decision,
                        comment: row.comment,
                        decidedAt: row.decidedAt.toISOString(),
                    }
                })
            )
        })
    }

    /**
     * The decision write. Guarded on `pending`, so two maintainers clicking at once
     * produce one decision and the loser gets `null` (a 409, never an overwrite).
     * The votes are read back so the returned DTO carries the same counts a fresh
     * read would.
     */
    settleApproval(
        deploymentId: string,
        input: {
            status: Extract<
                DeploymentApprovalStatus,
                'approved' | 'rejected' | 'expired'
            >
            decidedBy: string | null
            comment: string | null
        }
    ): Effect.Effect<DeploymentApproval | null, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .update(deploymentApprovals)
                    .set({
                        status: input.status,
                        decidedBy: input.decidedBy,
                        decidedAt: new Date(),
                        comment: input.comment,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(deploymentApprovals.deploymentId, deploymentId),
                            eq(deploymentApprovals.status, 'pending')
                        )
                    )
                    .returning()
                if (!row) return null
                const votes = yield* this.listApprovalVotes(deploymentId)
                return toApprovalDto(row, votes)
            })
        )
    }

    /** Every request whose deadline has passed, settled as `expired` in one statement. */
    expireOverdueApprovals(
        now: Date = new Date()
    ): Effect.Effect<DeploymentApproval[], StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const rows = yield* db
                    .update(deploymentApprovals)
                    .set({
                        status: 'expired',
                        decidedAt: now,
                        comment: 'Approval expired without a decision',
                        updatedAt: now,
                    })
                    .where(
                        and(
                            eq(deploymentApprovals.status, 'pending'),
                            lte(deploymentApprovals.expiresAt, now)
                        )
                    )
                    .returning()
                // An expired request has no decision to report: the empty vote list is the fact.
                return rows.map((row) => toApprovalDto(row))
            })
        )
    }

    /** The approval inbox: pending requests for one service or one project. */
    listPendingApprovals(filter: {
        serviceId?: string
        projectId?: string
    }): Effect.Effect<
        (DeploymentApproval & { serviceId: string; environment: string })[], StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const conditions: SQL[] = [
                    eq(deploymentApprovals.status, 'pending'),
                    // A request whose deployment already moved on (cancelled, failed) is not
                    // decidable any more, whatever the row says.
                    eq(deployments.status, 'awaiting_approval'),
                    gt(deploymentApprovals.expiresAt, new Date()),
                ]
                if (filter.serviceId !== undefined) {
                    conditions.push(eq(deployments.serviceId, filter.serviceId))
                }
                if (filter.projectId !== undefined) {
                    const serviceIds = yield* this.projectServiceIds(
                        filter.projectId
                    )
                    if (serviceIds.length === 0) return []
                    conditions.push(inArray(deployments.serviceId, serviceIds))
                }
                const rows = yield* db
                    .select({
                        approval: deploymentApprovals,
                        serviceId: deployments.serviceId,
                        environment: deployments.environment,
                    })
                    .from(deploymentApprovals)
                    .innerJoin(
                        deployments,
                        eq(deployments.id, deploymentApprovals.deploymentId)
                    )
                    .where(and(...conditions))
                    .orderBy(asc(deploymentApprovals.expiresAt))

                // ONE votes read for the whole inbox instead of one per request (N+1).
                const grouped = new Map<string, DeploymentApprovalVote[]>()
                if (rows.length > 0) {
                    const voteRows = yield* db
                        .select({
                            deploymentId: deploymentApprovalVotes.deploymentId,
                            userId: deploymentApprovalVotes.userId,
                            decision: deploymentApprovalVotes.decision,
                            comment: deploymentApprovalVotes.comment,
                            decidedAt: deploymentApprovalVotes.decidedAt,
                        })
                        .from(deploymentApprovalVotes)
                        .where(
                            inArray(
                                deploymentApprovalVotes.deploymentId,
                                rows.map((row) => row.approval.deploymentId)
                            )
                        )
                        .orderBy(asc(deploymentApprovalVotes.decidedAt))
                    for (const vote of voteRows) {
                        const voteDto: DeploymentApprovalVote = {
                            userId: vote.userId,
                            decision: vote.decision,
                            comment: vote.comment,
                            decidedAt: vote.decidedAt.toISOString(),
                        }
                        const existing = grouped.get(vote.deploymentId)
                        if (existing === undefined) {
                            grouped.set(vote.deploymentId, [voteDto])
                        } else {
                            existing.push(voteDto)
                        }
                    }
                }

                return rows.map((row) => ({
                    ...toApprovalDto(
                        row.approval,
                        grouped.get(row.approval.deploymentId) ?? []
                    ),
                    serviceId: row.serviceId,
                    environment: row.environment,
                }))
            })
        )
    }

    /**
     * True when this user is the project's ONLY member (its owner). A production
     * approval normally needs a second person; a one-person project must still be
     * deployable, so that is the one case self-approval is allowed.
     */
    isSoleProjectMember(
        projectId: string,
        userId: string
    ): Effect.Effect<boolean, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { members } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.projectMembers({ projectId })
            )
            if (members === null || members.ownerId !== userId) return false
            return members.collaborators.length === 0
        })
    }

    /**
     * How many distinct people may decide an approval for this project: its owner
     * plus every owner/maintainer collaborator, deduplicated by user id. A caller
     * that must not approve its own request excludes itself.
     */
    countEligibleApprovers(
        projectId: string,
        excludeUserId?: string | null
    ): Effect.Effect<number, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { members } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.projectMembers({ projectId })
            )
            if (members === null) return 0
            const eligible = new Set<string>()
            if (members.ownerId !== null) eligible.add(members.ownerId)
            for (const collaborator of members.collaborators) {
                if (
                    collaborator.role === 'owner' ||
                    collaborator.role === 'maintainer'
                ) {
                    eligible.add(collaborator.userId)
                }
            }
            if (excludeUserId !== undefined && excludeUserId !== null) {
                eligible.delete(excludeUserId)
            }
            return eligible.size
        })
    }

    updatePhase(
        id: string,
        phase: DeploymentPhase,
        progress: number,
        metadata?: DeploymentRow['phaseMetadata']
    ) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const updates: Partial<typeof deployments.$inferInsert> = {
                    phase,
                    phaseProgress: progress,
                    phaseUpdatedAt: new Date(),
                    updatedAt: new Date(),
                }
                if (metadata !== undefined) {
                    updates.phaseMetadata = metadata
                }
                const [row] = yield* db
                    .update(deployments)
                    .set(updates)
                    .where(eq(deployments.id, id))
                    .returning()
                return row ? toDto(row) : null
            })
        )
    }

    persistBuildArtifacts(
        id: string,
        data: {
            buildStartedAt?: Date
            buildCompletedAt?: Date
            deployStartedAt?: Date
            deployCompletedAt?: Date
            containerImage?: string | null
            /** DEPLOY-005: the immutable digest of `containerImage` (`sha256:…`). */
            imageDigest?: string | null
            containerName?: string | null
            domainUrl?: string | null
            healthCheckUrl?: string | null
            status?: DeploymentStatus
            phase?: DeploymentPhase
            phaseProgress?: number
            metadata?: DeploymentRow['metadata']
        }
    ) {
        return Effect.gen({ self: this }, function* () {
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
            if (data.imageDigest !== undefined) {
                updates.imageDigest = data.imageDigest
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

            const row = yield* databaseTransaction(this.databaseService, (tx) =>
                Effect.gen({ self: this }, function* () {
                    const [updated] = yield* tx
                        .update(deployments)
                        .set(updates)
                        .where(
                            data.status === undefined
                                ? eq(deployments.id, id)
                                : and(eq(deployments.id, id), deploymentNotTerminal())
                        )
                        .returning()

                    if (!updated) return null

                    // C02: the artifact columns are part of the sealed identity. A build that
                    // recorded an image re-seals the manifest row from the SAME transaction, so
                    // the passport/replay never see a seal that predates the bytes it describes.
                    if (
                        data.containerImage !== undefined ||
                        data.imageDigest !== undefined
                    ) {
                        yield* sealDeploymentManifest(tx, updated)
                    }

                    return updated
                })
            )

            return row ? toDto(row) : null
        })
    }

    /**
     * Replace the deployment's metadata without touching its status.
     *
     * DEPLOY-074: a rollback's row is already `success` when the completed rollback metadata is merged (the
     * container lifecycle wrote it), and `deploymentNotTerminal()` correctly refuses a second status write.
     * The metadata is what records that the revert completed, so it is written on its own.
     */
    updateMetadata(
        id: string,
        metadata: DeploymentRow['metadata'],
        /** Extra `WHERE` clause; the queue claim uses it so a retry that took the row keeps its own state. */
        guard?: SQL
    ): Effect.Effect<void, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                yield* db
                    .update(deployments)
                    .set({ metadata, updatedAt: new Date() })
                    .where(and(eq(deployments.id, id), guard))
            })
        )
    }

    /**
     * The ONE path that mutates a deployment's persisted release manifest.
     *
     * Every merge (artifact, supply chain, schema migration, builder selection, patches,
     * image GC) reads the row, writes the merged working copy and re-seals the
     * `deployment_manifests` row with the same body, integrity hash and extracted
     * columns — in ONE transaction. A merge that bypassed this would leave the sealed
     * row describing an older plan, and verification would (correctly) call the
     * deployment tampered.
     */
    private mergeReleaseManifest(
        id: string,
        merge: (manifest: Record<string, unknown>) => {
            manifest: Record<string, unknown>
            imageDigest?: string
        }
    ): Effect.Effect<void, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            yield* databaseTransaction(this.databaseService, (tx) =>
                Effect.gen({ self: this }, function* () {
                    const [row] = yield* tx
                        .select()
                        .from(deployments)
                        .where(eq(deployments.id, id))
                        .limit(1)
                    if (!row) return

                    const current = isRecord(row.releaseManifest)
                        ? row.releaseManifest
                        : {}
                    const merged = merge(current)

                    yield* tx
                        .update(deployments)
                        .set({
                            releaseManifest: merged.manifest,
                            ...(merged.imageDigest === undefined
                                ? {}
                                : { imageDigest: merged.imageDigest }),
                            updatedAt: new Date(),
                        })
                        .where(eq(deployments.id, id))

                    yield* sealDeploymentManifest(tx, row, {
                        manifest: merged.manifest,
                        imageDigest: merged.imageDigest,
                    })
                })
            )
        })
    }

    /**
     * Record the pushed artifact's digest inside the deployment's release manifest.
     *
     * The manifest is sealed before the build (DEPLOY-003), so the digest cannot be
     * part of it then. It is merged here, after the push (or, for a single-node build,
     * after the local build), so a rollback or an audit can read the exact image that
     * ran — the tag alone would not identify which bytes that was. The same value is
     * written to `image_digest` (DEPLOY-005): that column is what image GC, CVE
     * mapping and rollback pin, and it exists before the deployment goes `success`.
     */
    recordReleaseArtifact(
        id: string,
        artifact: { image: string; digest: string; recordedAt: string }
    ): Effect.Effect<void, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            yield* this.mergeReleaseManifest(id, (manifest) => ({
                manifest: { ...manifest, artifact },
                imageDigest: artifact.digest,
            }))
        })
    }

    /**
     * C10: merge the supply-chain evidence into the sealed release plan. The manifest is the
     * dry-run's source of truth; the SBOM row below is the durable document.
     */
    recordReleaseSupplyChain(
        id: string,
        evidence: SupplyChainEvidence
    ): Effect.Effect<void, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            yield* this.mergeReleaseManifest(id, (manifest) => ({
                manifest: { ...manifest, supplyChain: evidence },
            }))
        })
    }

    /** C10: one row per image/digest/format; a rebuild of the same bytes updates the evidence. */
    recordImageSupplyChain(record: {
        deploymentId: string
        serviceId: string
        image: string
        digest: string
        evidence: SupplyChainEvidence
        document: Record<string, unknown> | null
    }): Effect.Effect<void, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const { evidence } = record
                const document = record.document ?? {}
                const values = {
                    deploymentId: record.deploymentId || null,
                    serviceId: record.serviceId || null,
                    image: record.image,
                    digest: record.digest,
                    format: evidence.sbom.format,
                    document,
                    documentSha256: evidence.sbom.digest ?? '',
                    generator: evidence.sbom.generator,
                    packageCount: evidence.sbom.packageCount,
                    sbomStatus: evidence.sbom.status,
                    sbomPath: evidence.sbom.path,
                    sbomReason: evidence.sbom.reason,
                    cosignStatus: evidence.cosign.status,
                    cosignSignature: evidence.cosign.signature,
                    cosignAttestation: evidence.cosign.attestation,
                    cosignDetail: evidence.cosign.detail,
                    verifiedAt:
                        evidence.cosign.checkedAt === null
                            ? null
                            : new Date(evidence.cosign.checkedAt),
                }
                yield* db
                    .insert(dockerImageSboms)
                    .values(values)
                    .onConflictDoUpdate({
                        target: [
                            dockerImageSboms.image,
                            dockerImageSboms.digest,
                            dockerImageSboms.format,
                        ],
                        set: {
                            deploymentId: values.deploymentId,
                            serviceId: values.serviceId,
                            document: values.document,
                            documentSha256: values.documentSha256,
                            generator: values.generator,
                            packageCount: values.packageCount,
                            sbomStatus: values.sbomStatus,
                            sbomPath: values.sbomPath,
                            sbomReason: values.sbomReason,
                            cosignStatus: values.cosignStatus,
                            cosignSignature: values.cosignSignature,
                            cosignAttestation: values.cosignAttestation,
                            cosignDetail: values.cosignDetail,
                            verifiedAt: values.verifiedAt,
                            updatedAt: new Date(),
                        },
                    })
            })
        )
    }

    /**
     * DEPLOY-054: the release phase (pre-deploy command) ran for this attempt, so the sealed
     * manifest records that the schema moved with it. A rollback plan (IDEA-055) reads
     * `schemaMigrated` to know a plain revert does not undo the migration; the command itself is
     * recorded so the audit can say WHAT ran, and it must already be redacted by the caller.
     */
    recordSchemaMigration(
        id: string,
        migration: { command: string; ranAt: string; exitCode: number }
    ): Effect.Effect<void, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            yield* this.mergeReleaseManifest(id, (manifest) => ({
                manifest: {
                    ...manifest,
                    schemaMigrated: true,
                    schemaMigration: migration,
                },
            }))
        })
    }

    /**
     * DEPLOY-010: record which builder the checkout resolved to, and why.
     *
     * The plan in the sealed manifest is the request's intent; a service configured with no builder
     * has `null` there until the checkout exists. This merges the resolved builder beside it, so a
     * deployment names the build it actually ran and the file that decided it.
     */
    recordReleaseBuilderSelection(
        id: string,
        selection: {
            builder: string
            reason: string
            source: 'configured' | 'detected' | 'plan'
            recordedAt: string
        }
    ): Effect.Effect<void, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            yield* this.mergeReleaseManifest(id, (manifest) => {
                const plan = isRecord(manifest.plan) ? manifest.plan : {}
                return {
                    manifest: {
                        ...manifest,
                        plan: { ...plan, resolvedBuilder: selection },
                    },
                }
            })
        })
    }

    /**
     * FEAT-046: record the file overlays actually written into the build
     * context. The manifest keeps the path, byte size and SHA-256 of each
     * applied patch — never the content, which stays on the service row.
     */
    recordReleasePatches(
        id: string,
        patches: {
            applied: {
                path: string
                sizeBytes: number
                sha256: string
            }[]
            recordedAt: string
        }
    ): Effect.Effect<void, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            yield* this.mergeReleaseManifest(id, (manifest) => ({
                manifest: { ...manifest, patches },
            }))
        })
    }

    delete(id: string) {
        return Effect.gen({ self: this }, function* () {
            yield* databaseTransaction(this.databaseService, (tx) =>
                Effect.gen({ self: this }, function* () {
                    const [existing] = yield* tx
                        .select()
                        .from(deployments)
                        .where(eq(deployments.id, id))
                        .limit(1)

                    yield* tx.delete(deployments).where(eq(deployments.id, id))

                    if (!existing) {
                        return
                    }

                    yield* tx.insert(localEventOutbox).values({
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
            )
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

    findLogs(
        deploymentId: string,
        limit: number,
        offset: number,
        filters?: DeploymentLogFilters
    ) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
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

                const rows = yield* db
                    .select()
                    .from(deploymentLogs)
                    .where(whereClause)
                    .limit(limit)
                    .offset(offset)
                    // id is the tie-break: a paged window must land on the SAME total
                    // order every time, or two lines with one timestamp can be served
                    // twice (or skipped) across pages.
                    .orderBy(deploymentLogs.timestamp, deploymentLogs.id)
                return rows.map(toLogDto)
            })
        )
    }

    countLogs(deploymentId: string, filters?: DeploymentLogFilters) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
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

                const [row] = yield* db
                    .select({ count: count() })
                    .from(deploymentLogs)
                    .where(whereClause)
                return row?.count ?? 0
            })
        )
    }

    insertLog(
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
        return Effect.gen({ self: this }, function* () {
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

            const [row] = yield* databaseTransaction(this.databaseService, (tx) =>
                Effect.gen({ self: this }, function* () {
                    const [created] = yield* tx
                        .insert(deploymentLogs)
                        .values({
                            id: randomUUID(),
                            deploymentId,
                            level: data.level ?? 'info',
                            // DEPLOY-055: one row is bounded; a container dump or a stack trace names its
                            // own truncation instead of making the table unbounded.
                            message: truncateLogMessage(data.message),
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

                    yield* tx.insert(localEventOutbox).values({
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
            )
            if (!row)
                return yield* new RuntimeConflict({
                    reason: 'Failed to insert deployment log',
                })

            // DEPLOY-LOG-DRAIN: the row is committed above. This lookup only supplies the
            // project/service/environment filters, and only when a drain pipeline is wired;
            // a failed lookup or a throwing sink is swallowed so a drain can never roll back
            // or fail the local write. The sink requires a concrete environment, so a record
            // whose deployment context cannot be read is skipped rather than labelled
            // `production`: an unknown environment is not the same as the default one.
            if (this.logDrainSink !== undefined) {
                const context = yield* this.findLogDrainContext(deploymentId)
                if (context !== null) {
                    try {
                        this.logDrainSink.record({
                            id: row.id,
                            deploymentId,
                            serviceId: context.serviceId,
                            projectId: context.projectId,
                            serviceName: context.serviceName ?? row.service,
                            environment: context.environment,
                            level: row.level,
                            message: row.message,
                            phase: row.phase,
                            step: row.step,
                            stage: row.stage,
                            timestamp: row.timestamp,
                        })
                    } catch {
                        // Logging must never fail a deployment that otherwise succeeded.
                    }
                }
            }

            return toLogDto(row)
        })
    }

    /** Best-effort filter context for the drain pipeline; null means "unknown, let the drain decide". */
    private findLogDrainContext(deploymentId: string): Effect.Effect<{
        readonly serviceId: string
        readonly projectId: string | null
        readonly serviceName: string | null
        readonly environment: string
    } | null> {
        return Effect.gen({ self: this }, function* () {
            const [row] = yield* storage(this.databaseService, (db) =>
                db
                    .select({
                        serviceId: deployments.serviceId,
                        environment: deployments.environment,
                    })
                    .from(deployments)
                    .where(eq(deployments.id, deploymentId))
                    .limit(1)
            )
            if (row === undefined) return null
            const refs = yield* this.serviceRefsByIds([row.serviceId])
            const ref = refs.find((entry) => entry.id === row.serviceId)
            return {
                serviceId: row.serviceId,
                environment: row.environment,
                projectId: ref?.projectId ?? null,
                serviceName: ref?.name ?? null,
            }
        }).pipe(Effect.catch(() => Effect.succeed(null)))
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

    findRollbacks(id: string) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const rows = yield* db
                    .select()
                    .from(deploymentRollbacks)
                    .where(
                        or(
                            eq(deploymentRollbacks.fromDeploymentId, id),
                            eq(deploymentRollbacks.toDeploymentId, id)
                        )
                    )
                    .orderBy(desc(deploymentRollbacks.createdAt))
                return rows.map(toRollbackDto)
            })
        )
    }

    /** The ledger entry that created this rollback deployment, if it is one. */
    findRollbackByToDeploymentId(id: string) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .select()
                    .from(deploymentRollbacks)
                    .where(eq(deploymentRollbacks.toDeploymentId, id))
                    .limit(1)
                return row ? toRollbackDto(row) : null
            })
        )
    }

    createRollback(input: CreateRollbackInput) {
        return Effect.gen({ self: this }, function* () {
            const [row] = yield* storage(this.databaseService, (db) =>
                db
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
            )

            if (!row) {
                return yield* new RuntimeConflict({
                    reason: 'Failed to create deployment rollback',
                })
            }

            return toRollbackDto(row)
        })
    }

    /**
     * Create a rollback attempt in ONE transaction: the deployment row, its `deployment.created`
     * outbox entry, the `deployment_rollbacks` ledger row and the queue job that drives it. A
     * failure anywhere rolls the whole attempt back, so the caller never sees a row without its job.
     */
    createRollbackAttempt(input: CreateRollbackAttemptInput) {
        return Effect.gen({ self: this }, function* () {
            yield* this.assertDeploymentServiceExists(input.deployment.serviceId)
            return yield* databaseTransaction(this.databaseService, (tx) =>
                Effect.gen({ self: this }, function* () {
                    const created = yield* this.insertDeploymentRow(tx, input.deployment)
                    if (!created) {
                        return yield* new RuntimeConflict({
                            reason: 'Failed to create deployment',
                        })
                    }

                    const now = new Date()
                    const [rollback] = yield* tx
                        .insert(deploymentRollbacks)
                        .values({
                            id: input.rollback.id,
                            fromDeploymentId: input.rollback.fromDeploymentId,
                            toDeploymentId: input.rollback.toDeploymentId,
                            triggeredBy: input.rollback.triggeredBy,
                            status: 'pending',
                            reason: input.rollback.reason,
                            metadata: input.rollback.metadata,
                            createdAt: now,
                            updatedAt: now,
                        })
                        .returning()
                    if (!rollback) {
                        return yield* new RuntimeConflict({
                            reason: 'Failed to create deployment rollback',
                        })
                    }

                    const [job] = yield* tx
                        .insert(deploymentQueueJobs)
                        .values({
                            type: 'rollback',
                            idempotencyKey: input.job.idempotencyKey,
                            payload: input.job.payload,
                            deploymentId: created.id,
                            projectId: input.job.payload.projectId ?? null,
                            maxAttempts: input.job.maxAttempts,
                            metadata: input.job.metadata,
                            ...(input.job.availableAt === undefined
                                ? {}
                                : { availableAt: input.job.availableAt }),
                        })
                        .returning()
                    if (!job) {
                        return yield* new RuntimeConflict({
                            reason: 'Failed to create deployment queue job',
                        })
                    }

                    return {
                        deployment: toDto(created),
                        rollback: toRollbackDto(rollback),
                        job: toQueueJob(job),
                    }
                })
            )
        })
    }

    updateRollbackStatus(
        rollbackId: string,
        status: DeploymentRollbackRow['status'],
        input?: UpdateRollbackStatusInput
    ) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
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

                const [row] = yield* db
                    .update(deploymentRollbacks)
                    .set(updates)
                    .where(eq(deploymentRollbacks.id, rollbackId))
                    .returning()

                return row ? toRollbackDto(row) : null
            })
        )
    }

    findServiceIdsByProject(projectId: string) {
        return Effect.gen({ self: this }, function* () {
            return yield* this.projectServiceIds(projectId)
        })
    }

    findRecentDeployments(filters: StreamFilters, limit: number) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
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
                    const serviceIds = yield* this.projectServiceIds(
                        filters.projectId
                    )
                    if (serviceIds.length === 0) return []
                    conditions.push(
                        inArray(deployments.serviceId, serviceIds)
                    )
                }

                const baseQuery = db
                    .select({ deployment: deployments })
                    .from(deployments)

                const whereClause =
                    conditions.length === 0
                        ? undefined
                        : conditions.length === 1
                          ? conditions[0]
                          : and(...conditions)

                const rows = yield* (
                    whereClause ? baseQuery.where(whereClause) : baseQuery
                )
                    .orderBy(desc(deployments.createdAt))
                    .limit(limit)

                if (rows.length === 0) return []
                const refs = yield* this.serviceRefsByIds(
                    rows.map((row) => row.deployment.serviceId)
                )
                const projectByService = new Map(
                    refs.map((ref) => [ref.id, ref.projectId] as const)
                )
                return rows.map((row) => ({
                    deployment: toDto(row.deployment),
                    projectId:
                        projectByService.get(row.deployment.serviceId) ?? null,
                }))
            })
        )
    }

    /**
     * The latest successful row for a service: the deployment that owns the live
     * workload. Used by scaling, which addresses the swarm service, not a run.
     *
     * `environment` scopes it to the run in force for ONE environment (PROJ-030):
     * a service's latest success may be a preview run, which says nothing about
     * production. Rows created before `environment_id` existed match by the
     * legacy name instead of disappearing from the comparison.
     */
    findLatestSuccessfulDeployment(
        serviceId: string,
        environment?: { id: string; name: string }
    ) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .select()
                    .from(deployments)
                    .where(
                        and(
                            eq(deployments.serviceId, serviceId),
                            eq(deployments.status, 'success'),
                            ...(environment
                                ? [
                                      or(
                                          eq(deployments.environmentId, environment.id),
                                          and(
                                              isNull(deployments.environmentId),
                                              eq(
                                                  deployments.environment,
                                                  environment.name
                                              )
                                          )
                                      ),
                                  ]
                                : [])
                        )
                    )
                    .orderBy(desc(deployments.createdAt))
                    .limit(1)
                return row ? toDto(row) : null
            })
        )
    }

    /** Services carrying a retention policy, for the retention sweep (FEAT-050). */
    findRetentionTargets(): Effect.Effect<
        {
            id: string
            deploymentRetention: PeerServiceRef['deploymentRetention']
            /** The project's settings: `autoCleanupDays` also bounds log history (DEPLOY-055). */
            projectSettings: RetentionProjectSettings | null
        }[], StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            const peer = yield* requirePeerReads(this.peer)
            const { services: refs } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceRefs({ limit: 500 })
            )
            if (refs.length === 0) return []
            const projectIds = [...new Set(refs.map((ref) => ref.projectId))]
            const projectsById = new Map<
                string,
                {
                    readonly settings: Record<string, unknown> | null
                }
            >()
            for (let offset = 0; offset < projectIds.length; offset += 500) {
                const chunk = projectIds.slice(offset, offset + 500)
                const { projects: projectRows } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.projectRefs({ ids: chunk, limit: 500 })
                )
                for (const project of projectRows) {
                    projectsById.set(project.id, project)
                }
            }
            return refs.flatMap((ref) => {
                const project = projectsById.get(ref.projectId)
                if (project === undefined) return []
                return [
                    {
                        id: ref.id,
                        deploymentRetention: ref.deploymentRetention,
                        projectSettings:
                            project.settings === null
                                ? null
                                : (project.settings as unknown as RetentionProjectSettings),
                    },
                ]
            })
        })
    }

    /**
     * DEPLOY-055: deletes one service's log rows older than `cutoff`. Scoped per service (not
     * globally) because the cutoff comes from that service's project; the count is what the sweep
     * reports. A deployment row kept for rollback keeps its row, never its old lines.
     */
    pruneLogsOlderThan(serviceId: string, cutoff: Date): Effect.Effect<number, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const serviceDeployments = db
                    .select({ id: deployments.id })
                    .from(deployments)
                    .where(eq(deployments.serviceId, serviceId))

                const deleted = yield* db
                    .delete(deploymentLogs)
                    .where(
                        and(
                            inArray(deploymentLogs.deploymentId, serviceDeployments),
                            lt(deploymentLogs.timestamp, cutoff)
                        )
                    )
                    .returning({ id: deploymentLogs.id })
                return deleted.length
            })
        )
    }

    /** One service's retention policy, read when a DELETE must decide whether its image is disposable (DEPLOY-077). */
    findServiceRetention(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const refs = yield* this.serviceRefsByIds([serviceId])
            return (
                refs.find((ref) => ref.id === serviceId)
                    ?.deploymentRetention ?? null
            )
        })
    }

    /** Every deployment of a service, newest first: what the retention policy chooses between. */
    findRetentionCandidates(serviceId: string) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const rows = yield* db
                    .select({
                        id: deployments.id,
                        status: deployments.status,
                        createdAt: deployments.createdAt,
                        containerImage: deployments.containerImage,
                        // DEPLOY-052: image GC prunes the digest-pinned artifact, not only the tag.
                        releaseManifest: deployments.releaseManifest,
                    })
                    .from(deployments)
                    .where(eq(deployments.serviceId, serviceId))
                    .orderBy(desc(deployments.createdAt))
                return rows
            })
        )
    }

    /**
     * Which deployments of a service an operator has rolled back TO (DEPLOY-052).
     *
     * A rollback row stores the new attempt as `toDeploymentId` and the deployment it
     * restores in `metadata.targetDeploymentId`; the target's image is the one the
     * image GC must not remove, however old the row is.
     */
    findRollbackTargetDeploymentIds(
        serviceId: string
    ): Effect.Effect<string[], StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const rows = yield* db
                    .select({ metadata: deploymentRollbacks.metadata })
                    .from(deploymentRollbacks)
                    .innerJoin(
                        deployments,
                        eq(deployments.id, deploymentRollbacks.fromDeploymentId)
                    )
                    .where(eq(deployments.serviceId, serviceId))
                return rows.flatMap((row) => {
                    const targetId = row.metadata?.targetDeploymentId
                    return typeof targetId === 'string' && targetId.length > 0
                        ? [targetId]
                        : []
                })
            })
        )
    }

    /**
     * Record on each manifest that its image was garbage-collected (DEPLOY-052), so a
     * later rollback or replay refuses with a reason instead of starting a container
     * from an image the node no longer has.
     */
    markImagePruned(
        ids: readonly string[],
        prunedAt: Date
    ): Effect.Effect<void, StorageFailure> {
        return Effect.gen({ self: this }, function* () {
            if (ids.length === 0) return
            for (const id of ids) {
                yield* this.mergeReleaseManifest(id, (manifest) => ({
                    manifest: {
                        ...manifest,
                        imagePrunedAt: prunedAt.toISOString(),
                    },
                }))
            }
        })
    }

    /** Which of `ids` still have a deployment row (orphan reconciliation, FEAT-052). */
    findExistingDeploymentIds(ids: readonly string[]): Effect.Effect<string[], StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                if (ids.length === 0) return []
                const rows = yield* db
                    .select({ id: deployments.id })
                    .from(deployments)
                    .where(inArray(deployments.id, [...ids]))
                return rows.map((row) => row.id)
            })
        )
    }

    findRecentLogs(filters: StreamFilters, limit: number) {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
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
                    const serviceIds = yield* this.projectServiceIds(
                        filters.projectId
                    )
                    if (serviceIds.length === 0) return []
                    conditions.push(
                        inArray(deployments.serviceId, serviceIds)
                    )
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
                    })
                    .from(deploymentLogs)
                    .innerJoin(
                        deployments,
                        eq(deployments.id, deploymentLogs.deploymentId)
                    )

                const whereClause =
                    conditions.length === 0
                        ? undefined
                        : conditions.length === 1
                          ? conditions[0]
                          : and(...conditions)

                const rows = yield* (
                    whereClause ? baseQuery.where(whereClause) : baseQuery
                )
                    .orderBy(desc(deploymentLogs.timestamp))
                    .limit(limit)

                if (rows.length === 0) return []
                const refs = yield* this.serviceRefsByIds(
                    rows.map((row) => row.serviceId)
                )
                const projectByService = new Map(
                    refs.map((ref) => [ref.id, ref.projectId] as const)
                )
                return rows.map((row) => ({
                    log: toLogDto(row.log),
                    deploymentId: row.deploymentId,
                    serviceId: row.serviceId,
                    projectId: projectByService.get(row.serviceId) ?? null,
                }))
            })
        )
    }

    findStreamMany(
        input: DeploymentStreamListInput | undefined
    ): Effect.Effect<{
        data: DeploymentStream[]
        meta: {
            total: number
            limit: number
            offset: number
            hasMore: boolean
        }
    }, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const sort = input?.sortBy ?? 'createdAt'
                const direction = input?.sortDirection ?? 'desc'

                const result = yield* listBuilder(input?.filter)
                    .filter({
                        name: deploymentStreams.name,
                        isActive: deploymentStreams.isActive,
                        deploymentId: deploymentStreams.deploymentId,
                        serviceId: deploymentStreams.serviceId,
                        projectId: deploymentStreams.projectId,
                        statusFilter: deploymentStreams.statusFilter,
                        environmentFilter: deploymentStreams.environmentFilter,
                        createdBy: deploymentStreams.createdBy,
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
            })
        )
    }

    findStreamById(id: string): Effect.Effect<DeploymentStream | null, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const [row] = yield* db
                    .select()
                    .from(deploymentStreams)
                    .where(eq(deploymentStreams.id, id))
                    .limit(1)

                return row ? toStreamDto(row) : null
            })
        )
    }

    /**
     * The project's measured storage: the latest rollup bucket per
     * service/environment, summed. `null` when no bucket measured a storage
     * value — a missing source must not be read as zero by a quota.
     */
    getProjectStorageBytes(projectId: string): Effect.Effect<number | null, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                // The LATEST measured value per service/environment, not a lifetime
                // maximum: storage shrinks when volumes are removed. Rows are ordered
                // newest first, so the first row for a key wins.
                const rows = yield* db
                    .select({
                        serviceId: meteringRollups.serviceId,
                        environment: meteringRollups.environment,
                        bytes: meteringRollups.storageBytesMax,
                    })
                    .from(meteringRollups)
                    .where(
                        and(
                            eq(meteringRollups.projectId, projectId),
                            isNotNull(meteringRollups.storageBytesMax)
                        )
                    )
                    .orderBy(
                        asc(meteringRollups.serviceId),
                        asc(meteringRollups.environment),
                        desc(meteringRollups.bucketStart)
                    )
                const latest = new Map<string, number>()
                for (const row of rows) {
                    if (typeof row.bytes !== 'number') continue
                    const key = `${row.serviceId}|${row.environment}`
                    if (!latest.has(key)) latest.set(key, row.bytes)
                }
                if (latest.size === 0) return null
                return [...latest.values()].reduce((sum, value) => sum + value, 0)
            })
        )
    }

    /**
     * Deployment attempts a project created since `since`, for the plan's
     * deploys-per-month entitlement. Every attempt counts — a failed build is
     * still work the platform performed.
     */
    countProjectDeploymentsSince(
        projectId: string,
        since: Date
    ): Effect.Effect<number, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const serviceIds = yield* this.projectServiceIds(projectId)
                if (serviceIds.length === 0) return 0
                const [row] = yield* db
                    .select({ value: count() })
                    .from(deployments)
                    .where(
                        and(
                            inArray(deployments.serviceId, serviceIds),
                            gte(deployments.createdAt, since)
                        )
                    )
                return row?.value ?? 0
            })
        )
    }

    /**
     * The service's latest measured storage, summed over environments. Null when
     * no rollup measured it; the caller must not read null as zero.
     */
    getServiceStorageBytes(serviceId: string): Effect.Effect<number | null, StorageFailure> {
        return storage(this.databaseService, (db) =>
            Effect.gen({ self: this }, function* () {
                const rows = yield* db
                    .select({
                        environment: meteringRollups.environment,
                        bytes: meteringRollups.storageBytesMax,
                    })
                    .from(meteringRollups)
                    .where(
                        and(
                            eq(meteringRollups.serviceId, serviceId),
                            isNotNull(meteringRollups.storageBytesMax)
                        )
                    )
                    .orderBy(
                        asc(meteringRollups.environment),
                        desc(meteringRollups.bucketStart)
                    )
                const latest = new Map<string, number>()
                for (const row of rows) {
                    if (typeof row.bytes !== 'number') continue
                    if (!latest.has(row.environment)) {
                        latest.set(row.environment, row.bytes)
                    }
                }
                if (latest.size === 0) return null
                return [...latest.values()].reduce((sum, value) => sum + value, 0)
            })
        )
    }
}
