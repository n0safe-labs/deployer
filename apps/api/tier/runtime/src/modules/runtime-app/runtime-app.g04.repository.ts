import { Context } from 'effect'
import {
    and,
    asc,
    desc,
    eq,
    gt,
    inArray,
    isNotNull,
    isNull,
    lte,
    or,
    sql,
} from 'drizzle-orm'
import { randomUUID } from 'node:crypto'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import {
    runtimeAppEvents,
    type RuntimeAppEventRow,
} from '@deployer/schema/global/runtime/runtime-app-events'
import {
    runtimeAppTasks,
    runtimeJobAttempts,
    runtimeJobs,
    type RuntimeAppTaskRow,
    type RuntimeJobAttemptRow,
    type RuntimeJobRow,
} from '@deployer/schema/global/runtime/runtime-app-jobs'
import {
    runtimePortLeases,
    type RuntimePortLeaseRow,
} from '@deployer/schema/global/runtime/runtime-app-port-leases'
import {
    runtimeAppProcessPolicies,
    runtimeAppProcesses,
    type RuntimeAppProcessPolicyRow,
    type RuntimeAppProcessRow,
} from '@deployer/schema/global/runtime/runtime-app-processes'
import {
    runtimeAppScheduleRuns,
    runtimeAppSchedules,
    type RuntimeAppScheduleRow,
    type RuntimeAppScheduleRunRow,
} from '@deployer/schema/global/runtime/runtime-app-schedules'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RUNTIME_APP_PROCESS_DEFAULT_POLICY,
    RUNTIME_G04_EVENT_CHANNEL as RUNTIME_G04_EVENTS_CHANNEL,
    RUNTIME_G04_JOBS_CHANNEL,
    type RuntimeAppEventRecord,
    type RuntimeAppG04AuditEvent,
    type RuntimeAppProcessPolicy,
    type RuntimeAppProcessRecord,
    type RuntimeAppTaskRecord,
    type RuntimeEventScope,
    type RuntimeJobAttemptRecord,
    type RuntimeJobRecord,
    type RuntimePortLeaseRecord,
    type RuntimeScheduleRecord,
    type RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'
import {
    RUNTIME_APP_JOBS_RECOVER_LIMIT_DEFAULT,
    clampJobBatchLimit,
    computeJobBackoffMs,
} from './runtime-app.jobs.rules'

export { RUNTIME_G04_EVENTS_CHANNEL, RUNTIME_G04_JOBS_CHANNEL }

type PgNotificationMessage = {
    readonly channel?: string
    readonly payload?: string
}
type PgListenClient = {
    on(
        event: 'notification',
        listener: (message: PgNotificationMessage) => void
    ): void
    removeListener(
        event: 'notification',
        listener: (message: PgNotificationMessage) => void
    ): void
    query(text: string): Promise<unknown>
    release(): void
}
type PgListenPool = { connect(): Promise<PgListenClient> }

export type RuntimeAppScheduleExternalRunPair = {
    readonly schedule: RuntimeScheduleRecord
    readonly run: RuntimeScheduleRunRecord
}

export type RuntimeAppG04RepositoryShape = {
    readonly ensureProcessPolicy: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppProcessPolicy>
    readonly findProcessByName: (
        claims: WorkloadAssertionClaims,
        name: string
    ) => Promise<RuntimeAppProcessRecord | null>
    readonly countActiveProcesses: (
        claims: WorkloadAssertionClaims
    ) => Promise<number>
    readonly countRecentProcessCreates: (
        claims: WorkloadAssertionClaims,
        since: Date
    ) => Promise<number>
    readonly listProcesses: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeAppProcessRecord[]>
    readonly listAllProcessRows: () => Promise<RuntimeAppProcessRecord[]>
    readonly getProcess: (
        claims: WorkloadAssertionClaims,
        processId: string
    ) => Promise<RuntimeAppProcessRecord | null>
    readonly insertProcess: (
        row: RuntimeAppProcessRecord
    ) => Promise<RuntimeAppProcessRecord>
    readonly updateProcess: (
        claims: WorkloadAssertionClaims,
        processId: string,
        patch: Partial<RuntimeAppProcessRecord>
    ) => Promise<RuntimeAppProcessRecord | null>
    readonly workloadImage: (claims: WorkloadAssertionClaims) => Promise<{
        readonly containerImage: string | null
        readonly imageDigest: string | null
    } | null>
    readonly insertTask: (
        row: RuntimeAppTaskRecord
    ) => Promise<RuntimeAppTaskRecord>
    readonly getTask: (
        claims: WorkloadAssertionClaims,
        taskId: string
    ) => Promise<RuntimeAppTaskRecord | null>
    readonly updateTask: (
        claims: WorkloadAssertionClaims,
        taskId: string,
        patch: Partial<RuntimeAppTaskRecord>
    ) => Promise<RuntimeAppTaskRecord | null>
    readonly findActivePortLease: (input: {
        readonly nodeId: string
        readonly port: number
        readonly protocol: 'tcp' | 'udp'
    }) => Promise<RuntimePortLeaseRecord | null>
    readonly getPortLease: (
        claims: WorkloadAssertionClaims,
        leaseId: string
    ) => Promise<RuntimePortLeaseRecord | null>
    readonly insertPortLease: (
        row: RuntimePortLeaseRecord
    ) => Promise<RuntimePortLeaseRecord>
    readonly releasePortLease: (
        claims: WorkloadAssertionClaims,
        leaseId: string,
        now: Date
    ) => Promise<RuntimePortLeaseRecord | null>
    readonly gcExpiredPortLeases: (
        now: Date
    ) => Promise<RuntimePortLeaseRecord[]>
    readonly findJobByIdempotencyKey: (
        claims: WorkloadAssertionClaims,
        key: string
    ) => Promise<RuntimeJobRecord | null>
    readonly insertJob: (row: RuntimeJobRecord) => Promise<RuntimeJobRecord>
    readonly getJob: (
        claims: WorkloadAssertionClaims,
        jobId: string
    ) => Promise<RuntimeJobRecord | null>
    readonly getJobById: (jobId: string) => Promise<RuntimeJobRecord | null>
    readonly listJobs: (
        claims: WorkloadAssertionClaims,
        input: {
            readonly status?: RuntimeJobRecord['status']
            readonly limit: number
            readonly offset: number
        }
    ) => Promise<RuntimeJobRecord[]>
    readonly updateJob: (
        claims: WorkloadAssertionClaims | null,
        jobId: string,
        patch: Partial<RuntimeJobRecord>
    ) => Promise<RuntimeJobRecord | null>
    readonly updateJobIfStatus?: (input: {
        readonly jobId: string
        readonly claims: WorkloadAssertionClaims | null
        readonly allowedStatuses: readonly RuntimeJobRecord['status'][]
        readonly patch: Partial<RuntimeJobRecord>
        readonly expiresAtLte?: Date
    }) => Promise<RuntimeJobRecord | null>
    readonly cancelJobIfActive?: (input: {
        readonly jobId: string
        readonly claims: WorkloadAssertionClaims
        readonly now: Date
    }) => Promise<RuntimeJobRecord | null>
    readonly expireJobIfDue?: (input: {
        readonly jobId: string
        readonly now: Date
    }) => Promise<RuntimeJobRecord | null>
    readonly markOpenAttempts: (
        jobId: string,
        patch: {
            readonly status: 'stale' | 'expired' | 'failed'
            readonly finishedAt: Date
            readonly error: string
        }
    ) => Promise<void>
    readonly claimNextJob: (input: {
        readonly workerId: string
        readonly now: Date
        readonly leaseMs: number
    }) => Promise<RuntimeJobRecord | null>
    readonly heartbeatJob: (input: {
        readonly jobId: string
        readonly workerId: string
        readonly now: Date
        readonly leaseMs: number
    }) => Promise<RuntimeJobRecord | null>
    readonly completeJob: (input: {
        readonly jobId: string
        readonly workerId: string
        readonly now: Date
        readonly result: unknown
    }) => Promise<RuntimeJobRecord | null>
    readonly failJob: (input: {
        readonly jobId: string
        readonly workerId: string
        readonly now: Date
        readonly error: string
        readonly permanent?: boolean
        readonly backoffBaseMs?: number
        readonly backoffMaxMs?: number
        readonly result?: unknown
    }) => Promise<RuntimeJobRecord | null>
    readonly recoverExpiredLeases: (
        now: Date,
        options?: {
            readonly limit?: number
            readonly backoffBaseMs?: number
            readonly backoffMaxMs?: number
        }
    ) => Promise<RuntimeJobRecord[]>
    readonly expireJobs: (
        now: Date,
        limit?: number
    ) => Promise<RuntimeJobRecord[]>
    readonly listenJobChanges: (
        onChange: () => void
    ) => Promise<() => Promise<void>>
    readonly findScheduleByName: (
        claims: WorkloadAssertionClaims,
        name: string
    ) => Promise<RuntimeScheduleRecord | null>
    readonly listSchedules: (
        claims: WorkloadAssertionClaims
    ) => Promise<RuntimeScheduleRecord[]>
    readonly getSchedule: (
        claims: WorkloadAssertionClaims,
        scheduleId: string
    ) => Promise<RuntimeScheduleRecord | null>
    readonly insertSchedule: (
        row: RuntimeScheduleRecord
    ) => Promise<RuntimeScheduleRecord>
    readonly updateSchedule: (
        claims: WorkloadAssertionClaims | null,
        scheduleId: string,
        expectedRowVersion: number | null,
        patch: Partial<RuntimeScheduleRecord>
    ) => Promise<RuntimeScheduleRecord | null>
    readonly deleteSchedule: (
        claims: WorkloadAssertionClaims,
        scheduleId: string
    ) => Promise<RuntimeScheduleRecord | null>
    readonly listScheduleRuns: (
        claims: WorkloadAssertionClaims,
        scheduleId: string,
        input: { readonly limit: number; readonly offset: number }
    ) => Promise<RuntimeScheduleRunRecord[]>
    readonly getScheduleRun: (
        claims: WorkloadAssertionClaims,
        scheduleId: string,
        runId: string
    ) => Promise<RuntimeScheduleRunRecord | null>
    readonly insertScheduleRun: (
        row: RuntimeScheduleRunRecord
    ) => Promise<RuntimeScheduleRunRecord>
    readonly updateScheduleRun: (
        runId: string,
        patch: Partial<RuntimeScheduleRunRecord>
    ) => Promise<RuntimeScheduleRunRecord | null>
    readonly updateScheduleRunForJob?: (
        claims: WorkloadAssertionClaims,
        input: {
            readonly scheduleId: string
            readonly runId: string
            readonly jobId: string
        },
        patch: Partial<RuntimeScheduleRunRecord>
    ) => Promise<RuntimeScheduleRunRecord | null>
    readonly listExternalScheduleRuns?: (input: {
        readonly limit: number
    }) => Promise<RuntimeAppScheduleExternalRunPair[]>
    readonly activeScheduleRuns: (
        scheduleId: string
    ) => Promise<RuntimeScheduleRunRecord[]>
    readonly listDueSchedules: (now: Date) => Promise<RuntimeScheduleRecord[]>
    readonly findScheduleRunBySlot?: (
        scheduleId: string,
        scheduledFor: Date
    ) => Promise<RuntimeScheduleRunRecord | null>
    readonly claimDueSchedules?: (input: {
        readonly workerId: string
        readonly now: Date
        readonly leaseMs: number
        readonly limit: number
    }) => Promise<RuntimeScheduleRecord[]>
    readonly releaseScheduleLease?: (
        scheduleId: string,
        workerId: string
    ) => Promise<void>
    readonly insertEvent: (input: {
        readonly scope: RuntimeEventScope
        readonly eventId: string
        readonly type: string
        readonly category: RuntimeAppEventRecord['category']
        readonly source: RuntimeAppEventRecord['source']
        readonly payload: Record<string, unknown>
        readonly publishedAt: Date
    }) => Promise<{
        readonly inserted: boolean
        readonly row: RuntimeAppEventRecord
    }>
    readonly getEventByEventId: (
        eventId: string
    ) => Promise<RuntimeAppEventRecord | null>
    readonly listEventsAfter: (
        scope: Pick<
            RuntimeEventScope,
            'organizationId' | 'serviceId' | 'deploymentId'
        >,
        cursor: { readonly publishedAtMs: number; readonly sequence: string },
        options: {
            readonly limit: number
            readonly category?: RuntimeAppEventRecord['category']
        }
    ) => Promise<RuntimeAppEventRecord[]>
    readonly listRecentEvents: (
        scope: Pick<
            RuntimeEventScope,
            'organizationId' | 'serviceId' | 'deploymentId'
        >,
        options: {
            readonly limit: number
            readonly category?: RuntimeAppEventRecord['category']
        }
    ) => Promise<RuntimeAppEventRecord[]>
    readonly listenEventChanges: (
        onChange: () => void
    ) => Promise<() => Promise<void>>
    readonly recordAudit: (event: RuntimeAppG04AuditEvent) => Promise<void>
}

