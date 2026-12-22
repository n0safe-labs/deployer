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
import { Cause, Effect, Exit } from 'effect'

import { Logger } from '@nestjs/common'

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
import { DbError, type DbShape } from '@deployer/effect-infra'
import { resolveNodeId } from '@deployer/env'
import { resourceOwnershipIndex } from '@deployer/schema/global/fleet/cluster'
import { previewEnvironments } from '@deployer/schema/global/fleet/deployment'
import { platformPlans } from '@deployer/schema/global/platform/app-config'
import {
    previewDependencyBindings,
    previewSecretBindings,
} from '@deployer/schema/global/platform/preview-environment'
import {
    projects,
    projectCollaborators,
    serviceDependencies,
    servicePatches,
    services,
} from '@deployer/schema/global/project/deployment'
import {
    environmentVariables,
    environments,
    serviceEnvironments,
} from '@deployer/schema/global/project/environment'
import {
    groupEnvironments,
    groupServiceEnvironments,
    groupSettingAllows,
    groupSettings,
    groups,
} from '@deployer/schema/global/project/group'
import { serviceSettings } from '@deployer/schema/global/project/service-settings'
import {
    deployments,
    deploymentApprovals,
    deploymentApprovalVotes,
    deploymentLogs,
    deploymentRollbacks,
    deploymentStreams,
    environmentPromotions,
} from '@deployer/schema/global/runtime/deployment'
import { buildAttempts } from '@deployer/schema/global/runtime/build-attempt'
import { deploymentJobs } from '@deployer/schema/global/runtime/deployment-job'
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
import {
    type GlobalDatabaseServiceShape,
    type GlobalDatabase,
} from '@deployer/shared/core/modules/database/services/global-database.service'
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

import { runtimeDbOver } from '../../../core/database/runtime-db'
import { RuntimeConflict, RuntimeInvalid } from '../../../core/runtime.errors'
import { truncateLogMessage } from '../log-limits'
import { toQueueJob } from '../queue/repositories/deployment-queue.repository'
import {
    environmentPlacementAllows,
    placementNamesOf,
} from '../services/environment-placement/environment-placement'

import { sealDeploymentManifest } from './deployment-manifest.repository'
import { resolveGroupSettingSeed } from './group-setting-seed'
import { assertServiceDeployable } from './service-draft-gate'

import type { ProjectActivityClientShape } from '../activity/project-activity.client'

import type { DeploymentLogSink } from '../log-drains/log-drain/log-drain.sink'
import type { DynamicEnvironmentRow } from '../services/dynamic-environment/dynamic-environment'

// ─── Local types ─────────────────────────────────────────────────────────────

export type DeploymentRow = typeof deployments.$inferSelect
type EnvironmentRow = typeof environments.$inferSelect
type DeploymentLogRow = typeof deploymentLogs.$inferSelect
type DeploymentRollbackRow = typeof deploymentRollbacks.$inferSelect
type DeploymentStreamRow = typeof deploymentStreams.$inferSelect

/** E04: one queue-claim attempt of a deployment, as the depth timeline reads it. */
export type DeploymentQueueAttemptRow = {
    createdAt: Date
    startedAt: Date | null
    completedAt: Date | null
    status: string
    leaseOwner: string | null
}

/** E04: one builder run of a deployment, as the depth timeline reads it. */
export type DeploymentBuildAttemptRow = {
    startedAt: Date | null
    completedAt: Date | null
    durationMs: number | null
    state: string
    sourceRef: string | null
    builder: string
}

/** E04: the promotion ledger row that produced a deployment, when one exists. */
export type DeploymentPromotionRow = {
    startedAt: Date
    completedAt: Date | null
    status: string
    sourceDeploymentId: string | null
}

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

/**
 * D05 §g: the statuses in which a deployment has NOT started executing yet
 * (the release-set vocabulary: an approval-parked member has not started
 * either). `deployment_started` fires on the transition OUT of this set
 * INTO a started one — never on a move inside it.
 */
export const DEPLOYMENT_NOT_STARTED_STATUSES = [
    'pending',
    'awaiting_approval',
    'queued',
] as const

/** D05 §g: the statuses in which a deployment is executing. */
export const DEPLOYMENT_STARTED_STATUSES = ['building', 'deploying'] as const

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

// ─── Repository ───────────────────────────────────────────────────────────────

type DeploymentFilter = NonNullable<DeploymentListInput['filter']>

/**
 * Exhaustive over the deployment contract's filters. Relation-backed fields use
 * a predicate against the joined table; the rest are plain columns, so the
 * contract's operator is applied by the shared resolver.
 */