function mapProcessRow(row: RuntimeAppProcessRow): RuntimeAppProcessRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment ?? '',
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        nodeId: row.nodeId,
        name: row.name,
        image: row.image,
        imageDigest: row.imageDigest,
        command: (row.command as string[]) ?? [],
        spec: row.spec as RuntimeAppProcessRecord['spec'],
        ownershipLabels: (row.ownershipLabels as Record<string, string>) ?? {},
        status: row.status,
        containerId: row.containerId,
        exitCode: row.exitCode,
        restartCount: row.restartCount,
        pidsLimit: row.pidsLimit,
        memoryBytes: row.memoryBytes,
        nanoCpus: row.nanoCpus,
        diskBytes: row.diskBytes,
        logConfig: row.logConfig as RuntimeAppProcessRecord['logConfig'],
        lastError: row.lastError,
        stoppedAt: row.stoppedAt,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function mapPolicyRow(
    row: RuntimeAppProcessPolicyRow
): RuntimeAppProcessPolicy {
    return {
        maxChildren: row.maxChildren,
        createRateLimitPerMinute: row.createRateLimitPerMinute,
        killSwitch: row.killSwitch,
        execEnabled: row.execEnabled,
        execRequiresApproval: row.execRequiresApproval,
        taskCommandAllowlist: Array.isArray(row.taskCommandAllowlist)
            ? (row.taskCommandAllowlist as unknown[]).filter(
                  (entry): entry is string => typeof entry === 'string'
              )
            : null,
        maxCpuNano: row.maxCpuNano,
        maxMemoryBytes: row.maxMemoryBytes,
    }
}

function mapTaskRow(row: RuntimeAppTaskRow): RuntimeAppTaskRecord {
    return {
        taskId: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment ?? '',
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        nodeId: row.nodeId,
        image: row.image,
        imageDigest: row.imageDigest ?? '',
        command: (row.command as string[]) ?? [],
        commandDigest: row.commandDigest,
        status: row.status,
        exitCode: row.exitCode,
        output: row.output ?? '',
        outputTruncated: row.outputTruncated,
        timedOut: row.timedOut,
        timeoutMs: row.timeoutMs,
        ttlSeconds: row.ttlSeconds,
        maxOutputBytes: row.maxOutputBytes,
        containerId: row.containerId,
        error: row.error,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function mapLeaseRow(row: RuntimePortLeaseRow): RuntimePortLeaseRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment ?? '',
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        nodeId: row.nodeId,
        processId: row.processId,
        port: row.port,
        protocol: row.protocol,
        status: row.status,
        reason: row.reason,
        releasedAt: row.releasedAt,
        expiresAt: row.expiresAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function mapJobRow(row: RuntimeJobRow): RuntimeJobRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment ?? '',
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        nodeId: row.nodeId,
        name: row.name,
        payload: (row.payload as Record<string, unknown>) ?? {},
        idempotencyKey: row.idempotencyKey,
        status: row.status,
        attempts: row.attempts,
        maxAttempts: row.maxAttempts,
        timeoutMs: row.timeoutMs,
        ttlSeconds: row.ttlSeconds,
        runAt: row.runAt,
        expiresAt: row.expiresAt,
        leaseOwner: row.leaseOwner,
        leaseExpiresAt: row.leaseExpiresAt,
        heartbeatAt: row.heartbeatAt,
        result: row.result,
        error: row.error,
        cancelledAt: row.cancelledAt,
        completedAt: row.completedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function mapAttemptRow(row: RuntimeJobAttemptRow): RuntimeJobAttemptRecord {
    return {
        id: row.id,
        jobId: row.jobId,
        organizationId: row.organizationId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        attemptNumber: row.attemptNumber,
        workerId: row.workerId,
        status: row.status,
        leasedAt: row.leasedAt,
        heartbeatAt: row.heartbeatAt,
        leaseExpiresAt: row.leaseExpiresAt,
        finishedAt: row.finishedAt,
        result: row.result,
        error: row.error,
        createdAt: row.createdAt,
    }
}

function mapScheduleRow(row: RuntimeAppScheduleRow): RuntimeScheduleRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment ?? '',
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        name: row.name,
        description: row.description,
        kind: row.kind,
        expression: row.expression,
        timezone: row.timezone,
        overlap: row.overlap,
        command: (row.command as string[]) ?? [],
        placement: row.placement,
        enabled: row.enabled,
        rowVersion: row.rowVersion,
        pausedAt: row.pausedAt,
        pausedBy: row.pausedBy,
        lastRunAt: row.lastRunAt,
        nextRunAt: row.nextRunAt,
        runCount: row.runCount,
        dispatchLeaseOwner: row.dispatchLeaseOwner ?? null,
        dispatchLeaseExpiresAt: row.dispatchLeaseExpiresAt ?? null,
        externalClusterId: row.externalClusterId ?? '',
        externalNamespace: row.externalNamespace ?? '',
        externalDatacenter: row.externalDatacenter ?? '',
        externalJobName: row.externalJobName ?? '',
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function mapScheduleRunRow(
    row: RuntimeAppScheduleRunRow
): RuntimeScheduleRunRecord {
    return {
        id: row.id,
        scheduleId: row.scheduleId,
        organizationId: row.organizationId,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        environment: row.environment ?? '',
        trigger: row.trigger,
        actorType: row.actorType,
        actorId: row.actorId,
        status: row.status,
        jobId: row.jobId,
        scheduledFor: row.scheduledFor,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        error: row.error,
        externalProvider: row.externalProvider ?? null,
        externalClusterId: row.externalClusterId ?? '',
        externalNamespace: row.externalNamespace ?? '',
        externalName: row.externalName ?? null,
        externalUid: row.externalUid ?? null,
        externalStatus: row.externalStatus ?? null,
        specHash: row.specHash ?? null,
        refusalCode: row.refusalCode ?? null,
        dependency: row.dependency ?? null,
        manualPath: row.manualPath ?? null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function scheduleRunPatchValues(
    patch: Partial<RuntimeScheduleRunRecord>
): Record<string, unknown> {
    const values: Record<string, unknown> = {
        updatedAt: patch.updatedAt ?? new Date(),
    }
    if (patch.status !== undefined) values.status = patch.status
    if (patch.jobId !== undefined) values.jobId = patch.jobId
    if (patch.scheduledFor !== undefined)
        values.scheduledFor = patch.scheduledFor
    if (patch.startedAt !== undefined) values.startedAt = patch.startedAt
    if (patch.finishedAt !== undefined) values.finishedAt = patch.finishedAt
    if (patch.error !== undefined) values.error = patch.error
    if (patch.actorId !== undefined) values.actorId = patch.actorId
    if (patch.trigger !== undefined) values.trigger = patch.trigger
    if (patch.actorType !== undefined) values.actorType = patch.actorType
    if (patch.externalProvider !== undefined)
        values.externalProvider = patch.externalProvider
    if (patch.externalClusterId !== undefined)
        values.externalClusterId = patch.externalClusterId
    if (patch.externalNamespace !== undefined)
        values.externalNamespace = patch.externalNamespace
    if (patch.externalName !== undefined)
        values.externalName = patch.externalName
    if (patch.externalUid !== undefined) values.externalUid = patch.externalUid
    if (patch.externalStatus !== undefined)
        values.externalStatus = patch.externalStatus
    if (patch.specHash !== undefined) values.specHash = patch.specHash
    if (patch.refusalCode !== undefined) values.refusalCode = patch.refusalCode
    if (patch.dependency !== undefined) values.dependency = patch.dependency
    if (patch.manualPath !== undefined) values.manualPath = patch.manualPath
    return values
}

function mapEventRow(row: RuntimeAppEventRow): RuntimeAppEventRecord {
    return {
        sequence: Number(row.sequence),
        eventId: row.eventId,
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment ?? '',
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        nodeId: row.nodeId,
        type: row.type,
        category: row.category,
        source: row.source,
        payload: (row.payload as Record<string, unknown>) ?? {},
        publishedAt: row.publishedAt,
        createdAt: row.createdAt,
    }
}

/** Live Drizzle repository for G04 processes, leases, jobs, tasks, schedules, events and audit. */
export class RuntimeAppG04Repository extends Context.Service<
    RuntimeAppG04Repository,
    RuntimeAppG04RepositoryShape
>()('runtime/RuntimeAppG04Repository') {
    static readonly live = class RuntimeAppG04RepositoryImpl implements RuntimeAppG04RepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        async ensureProcessPolicy(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppProcessPolicy> {
            const scope = and(
                eq(
                    runtimeAppProcessPolicies.organizationId,
                    claims.organizationId
                ),
                eq(runtimeAppProcessPolicies.serviceId, claims.serviceId),
                eq(runtimeAppProcessPolicies.deploymentId, claims.deploymentId),
                eq(runtimeAppProcessPolicies.workloadId, claims.sub)
            )
            const existing = await this.db
                .select()
                .from(runtimeAppProcessPolicies)
                .where(scope)
                .limit(1)
            if (existing[0] !== undefined) return mapPolicyRow(existing[0])
            await this.db
                .insert(runtimeAppProcessPolicies)
                .values({
                    organizationId: claims.organizationId,
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    serviceId: claims.serviceId,
                    deploymentId: claims.deploymentId,
                    workloadId: claims.sub,
                    ...RUNTIME_APP_PROCESS_DEFAULT_POLICY,
                })
                .onConflictDoNothing()
            const rows = await this.db
                .select()
                .from(runtimeAppProcessPolicies)
                .where(scope)
                .limit(1)
            return rows[0] !== undefined
                ? mapPolicyRow(rows[0])
                : { ...RUNTIME_APP_PROCESS_DEFAULT_POLICY }
        }

        async findProcessByName(
            claims: WorkloadAssertionClaims,
            name: string
        ): Promise<RuntimeAppProcessRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppProcesses)
                .where(
                    and(
                        eq(
                            runtimeAppProcesses.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppProcesses.serviceId, claims.serviceId),
                        eq(
                            runtimeAppProcesses.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppProcesses.workloadId, claims.sub),
                        eq(runtimeAppProcesses.name, name)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapProcessRow(rows[0])
        }

        async countActiveProcesses(
            claims: WorkloadAssertionClaims
        ): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppProcesses)
                .where(
                    and(
                        eq(
                            runtimeAppProcesses.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppProcesses.serviceId, claims.serviceId),
                        eq(
                            runtimeAppProcesses.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppProcesses.workloadId, claims.sub),
                        sql`${runtimeAppProcesses.status} IN ('starting', 'running')`
                    )
                )
            return Number(rows[0]?.count ?? 0)
        }

        async countRecentProcessCreates(
            claims: WorkloadAssertionClaims,
            since: Date
        ): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppProcesses)
                .where(
                    and(
                        eq(
                            runtimeAppProcesses.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppProcesses.serviceId, claims.serviceId),
                        eq(
                            runtimeAppProcesses.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppProcesses.workloadId, claims.sub),
                        sql`${runtimeAppProcesses.createdAt} >= ${since.toISOString()}`
                    )
                )
            return Number(rows[0]?.count ?? 0)
        }

        async listProcesses(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeAppProcessRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppProcesses)
                .where(
                    and(
                        eq(
                            runtimeAppProcesses.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppProcesses.serviceId, claims.serviceId),
                        eq(
                            runtimeAppProcesses.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppProcesses.workloadId, claims.sub)
                    )
                )
                .orderBy(
                    desc(runtimeAppProcesses.createdAt),
                    asc(runtimeAppProcesses.id)
                )
            return rows.map(mapProcessRow)
        }

        async listAllProcessRows(): Promise<RuntimeAppProcessRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppProcesses)
                .orderBy(asc(runtimeAppProcesses.createdAt))
            return rows.map(mapProcessRow)
        }

        async getProcess(
            claims: WorkloadAssertionClaims,
            processId: string
        ): Promise<RuntimeAppProcessRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppProcesses)
                .where(
                    and(
                        eq(runtimeAppProcesses.id, processId),
                        eq(
                            runtimeAppProcesses.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppProcesses.serviceId, claims.serviceId),
                        eq(
                            runtimeAppProcesses.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppProcesses.workloadId, claims.sub)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapProcessRow(rows[0])
        }

        async insertProcess(
            row: RuntimeAppProcessRecord
        ): Promise<RuntimeAppProcessRecord> {
            const rows = await this.db
                .insert(runtimeAppProcesses)
                .values({
                    id: row.id,
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    environment: row.environment,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    workloadId: row.workloadId,
                    nodeId: row.nodeId,
                    name: row.name,
                    image: row.image,
                    imageDigest: row.imageDigest,
                    command: row.command,
                    spec: row.spec,
                    ownershipLabels: row.ownershipLabels,
                    status: row.status,
                    containerId: row.containerId,
                    exitCode: row.exitCode,
                    restartCount: row.restartCount,
                    pidsLimit: row.pidsLimit,
                    memoryBytes: row.memoryBytes,
                    nanoCpus: row.nanoCpus,
                    diskBytes: row.diskBytes,
                    logConfig: row.logConfig,
                    lastError: row.lastError,
                    stoppedAt: row.stoppedAt,
                    expiresAt: row.expiresAt,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning()
            return mapProcessRow(rows[0]!)
        }

        async updateProcess(
            claims: WorkloadAssertionClaims,
            processId: string,
            patch: Partial<RuntimeAppProcessRecord>
        ): Promise<RuntimeAppProcessRecord | null> {
            const {
                id: _id,
                organizationId: _org,
                serviceId: _svc,
                deploymentId: _dep,
                workloadId: _wl,
                ...rest
            } = patch
            const values: Record<string, unknown> = {
                ...rest,
                updatedAt: patch.updatedAt ?? new Date(),
            }
            for (const key of Object.keys(values)) {
                if (values[key] === undefined) delete values[key]
            }
            const rows = await this.db
                .update(runtimeAppProcesses)
                .set(values as never)
                .where(
                    and(
                        eq(runtimeAppProcesses.id, processId),
                        eq(
                            runtimeAppProcesses.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppProcesses.serviceId, claims.serviceId),
                        eq(
                            runtimeAppProcesses.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppProcesses.workloadId, claims.sub)
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapProcessRow(rows[0])
        }

        async workloadImage(claims: WorkloadAssertionClaims): Promise<{
            readonly containerImage: string | null
            readonly imageDigest: string | null
        } | null> {
            const rows = await this.db
                .select({
                    containerImage: deployments.containerImage,
                    imageDigest: deployments.imageDigest,
                })
                .from(deployments)
                .where(
                    and(
                        eq(deployments.id, claims.deploymentId),
                        eq(deployments.organizationId, claims.organizationId),
                        eq(deployments.serviceId, claims.serviceId)
                    )
                )
                .limit(1)
            return rows[0] ?? null
        }

        async insertTask(
            row: RuntimeAppTaskRecord
        ): Promise<RuntimeAppTaskRecord> {
            const rows = await this.db
                .insert(runtimeAppTasks)
                .values({
                    id: row.taskId,
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    environment: row.environment,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    workloadId: row.workloadId,
                    nodeId: row.nodeId,
                    image: row.image,
                    imageDigest: row.imageDigest,
                    command: row.command,
                    commandDigest: row.commandDigest,
                    status: row.status,
                    exitCode: row.exitCode,
                    output: row.output,
                    outputTruncated: row.outputTruncated,
                    timedOut: row.timedOut,
                    timeoutMs: row.timeoutMs,
                    ttlSeconds: row.ttlSeconds,
                    maxOutputBytes: row.maxOutputBytes,
                    containerId: row.containerId,
                    error: row.error,
                    startedAt: row.startedAt,
                    finishedAt: row.finishedAt,
                    expiresAt: row.expiresAt,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning()
            return mapTaskRow(rows[0]!)
        }

        async getTask(
            claims: WorkloadAssertionClaims,
            taskId: string
        ): Promise<RuntimeAppTaskRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppTasks)
                .where(
                    and(
                        eq(runtimeAppTasks.id, taskId),
                        eq(
                            runtimeAppTasks.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppTasks.serviceId, claims.serviceId),
                        eq(runtimeAppTasks.deploymentId, claims.deploymentId),
                        eq(runtimeAppTasks.workloadId, claims.sub)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapTaskRow(rows[0])
        }

        async updateTask(
            claims: WorkloadAssertionClaims,
            taskId: string,
            patch: Partial<RuntimeAppTaskRecord>
        ): Promise<RuntimeAppTaskRecord | null> {
            const values: Record<string, unknown> = {
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            }
            delete values.taskId
            delete values.organizationId
            delete values.serviceId
            delete values.deploymentId
            delete values.workloadId
            for (const key of Object.keys(values)) {
                if (values[key] === undefined) delete values[key]
            }
            const rows = await this.db
                .update(runtimeAppTasks)
                .set(values as never)
                .where(
                    and(
                        eq(runtimeAppTasks.id, taskId),
                        eq(
                            runtimeAppTasks.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppTasks.serviceId, claims.serviceId),
                        eq(runtimeAppTasks.deploymentId, claims.deploymentId),
                        eq(runtimeAppTasks.workloadId, claims.sub)
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapTaskRow(rows[0])
        }

        async findActivePortLease(input: {
            readonly nodeId: string
            readonly port: number
            readonly protocol: 'tcp' | 'udp'
        }): Promise<RuntimePortLeaseRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimePortLeases)
                .where(
                    and(
                        eq(runtimePortLeases.status, 'active'),
                        eq(runtimePortLeases.nodeId, input.nodeId),
                        eq(runtimePortLeases.port, input.port),
                        eq(runtimePortLeases.protocol, input.protocol)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapLeaseRow(rows[0])
        }

        async getPortLease(
            claims: WorkloadAssertionClaims,
            leaseId: string
        ): Promise<RuntimePortLeaseRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimePortLeases)
                .where(
                    and(
                        eq(runtimePortLeases.id, leaseId),
                        eq(
                            runtimePortLeases.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimePortLeases.serviceId, claims.serviceId),
                        eq(runtimePortLeases.deploymentId, claims.deploymentId),
                        eq(runtimePortLeases.workloadId, claims.sub)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapLeaseRow(rows[0])
        }

        async insertPortLease(
            row: RuntimePortLeaseRecord
        ): Promise<RuntimePortLeaseRecord> {
            const rows = await this.db
                .insert(runtimePortLeases)
                .values({
                    id: row.id,
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    environment: row.environment,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    workloadId: row.workloadId,
                    nodeId: row.nodeId,
                    processId: row.processId,
                    port: row.port,
                    protocol: row.protocol,
                    status: row.status,
                    reason: row.reason,
                    releasedAt: row.releasedAt,
                    expiresAt: row.expiresAt,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning()
            return mapLeaseRow(rows[0]!)
        }

        async releasePortLease(
            claims: WorkloadAssertionClaims,
            leaseId: string,
            now: Date
        ): Promise<RuntimePortLeaseRecord | null> {
            const rows = await this.db
                .update(runtimePortLeases)
                .set({ status: 'released', releasedAt: now, updatedAt: now })
                .where(
                    and(
                        eq(runtimePortLeases.id, leaseId),
                        eq(
                            runtimePortLeases.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimePortLeases.serviceId, claims.serviceId),
                        eq(runtimePortLeases.deploymentId, claims.deploymentId),
                        eq(runtimePortLeases.workloadId, claims.sub),
                        eq(runtimePortLeases.status, 'active')
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapLeaseRow(rows[0])
        }

        async gcExpiredPortLeases(
            now: Date
        ): Promise<RuntimePortLeaseRecord[]> {
            const rows = await this.db
                .update(runtimePortLeases)
                .set({ status: 'expired', releasedAt: now, updatedAt: now })
                .where(
                    and(
                        eq(runtimePortLeases.status, 'active'),
                        lte(runtimePortLeases.expiresAt, now)
                    )
                )
                .returning()
            return rows.map(mapLeaseRow)
        }

        async findJobByIdempotencyKey(
            claims: WorkloadAssertionClaims,
            key: string
        ): Promise<RuntimeJobRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeJobs)
                .where(
                    and(
                        eq(runtimeJobs.organizationId, claims.organizationId),
                        eq(runtimeJobs.serviceId, claims.serviceId),
                        eq(runtimeJobs.deploymentId, claims.deploymentId),
                        eq(runtimeJobs.idempotencyKey, key)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapJobRow(rows[0])
        }

        async insertJob(row: RuntimeJobRecord): Promise<RuntimeJobRecord> {
            const rows = await this.db
                .insert(runtimeJobs)
                .values({
                    id: row.id,
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    environment: row.environment,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    workloadId: row.workloadId,
                    nodeId: row.nodeId,
                    name: row.name,
                    payload: row.payload,
                    idempotencyKey: row.idempotencyKey,
                    status: row.status,
                    attempts: row.attempts,
                    maxAttempts: row.maxAttempts,
                    timeoutMs: row.timeoutMs,
                    ttlSeconds: row.ttlSeconds,
                    runAt: row.runAt,
                    expiresAt: row.expiresAt,
                    leaseOwner: row.leaseOwner,
                    leaseExpiresAt: row.leaseExpiresAt,
                    heartbeatAt: row.heartbeatAt,
                    result: row.result,
                    error: row.error,
                    cancelledAt: row.cancelledAt,
                    completedAt: row.completedAt,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning()
            return mapJobRow(rows[0]!)
        }

        async getJob(
            claims: WorkloadAssertionClaims,
            jobId: string
        ): Promise<RuntimeJobRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeJobs)
                .where(
                    and(
                        eq(runtimeJobs.id, jobId),
                        eq(runtimeJobs.organizationId, claims.organizationId),
                        eq(runtimeJobs.serviceId, claims.serviceId),
                        eq(runtimeJobs.deploymentId, claims.deploymentId),
                        eq(runtimeJobs.workloadId, claims.sub)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapJobRow(rows[0])
        }

        async getJobById(jobId: string): Promise<RuntimeJobRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeJobs)
                .where(eq(runtimeJobs.id, jobId))
                .limit(1)
            return rows[0] === undefined ? null : mapJobRow(rows[0])
        }

        async listJobs(
            claims: WorkloadAssertionClaims,
            input: {
                readonly status?: RuntimeJobRecord['status']
                readonly limit: number
                readonly offset: number
            }
        ): Promise<RuntimeJobRecord[]> {
            const filters = [
                eq(runtimeJobs.organizationId, claims.organizationId),
                eq(runtimeJobs.serviceId, claims.serviceId),
                eq(runtimeJobs.deploymentId, claims.deploymentId),
                eq(runtimeJobs.workloadId, claims.sub),
            ]
            if (input.status !== undefined) {
                filters.push(eq(runtimeJobs.status, input.status))
            }
            const rows = await this.db
                .select()
                .from(runtimeJobs)
                .where(and(...filters))
                .orderBy(desc(runtimeJobs.createdAt), desc(runtimeJobs.id))
                .limit(input.limit)
                .offset(input.offset)
            return rows.map(mapJobRow)
        }

        async updateJob(
            claims: WorkloadAssertionClaims | null,
            jobId: string,
            patch: Partial<RuntimeJobRecord>
        ): Promise<RuntimeJobRecord | null> {
            const values: Record<string, unknown> = {
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            }
            delete values.id
            delete values.organizationId
            delete values.serviceId
            delete values.deploymentId
            delete values.workloadId
            for (const key of Object.keys(values)) {
                if (values[key] === undefined) delete values[key]
            }
            const filters = [eq(runtimeJobs.id, jobId)]
            if (claims !== null) {
                filters.push(
                    eq(runtimeJobs.organizationId, claims.organizationId),
                    eq(runtimeJobs.serviceId, claims.serviceId),
                    eq(runtimeJobs.deploymentId, claims.deploymentId),
                    eq(runtimeJobs.workloadId, claims.sub)
                )
            }
            const rows = await this.db
                .update(runtimeJobs)
                .set(values as never)
                .where(and(...filters))
                .returning()
            return rows[0] === undefined ? null : mapJobRow(rows[0])
        }

        private jobPatchValues(
            patch: Partial<RuntimeJobRecord>
        ): Record<string, unknown> {
            const values: Record<string, unknown> = {
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            }
            delete values.id
            delete values.organizationId
            delete values.serviceId
            delete values.deploymentId
            delete values.workloadId
            for (const key of Object.keys(values)) {
                if (values[key] === undefined) delete values[key]
            }
            return values
        }

        async updateJobIfStatus(input: {
            readonly jobId: string
            readonly claims: WorkloadAssertionClaims | null
            readonly allowedStatuses: readonly RuntimeJobRecord['status'][]
            readonly patch: Partial<RuntimeJobRecord>
            readonly expiresAtLte?: Date
        }): Promise<RuntimeJobRecord | null> {
            if (input.allowedStatuses.length === 0) return null
            const filters = [
                eq(runtimeJobs.id, input.jobId),
                inArray(runtimeJobs.status, [...input.allowedStatuses]),
            ]
            if (input.claims !== null) {
                filters.push(
                    eq(runtimeJobs.organizationId, input.claims.organizationId),
                    eq(runtimeJobs.serviceId, input.claims.serviceId),
                    eq(runtimeJobs.deploymentId, input.claims.deploymentId),
                    eq(runtimeJobs.workloadId, input.claims.sub)
                )
            }
            if (input.expiresAtLte !== undefined) {
                filters.push(lte(runtimeJobs.expiresAt, input.expiresAtLte))
            }
            const rows = await this.db
                .update(runtimeJobs)
                .set(this.jobPatchValues(input.patch) as never)
                .where(and(...filters))
                .returning()
            return rows[0] === undefined ? null : mapJobRow(rows[0])
        }

        async cancelJobIfActive(input: {
            readonly jobId: string
            readonly claims: WorkloadAssertionClaims
            readonly now: Date
        }): Promise<RuntimeJobRecord | null> {
            return this.db.transaction(async (tx) => {
                const rows = await tx
                    .update(runtimeJobs)
                    .set({
                        status: 'cancelled',
                        cancelledAt: input.now,
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        updatedAt: input.now,
                    })
                    .where(
                        and(
                            eq(runtimeJobs.id, input.jobId),
                            eq(
                                runtimeJobs.organizationId,
                                input.claims.organizationId
                            ),
                            eq(runtimeJobs.serviceId, input.claims.serviceId),
                            eq(
                                runtimeJobs.deploymentId,
                                input.claims.deploymentId
                            ),
                            eq(runtimeJobs.workloadId, input.claims.sub),
                            inArray(runtimeJobs.status, ['queued', 'leased'])
                        )
                    )
                    .returning()
                const row = rows[0]
                if (row === undefined) return null
                await tx
                    .update(runtimeJobAttempts)
                    .set({
                        status: 'stale',
                        finishedAt: input.now,
                        error: 'cancelled',
                    })
                    .where(
                        and(
                            eq(runtimeJobAttempts.jobId, input.jobId),
                            eq(runtimeJobAttempts.status, 'leased')
                        )
                    )
                return mapJobRow(row)
            })
        }

        async expireJobIfDue(input: {
            readonly jobId: string
            readonly now: Date
        }): Promise<RuntimeJobRecord | null> {
            return this.db.transaction(async (tx) => {
                const rows = await tx
                    .update(runtimeJobs)
                    .set({
                        status: 'failed',
                        error: 'ttl_expired',
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        heartbeatAt: null,
                        completedAt: input.now,
                        updatedAt: input.now,
                    })
                    .where(
                        and(
                            eq(runtimeJobs.id, input.jobId),
                            inArray(runtimeJobs.status, ['queued', 'leased']),
                            lte(runtimeJobs.expiresAt, input.now)
                        )
                    )
                    .returning()
                const row = rows[0]
                if (row === undefined) return null
                await tx
                    .update(runtimeJobAttempts)
                    .set({
                        status: 'expired',
                        finishedAt: input.now,
                        error: 'ttl_expired',
                    })
                    .where(
                        and(
                            eq(runtimeJobAttempts.jobId, input.jobId),
                            eq(runtimeJobAttempts.status, 'leased')
                        )
                    )
                return mapJobRow(row)
            })
        }

        async markOpenAttempts(
            jobId: string,
            patch: {
                readonly status: 'stale' | 'expired' | 'failed'
                readonly finishedAt: Date
                readonly error: string
            }
        ): Promise<void> {
            await this.db
                .update(runtimeJobAttempts)
                .set({
                    status: patch.status,
                    finishedAt: patch.finishedAt,
                    error: patch.error,
                })
                .where(
                    and(
                        eq(runtimeJobAttempts.jobId, jobId),
                        eq(runtimeJobAttempts.status, 'leased')
                    )
                )
        }

        async claimNextJob(input: {
            readonly workerId: string
            readonly now: Date
            readonly leaseMs: number
        }): Promise<RuntimeJobRecord | null> {
            return this.db.transaction(async (tx) => {
                const candidates = await tx
                    .select()
                    .from(runtimeJobs)
                    .where(
                        and(
                            eq(runtimeJobs.status, 'queued'),
                            lte(runtimeJobs.runAt, input.now),
                            gt(runtimeJobs.expiresAt, input.now)
                        )
                    )
                    .orderBy(asc(runtimeJobs.runAt), asc(runtimeJobs.createdAt))
                    .limit(1)
                    .for('update', { skipLocked: true })
                const candidate = candidates[0]
                if (candidate === undefined) return null
                const attempts = candidate.attempts + 1
                const leaseExpiresAt = new Date(
                    input.now.getTime() + input.leaseMs
                )
                const updated = await tx
                    .update(runtimeJobs)
                    .set({
                        status: 'leased',
                        attempts,
                        leaseOwner: input.workerId,
                        leaseExpiresAt,
                        heartbeatAt: input.now,
                        updatedAt: input.now,
                    })
                    .where(eq(runtimeJobs.id, candidate.id))
                    .returning()
                await tx.insert(runtimeJobAttempts).values({
                    jobId: candidate.id,
                    organizationId: candidate.organizationId,
                    serviceId: candidate.serviceId,
                    deploymentId: candidate.deploymentId,
                    attemptNumber: attempts,
                    workerId: input.workerId,
                    status: 'leased',
                    leasedAt: input.now,
                    heartbeatAt: input.now,
                    leaseExpiresAt,
                    createdAt: input.now,
                })
                return updated[0] === undefined ? null : mapJobRow(updated[0])
            })
        }

        async heartbeatJob(input: {
            readonly jobId: string
            readonly workerId: string
            readonly now: Date
            readonly leaseMs: number
        }): Promise<RuntimeJobRecord | null> {
            return this.db.transaction(async (tx) => {
                const leaseExpiresAt = new Date(
                    input.now.getTime() + input.leaseMs
                )
                const rows = await tx
                    .update(runtimeJobs)
                    .set({
                        heartbeatAt: input.now,
                        leaseExpiresAt,
                        updatedAt: input.now,
                    })
                    .where(
                        and(
                            eq(runtimeJobs.id, input.jobId),
                            eq(runtimeJobs.status, 'leased'),
                            eq(runtimeJobs.leaseOwner, input.workerId),
                            gt(runtimeJobs.leaseExpiresAt, input.now)
                        )
                    )
                    .returning()
                const job = rows[0]
                if (job === undefined) return null
                await tx
                    .update(runtimeJobAttempts)
                    .set({ heartbeatAt: input.now, leaseExpiresAt })
                    .where(
                        and(
                            eq(runtimeJobAttempts.jobId, input.jobId),
                            eq(runtimeJobAttempts.workerId, input.workerId),
                            eq(runtimeJobAttempts.attemptNumber, job.attempts),
                            eq(runtimeJobAttempts.status, 'leased')
                        )
                    )
                return mapJobRow(job)
            })
        }

        async completeJob(input: {
            readonly jobId: string
            readonly workerId: string
            readonly now: Date
            readonly result: unknown
        }): Promise<RuntimeJobRecord | null> {
            return this.db.transaction(async (tx) => {
                const rows = await tx
                    .update(runtimeJobs)
                    .set({
                        status: 'completed',
                        result: input.result,
                        completedAt: input.now,
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        updatedAt: input.now,
                    })
                    .where(
                        and(
                            eq(runtimeJobs.id, input.jobId),
                            eq(runtimeJobs.status, 'leased'),
                            eq(runtimeJobs.leaseOwner, input.workerId),
                            gt(runtimeJobs.leaseExpiresAt, input.now)
                        )
                    )
                    .returning()
                const job = rows[0]
                if (job === undefined) return null
                await tx
                    .update(runtimeJobAttempts)
                    .set({
                        status: 'completed',
                        finishedAt: input.now,
                        result: input.result,
                    })
                    .where(
                        and(
                            eq(runtimeJobAttempts.jobId, input.jobId),
                            eq(runtimeJobAttempts.workerId, input.workerId),
                            eq(runtimeJobAttempts.attemptNumber, job.attempts),
                            eq(runtimeJobAttempts.status, 'leased')
                        )
                    )
                return mapJobRow(job)
            })
        }

        async failJob(input: {
            readonly jobId: string
            readonly workerId: string
            readonly now: Date
            readonly error: string
            readonly permanent?: boolean
            readonly backoffBaseMs?: number
            readonly backoffMaxMs?: number
            readonly result?: unknown
        }): Promise<RuntimeJobRecord | null> {
            return this.db.transaction(async (tx) => {
                const currentRows = await tx
                    .select()
                    .from(runtimeJobs)
                    .where(
                        and(
                            eq(runtimeJobs.id, input.jobId),
                            eq(runtimeJobs.status, 'leased'),
                            eq(runtimeJobs.leaseOwner, input.workerId),
                            gt(runtimeJobs.leaseExpiresAt, input.now)
                        )
                    )
                    .limit(1)
                    .for('update')
                const current = currentRows[0]
                if (current === undefined) return null
                const retry =
                    input.permanent !== true &&
                    current.attempts < current.maxAttempts
                const runAt = retry
                    ? new Date(
                          input.now.getTime() +
                              computeJobBackoffMs(
                                  current.attempts,
                                  input.backoffBaseMs,
                                  input.backoffMaxMs
                              )
                      )
                    : current.runAt
                const rows = await tx
                    .update(runtimeJobs)
                    .set({
                        status: retry ? 'queued' : 'failed',
                        error: input.error,
                        leaseOwner: null,
                        leaseExpiresAt: null,
                        heartbeatAt: null,
                        runAt,
                        result: retry ? current.result : (input.result ?? null),
                        completedAt: retry ? null : input.now,
                        updatedAt: input.now,
                    })
                    .where(
                        and(
                            eq(runtimeJobs.id, input.jobId),
                            eq(runtimeJobs.status, 'leased'),
                            eq(runtimeJobs.leaseOwner, input.workerId),
                            gt(runtimeJobs.leaseExpiresAt, input.now)
                        )
                    )
                    .returning()
                const job = rows[0]
                if (job === undefined) return null
                await tx
                    .update(runtimeJobAttempts)
                    .set({
                        status: 'failed',
                        finishedAt: input.now,
                        error: input.error,
                        result: input.result ?? null,
                    })
                    .where(
                        and(
                            eq(runtimeJobAttempts.jobId, input.jobId),
                            eq(runtimeJobAttempts.workerId, input.workerId),
                            eq(
                                runtimeJobAttempts.attemptNumber,
                                current.attempts
                            ),
                            eq(runtimeJobAttempts.status, 'leased')
                        )
                    )
                return mapJobRow(job)
            })
        }

        async recoverExpiredLeases(
            now: Date,
            options: {
                readonly limit?: number
                readonly backoffBaseMs?: number
                readonly backoffMaxMs?: number
            } = {}
        ): Promise<RuntimeJobRecord[]> {
            const limit = clampJobBatchLimit(
                options.limit,
                RUNTIME_APP_JOBS_RECOVER_LIMIT_DEFAULT
            )
            return this.db.transaction(async (tx) => {
                const expired = await tx
                    .select()
                    .from(runtimeJobs)
                    .where(
                        and(
                            eq(runtimeJobs.status, 'leased'),
                            lte(runtimeJobs.leaseExpiresAt, now)
                        )
                    )
                    .orderBy(asc(runtimeJobs.leaseExpiresAt))
                    .limit(limit)
                    .for('update', { skipLocked: true })
                const recovered: RuntimeJobRecord[] = []
                for (const job of expired) {
                    const ttlExpired = job.expiresAt.getTime() <= now.getTime()
                    const attemptError = ttlExpired
                        ? 'ttl_expired'
                        : 'lease_expired'
                    await tx
                        .update(runtimeJobAttempts)
                        .set({
                            status: 'expired',
                            finishedAt: now,
                            error: attemptError,
                        })
                        .where(
                            and(
                                eq(runtimeJobAttempts.jobId, job.id),
                                eq(runtimeJobAttempts.status, 'leased')
                            )
                        )
                    const retry = !ttlExpired && job.attempts < job.maxAttempts
                    const runAt = retry
                        ? new Date(
                              now.getTime() +
                                  computeJobBackoffMs(
                                      job.attempts,
                                      options.backoffBaseMs,
                                      options.backoffMaxMs
                                  )
                          )
                        : job.runAt
                    const rows = await tx
                        .update(runtimeJobs)
                        .set({
                            status: retry ? 'queued' : 'failed',
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            heartbeatAt: null,
                            runAt,
                            error: ttlExpired ? 'ttl_expired' : 'lease_expired',
                            completedAt: retry ? null : now,
                            updatedAt: now,
                        })
                        .where(eq(runtimeJobs.id, job.id))
                        .returning()
                    if (rows[0] !== undefined)
                        recovered.push(mapJobRow(rows[0]))
                }
                return recovered
            })
        }

        async expireJobs(
            now: Date,
            limitInput?: number
        ): Promise<RuntimeJobRecord[]> {
            const limit = clampJobBatchLimit(
                limitInput,
                RUNTIME_APP_JOBS_RECOVER_LIMIT_DEFAULT
            )
            return this.db.transaction(async (tx) => {
                const active = await tx
                    .select()
                    .from(runtimeJobs)
                    .where(
                        and(
                            inArray(runtimeJobs.status, ['queued', 'leased']),
                            lte(runtimeJobs.expiresAt, now)
                        )
                    )
                    .orderBy(asc(runtimeJobs.expiresAt))
                    .limit(limit)
                    .for('update', { skipLocked: true })
                const expired: RuntimeJobRecord[] = []
                for (const job of active) {
                    await tx
                        .update(runtimeJobAttempts)
                        .set({
                            status: 'expired',
                            finishedAt: now,
                            error: 'ttl_expired',
                        })
                        .where(
                            and(
                                eq(runtimeJobAttempts.jobId, job.id),
                                eq(runtimeJobAttempts.status, 'leased')
                            )
                        )
                    const rows = await tx
                        .update(runtimeJobs)
                        .set({
                            status: 'failed',
                            error: 'ttl_expired',
                            leaseOwner: null,
                            leaseExpiresAt: null,
                            heartbeatAt: null,
                            completedAt: now,
                            updatedAt: now,
                        })
                        .where(eq(runtimeJobs.id, job.id))
                        .returning()
                    if (rows[0] !== undefined) expired.push(mapJobRow(rows[0]))
                }
                return expired
            })
        }

        async findScheduleByName(
            claims: WorkloadAssertionClaims,
            name: string
        ): Promise<RuntimeScheduleRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppSchedules)
                .where(
                    and(
                        eq(
                            runtimeAppSchedules.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppSchedules.serviceId, claims.serviceId),
                        eq(
                            runtimeAppSchedules.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppSchedules.workloadId, claims.sub),
                        eq(runtimeAppSchedules.name, name)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapScheduleRow(rows[0])
        }

        async listSchedules(
            claims: WorkloadAssertionClaims
        ): Promise<RuntimeScheduleRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppSchedules)
                .where(
                    and(
                        eq(
                            runtimeAppSchedules.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppSchedules.serviceId, claims.serviceId),
                        eq(
                            runtimeAppSchedules.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppSchedules.workloadId, claims.sub)
                    )
                )
                .orderBy(
                    asc(runtimeAppSchedules.name),
                    asc(runtimeAppSchedules.id)
                )
            return rows.map(mapScheduleRow)
        }

        async getSchedule(
            claims: WorkloadAssertionClaims,
            scheduleId: string
        ): Promise<RuntimeScheduleRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppSchedules)
                .where(
                    and(
                        eq(runtimeAppSchedules.id, scheduleId),
                        eq(
                            runtimeAppSchedules.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppSchedules.serviceId, claims.serviceId),
                        eq(
                            runtimeAppSchedules.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppSchedules.workloadId, claims.sub)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapScheduleRow(rows[0])
        }

        async insertSchedule(
            row: RuntimeScheduleRecord
        ): Promise<RuntimeScheduleRecord> {
            const rows = await this.db
                .insert(runtimeAppSchedules)
                .values({
                    id: row.id,
                    organizationId: row.organizationId,
                    projectId: row.projectId,
                    environmentId: row.environmentId,
                    environment: row.environment,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    workloadId: row.workloadId,
                    name: row.name,
                    description: row.description,
                    kind: row.kind,
                    expression: row.expression,
                    timezone: row.timezone,
                    overlap: row.overlap,
                    command: row.command,
                    placement: row.placement,
                    enabled: row.enabled,
                    rowVersion: row.rowVersion,
                    pausedAt: row.pausedAt,
                    pausedBy: row.pausedBy,
                    lastRunAt: row.lastRunAt,
                    nextRunAt: row.nextRunAt,
                    runCount: row.runCount,
                    dispatchLeaseOwner: row.dispatchLeaseOwner ?? null,
                    dispatchLeaseExpiresAt: row.dispatchLeaseExpiresAt ?? null,
                    externalClusterId: row.externalClusterId ?? '',
                    externalNamespace: row.externalNamespace ?? '',
                    externalDatacenter: row.externalDatacenter ?? '',
                    externalJobName: row.externalJobName ?? '',
                    createdBy: row.createdBy,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning()
            return mapScheduleRow(rows[0]!)
        }

        async updateSchedule(
            claims: WorkloadAssertionClaims | null,
            scheduleId: string,
            expectedRowVersion: number | null,
            patch: Partial<RuntimeScheduleRecord>
        ): Promise<RuntimeScheduleRecord | null> {
            const values: Record<string, unknown> = {
                updatedAt: patch.updatedAt ?? new Date(),
            }
            if (patch.name !== undefined) values.name = patch.name
            if (patch.description !== undefined)
                values.description = patch.description
            if (patch.kind !== undefined) values.kind = patch.kind
            if (patch.expression !== undefined)
                values.expression = patch.expression
            if (patch.timezone !== undefined) values.timezone = patch.timezone
            if (patch.overlap !== undefined) values.overlap = patch.overlap
            if (patch.command !== undefined) values.command = patch.command
            if (patch.placement !== undefined)
                values.placement = patch.placement
            if (patch.enabled !== undefined) values.enabled = patch.enabled
            if (patch.rowVersion !== undefined)
                values.rowVersion = patch.rowVersion
            if (patch.pausedAt !== undefined) values.pausedAt = patch.pausedAt
            if (patch.pausedBy !== undefined) values.pausedBy = patch.pausedBy
            if (patch.lastRunAt !== undefined)
                values.lastRunAt = patch.lastRunAt
            if (patch.nextRunAt !== undefined)
                values.nextRunAt = patch.nextRunAt
            if (patch.runCount !== undefined) values.runCount = patch.runCount
            if (patch.dispatchLeaseOwner !== undefined)
                values.dispatchLeaseOwner = patch.dispatchLeaseOwner
            if (patch.dispatchLeaseExpiresAt !== undefined)
                values.dispatchLeaseExpiresAt = patch.dispatchLeaseExpiresAt
            if (patch.externalClusterId !== undefined)
                values.externalClusterId = patch.externalClusterId
            if (patch.externalNamespace !== undefined)
                values.externalNamespace = patch.externalNamespace
            if (patch.externalDatacenter !== undefined)
                values.externalDatacenter = patch.externalDatacenter
            if (patch.externalJobName !== undefined)
                values.externalJobName = patch.externalJobName
            if (patch.createdBy !== undefined)
                values.createdBy = patch.createdBy
            if (patch.createdAt !== undefined)
                values.createdAt = patch.createdAt
            const filters = [eq(runtimeAppSchedules.id, scheduleId)]
            if (claims !== null) {
                filters.push(
                    eq(
                        runtimeAppSchedules.organizationId,
                        claims.organizationId
                    ),
                    eq(runtimeAppSchedules.serviceId, claims.serviceId),
                    eq(runtimeAppSchedules.deploymentId, claims.deploymentId),
                    eq(runtimeAppSchedules.workloadId, claims.sub)
                )
            }
            if (expectedRowVersion !== null) {
                filters.push(
                    eq(runtimeAppSchedules.rowVersion, expectedRowVersion)
                )
            }
            const rows = await this.db
                .update(runtimeAppSchedules)
                .set(values as never)
                .where(and(...filters))
                .returning()
            return rows[0] === undefined ? null : mapScheduleRow(rows[0])
        }

        async deleteSchedule(
            claims: WorkloadAssertionClaims,
            scheduleId: string
        ): Promise<RuntimeScheduleRecord | null> {
            const rows = await this.db
                .delete(runtimeAppSchedules)
                .where(
                    and(
                        eq(runtimeAppSchedules.id, scheduleId),
                        eq(
                            runtimeAppSchedules.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppSchedules.serviceId, claims.serviceId),
                        eq(
                            runtimeAppSchedules.deploymentId,
                            claims.deploymentId
                        ),
                        eq(runtimeAppSchedules.workloadId, claims.sub)
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapScheduleRow(rows[0])
        }

        async listScheduleRuns(
            claims: WorkloadAssertionClaims,
            scheduleId: string,
            input: { readonly limit: number; readonly offset: number }
        ): Promise<RuntimeScheduleRunRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppScheduleRuns)
                .where(
                    and(
                        eq(runtimeAppScheduleRuns.scheduleId, scheduleId),
                        eq(
                            runtimeAppScheduleRuns.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppScheduleRuns.serviceId, claims.serviceId),
                        eq(
                            runtimeAppScheduleRuns.deploymentId,
                            claims.deploymentId
                        )
                    )
                )
                .orderBy(
                    desc(runtimeAppScheduleRuns.createdAt),
                    desc(runtimeAppScheduleRuns.id)
                )
                .limit(input.limit)
                .offset(input.offset)
            return rows.map(mapScheduleRunRow)
        }

        async getScheduleRun(
            claims: WorkloadAssertionClaims,
            scheduleId: string,
            runId: string
        ): Promise<RuntimeScheduleRunRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppScheduleRuns)
                .where(
                    and(
                        eq(runtimeAppScheduleRuns.id, runId),
                        eq(runtimeAppScheduleRuns.scheduleId, scheduleId),
                        eq(
                            runtimeAppScheduleRuns.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppScheduleRuns.serviceId, claims.serviceId),
                        eq(
                            runtimeAppScheduleRuns.deploymentId,
                            claims.deploymentId
                        )
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapScheduleRunRow(rows[0])
        }

        async insertScheduleRun(
            row: RuntimeScheduleRunRecord
        ): Promise<RuntimeScheduleRunRecord> {
            const rows = await this.db
                .insert(runtimeAppScheduleRuns)
                .values({
                    id: row.id,
                    scheduleId: row.scheduleId,
                    organizationId: row.organizationId,
                    serviceId: row.serviceId,
                    deploymentId: row.deploymentId,
                    environment: row.environment,
                    trigger: row.trigger,
                    actorType: row.actorType,
                    actorId: row.actorId,
                    status: row.status,
                    jobId: row.jobId,
                    scheduledFor: row.scheduledFor,
                    startedAt: row.startedAt,
                    finishedAt: row.finishedAt,
                    error: row.error,
                    externalProvider: row.externalProvider ?? null,
                    externalClusterId: row.externalClusterId ?? '',
                    externalNamespace: row.externalNamespace ?? '',
                    externalName: row.externalName ?? null,
                    externalUid: row.externalUid ?? null,
                    externalStatus: row.externalStatus ?? null,
                    specHash: row.specHash ?? null,
                    refusalCode: row.refusalCode ?? null,
                    dependency: row.dependency ?? null,
                    manualPath: row.manualPath ?? null,
                    createdAt: row.createdAt,
                    updatedAt: row.updatedAt,
                })
                .returning()
            return mapScheduleRunRow(rows[0]!)
        }

        async updateScheduleRun(
            runId: string,
            patch: Partial<RuntimeScheduleRunRecord>
        ): Promise<RuntimeScheduleRunRecord | null> {
            const rows = await this.db
                .update(runtimeAppScheduleRuns)
                .set(scheduleRunPatchValues(patch) as never)
                .where(eq(runtimeAppScheduleRuns.id, runId))
                .returning()
            return rows[0] === undefined ? null : mapScheduleRunRow(rows[0])
        }

        async updateScheduleRunForJob(
            claims: WorkloadAssertionClaims,
            input: {
                readonly scheduleId: string
                readonly runId: string
                readonly jobId: string
            },
            patch: Partial<RuntimeScheduleRunRecord>
        ): Promise<RuntimeScheduleRunRecord | null> {
            const rows = await this.db
                .update(runtimeAppScheduleRuns)
                .set(scheduleRunPatchValues(patch) as never)
                .where(
                    and(
                        eq(runtimeAppScheduleRuns.id, input.runId),
                        eq(runtimeAppScheduleRuns.scheduleId, input.scheduleId),
                        eq(runtimeAppScheduleRuns.jobId, input.jobId),
                        eq(
                            runtimeAppScheduleRuns.organizationId,
                            claims.organizationId
                        ),
                        eq(runtimeAppScheduleRuns.serviceId, claims.serviceId),
                        eq(
                            runtimeAppScheduleRuns.deploymentId,
                            claims.deploymentId
                        )
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapScheduleRunRow(rows[0])
        }

        async listExternalScheduleRuns(input: {
            readonly limit: number
        }): Promise<RuntimeAppScheduleExternalRunPair[]> {
            const limit = Math.max(1, Math.min(1000, Math.trunc(input.limit)))
            const rows = await this.db
                .select({
                    run: runtimeAppScheduleRuns,
                    schedule: runtimeAppSchedules,
                })
                .from(runtimeAppScheduleRuns)
                .innerJoin(
                    runtimeAppSchedules,
                    eq(
                        runtimeAppScheduleRuns.scheduleId,
                        runtimeAppSchedules.id
                    )
                )
                .where(
                    and(
                        eq(runtimeAppScheduleRuns.status, 'enqueued'),
                        isNotNull(runtimeAppScheduleRuns.externalProvider)
                    )
                )
                .orderBy(
                    asc(runtimeAppScheduleRuns.updatedAt),
                    asc(runtimeAppScheduleRuns.id)
                )
                .limit(limit)
            return rows.map((row) => ({
                schedule: mapScheduleRow(row.schedule),
                run: mapScheduleRunRow(row.run),
            }))
        }

        async findScheduleRunBySlot(
            scheduleId: string,
            scheduledFor: Date
        ): Promise<RuntimeScheduleRunRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppScheduleRuns)
                .where(
                    and(
                        eq(runtimeAppScheduleRuns.scheduleId, scheduleId),
                        eq(runtimeAppScheduleRuns.scheduledFor, scheduledFor)
                    )
                )
                .limit(1)
            return rows[0] === undefined ? null : mapScheduleRunRow(rows[0])
        }

        async claimDueSchedules(input: {
            readonly workerId: string
            readonly now: Date
            readonly leaseMs: number
            readonly limit: number
        }): Promise<RuntimeScheduleRecord[]> {
            const limit = Math.max(1, Math.min(1000, Math.trunc(input.limit)))
            const leaseExpiresAt = new Date(
                input.now.getTime() + Math.max(1, Math.trunc(input.leaseMs))
            )
            return this.db.transaction(async (tx) => {
                const candidates = await tx
                    .select()
                    .from(runtimeAppSchedules)
                    .where(
                        and(
                            eq(runtimeAppSchedules.enabled, true),
                            or(
                                isNull(runtimeAppSchedules.nextRunAt),
                                lte(runtimeAppSchedules.nextRunAt, input.now)
                            ),
                            or(
                                isNull(
                                    runtimeAppSchedules.dispatchLeaseExpiresAt
                                ),
                                lte(
                                    runtimeAppSchedules.dispatchLeaseExpiresAt,
                                    input.now
                                )
                            )
                        )
                    )
                    .orderBy(
                        asc(runtimeAppSchedules.nextRunAt),
                        asc(runtimeAppSchedules.id)
                    )
                    .limit(limit)
                    .for('update', { skipLocked: true })
                const claimed: RuntimeScheduleRecord[] = []
                for (const candidate of candidates) {
                    const rows = await tx
                        .update(runtimeAppSchedules)
                        .set({
                            dispatchLeaseOwner: input.workerId,
                            dispatchLeaseExpiresAt: leaseExpiresAt,
                            rowVersion: candidate.rowVersion + 1,
                            updatedAt: input.now,
                        })
                        .where(
                            and(
                                eq(runtimeAppSchedules.id, candidate.id),
                                eq(
                                    runtimeAppSchedules.rowVersion,
                                    candidate.rowVersion
                                ),
                                eq(runtimeAppSchedules.enabled, true),
                                or(
                                    isNull(
                                        runtimeAppSchedules.dispatchLeaseExpiresAt
                                    ),
                                    lte(
                                        runtimeAppSchedules.dispatchLeaseExpiresAt,
                                        input.now
                                    )
                                )
                            )
                        )
                        .returning()
                    if (rows[0] !== undefined) {
                        claimed.push(mapScheduleRow(rows[0]))
                    }
                }
                return claimed
            })
        }

        async releaseScheduleLease(
            scheduleId: string,
            workerId: string
        ): Promise<void> {
            await this.db
                .update(runtimeAppSchedules)
                .set({
                    dispatchLeaseOwner: null,
                    dispatchLeaseExpiresAt: null,
                })
                .where(
                    and(
                        eq(runtimeAppSchedules.id, scheduleId),
                        eq(runtimeAppSchedules.dispatchLeaseOwner, workerId)
                    )
                )
        }

        async activeScheduleRuns(
            scheduleId: string
        ): Promise<RuntimeScheduleRunRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppScheduleRuns)
                .where(
                    and(
                        eq(runtimeAppScheduleRuns.scheduleId, scheduleId),
                        eq(runtimeAppScheduleRuns.status, 'enqueued')
                    )
                )
                .orderBy(asc(runtimeAppScheduleRuns.createdAt))
            return rows.map(mapScheduleRunRow)
        }

        async listDueSchedules(now: Date): Promise<RuntimeScheduleRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppSchedules)
                .where(
                    and(
                        eq(runtimeAppSchedules.enabled, true),
                        or(
                            isNull(runtimeAppSchedules.nextRunAt),
                            lte(runtimeAppSchedules.nextRunAt, now)
                        )
                    )
                )
                .orderBy(asc(runtimeAppSchedules.nextRunAt))
                .limit(100)
            return rows.map(mapScheduleRow)
        }

        async insertEvent(input: {
            readonly scope: RuntimeEventScope
            readonly eventId: string
            readonly type: string
            readonly category: RuntimeAppEventRecord['category']
            readonly source: RuntimeAppEventRecord['source']
            readonly payload: Record<string, unknown>
            readonly publishedAt: Date
        }): Promise<{
            readonly inserted: boolean
            readonly row: RuntimeAppEventRecord
        }> {
            const inserted = await this.db
                .insert(runtimeAppEvents)
                .values({
                    eventId: input.eventId,
                    organizationId: input.scope.organizationId,
                    projectId: input.scope.projectId,
                    environmentId: input.scope.environmentId,
                    environment: input.scope.environment,
                    serviceId: input.scope.serviceId,
                    deploymentId: input.scope.deploymentId,
                    workloadId: input.scope.workloadId,
                    nodeId: input.scope.nodeId ?? null,
                    type: input.type,
                    category: input.category,
                    source: input.source,
                    payload: input.payload,
                    publishedAt: input.publishedAt,
                    createdAt: input.publishedAt,
                })
                .onConflictDoNothing()
                .returning()
            if (inserted[0] !== undefined) {
                return { inserted: true, row: mapEventRow(inserted[0]) }
            }
            const existing = await this.getEventByEventId(input.eventId)
            if (existing === null) {
                throw new Error(
                    'Event insert conflicted without an existing row'
                )
            }
            return { inserted: false, row: existing }
        }

        async getEventByEventId(
            eventId: string
        ): Promise<RuntimeAppEventRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppEvents)
                .where(eq(runtimeAppEvents.eventId, eventId))
                .limit(1)
            return rows[0] === undefined ? null : mapEventRow(rows[0])
        }

        async listEventsAfter(
            scope: Pick<
                RuntimeEventScope,
                'organizationId' | 'serviceId' | 'deploymentId'
            >,
            cursor: {
                readonly publishedAtMs: number
                readonly sequence: string
            },
            options: {
                readonly limit: number
                readonly category?: RuntimeAppEventRecord['category']
            }
        ): Promise<RuntimeAppEventRecord[]> {
            const cursorDate = new Date(cursor.publishedAtMs)
            const sequenceNumber = /^\d+$/.test(cursor.sequence)
                ? Number(cursor.sequence)
                : 0
            const filters = [
                eq(runtimeAppEvents.organizationId, scope.organizationId),
                eq(runtimeAppEvents.serviceId, scope.serviceId),
                eq(runtimeAppEvents.deploymentId, scope.deploymentId),
                or(
                    gt(runtimeAppEvents.publishedAt, cursorDate),
                    and(
                        eq(runtimeAppEvents.publishedAt, cursorDate),
                        gt(runtimeAppEvents.sequence, sequenceNumber)
                    )
                ),
            ]
            if (options.category !== undefined) {
                filters.push(eq(runtimeAppEvents.category, options.category))
            }
            const rows = await this.db
                .select()
                .from(runtimeAppEvents)
                .where(and(...filters))
                .orderBy(
                    asc(runtimeAppEvents.publishedAt),
                    asc(runtimeAppEvents.sequence)
                )
                .limit(options.limit)
            return rows.map(mapEventRow)
        }

        async listRecentEvents(
            scope: Pick<
                RuntimeEventScope,
                'organizationId' | 'serviceId' | 'deploymentId'
            >,
            options: {
                readonly limit: number
                readonly category?: RuntimeAppEventRecord['category']
            }
        ): Promise<RuntimeAppEventRecord[]> {
            if (options.limit <= 0) return []
            const filters = [
                eq(runtimeAppEvents.organizationId, scope.organizationId),
                eq(runtimeAppEvents.serviceId, scope.serviceId),
                eq(runtimeAppEvents.deploymentId, scope.deploymentId),
            ]
            if (options.category !== undefined) {
                filters.push(eq(runtimeAppEvents.category, options.category))
            }
            const rows = await this.db
                .select()
                .from(runtimeAppEvents)
                .where(and(...filters))
                .orderBy(
                    desc(runtimeAppEvents.publishedAt),
                    desc(runtimeAppEvents.sequence)
                )
                .limit(options.limit)
            return rows.map(mapEventRow).reverse()
        }

        private async listenChannel(
            channel: string,
            onChange: () => void
        ): Promise<() => Promise<void>> {
            const db = this.databaseService.db as unknown as {
                readonly $client?: PgListenPool
            }
            const pool = db.$client
            if (pool === undefined || typeof pool.connect !== 'function') {
                throw new Error('Global database pool is unavailable')
            }
            const client = await pool.connect()
            const handle = (message: PgNotificationMessage): void => {
                if (
                    message.channel !== undefined &&
                    message.channel !== channel
                ) {
                    return
                }
                onChange()
            }
            client.on('notification', handle)
            try {
                await client.query(`LISTEN ${channel}`)
            } catch (error) {
                client.removeListener('notification', handle)
                try {
                    client.release()
                } catch {
                    // Release is best effort after a failed LISTEN.
                }
                throw error instanceof Error
                    ? error
                    : new Error('Could not LISTEN for runtime changes')
            }
            let closed = false
            return async () => {
                if (closed) return
                closed = true
                client.removeListener('notification', handle)
                try {
                    await client.query(`UNLISTEN ${channel}`)
                } catch {
                    // Best effort: releasing the connection also drops its LISTEN.
                } finally {
                    try {
                        client.release()
                    } catch {
                        // Already released.
                    }
                }
            }
        }

        async listenJobChanges(
            onChange: () => void
        ): Promise<() => Promise<void>> {
            return this.listenChannel(RUNTIME_G04_JOBS_CHANNEL, onChange)
        }

        async listenEventChanges(
            onChange: () => void
        ): Promise<() => Promise<void>> {
            return this.listenChannel(RUNTIME_G04_EVENTS_CHANNEL, onChange)
        }

        async recordAudit(event: RuntimeAppG04AuditEvent): Promise<void> {
            const claims = event.claims
            await this.db.insert(runtimeAppAuditEvents).values({
                organizationId: claims.organizationId,
                projectId: claims.projectId,
                environmentId: claims.environmentId,
                environment: claims.environment,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
                action: event.action,
                resourceType: event.resourceType,
                resourceId: event.resourceId ?? null,
                outcome: event.outcome,
                reason: event.reason ?? null,
                requestId: claims.requestId,
                traceparent: claims.traceparent,
                leaseId: null,
                metadata: event.metadata ?? null,
                createdAt: event.createdAt ?? new Date(),
            })
        }
    }
}

/** Best-effort audit write: never masks the primary outcome. */
export async function recordG04Audit(
    repository: Pick<RuntimeAppG04RepositoryShape, 'recordAudit'>,
    event: RuntimeAppG04AuditEvent
): Promise<void> {
    try {
        await repository.recordAudit(event)
    } catch {
        // Audit is best effort, same precedent as G03.
    }
}