const DEPLOYMENT_FILTERS: FilterResolvers<DeploymentFilter> = {
    serviceId: deployments.serviceId,
    status: deployments.status,
    environment: deployments.environment,
    sourceType: deployments.sourceType,
    projectId: ({ value }) => eq(services.projectId, value),
    nodeId: ({ value }) =>
        and(
            eq(resourceOwnershipIndex.ownerNodeId, value),
            eq(resourceOwnershipIndex.resourceKind, 'deployment')
        ),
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
        private readonly databaseService: GlobalDatabaseServiceShape,
        /** Optional by design: the repository works without a drain pipeline, and the module binds one. */
        private readonly logDrainSink?: DeploymentLogSink,
        /**
         * Optional by design, for the same reason: the repository stamps the
         * D05 feed facts (`deployment_started`/`deployment_finished`) for
         * the transitions it writes when the deployment module binds the
         * project-tier activity client, and silently records nothing when
         * it does not. Recording never fails a status write (see
         * `recordDeploymentLifecycleActivity`).
         */
        private readonly activityClient?: ProjectActivityClientShape
    ) {}

    private readonly logger = new Logger('DeploymentRepository')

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
     * The status a row held BEFORE this transaction's write, read under a
     * row lock (`SELECT … FOR UPDATE`).
     *
     * ── WHY THE LOCK IS THE EXACTLY-ONCE GUARD ─────────────────────────────
     * The project activity door is insert-only, so a duplicate
     * `deployment_started` can only be prevented here, at the transition:
     * two writers racing `queued → building` both want to be the one that
     * started the deployment. Locking the row before reading serializes
     * them — the loser blocks, then reads `building` and knows the start
     * already happened (and its own guarded UPDATE, or its recording
     * decision, follows from that committed fact). A plain read would let
     * both racers observe `queued` and both record.
     */
    private async deploymentStatusBeforeUpdate(
        tx: GlobalDatabase,
        id: string
    ): Promise<DeploymentStatus | null> {
        const [row] = await tx
            .select({ status: deployments.status })
            .from(deployments)
            .where(eq(deployments.id, id))
            .for('update')
        return row?.status ?? null
    }

    /**
     * D05 §g: stamp `deployment_started` / `deployment_finished` on the
     * project activity feed for ONE committed status transition.
     *
     * Exactly-once reasoning (the door is insert-only, so the guard lives
     * here):
     * - `deployment_started` fires only when `previousStatus` is in
     *   `DEPLOYMENT_NOT_STARTED_STATUSES` and the new status is in
     *   `DEPLOYMENT_STARTED_STATUSES`. A repeated write with the same
     *   started status reads `building` as its previous status and records
     *   nothing; a move inside the not-started set (`pending → queued`,
     *   approval parking) records nothing either.
     * - `deployment_finished` fires only on a transition INTO a terminal
     *   status (`TERMINAL_DEPLOYMENT_STATUSES`). The writes below carry
     *   `deploymentNotTerminal()`, so a row already terminal matches 0
     *   rows and this helper is never called for it — a second terminal
     *   write cannot re-fire.
     * - Both fire AFTER the status transaction commits (callers invoke
     *   this only with the committed row), so a refused or rolled-back
     *   transition records nothing.
     *
     * The deployments row carries no `projectId` column, so the project is
     * resolved from the service row (the same read the release-set service
     * makes); no project, no record — a feed entry without a real project
     * would be a fabrication. Recording failure is warned and swallowed:
     * the status write already committed and must not be failed by the
     * feed.
     */
    private async recordDeploymentLifecycleActivity(
        previousStatus: DeploymentStatus | null,
        row: DeploymentRow
    ): Promise<void> {
        const client = this.activityClient
        if (client === undefined || previousStatus === null) return

        const newStatus = row.status
        const finished = (
            TERMINAL_DEPLOYMENT_STATUSES as readonly DeploymentStatus[]
        ).includes(newStatus)
        const started =
            (
                DEPLOYMENT_NOT_STARTED_STATUSES as readonly DeploymentStatus[]
            ).includes(previousStatus) &&
            (
                DEPLOYMENT_STARTED_STATUSES as readonly DeploymentStatus[]
            ).includes(newStatus)
        if (!finished && !started) return

        const kind = finished ? 'deployment_finished' : 'deployment_started'
        try {
            const projectId = await this.getServiceProjectId(row.serviceId)
            if (projectId === null) {
                this.logger.warn(
                    `project activity "${kind}" for deployment ${row.id} was not recorded: service ${row.serviceId} has no project`
                )
                return
            }
            const serviceName = await this.findServiceName(row.serviceId)
            await Effect.runPromise(
                client.record({
                    projectId,
                    actorKind: 'system',
                    kind,
                    resourceKind: 'deployment',
                    resourceId: row.id,
                    ...(serviceName === null
                        ? {}
                        : { resourceLabel: serviceName }),
                    href: `/releases/${row.id}`,
                    detail: finished
                        ? `Deployment finished: ${newStatus}`
                        : `Deployment started: ${newStatus}`,
                    metadata: {
                        deploymentId: row.id,
                        status: newStatus,
                        previousStatus,
                        serviceId: row.serviceId,
                    },
                })
            )
        } catch (cause) {
            this.logger.warn(
                `project activity "${kind}" for deployment ${row.id} was not recorded: ${
                    cause instanceof Error ? cause.message : String(cause)
                }`
            )
        }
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
        const sort = input.sortBy ?? 'createdAt'
        const direction = input.sortDirection ?? 'desc'

        // The contract's filter language, resolved with the same targets the
        // repository map declares. Relation-backed fields stay correlated.
        const filterClause = buildFilterCondition(
            input.filter,
            DEPLOYMENT_FILTERS
        )
        const hasNodeFilter = input.filter?.nodeId !== undefined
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

        const dataQuery = hasNodeFilter
            ? db
                  .select({ deployment: deployments })
                  .from(deployments)
                  .innerJoin(
                      resourceOwnershipIndex,
                      sql`${resourceOwnershipIndex.resourceKey} = ${deployments.id}::text`
                  )
                  .leftJoin(services, eq(services.id, deployments.serviceId))
            : db
                  .select({ deployment: deployments })
                  .from(deployments)
                  .leftJoin(services, eq(services.id, deployments.serviceId))

        const countQuery = hasNodeFilter
            ? db
                  .select({ count: count() })
                  .from(deployments)
                  .innerJoin(
                      resourceOwnershipIndex,
                      sql`${resourceOwnershipIndex.resourceKey} = ${deployments.id}::text`
                  )
                  .leftJoin(services, eq(services.id, deployments.serviceId))
            : db
                  .select({ count: count() })
                  .from(deployments)
                  .leftJoin(services, eq(services.id, deployments.serviceId))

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
    }

    /**
     * The deployment behind a preview host. `fullDomain` is the host the lane
     * publishes; the newest active row wins if history left more than one.
     */
    async findPreviewDeploymentByHost(host: string) {
        const db = this.databaseService.db
        const [row] = await db
            .select({ deployment: deployments })
            .from(previewEnvironments)
            .innerJoin(
                deployments,
                eq(previewEnvironments.deploymentId, deployments.id)
            )
            .where(
                and(
                    eq(previewEnvironments.isActive, true),
                    eq(previewEnvironments.fullDomain, host)
                )
            )
            .orderBy(desc(previewEnvironments.createdAt))
            .limit(1)
        return row ? toDto(row.deployment) : null
    }

    /** The newest deployment for a service/environment, whatever its status. */
    async findLatestDeploymentForServiceEnvironment(
        serviceId: string,
        environment: string
    ) {
        const db = this.databaseService.db
        const [row] = await db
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
    }

    /**
     * The newest SUCCESSFUL deployment for a service/environment.
     *
     * The public service lane (`<serviceId>-<environment>`) resolves through
     * this: a newer failed attempt must not hide the release that is actually
     * serving. The environment label is lowercased by `dnsLabel`, so the lookup
     * is case-insensitive.
     */
    async findLatestSuccessfulDeploymentForServiceEnvironment(
        serviceId: string,
        environment: string
    ) {
        const db = this.databaseService.db
        const [row] = await db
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
    async touchAutoSleepAccess(deploymentId: string): Promise<void> {
        const db = this.databaseService.db
        await db
            .update(deployments)
            .set({
                metadata: sql`coalesce(${deployments.metadata}, '{}'::jsonb) || jsonb_build_object('autoSleepAccess', jsonb_build_object('at', ${new Date().toISOString()}))`,
                updatedAt: new Date(),
            })
            .where(eq(deployments.id, deploymentId))
    }

    /**
     * The newest successful deployment of every NON-preview service/environment.
     *
     * `DISTINCT ON` keeps this one query for the whole sweep: an N+1 per service
     * would read the deployments table once per candidate. The sealed policy is
     * filtered by the caller, because it lives in the release manifest.
     */
    async listLatestSuccessfulNonPreviewDeployments() {
        const db = this.databaseService.db
        const rows = await db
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
    }

    /**
     * Point every preview that referenced a slept deployment at the replay
     * that replaced it. The preview row is the lane's source of truth, so this
     * is what makes the preview hostname follow a wake.
     */
    async reattachPreviewDeployments(
        fromDeploymentId: string,
        toDeploymentId: string
    ): Promise<void> {
        const db = this.databaseService.db
        await db
            .update(previewEnvironments)
            .set({ deploymentId: toDeploymentId, updatedAt: new Date() })
            .where(eq(previewEnvironments.deploymentId, fromDeploymentId))
    }

    /** The deployment behind a preview id (the local-lane label). */
    async findPreviewDeploymentById(previewId: string) {
        const db = this.databaseService.db
        const [row] = await db
            .select({ deployment: deployments })
            .from(previewEnvironments)
            .innerJoin(
                deployments,
                eq(previewEnvironments.deploymentId, deployments.id)
            )
            .where(
                and(
                    eq(previewEnvironments.isActive, true),
                    eq(previewEnvironments.id, previewId)
                )
            )
            .orderBy(desc(previewEnvironments.createdAt))
            .limit(1)
        return row ? toDto(row.deployment) : null
    }

    /** Record a visit addressed by preview id (the local lane). */
    async touchPreviewAccessById(previewId: string): Promise<void> {
        const db = this.databaseService.db
        const [row] = await db
            .select({
                id: previewEnvironments.id,
                metadata: previewEnvironments.metadata,
            })
            .from(previewEnvironments)
            .where(eq(previewEnvironments.id, previewId))
            .limit(1)
        if (row === undefined) return
        await this.touchPreviewAccessRow(row)
    }

    /** Record a visit so the idle sweeper knows this preview is still wanted. */
    async touchPreviewAccess(host: string): Promise<void> {
        const [row] = await this.databaseService.db
            .select({
                id: previewEnvironments.id,
                metadata: previewEnvironments.metadata,
            })
            .from(previewEnvironments)
            .where(
                and(
                    eq(previewEnvironments.isActive, true),
                    eq(previewEnvironments.fullDomain, host)
                )
            )
            .limit(1)
        if (row === undefined) return
        await this.touchPreviewAccessRow(row)
    }

    private async touchPreviewAccessRow(row: {
        id: string
        metadata: {
            lastAccessedAt?: string
            accessCount?: number
            [key: string]: unknown
        } | null
    }): Promise<void> {
        const db = this.databaseService.db
        const current = row.metadata ?? {}
        const accessCount =
            typeof current.accessCount === 'number' ? current.accessCount : 0
        await db
            .update(previewEnvironments)
            .set({
                metadata: {
                    ...current,
                    lastAccessedAt: new Date().toISOString(),
                    accessCount: accessCount + 1,
                },
                updatedAt: new Date(),
            })
            .where(eq(previewEnvironments.id, row.id))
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
    async listAutoscalingCandidates() {
        const db = this.databaseService.db
        const rows = await db
            .selectDistinctOn(
                [deployments.serviceId, deployments.environment],
                {
                    deployment: deployments,
                    builderConfig: services.builderConfig,
                }
            )
            .from(deployments)
            .innerJoin(services, eq(deployments.serviceId, services.id))
            .where(
                and(
                    eq(deployments.status, 'success'),
                    sql`${services.builderConfig} -> 'autoscaling' ->> 'enabled' = 'true'`
                )
            )
            .orderBy(
                deployments.serviceId,
                deployments.environment,
                desc(deployments.createdAt)
            )
        return rows.map((row) => ({
            deployment: toDto(row.deployment),
            builderConfig: isRecord(row.builderConfig)
                ? row.builderConfig
                : null,
        }))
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
    async listImageAutoUpdateCandidates(): Promise<ImageAutoUpdateCandidate[]> {
        const db = this.databaseService.db
        const rows = await db
            .selectDistinctOn([services.id], {
                serviceId: services.id,
                providerId: services.providerId,
                providerConfig: services.providerConfig,
                builderConfig: services.builderConfig,
                metadata: services.metadata,
                deployment: deployments,
            })
            .from(services)
            .leftJoin(
                deployments,
                and(
                    eq(deployments.serviceId, services.id),
                    eq(deployments.status, 'success'),
                    ne(deployments.environment, 'preview')
                )
            )
            .where(
                sql`${services.builderConfig} -> 'autoUpdate' ->> 'enabled' = 'true'`
            )
            .orderBy(services.id, desc(deployments.createdAt))
        return rows.map((row) => ({
            serviceId: row.serviceId,
            providerId: row.providerId,
            providerConfig: isRecord(row.providerConfig)
                ? row.providerConfig
                : null,
            builderConfig: isRecord(row.builderConfig)
                ? row.builderConfig
                : null,
            metadata: isRecord(row.metadata) ? row.metadata : null,
            deployment: row.deployment === null ? null : toDto(row.deployment),
        }))
    }

    /** One service, shaped exactly like a sweep candidate (manual "Check now"). */
    async findImageAutoUpdateCandidate(
        serviceId: string
    ): Promise<ImageAutoUpdateCandidate | null> {
        const db = this.databaseService.db
        const rows = await db
            .selectDistinctOn([services.id], {
                serviceId: services.id,
                providerId: services.providerId,
                providerConfig: services.providerConfig,
                builderConfig: services.builderConfig,
                metadata: services.metadata,
                deployment: deployments,
            })
            .from(services)
            .leftJoin(
                deployments,
                and(
                    eq(deployments.serviceId, services.id),
                    eq(deployments.status, 'success'),
                    ne(deployments.environment, 'preview')
                )
            )
            .where(eq(services.id, serviceId))
            .orderBy(services.id, desc(deployments.createdAt))
            .limit(1)
        const row = rows[0]
        if (row === undefined) return null
        return {
            serviceId: row.serviceId,
            providerId: row.providerId,
            providerConfig: isRecord(row.providerConfig)
                ? row.providerConfig
                : null,
            builderConfig: isRecord(row.builderConfig)
                ? row.builderConfig
                : null,
            metadata: isRecord(row.metadata) ? row.metadata : null,
            deployment: row.deployment === null ? null : toDto(row.deployment),
        }
    }

    /**
     * Merge one patch into a service's metadata atomically.
     *
     * The image auto-updater records its last check here, so an unrelated
     * service edit cannot drop the status and a status write cannot drop the
     * service's own metadata keys.
     */
    async mergeServiceMetadata(
        serviceId: string,
        patch: Record<string, unknown>
    ): Promise<boolean> {
        const db = this.databaseService.db
        const rows = await db
            .update(services)
            .set({
                metadata: sql`coalesce(${services.metadata}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
                updatedAt: new Date(),
            })
            .where(eq(services.id, serviceId))
            .returning({ id: services.id })
        return rows.length > 0
    }

    /** Active previews with their deployment, for the idle sweeper and the gateway. */
    async listActivePreviewsWithDeployments() {
        const db = this.databaseService.db
        const rows = await db
            .select({
                preview: previewEnvironments,
                deployment: deployments,
            })
            .from(previewEnvironments)
            .innerJoin(
                deployments,
                eq(previewEnvironments.deploymentId, deployments.id)
            )
            .where(
                and(
                    eq(previewEnvironments.isActive, true),
                    eq(deployments.status, 'success')
                )
            )
        return rows.map((row) => ({
            preview: row.preview,
            deployment: toDto(row.deployment),
        }))
    }

    /**
     * The service's lifecycle state (`active` | `draft`), read fresh so the queue,
     * schedule and scale gates can re-check deployability without loading the full
     * runtime configuration seed. Null when the service does not exist.
     */
    async getServiceDeployState(serviceId: string): Promise<string | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select({ state: services.state })
            .from(services)
            .where(eq(services.id, serviceId))
            .limit(1)
        return row?.state ?? null
    }

    async findServiceName(serviceId: string): Promise<string | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select({ name: services.name })
            .from(services)
            .where(
                and(
                    eq(services.id, serviceId),
                    eq(services.organizationId, currentOrganizationId())
                )
            )
            .limit(1)
        return row?.name ?? null
    }

    async findById(id: string) {
        const db = this.databaseService.db
        const [row] = await db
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
    async mergeMetadata(id: string, patch: Record<string, unknown>) {
        const db = this.databaseService.db
        const [row] = await db
            .update(deployments)
            .set({
                metadata: sql`coalesce(${deployments.metadata}, '{}'::jsonb) || ${JSON.stringify(patch)}::jsonb`,
                updatedAt: new Date(),
            })
            .where(eq(deployments.id, id))
            .returning()
        return row ? toDto(row) : null
    }

    /** Remove one metadata key, e.g. a canary window that has closed. */
    async removeMetadataKey(id: string, key: string) {
        const db = this.databaseService.db
        const [row] = await db
            .update(deployments)
            .set({
                metadata: sql`coalesce(${deployments.metadata}, '{}'::jsonb) - ${key}`,
                updatedAt: new Date(),
            })
            .where(eq(deployments.id, id))
            .returning()
        return row ? toDto(row) : null
    }

    async setPreviewSleep(
        id: string,
        state: DeploymentPreviewSleepState | null
    ) {
        const db = this.databaseService.db
        const [row] = await db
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
    }

    async recordHealthProbe(id: string, probe: DeploymentHealthProbe) {
        const db = this.databaseService.db
        const [row] = await db
            .update(deployments)
            .set({
                metadata: sql`coalesce(${deployments.metadata}, '{}'::jsonb) || jsonb_build_object('healthProbe', ${JSON.stringify(probe)}::jsonb)`,
                updatedAt: new Date(),
            })
            .where(eq(deployments.id, id))
            .returning()
        return row ? toDto(row) : null
    }

    async getServiceProjectId(serviceId: string): Promise<string | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select({ projectId: services.projectId })
            .from(services)
            .where(
                and(
                    eq(services.id, serviceId),
                    eq(services.organizationId, currentOrganizationId())
                )
            )
            .limit(1)
        return row?.projectId ?? null
    }

    /**
     * The services whose configured `providerConfig.sourceUrl` is this repository URL.
     *
     * Compared normalised (trimmed, lowercased, no trailing slash) because the URL a webhook
     * reports and the one an operator typed rarely agree on case or a trailing `/`. A repository
     * may be linked to several services (a monorepo), so every match is returned. Selects only
     * what the trigger path needs rather than the whole service row.
     */
    async findServicesBySourceUrl(
        sourceUrl: string
    ): Promise<{ id: string; providerConfig: unknown }[]> {
        const normalize = (value: string) =>
            value.trim().toLowerCase().replace(/\/+$/, '')
        const target = normalize(sourceUrl)
        const rows = await this.databaseService.db
            .select({
                id: services.id,
                providerConfig: services.providerConfig,
            })
            .from(services)
        return rows.filter((row) => {
            const source = isRecord(row.providerConfig)
                ? row.providerConfig.sourceUrl
                : undefined
            return typeof source === 'string' && normalize(source) === target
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
    async findEnvironmentTriggers(serviceId: string): Promise<
        {
            id: string
            name: string
            kind: EnvironmentRow['kind']
            trigger: EnvironmentTrigger
        }[]
    > {
        const rows = await this.databaseService.db
            .select({
                id: environments.id,
                name: environments.name,
                kind: environments.kind,
                trigger: environments.trigger,
            })
            .from(services)
            .innerJoin(
                environments,
                eq(environments.projectId, services.projectId)
            )
            .where(eq(services.id, serviceId))

        return rows.filter(
            (
                row
            ): row is (typeof rows)[number] & {
                trigger: EnvironmentTrigger
            } =>
                row.trigger !== null &&
                typeof row.trigger === 'object' &&
                typeof row.trigger.source === 'string'
        )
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
    async getDeploymentEnforcementSeed(
        serviceId: string,
        reference: string
    ): Promise<{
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
    }> {
        const isId =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                reference
            )
        const [row] = await this.databaseService.db
            .select({
                environmentId: environments.id,
                environmentName: environments.name,
                environmentActive: environments.isActive,
                environmentKind: environments.kind,
                environmentRules: environments.rules,
                environmentDeploymentConfig: environments.deploymentConfig,
                linkEnabled: serviceEnvironments.isEnabled,
                linkOverrides: serviceEnvironments.overrides,
            })
            .from(services)
            .innerJoin(
                environments,
                and(
                    eq(environments.projectId, services.projectId),
                    isId
                        ? eq(environments.id, reference)
                        : or(
                              eq(environments.name, reference),
                              eq(environments.slug, reference)
                          )
                )
            )
            .leftJoin(
                serviceEnvironments,
                and(
                    eq(serviceEnvironments.serviceId, services.id),
                    eq(serviceEnvironments.environmentId, environments.id)
                )
            )
            .where(eq(services.id, serviceId))
            // PROJ-050: name/slug are unique per project, so this resolves at
            // most one row; the ordering makes it deterministic even for a
            // legacy database that has not been deduplicated yet.
            .orderBy(asc(environments.createdAt), asc(environments.id))
            .limit(1)

        if (!row) {
            return { environment: null, link: null }
        }

        // The trigger policy must refuse an environment the service was never
        // placed in, before an automatic trigger can create a deployment. The
        // manual path is refused by `resolveEnvironment` as well.
        const placement = await this.placementNames(serviceId)
        if (!environmentPlacementAllows(placement, row.environmentName)) {
            return { environment: null, link: null }
        }

        return {
            environment: {
                id: row.environmentId,
                isActive: row.environmentActive,
                kind: row.environmentKind,
                rules: isRecord(row.environmentRules)
                    ? row.environmentRules
                    : null,
                deploymentConfig: isRecord(row.environmentDeploymentConfig)
                    ? row.environmentDeploymentConfig
                    : null,
            },
            link:
                row.linkEnabled === null
                    ? null
                    : {
                          isEnabled: row.linkEnabled,
                          overrides: isRecord(row.linkOverrides)
                              ? row.linkOverrides
                              : null,
                      },
        }
    }

    /**
     * Everything the deploy-hook endpoint needs to verify a call: the stored
     * token hash (never the token) and whether the service may be deployed at all.
     *
     * Selected by id so a hook call costs one primary-key lookup. `null` means the
     * service does not exist.
     */
    async findServiceDeployHook(serviceId: string): Promise<{
        id: string
        projectId: string
        isActive: boolean
        deployHookTokenHash: string | null
        state?: string
    } | null> {
        const [row] = await this.databaseService.db
            .select({
                id: services.id,
                projectId: services.projectId,
                isActive: services.isActive,
                deployHookTokenHash: services.deployHookTokenHash,
                state: services.state,
            })
            .from(services)
            .where(eq(services.id, serviceId))
            .limit(1)
        return row ?? null
    }

    async getRuntimeConfigurationSeed(
        serviceId: string,
        envKind: string | null = null
    ): Promise<{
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
    } | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select({
                state: services.state,
                projectId: services.projectId,
                projectName: projects.name,
                groupName: groups.name,
                groupId: services.groupId,
                projectSettings: projects.settings,
                plan: platformPlans,
                name: services.name,
                providerId: services.providerId,
                providerConfig: services.providerConfig,
                builderId: services.builderId,
                builderConfig: services.builderConfig,
                port: services.port,
                healthCheckPath: services.healthCheckPath,
                healthCheckInterval: services.healthCheckInterval,
                healthCheckTimeout: services.healthCheckTimeout,
                healthCheckRetries: services.healthCheckRetries,
                healthCheckMethod: services.healthCheckMethod,
                healthCheckScheme: services.healthCheckScheme,
                healthCheckHost: services.healthCheckHost,
                healthCheckPort: services.healthCheckPort,
                healthCheckStartPeriod: services.healthCheckStartPeriod,
                healthCheckExpectedStatus: services.healthCheckExpectedStatus,
                healthCheckExpectedText: services.healthCheckExpectedText,
                healthCheckCommand: services.healthCheckCommand,
                customDomains: services.customDomains,
                environmentVariables: services.environmentVariables,
                secretEnvironmentVariables: services.secretEnvironmentVariables,
                environmentVariableScopes: services.environmentVariableScopes,
                resourceLimits: services.resourceLimits,
                replicas: services.replicas,
                restartPolicy: services.restartPolicy,
                processes: services.processes,
                portMappings: services.portMappings,
                sidecars: services.sidecars,
                configFiles: services.configFiles,
                metadata: services.metadata,
            })
            .from(services)
            .innerJoin(projects, eq(projects.id, services.projectId))
            .leftJoin(platformPlans, eq(platformPlans.id, projects.planId))
            .leftJoin(groups, eq(groups.id, services.groupId))
            .where(eq(services.id, serviceId))
            .limit(1)

        if (!row) {
            return null
        }

        assertServiceDeployable(row.state)

        const settingRows = await db
            .select({
                key: serviceSettings.key,
                value: serviceSettings.value,
                envKind: serviceSettings.envKind,
            })
            .from(serviceSettings)
            .where(eq(serviceSettings.serviceId, serviceId))

        // FEAT-046: the overlays are re-validated by the resolver before they
        // can become a plan. Ordered by path so the applied order is stable.
        const patchRows = await db
            .select({
                path: servicePatches.path,
                content: servicePatches.content,
            })
            .from(servicePatches)
            .where(eq(servicePatches.serviceId, serviceId))
            .orderBy(asc(servicePatches.path))

        // Group settings are part of the effective configuration: a group value applies to
        // every service below it, and an `enforced` row wins over the service's own value.
        const lineage: string[] = []
        let groupId = row.groupId ?? null
        const seenGroups = new Set<string>()
        while (
            groupId !== null &&
            !seenGroups.has(groupId) &&
            lineage.length < 32
        ) {
            seenGroups.add(groupId)
            const [group] = await db
                .select({ id: groups.id, parentId: groups.parentId })
                .from(groups)
                .where(eq(groups.id, groupId))
                .limit(1)
            if (!group) break
            lineage.unshift(group.id)
            groupId = group.parentId
        }
        const groupRows =
            lineage.length === 0
                ? []
                : await db
                      .select({
                          key: groupSettings.key,
                          value: groupSettings.value,
                          enforced: groupSettings.enforced,
                          envKind: groupSettings.envKind,
                          groupId: groupSettings.groupId,
                      })
                      .from(groupSettings)
                      .where(inArray(groupSettings.groupId, lineage))
        const groupAllowRows =
            lineage.length === 0
                ? []
                : await db
                      .select({
                          key: groupSettingAllows.key,
                          allow: groupSettingAllows.allow,
                          envKind: groupSettingAllows.envKind,
                          groupId: groupSettingAllows.groupId,
                      })
                      .from(groupSettingAllows)
                      .where(
                          and(
                              inArray(groupSettingAllows.groupId, lineage),
                              envKind === null
                                  ? isNull(groupSettingAllows.envKind)
                                  : or(
                                        isNull(groupSettingAllows.envKind),
                                        eq(groupSettingAllows.envKind, envKind)
                                    )
                          )
                      )
        const effective: Record<string, unknown> = resolveGroupSettingSeed({
            lineage,
            groupRows,
            allowRows: groupAllowRows,
            serviceRows: settingRows,
            envKind,
        }).settings

        return {
            projectId: row.projectId,
            projectName: row.projectName,
            groupName: row.groupName ?? null,
            groupId: row.groupId ?? null,
            projectSettings: row.projectSettings ?? null,
            plan: row.plan
                ? {
                      id: row.plan.id as ProjectPlanId,
                      entitlements: {
                          seats: row.plan.seats,
                          projects: row.plan.projects,
                          services: row.plan.services,
                          concurrency: row.plan.concurrency,
                          deploysPerMonth: row.plan.deploysPerMonth,
                          storageBytes: row.plan.storageBytes,
                      },
                  }
                : null,
            settings: effective,
            service: {
                name: row.name,
                providerId: row.providerId,
                builderId: row.builderId,
                customDomains: row.customDomains ?? null,
                environmentVariables: row.environmentVariables ?? null,
                secretEnvironmentVariables:
                    row.secretEnvironmentVariables ?? null,
                environmentVariableScopes:
                    row.environmentVariableScopes ?? null,
                resourceLimits: row.resourceLimits ?? null,
                replicas: row.replicas,
                restartPolicy: row.restartPolicy ?? null,
                processes: row.processes ?? null,
                portMappings: row.portMappings ?? null,
                sidecars: row.sidecars ?? null,
                configFiles: row.configFiles ?? null,
                metadata: row.metadata ?? null,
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
                healthCheckMethod: row.healthCheckMethod ?? null,
                healthCheckScheme: row.healthCheckScheme ?? null,
                healthCheckHost: row.healthCheckHost ?? null,
                healthCheckPort: row.healthCheckPort ?? null,
                healthCheckStartPeriod: row.healthCheckStartPeriod ?? null,
                healthCheckExpectedStatus:
                    row.healthCheckExpectedStatus ?? null,
                healthCheckExpectedText: row.healthCheckExpectedText ?? null,
                healthCheckCommand: row.healthCheckCommand ?? null,
                patches: patchRows,
            },
        }
    }

    async getServiceDependencies(serviceId: string): Promise<
        {
            dependsOnServiceId: string
            /** The dependency's name: what a `${{<name>.url}}` reference names. */
            dependsOnServiceName: string
            dependsOnPort: number | null
            isRequired: boolean
            dependsOnProjectId: string
            targetConfig: unknown
        }[]
    > {
        const db = this.databaseService.db
        const rows = await db
            .select({
                dependsOnServiceId: serviceDependencies.dependsOnServiceId,
                dependsOnServiceName: services.name,
                dependsOnPort: services.port,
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
     * Every service of a project, by name: the `services.<name>` builtins reach a sibling
     * whether or not a dependency edge was declared. The deploy still reads only the
     * project's own services (a cross-project reference would leak another tenant).
     */
    async getProjectServices(
        projectId: string
    ): Promise<{ id: string; name: string; port: number | null }[]> {
        const db = this.databaseService.db
        const rows = await db
            .select({
                id: services.id,
                name: services.name,
                port: services.port,
            })
            .from(services)
            .where(eq(services.projectId, projectId))
        return rows
    }

    /**
     * Resolve the environment a deployment request targets (DEPLOY-007).
     *
     * `reference` is free-form: a project environment's id, slug or name. The
     * lookup is scoped to the service's project, so a caller can never deploy
     * into another project's environment. Returns null when nothing matches;
     * the caller turns that into a typed not-found, never a fallback.
     */
    async resolveEnvironment(
        serviceId: string,
        reference: string
    ): Promise<{
        id: string
        name: string
        type: EnvironmentRow['type']
        kind: EnvironmentRow['kind']
        /** E04: `false` is the paused state the deployment guard refuses. */
        isActive: boolean
        /** The env's own approval gate, read from its JSONB metadata. */
        requireApproval: boolean
        /** The env's deployment rules (traffic policy, profiles) — B05 reads `trafficPolicy`. */
        rules: Record<string, unknown> | null
    } | null> {
        const db = this.databaseService.db
        const isId =
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
                reference
            )
        const [row] = await db
            .select({
                id: environments.id,
                name: environments.name,
                type: environments.type,
                kind: environments.kind,
                isActive: environments.isActive,
                metadata: environments.metadata,
                rules: environments.rules,
            })
            .from(environments)
            .innerJoin(services, eq(services.id, serviceId))
            .where(
                and(
                    eq(environments.projectId, services.projectId),
                    isId
                        ? eq(environments.id, reference)
                        : or(
                              eq(environments.name, reference),
                              eq(environments.slug, reference)
                          )
                )
            )
            // PROJ-050: at most one row now; ordering keeps it deterministic on
            // an un-deduplicated legacy database.
            .orderBy(asc(environments.createdAt), asc(environments.id))
            .limit(1)
        if (!row) return null
        // The tree's placement choice is the ONE model for "which environments this
        // service runs in". A service with no placement rows keeps every environment
        // of its project; one with rows may deploy only into the selected ones.
        const placement = await this.placementNames(serviceId)
        if (!environmentPlacementAllows(placement, row.name)) return null
        return {
            id: row.id,
            name: row.name,
            type: row.type,
            kind: row.kind,
            isActive: row.isActive,
            requireApproval: row.metadata?.requireApproval === true,
            rules: isRecord(row.rules) ? row.rules : null,
        }
    }

    /**
     * The declared environment names the tree placed this service in.
     *
     * `group_service_environments` holds declaration ids; a deployment addresses a
     * project environment row, so the two are joined by NAME (the declaration's
     * stable label). Empty means the service made no placement choice.
     */
    private async placementNames(serviceId: string): Promise<string[]> {
        const rows = await this.databaseService.db
            .select({ name: groupEnvironments.name })
            .from(groupServiceEnvironments)
            .innerJoin(
                groupEnvironments,
                eq(groupEnvironments.id, groupServiceEnvironments.environmentId)
            )
            .where(eq(groupServiceEnvironments.serviceId, serviceId))
        return placementNamesOf(rows)
    }

    /**
     * The environment row's own `requireApproval` flag, or null when the row does
     * not exist. The flag lives in JSONB metadata because no column owns it.
     */
    async getEnvironmentRequireApproval(
        environmentId: string
    ): Promise<boolean | null> {
        const [row] = await this.databaseService.db
            .select({ metadata: environments.metadata })
            .from(environments)
            .where(eq(environments.id, environmentId))
            .limit(1)
        if (row === undefined) return null
        return row.metadata?.requireApproval === true
    }

    /**
     * Record one promotion request in the `environment_promotions` ledger. The ledger
     * captures the decision (pending while a production approval holds the promoted
     * deployment, success once it is accepted) and the two deployments it links, so the
     * promotion trail is readable without decoding deployment metadata.
     */
    async recordEnvironmentPromotion(input: {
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
    }): Promise<void> {
        const db = this.databaseService.db
        await db.insert(environmentPromotions).values({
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
    async getEnvironmentVariableRows(
        environmentId: string,
        serviceId?: string
    ): Promise<DynamicEnvironmentRow[]> {
        const db = this.databaseService.db
        const rows = await db
            .select({
                key: environmentVariables.key,
                value: environmentVariables.value,
                serviceId: environmentVariables.serviceId,
                isDynamic: environmentVariables.isDynamic,
                template: environmentVariables.template,
                resolutionStatus: environmentVariables.resolutionStatus,
                resolvedValue: environmentVariables.resolvedValue,
                resolutionError: environmentVariables.resolutionError,
            })
            .from(environmentVariables)
            .where(
                and(
                    eq(environmentVariables.environmentId, environmentId),
                    eq(
                        environmentVariables.organizationId,
                        currentOrganizationId()
                    ),
                    serviceId === undefined
                        ? undefined
                        : or(
                              isNull(environmentVariables.serviceId),
                              eq(environmentVariables.serviceId, serviceId)
                          )
                )
            )
            // A later row wins a duplicate key, so the environment layer must come
            // first and the service's own row last: that is the documented shadowing
            // (a service row wins for that service only).
            .orderBy(
                asc(environmentVariables.key),
                sql`${environmentVariables.serviceId} is not null`
            )

        return rows
    }

    /** F05: the preview-scoped secret bindings configured for a service. */
    async getPreviewSecretBindings(serviceId: string): Promise<
        Array<{
            key: string
            source: 'literal' | 'environment-variable' | 'platform-secret'
            value: string | null
            secretRef: string | null
            required: boolean
        }>
    > {
        const db = this.databaseService.db
        return db
            .select({
                key: previewSecretBindings.key,
                source: previewSecretBindings.source,
                value: previewSecretBindings.value,
                secretRef: previewSecretBindings.secretRef,
                required: previewSecretBindings.required,
            })
            .from(previewSecretBindings)
            .where(eq(previewSecretBindings.serviceId, serviceId))
    }

    /** F05: the preview dependency bindings configured for a service. */
    async getPreviewDependencyBindings(serviceId: string): Promise<
        Array<{
            dependencyKey: string
            dependencyServiceId: string | null
            mode: string
            seed: string
            externalUrl: string | null
            linkConfig: Record<string, string> | null
        }>
    > {
        const db = this.databaseService.db
        const rows = await db
            .select({
                dependencyKey: previewDependencyBindings.dependencyKey,
                dependencyServiceId:
                    previewDependencyBindings.dependencyServiceId,
                mode: previewDependencyBindings.mode,
                seed: previewDependencyBindings.seed,
                externalUrl: previewDependencyBindings.externalUrl,
                linkConfig: previewDependencyBindings.linkConfig,
            })
            .from(previewDependencyBindings)
            .where(eq(previewDependencyBindings.serviceId, serviceId))
        return rows.map((row) => ({
            ...row,
            linkConfig: row.linkConfig ?? null,
        }))
    }

    /**
     * F05: the effective service settings (including merged group settings) so
     * the preview-run executor can read a dependency's `previews.provides`.
     */
    async getPreviewSettingsForService(
        serviceId: string
    ): Promise<Record<string, unknown>> {
        const seed = await this.getRuntimeConfigurationSeed(serviceId)
        return seed?.settings ?? {}
    }

    async create(data: DeploymentCreateInput) {
        const row = await this.inTransaction((tx: GlobalDatabase) =>
            this.insertDeploymentRow(tx, data)
        )
        if (!row)
            throw new RuntimeConflict({ reason: 'Failed to create deployment' })
        return toDto(row)
    }

    /**
     * The deployment row and its `deployment.created` outbox entry, on the caller's transaction.
     * Shared by `create` and `createRollbackAttempt`, so every creation path emits the same event.
     */
    private async insertDeploymentRow(
        tx: GlobalDatabase,
        data: DeploymentCreateInput
    ): Promise<DeploymentRow | null> {
        // A deployment can only be created for a service of the active
        // organization. The trigger enforces the same at the database; this
        // check turns a cross-tenant attempt into a clean "conflict".
        const [service] = await tx
            .select({ id: services.id })
            .from(services)
            .where(
                and(
                    eq(services.id, data.serviceId),
                    eq(services.organizationId, currentOrganizationId())
                )
            )
            .limit(1)
        if (!service) return null

        const [created] = await tx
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
        await sealDeploymentManifest(tx, created)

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

        // A break-glass release that bypassed a freeze travels with the attempt: the
        // audit rows commit or roll back with the deployment, never as a side effect.
        if (data.auditEvents !== undefined && data.auditEvents.length > 0) {
            await tx.insert(localEventOutbox).values(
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
    }

    /** C02: the sealed manifest of one attempt, or null when the row predates the seal. */
    async findDeploymentManifest(deploymentId: string) {
        const [row] = await this.databaseService.db
            .select()
            .from(deploymentManifests)
            .where(eq(deploymentManifests.deploymentId, deploymentId))
            .limit(1)
        return row ?? null
    }

    /** C02: a sealed manifest by its own id, used by rollback-from-manifest. */
    async findDeploymentManifestById(manifestId: string) {
        const [row] = await this.databaseService.db
            .select()
            .from(deploymentManifests)
            .where(eq(deploymentManifests.id, manifestId))
            .limit(1)
        return row ?? null
    }

    async updateStatus(
        id: string,
        status: DeploymentStatus,
        metadata?: DeploymentRow['metadata'],
        /** Extra `WHERE` clause, e.g. the queue claim that must still own the row (DEPLOY-019). */
        guard?: SQL,
        /** Set when the status itself is the reason (a rejected production approval). */
        errorMessage?: string | null
    ) {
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
        let previousStatus: DeploymentStatus | null = null
        const [row] = await this.inTransaction(async (tx: GlobalDatabase) => {
            // Read the pre-transition status under the row lock FIRST, so
            // the D05 lifecycle stamp below can tell a first start/finish
            // from a repeated write (see `deploymentStatusBeforeUpdate`).
            previousStatus = await this.deploymentStatusBeforeUpdate(tx, id)

            const [updated] = await tx
                .update(deployments)
                .set(updates)
                .where(
                    and(eq(deployments.id, id), deploymentNotTerminal(), guard)
                )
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
        if (!row) return null
        // AFTER the commit: only a transition that actually landed may
        // stamp the feed, and the stamp failing must not fail this write.
        await this.recordDeploymentLifecycleActivity(previousStatus, row)
        return toDto(row)
    }

    // ─── PROJ-089: production approvals ─────────────────────────────────────

    /**
     * Record the request for a parked deployment. Idempotent on `deployment_id`:
     * a second trigger of the same attempt cannot ask twice (the trigger resolves
     * a fresh deployment id per attempt, so this is a guard, not a flow).
     */
    async createApproval(input: {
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
    }): Promise<DeploymentApproval | null> {
        const db = this.databaseService.db
        const [row] = await db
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
    }

    async findApproval(
        deploymentId: string
    ): Promise<DeploymentApproval | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select()
            .from(deploymentApprovals)
            .where(eq(deploymentApprovals.deploymentId, deploymentId))
            .limit(1)
        if (!row) return null
        const votes = await this.listApprovalVotes(deploymentId)
        return toApprovalDto(row, votes)
    }

    /**
     * Every recorded decision for one request, oldest first. The request row and
     * its votes are read separately so the DTO's counts always reflect the rows
     * that exist now rather than a snapshot taken when the request was created.
     */
    async listApprovalVotes(
        deploymentId: string
    ): Promise<DeploymentApprovalVote[]> {
        const db = this.databaseService.db
        const rows = await db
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
    }

    /**
     * Append one person's decision. The unique (deployment, user) index is the
     * duplicate-vote guard: a second vote from the same person returns null and
     * writes nothing. A break-glass release also writes its audit event in the
     * same transaction, so the vote can never exist without its record.
     */
    async insertApprovalVote(input: {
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
    }): Promise<DeploymentApprovalVote | null> {
        return this.inTransaction(async (tx: GlobalDatabase) => {
            const [row] = await tx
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
                await tx.insert(localEventOutbox).values({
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
    }

    /**
     * The decision write. Guarded on `pending`, so two maintainers clicking at once
     * produce one decision and the loser gets `null` (a 409, never an overwrite).
     * The votes are read back so the returned DTO carries the same counts a fresh
     * read would.
     */
    async settleApproval(
        deploymentId: string,
        input: {
            status: Extract<
                DeploymentApprovalStatus,
                'approved' | 'rejected' | 'expired'
            >
            decidedBy: string | null
            comment: string | null
        }
    ): Promise<DeploymentApproval | null> {
        const db = this.databaseService.db
        const [row] = await db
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
        const votes = await this.listApprovalVotes(deploymentId)
        return toApprovalDto(row, votes)
    }

    /** Every request whose deadline has passed, settled as `expired` in one statement. */
    async expireOverdueApprovals(
        now: Date = new Date()
    ): Promise<DeploymentApproval[]> {
        const db = this.databaseService.db
        const rows = await db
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
    }

    /** The approval inbox: pending requests for one service or one project. */
    async listPendingApprovals(filter: {
        serviceId?: string
        projectId?: string
    }): Promise<
        (DeploymentApproval & {
            serviceId: string
            environment: string
            deploymentMetadata: Record<string, unknown> | null
        })[]
    > {
        const db = this.databaseService.db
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
            conditions.push(eq(services.projectId, filter.projectId))
        }
        const rows = await db
            .select({
                approval: deploymentApprovals,
                serviceId: deployments.serviceId,
                environment: deployments.environment,
                deploymentMetadata: deployments.metadata,
            })
            .from(deploymentApprovals)
            .innerJoin(
                deployments,
                eq(deployments.id, deploymentApprovals.deploymentId)
            )
            .innerJoin(services, eq(services.id, deployments.serviceId))
            .where(and(...conditions))
            .orderBy(asc(deploymentApprovals.expiresAt))

        // ONE votes read for the whole inbox instead of one per request (N+1).
        const grouped = new Map<string, DeploymentApprovalVote[]>()
        if (rows.length > 0) {
            const voteRows = await db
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
            deploymentMetadata: row.deploymentMetadata ?? null,
        }))
    }

    /**
     * True when this user is the project's ONLY member (its owner). A production
     * approval normally needs a second person; a one-person project must still be
     * deployable, so that is the one case self-approval is allowed.
     */
    async isSoleProjectMember(
        projectId: string,
        userId: string
    ): Promise<boolean> {
        const db = this.databaseService.db
        const [project] = await db
            .select({ ownerId: projects.ownerId })
            .from(projects)
            .where(eq(projects.id, projectId))
            .limit(1)
        if (project?.ownerId !== userId) return false
        const [members] = await db
            .select({ count: count() })
            .from(projectCollaborators)
            .where(eq(projectCollaborators.projectId, projectId))
        return (members?.count ?? 0) === 0
    }

    /**
     * How many distinct people may decide an approval for this project: its owner
     * plus every owner/maintainer collaborator, deduplicated by user id. A caller
     * that must not approve its own request excludes itself.
     */
    async countEligibleApprovers(
        projectId: string,
        excludeUserId?: string | null
    ): Promise<number> {
        const db = this.databaseService.db
        const [owner, collaborators] = await Promise.all([
            db
                .select({ ownerId: projects.ownerId })
                .from(projects)
                .where(eq(projects.id, projectId))
                .limit(1),
            db
                .select({ userId: projectCollaborators.userId })
                .from(projectCollaborators)
                .where(
                    and(
                        eq(projectCollaborators.projectId, projectId),
                        inArray(projectCollaborators.role, [
                            'owner',
                            'maintainer',
                        ])
                    )
                ),
        ])
        const eligible = new Set<string>()
        for (const row of owner) eligible.add(row.ownerId)
        for (const row of collaborators) eligible.add(row.userId)
        if (excludeUserId !== undefined && excludeUserId !== null) {
            eligible.delete(excludeUserId)
        }
        return eligible.size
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

        // The execution workflow lands `building`/`deploying`/`success`
        // through THIS method, not `updateStatus`, so the D05 lifecycle
        // stamp lives in both status writers (see
        // `recordDeploymentLifecycleActivity`). A status-less artifact
        // write is not a transition: no lock, no stamp.
        let previousStatus: DeploymentStatus | null = null
        const row = await this.inTransaction(async (tx: GlobalDatabase) => {
            if (data.status !== undefined) {
                previousStatus = await this.deploymentStatusBeforeUpdate(tx, id)
            }

            const [updated] = await tx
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
                await sealDeploymentManifest(tx, updated)
            }

            return updated
        })

        if (!row) return null
        // AFTER the commit, exactly as in `updateStatus`.
        if (data.status !== undefined) {
            await this.recordDeploymentLifecycleActivity(previousStatus, row)
        }
        return toDto(row)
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
        metadata: DeploymentRow['metadata'],
        /** Extra `WHERE` clause; the queue claim uses it so a retry that took the row keeps its own state. */
        guard?: SQL
    ): Promise<void> {
        await this.databaseService.db
            .update(deployments)
            .set({ metadata, updatedAt: new Date() })
            .where(and(eq(deployments.id, id), guard))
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
    private async mergeReleaseManifest(
        id: string,
        merge: (manifest: Record<string, unknown>) => {
            manifest: Record<string, unknown>
            imageDigest?: string
        }
    ): Promise<void> {
        await this.inTransaction(async (tx: GlobalDatabase) => {
            const [row] = await tx
                .select()
                .from(deployments)
                .where(eq(deployments.id, id))
                .limit(1)
            if (!row) return

            const current = isRecord(row.releaseManifest)
                ? row.releaseManifest
                : {}
            const merged = merge(current)

            await tx
                .update(deployments)
                .set({
                    releaseManifest: merged.manifest,
                    ...(merged.imageDigest === undefined
                        ? {}
                        : { imageDigest: merged.imageDigest }),
                    updatedAt: new Date(),
                })
                .where(eq(deployments.id, id))

            await sealDeploymentManifest(tx, row, {
                manifest: merged.manifest,
                imageDigest: merged.imageDigest,
            })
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
    async recordReleaseArtifact(
        id: string,
        artifact: { image: string; digest: string; recordedAt: string }
    ): Promise<void> {
        await this.mergeReleaseManifest(id, (manifest) => ({
            manifest: { ...manifest, artifact },
            imageDigest: artifact.digest,
        }))
    }

    /**
     * C10: merge the supply-chain evidence into the sealed release plan. The manifest is the
     * dry-run's source of truth; the SBOM row below is the durable document.
     */
    async recordReleaseSupplyChain(
        id: string,
        evidence: SupplyChainEvidence
    ): Promise<void> {
        await this.mergeReleaseManifest(id, (manifest) => ({
            manifest: { ...manifest, supplyChain: evidence },
        }))
    }

    /** C10: one row per image/digest/format; a rebuild of the same bytes updates the evidence. */
    async recordImageSupplyChain(record: {
        deploymentId: string
        serviceId: string
        image: string
        digest: string
        evidence: SupplyChainEvidence
        document: Record<string, unknown> | null
    }): Promise<void> {
        const db = this.databaseService.db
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
        await db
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
    }

    /**
     * DEPLOY-054: the release phase (pre-deploy command) ran for this attempt, so the sealed
     * manifest records that the schema moved with it. A rollback plan (IDEA-055) reads
     * `schemaMigrated` to know a plain revert does not undo the migration; the command itself is
     * recorded so the audit can say WHAT ran, and it must already be redacted by the caller.
     */
    async recordSchemaMigration(
        id: string,
        migration: { command: string; ranAt: string; exitCode: number }
    ): Promise<void> {
        await this.mergeReleaseManifest(id, (manifest) => ({
            manifest: {
                ...manifest,
                schemaMigrated: true,
                schemaMigration: migration,
            },
        }))
    }

    /**
     * DEPLOY-010: record which builder the checkout resolved to, and why.
     *
     * The plan in the sealed manifest is the request's intent; a service configured with no builder
     * has `null` there until the checkout exists. This merges the resolved builder beside it, so a
     * deployment names the build it actually ran and the file that decided it.
     */
    async recordReleaseBuilderSelection(
        id: string,
        selection: {
            builder: string
            reason: string
            source: 'configured' | 'detected' | 'plan'
            recordedAt: string
        }
    ): Promise<void> {
        await this.mergeReleaseManifest(id, (manifest) => {
            const plan = isRecord(manifest.plan) ? manifest.plan : {}
            return {
                manifest: {
                    ...manifest,
                    plan: { ...plan, resolvedBuilder: selection },
                },
            }
        })
    }

    /**
     * FEAT-046: record the file overlays actually written into the build
     * context. The manifest keeps the path, byte size and SHA-256 of each
     * applied patch — never the content, which stays on the service row.
     */
    async recordReleasePatches(
        id: string,
        patches: {
            applied: {
                path: string
                sizeBytes: number
                sha256: string
            }[]
            recordedAt: string
        }
    ): Promise<void> {
        await this.mergeReleaseManifest(id, (manifest) => ({
            manifest: { ...manifest, patches },
        }))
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
            // id is the tie-break: a paged window must land on the SAME total
            // order every time, or two lines with one timestamp can be served
            // twice (or skipped) across pages.
            .orderBy(deploymentLogs.timestamp, deploymentLogs.id)
        return rows.map(toLogDto)
    }

    /**
     * E04: every queue-claim attempt of one deployment, oldest claim first.
     * Unclaimed attempts (null `startedAt`) sort last in Postgres' ASC order,
     * so the timeline's first claim is simply the first non-null stamp.
     */
    async findDeploymentQueueAttempts(
        deploymentId: string
    ): Promise<DeploymentQueueAttemptRow[]> {
        const db = this.databaseService.db
        return db
            .select({
                createdAt: deploymentJobs.createdAt,
                startedAt: deploymentJobs.startedAt,
                completedAt: deploymentJobs.completedAt,
                status: deploymentJobs.status,
                leaseOwner: deploymentJobs.leaseOwner,
            })
            .from(deploymentJobs)
            .where(eq(deploymentJobs.deploymentId, deploymentId))
            .orderBy(
                asc(deploymentJobs.startedAt),
                asc(deploymentJobs.createdAt)
            )
    }

    /** E04: the newest builder runs of one deployment (the timeline's build fallback). */
    async findDeploymentBuildAttempts(
        deploymentId: string
    ): Promise<DeploymentBuildAttemptRow[]> {
        const db = this.databaseService.db
        return db
            .select({
                startedAt: buildAttempts.startedAt,
                completedAt: buildAttempts.completedAt,
                durationMs: buildAttempts.durationMs,
                state: buildAttempts.state,
                sourceRef: buildAttempts.sourceRef,
                builder: buildAttempts.builder,
            })
            .from(buildAttempts)
            .where(eq(buildAttempts.deploymentId, deploymentId))
            .orderBy(desc(buildAttempts.createdAt))
            .limit(10)
    }

    /** E04: the promotion that produced this deployment, when the target was reached by promotion. */
    async findDeploymentPromotionForTarget(
        deploymentId: string
    ): Promise<DeploymentPromotionRow | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select({
                startedAt: environmentPromotions.startedAt,
                completedAt: environmentPromotions.completedAt,
                status: environmentPromotions.status,
                sourceDeploymentId: environmentPromotions.sourceDeploymentId,
            })
            .from(environmentPromotions)
            .where(eq(environmentPromotions.targetDeploymentId, deploymentId))
            .orderBy(desc(environmentPromotions.createdAt))
            .limit(1)
        return row ?? null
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

        // DEPLOY-LOG-DRAIN: the row is committed above. This lookup only supplies the
        // project/service/environment filters, and only when a drain pipeline is wired;
        // a failed lookup or a throwing sink is swallowed so a drain can never roll back
        // or fail the local write. The sink requires a concrete environment, so a record
        // whose deployment context cannot be read is skipped rather than labelled
        // `production`: an unknown environment is not the same as the default one.
        if (this.logDrainSink !== undefined) {
            const context = await this.findLogDrainContext(deploymentId)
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
    }

    /** Best-effort filter context for the drain pipeline; null means "unknown, let the drain decide". */
    private async findLogDrainContext(deploymentId: string): Promise<{
        readonly serviceId: string
        readonly projectId: string | null
        readonly serviceName: string | null
        readonly environment: string
    } | null> {
        try {
            const [row] = await this.databaseService.db
                .select({
                    serviceId: deployments.serviceId,
                    environment: deployments.environment,
                    projectId: services.projectId,
                    serviceName: services.name,
                })
                .from(deployments)
                .leftJoin(services, eq(services.id, deployments.serviceId))
                .where(eq(deployments.id, deploymentId))
                .limit(1)
            return row ?? null
        } catch {
            return null
        }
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

    async findRollbacks(id: string) {
        const db = this.databaseService.db
        const rows = await db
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
    }

    /** The ledger entry that created this rollback deployment, if it is one. */
    async findRollbackByToDeploymentId(id: string) {
        const db = this.databaseService.db
        const [row] = await db
            .select()
            .from(deploymentRollbacks)
            .where(eq(deploymentRollbacks.toDeploymentId, id))
            .limit(1)
        return row ? toRollbackDto(row) : null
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

    /**
     * Create a rollback attempt in ONE transaction: the deployment row, its `deployment.created`
     * outbox entry, the `deployment_rollbacks` ledger row and the queue job that drives it. A
     * failure anywhere rolls the whole attempt back, so the caller never sees a row without its job.
     */
    async createRollbackAttempt(input: CreateRollbackAttemptInput) {
        return this.inTransaction(async (tx: GlobalDatabase) => {
            const created = await this.insertDeploymentRow(tx, input.deployment)
            if (!created) {
                throw new RuntimeConflict({
                    reason: 'Failed to create deployment',
                })
            }

            const now = new Date()
            const [rollback] = await tx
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
                throw new RuntimeConflict({
                    reason: 'Failed to create deployment rollback',
                })
            }

            const [job] = await tx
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
                throw new RuntimeConflict({
                    reason: 'Failed to create deployment queue job',
                })
            }

            return {
                deployment: toDto(created),
                rollback: toRollbackDto(rollback),
                job: toQueueJob(job),
            }
        })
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
     *
     * `environment` scopes it to the run in force for ONE environment (PROJ-030):
     * a service's latest success may be a preview run, which says nothing about
     * production. Rows created before `environment_id` existed match by the
     * legacy name instead of disappearing from the comparison.
     */
    async findLatestSuccessfulDeployment(
        serviceId: string,
        environment?: { id: string; name: string }
    ) {
        const db = this.databaseService.db
        const [row] = await db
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
    }

    /**
     * E03: whether the environment a scale targets is paused. Scoped to the
     * service's project (the seed's project id) and addressed by the
     * deployment's environment reference (name or slug — deployments are
     * addressed by either). `null` means no such environment row in this
     * project: the caller treats unknown as NOT paused and says so, rather
     * than refusing a scale on a guess.
     */
    async findEnvironmentActiveState(
        projectId: string,
        environmentName: string
    ): Promise<{ isActive: boolean; name: string } | null> {
        const db = this.databaseService.db
        const [row] = await db
            .select({
                isActive: environments.isActive,
                name: environments.name,
            })
            .from(environments)
            .where(
                and(
                    eq(environments.projectId, projectId),
                    or(
                        eq(environments.name, environmentName),
                        eq(environments.slug, environmentName)
                    )
                )
            )
            // Name/slug are unique per project (PROJ-050); the ordering only
            // makes a legacy un-deduplicated table deterministic.
            .orderBy(asc(environments.createdAt), asc(environments.id))
            .limit(1)
        return row ?? null
    }

    /** Services carrying a retention policy, for the retention sweep (FEAT-050). */
    async findRetentionTargets(): Promise<
        {
            id: string
            deploymentRetention:
                (typeof services.$inferSelect)['deploymentRetention'] | null
            /** The project's settings: `autoCleanupDays` also bounds log history (DEPLOY-055). */
            projectSettings: (typeof projects.$inferSelect)['settings'] | null
        }[]
    > {
        const rows = await this.databaseService.db
            .select({
                id: services.id,
                deploymentRetention: services.deploymentRetention,
                projectSettings: projects.settings,
            })
            .from(services)
            .innerJoin(projects, eq(projects.id, services.projectId))
        return rows
    }

    /**
     * DEPLOY-055: deletes one service's log rows older than `cutoff`. Scoped per service (not
     * globally) because the cutoff comes from that service's project; the count is what the sweep
     * reports. A deployment row kept for rollback keeps its row, never its old lines.
     */
    async pruneLogsOlderThan(serviceId: string, cutoff: Date): Promise<number> {
        const serviceDeployments = this.databaseService.db
            .select({ id: deployments.id })
            .from(deployments)
            .where(eq(deployments.serviceId, serviceId))

        const deleted = await this.databaseService.db
            .delete(deploymentLogs)
            .where(
                and(
                    inArray(deploymentLogs.deploymentId, serviceDeployments),
                    lt(deploymentLogs.timestamp, cutoff)
                )
            )
            .returning({ id: deploymentLogs.id })
        return deleted.length
    }

    /** One service's retention policy, read when a DELETE must decide whether its image is disposable (DEPLOY-077). */
    async findServiceRetention(serviceId: string) {
        const [row] = await this.databaseService.db
            .select({ deploymentRetention: services.deploymentRetention })
            .from(services)
            .where(eq(services.id, serviceId))
            .limit(1)
        return row?.deploymentRetention ?? null
    }

    /** Every deployment of a service, newest first: what the retention policy chooses between. */
    async findRetentionCandidates(serviceId: string) {
        const rows = await this.databaseService.db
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
    }

    /**
     * Which deployments of a service an operator has rolled back TO (DEPLOY-052).
     *
     * A rollback row stores the new attempt as `toDeploymentId` and the deployment it
     * restores in `metadata.targetDeploymentId`; the target's image is the one the
     * image GC must not remove, however old the row is.
     */
    async findRollbackTargetDeploymentIds(
        serviceId: string
    ): Promise<string[]> {
        const rows = await this.databaseService.db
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
    }

    /**
     * Record on each manifest that its image was garbage-collected (DEPLOY-052), so a
     * later rollback or replay refuses with a reason instead of starting a container
     * from an image the node no longer has.
     */
    async markImagePruned(
        ids: readonly string[],
        prunedAt: Date
    ): Promise<void> {
        if (ids.length === 0) return
        for (const id of ids) {
            await this.mergeReleaseManifest(id, (manifest) => ({
                manifest: {
                    ...manifest,
                    imagePrunedAt: prunedAt.toISOString(),
                },
            }))
        }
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
        const sort = input?.sortBy ?? 'createdAt'
        const direction = input?.sortDirection ?? 'desc'

        const result = await listBuilder(input?.filter)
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

    /**
     * The project's measured storage: the latest rollup bucket per
     * service/environment, summed. `null` when no bucket measured a storage
     * value — a missing source must not be read as zero by a quota.
     */
    async getProjectStorageBytes(projectId: string): Promise<number | null> {
        // The LATEST measured value per service/environment, not a lifetime
        // maximum: storage shrinks when volumes are removed. Rows are ordered
        // newest first, so the first row for a key wins.
        const rows = await this.databaseService.db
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
    }

    /**
     * Deployment attempts a project created since `since`, for the plan's
     * deploys-per-month entitlement. Every attempt counts — a failed build is
     * still work the platform performed.
     */
    async countProjectDeploymentsSince(
        projectId: string,
        since: Date
    ): Promise<number> {
        const [row] = await this.databaseService.db
            .select({ value: count() })
            .from(deployments)
            .innerJoin(services, eq(services.id, deployments.serviceId))
            .where(
                and(
                    eq(services.projectId, projectId),
                    gte(deployments.createdAt, since)
                )
            )
        return row?.value ?? 0
    }

    /**
     * The service's latest measured storage, summed over environments. Null when
     * no rollup measured it; the caller must not read null as zero.
     */
    async getServiceStorageBytes(serviceId: string): Promise<number | null> {
        const rows = await this.databaseService.db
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
    }
}
