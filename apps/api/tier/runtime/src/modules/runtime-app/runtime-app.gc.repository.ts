import { randomUUID } from 'node:crypto'

import {
    and,
    asc,
    eq,
    gt,
    inArray,
    isNotNull,
    isNull,
    lte,
    lt,
    or,
    sql,
} from 'drizzle-orm'
import { Context } from 'effect'

import { runtimeAppAuditEvents } from '@deployer/schema/global/runtime/runtime-app-audit'
import { runtimeAppEvents } from '@deployer/schema/global/runtime/runtime-app-events'
import {
    runtimeAppGcRuns,
    runtimeAppGcState,
    type RuntimeAppGcRunRow,
    type RuntimeAppGcStateRow,
} from '@deployer/schema/global/runtime/runtime-app-gc'
import {
    runtimeAppTasks,
    runtimeJobAttempts,
    runtimeJobs,
    type RuntimeAppTaskRow,
    type RuntimeJobRow,
} from '@deployer/schema/global/runtime/runtime-app-jobs'
import {
    runtimePortLeases,
    type RuntimePortLeaseRow,
} from '@deployer/schema/global/runtime/runtime-app-port-leases'
import {
    runtimeAppProcesses,
    type RuntimeAppProcessRow,
} from '@deployer/schema/global/runtime/runtime-app-processes'
import {
    runtimeAppScheduleRuns,
    type RuntimeAppScheduleRunRow,
} from '@deployer/schema/global/runtime/runtime-app-schedules'
import { runtimeAppSecretLeases } from '@deployer/schema/global/runtime/runtime-app-secrets'
import { runtimeAppStorageCredentialLeases } from '@deployer/schema/global/runtime/runtime-app-storage-lease'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    emptyRuntimeAppGcCounts,
    isExternalScheduleRun,
    type RuntimeAppGcAuditEvent,
    type RuntimeAppGcRunFinish,
    type RuntimeAppGcRunInsert,
    type RuntimeAppGcRunRecord,
    type RuntimeAppGcStateRecord,
    type RuntimeAppScheduleRunOrphan,
    type RuntimeAppSecretLeaseGcRow,
    type RuntimeAppStorageLeaseGcRow,
} from './runtime-app.gc.rules'

import type {
    RuntimeAppAuditOutcome,
    RuntimeAppProcessRecord,
    RuntimeAppTaskRecord,
    RuntimeJobAttemptRecord,
    RuntimeJobRecord,
    RuntimePortLeaseRecord,
    RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'

export type RuntimeAppGcPortLeaseCursor = {
    readonly expiresAt: Date
    readonly id: string
}

export type RuntimeAppGcProcessCursor = {
    readonly createdAt: Date
    readonly id: string
}

export type RuntimeAppGcRepositoryShape = {
    readonly getState: () => Promise<RuntimeAppGcStateRecord>
    readonly claimLease: (input: {
        readonly owner: string
        readonly now: Date
        readonly leaseMs: number
    }) => Promise<boolean>
    readonly renewLease: (input: {
        readonly owner: string
        readonly now: Date
        readonly leaseMs: number
    }) => Promise<boolean>
    readonly releaseLease: (input: {
        readonly owner: string
        readonly now: Date
    }) => Promise<boolean>
    readonly insertRun: (
        input: RuntimeAppGcRunInsert
    ) => Promise<RuntimeAppGcRunRecord>
    readonly finishRun: (
        input: RuntimeAppGcRunFinish
    ) => Promise<RuntimeAppGcRunRecord | null>
    readonly insertAudit: (event: RuntimeAppGcAuditEvent) => Promise<void>

    readonly listExpiredProcesses: (
        now: Date,
        limit: number
    ) => Promise<RuntimeAppProcessRecord[]>
    readonly markProcessExpired: (input: {
        readonly processId: string
        readonly now: Date
    }) => Promise<RuntimeAppProcessRecord | null>
    readonly listProcessesForOrphanCheck: (
        limit: number,
        cursor?: RuntimeAppGcProcessCursor
    ) => Promise<RuntimeAppProcessRecord[]>
    readonly countProcessRows: () => Promise<number>
    readonly markOrphanProcessReaped: (input: {
        readonly processId: string
        readonly containerId: string
        readonly now: Date
        readonly reason: string
    }) => Promise<RuntimeAppProcessRecord | null>

    readonly listExpiredJobs: (
        now: Date,
        limit: number
    ) => Promise<RuntimeJobRecord[]>
    readonly expireJob: (input: {
        readonly jobId: string
        readonly now: Date
    }) => Promise<RuntimeJobRecord | null>

    readonly listOrphanScheduleRuns: (
        limit: number
    ) => Promise<RuntimeAppScheduleRunOrphan[]>
    readonly reconcileScheduleRun: (input: {
        readonly runId: string
        readonly now: Date
        readonly status: 'succeeded' | 'failed'
        readonly error: string | null
    }) => Promise<RuntimeScheduleRunRecord | null>

    readonly listExpiredPortLeases: (
        now: Date,
        limit: number,
        cursor?: RuntimeAppGcPortLeaseCursor
    ) => Promise<RuntimePortLeaseRecord[]>
    readonly getProcessById: (
        processId: string
    ) => Promise<RuntimeAppProcessRecord | null>
    readonly expirePortLease: (input: {
        readonly leaseId: string
        readonly now: Date
        readonly reason: string
    }) => Promise<RuntimePortLeaseRecord | null>

    readonly listExpiredTasks: (
        now: Date,
        limit: number
    ) => Promise<RuntimeAppTaskRecord[]>
    readonly expireTask: (input: {
        readonly taskId: string
        readonly now: Date
    }) => Promise<RuntimeAppTaskRecord | null>

    readonly listExpiredStorageLeases: (
        now: Date,
        limit: number
    ) => Promise<RuntimeAppStorageLeaseGcRow[]>
    readonly expireStorageLease: (input: {
        readonly leaseId: string
        readonly now: Date
    }) => Promise<RuntimeAppStorageLeaseGcRow | null>

    readonly listExpiredSecretLeases: (
        now: Date,
        limit: number
    ) => Promise<RuntimeAppSecretLeaseGcRow[]>
    readonly expireSecretLease: (input: {
        readonly leaseId: string
        readonly now: Date
    }) => Promise<RuntimeAppSecretLeaseGcRow | null>

    readonly pruneEvents: (input: {
        readonly cutoff: Date
        readonly limit: number
    }) => Promise<number>
    readonly countEventsBefore: (cutoff: Date) => Promise<number>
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
        command: row.command as string[],
        spec: row.spec as RuntimeAppProcessRecord['spec'],
        ownershipLabels: row.ownershipLabels as Record<string, string>,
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
        payload: row.payload as Record<string, unknown>,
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
        command: row.command as string[],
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
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function mapGcRunRow(row: RuntimeAppGcRunRow): RuntimeAppGcRunRecord {
    return {
        id: row.id,
        trigger: row.trigger,
        status: row.status,
        dryRun: row.dryRun,
        cutoff: row.cutoff,
        processesExpired: row.processesExpired,
        orphanContainersRemoved: row.orphanContainersRemoved,
        jobsExpired: row.jobsExpired,
        scheduleRunsReconciled: row.scheduleRunsReconciled,
        portLeasesExpired: row.portLeasesExpired,
        tasksExpired: row.tasksExpired,
        storageLeasesExpired: row.storageLeasesExpired,
        secretLeasesExpired: row.secretLeasesExpired,
        eventsPruned: row.eventsPruned,
        batches: row.batches,
        truncated: row.truncated,
        refusalCode: row.refusalCode,
        dependency: row.dependency,
        manualPath: row.manualPath,
        error: row.error,
        details: row.details,
        actorId: row.actorId,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
    }
}

function mapGcStateRow(row: RuntimeAppGcStateRow): RuntimeAppGcStateRecord {
    return {
        id: row.id,
        leaseOwner: row.leaseOwner,
        leaseExpiresAt: row.leaseExpiresAt,
        lastRunAt: row.lastRunAt,
        updatedAt: row.updatedAt,
    }
}

/** Live Drizzle repository for runtime-app GC runs, leases and guarded cleanup. */
export class RuntimeAppGcRepository extends Context.Service<
    RuntimeAppGcRepository,
    RuntimeAppGcRepositoryShape
>()('runtime/RuntimeAppGcRepository') {
    static readonly live = class RuntimeAppGcRepositoryImpl implements RuntimeAppGcRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        private get db() {
            return this.databaseService.db
        }

        private async ensureState(): Promise<void> {
            await this.db
                .insert(runtimeAppGcState)
                .values({ id: 'global' })
                .onConflictDoNothing()
        }

        async getState(): Promise<RuntimeAppGcStateRecord> {
            await this.ensureState()
            const rows = await this.db
                .select()
                .from(runtimeAppGcState)
                .where(eq(runtimeAppGcState.id, 'global'))
                .limit(1)
            if (rows[0] === undefined) {
                return {
                    id: 'global',
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    lastRunAt: null,
                    updatedAt: new Date(0),
                }
            }
            return mapGcStateRow(rows[0])
        }

        async claimLease(input: {
            readonly owner: string
            readonly now: Date
            readonly leaseMs: number
        }): Promise<boolean> {
            await this.ensureState()
            const expiresAt = new Date(input.now.getTime() + input.leaseMs)
            const rows = await this.db
                .update(runtimeAppGcState)
                .set({
                    leaseOwner: input.owner,
                    leaseExpiresAt: expiresAt,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAppGcState.id, 'global'),
                        or(
                            isNull(runtimeAppGcState.leaseOwner),
                            isNull(runtimeAppGcState.leaseExpiresAt),
                            lte(runtimeAppGcState.leaseExpiresAt, input.now)
                        )
                    )
                )
                .returning({ id: runtimeAppGcState.id })
            return rows.length > 0
        }

        async renewLease(input: {
            readonly owner: string
            readonly now: Date
            readonly leaseMs: number
        }): Promise<boolean> {
            const expiresAt = new Date(input.now.getTime() + input.leaseMs)
            const rows = await this.db
                .update(runtimeAppGcState)
                .set({ leaseExpiresAt: expiresAt, updatedAt: input.now })
                .where(
                    and(
                        eq(runtimeAppGcState.id, 'global'),
                        eq(runtimeAppGcState.leaseOwner, input.owner),
                        sql`${runtimeAppGcState.leaseExpiresAt} > ${input.now}`
                    )
                )
                .returning({ id: runtimeAppGcState.id })
            return rows.length > 0
        }

        async releaseLease(input: {
            readonly owner: string
            readonly now: Date
        }): Promise<boolean> {
            const rows = await this.db
                .update(runtimeAppGcState)
                .set({
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    lastRunAt: input.now,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAppGcState.id, 'global'),
                        eq(runtimeAppGcState.leaseOwner, input.owner)
                    )
                )
                .returning({ id: runtimeAppGcState.id })
            return rows.length > 0
        }

        async insertRun(
            input: RuntimeAppGcRunInsert
        ): Promise<RuntimeAppGcRunRecord> {
            const rows = await this.db
                .insert(runtimeAppGcRuns)
                .values({
                    ...(input.id === undefined ? {} : { id: input.id }),
                    trigger: input.trigger,
                    status: input.status ?? 'running',
                    dryRun: input.dryRun,
                    cutoff: input.cutoff,
                    actorId: input.actorId ?? null,
                    startedAt: input.startedAt,
                    details: input.details ?? {},
                })
                .returning()
            const row = rows[0]
            if (row === undefined) {
                throw new Error('runtime-app gc insert returned no row')
            }
            return mapGcRunRow(row)
        }

        async finishRun(
            input: RuntimeAppGcRunFinish
        ): Promise<RuntimeAppGcRunRecord | null> {
            const rows = await this.db
                .update(runtimeAppGcRuns)
                .set({
                    status: input.status,
                    processesExpired: input.counts.processesExpired,
                    orphanContainersRemoved:
                        input.counts.orphanContainersRemoved,
                    jobsExpired: input.counts.jobsExpired,
                    scheduleRunsReconciled: input.counts.scheduleRunsReconciled,
                    portLeasesExpired: input.counts.portLeasesExpired,
                    tasksExpired: input.counts.tasksExpired,
                    storageLeasesExpired: input.counts.storageLeasesExpired,
                    secretLeasesExpired: input.counts.secretLeasesExpired,
                    eventsPruned: input.counts.eventsPruned,
                    batches: input.counts.batches,
                    truncated: input.counts.truncated,
                    refusalCode: input.refusalCode ?? null,
                    dependency: input.dependency ?? null,
                    manualPath: input.manualPath ?? null,
                    error: input.error ?? null,
                    ...(input.details === undefined
                        ? {}
                        : { details: input.details }),
                    finishedAt: input.finishedAt,
                })
                .where(eq(runtimeAppGcRuns.id, input.id))
                .returning()
            return rows[0] === undefined ? null : mapGcRunRow(rows[0])
        }

        async insertAudit(event: RuntimeAppGcAuditEvent): Promise<void> {
            await this.db.insert(runtimeAppAuditEvents).values({
                organizationId: event.organizationId,
                projectId: event.projectId ?? null,
                environmentId: event.environmentId ?? null,
                environment: event.environment ?? null,
                serviceId: event.serviceId ?? null,
                deploymentId: event.deploymentId ?? null,
                workloadId: event.workloadId ?? null,
                action: event.action,
                resourceType: event.resourceType,
                resourceId: event.resourceId ?? null,
                outcome: event.outcome,
                reason: event.reason ?? null,
                requestId: 'runtime-app-gc',
                traceparent: null,
                leaseId: null,
                metadata: event.metadata ?? null,
                createdAt: event.createdAt ?? new Date(),
            })
        }

        async listExpiredProcesses(
            now: Date,
            limit: number
        ): Promise<RuntimeAppProcessRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppProcesses)
                .where(
                    and(
                        inArray(runtimeAppProcesses.status, [
                            'starting',
                            'running',
                        ]),
                        isNotNull(runtimeAppProcesses.expiresAt),
                        lte(runtimeAppProcesses.expiresAt, now)
                    )
                )
                .orderBy(
                    asc(runtimeAppProcesses.expiresAt),
                    asc(runtimeAppProcesses.id)
                )
                .limit(limit)
            return rows.map(mapProcessRow)
        }

        async markProcessExpired(input: {
            readonly processId: string
            readonly now: Date
        }): Promise<RuntimeAppProcessRecord | null> {
            const rows = await this.db
                .update(runtimeAppProcesses)
                .set({
                    status: 'stopped',
                    stoppedAt: input.now,
                    lastError: 'ttl_expired',
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAppProcesses.id, input.processId),
                        inArray(runtimeAppProcesses.status, [
                            'starting',
                            'running',
                        ]),
                        isNotNull(runtimeAppProcesses.expiresAt),
                        lte(runtimeAppProcesses.expiresAt, input.now)
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapProcessRow(rows[0])
        }

        async listProcessesForOrphanCheck(
            limit: number,
            cursor?: RuntimeAppGcProcessCursor
        ): Promise<RuntimeAppProcessRecord[]> {
            const filters = [isNotNull(runtimeAppProcesses.containerId)]
            if (cursor !== undefined) {
                const filter = or(
                    gt(runtimeAppProcesses.createdAt, cursor.createdAt),
                    and(
                        eq(runtimeAppProcesses.createdAt, cursor.createdAt),
                        gt(runtimeAppProcesses.id, cursor.id)
                    )
                )
                if (filter !== undefined) filters.push(filter)
            }
            const rows = await this.db
                .select()
                .from(runtimeAppProcesses)
                .where(and(...filters))
                .orderBy(
                    asc(runtimeAppProcesses.createdAt),
                    asc(runtimeAppProcesses.id)
                )
                .limit(limit)
            return rows.map(mapProcessRow)
        }

        async countProcessRows(): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppProcesses)
            return (rows[0]?.count ?? 0)
        }

        async markOrphanProcessReaped(input: {
            readonly processId: string
            readonly containerId: string
            readonly now: Date
            readonly reason: string
        }): Promise<RuntimeAppProcessRecord | null> {
            const rows = await this.db
                .update(runtimeAppProcesses)
                .set({
                    containerId: null,
                    status: sql`CASE WHEN ${runtimeAppProcesses.status} IN ('stopped', 'failed') THEN ${runtimeAppProcesses.status} ELSE 'stopped' END`,
                    stoppedAt: sql`COALESCE(${runtimeAppProcesses.stoppedAt}, ${input.now})`,
                    lastError: input.reason,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAppProcesses.id, input.processId),
                        eq(runtimeAppProcesses.containerId, input.containerId),
                        or(
                            inArray(runtimeAppProcesses.status, [
                                'stopped',
                                'failed',
                            ]),
                            and(
                                isNotNull(runtimeAppProcesses.expiresAt),
                                lte(runtimeAppProcesses.expiresAt, input.now)
                            )
                        )
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapProcessRow(rows[0])
        }

        async listExpiredJobs(
            now: Date,
            limit: number
        ): Promise<RuntimeJobRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeJobs)
                .where(
                    and(
                        inArray(runtimeJobs.status, ['queued', 'leased']),
                        lte(runtimeJobs.expiresAt, now)
                    )
                )
                .orderBy(asc(runtimeJobs.expiresAt), asc(runtimeJobs.id))
                .limit(limit)
            return rows.map(mapJobRow)
        }

        async expireJob(input: {
            readonly jobId: string
            readonly now: Date
        }): Promise<RuntimeJobRecord | null> {
            const rows = await this.db
                .update(runtimeJobs)
                .set({
                    status: 'failed',
                    error: 'ttl_expired',
                    completedAt: input.now,
                    leaseOwner: null,
                    leaseExpiresAt: null,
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
            const updated = rows[0]
            if (updated === undefined) return null
            await this.db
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
            return mapJobRow(updated)
        }

        async listOrphanScheduleRuns(
            limit: number
        ): Promise<RuntimeAppScheduleRunOrphan[]> {
            const rows = await this.db
                .select({
                    run: runtimeAppScheduleRuns,
                    jobId: runtimeJobs.id,
                    jobStatus: runtimeJobs.status,
                    jobError: runtimeJobs.error,
                })
                .from(runtimeAppScheduleRuns)
                .leftJoin(
                    runtimeJobs,
                    eq(runtimeAppScheduleRuns.jobId, runtimeJobs.id)
                )
                .where(
                    and(
                        eq(runtimeAppScheduleRuns.status, 'enqueued'),
                        isNull(runtimeAppScheduleRuns.externalProvider),
                        isNull(runtimeAppScheduleRuns.externalName),
                        isNull(runtimeAppScheduleRuns.externalUid),
                        or(
                            isNull(runtimeAppScheduleRuns.jobId),
                            isNull(runtimeJobs.id),
                            inArray(runtimeJobs.status, [
                                'completed',
                                'failed',
                                'cancelled',
                            ])
                        )
                    )
                )
                .orderBy(
                    asc(runtimeAppScheduleRuns.createdAt),
                    asc(runtimeAppScheduleRuns.id)
                )
                .limit(limit)
            return rows.map((row) => ({
                run: mapScheduleRunRow(row.run),
                job:
                    row.jobId === null || row.jobStatus === null
                        ? null
                        : {
                              id: row.jobId,
                              status: row.jobStatus,
                              error: row.jobError,
                          },
            }))
        }

        async reconcileScheduleRun(input: {
            readonly runId: string
            readonly now: Date
            readonly status: 'succeeded' | 'failed'
            readonly error: string | null
        }): Promise<RuntimeScheduleRunRecord | null> {
            const rows = await this.db
                .update(runtimeAppScheduleRuns)
                .set({
                    status: input.status,
                    finishedAt: input.now,
                    error: input.error,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAppScheduleRuns.id, input.runId),
                        eq(runtimeAppScheduleRuns.status, 'enqueued'),
                        isNull(runtimeAppScheduleRuns.externalProvider),
                        isNull(runtimeAppScheduleRuns.externalName),
                        isNull(runtimeAppScheduleRuns.externalUid)
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapScheduleRunRow(rows[0])
        }

        async listExpiredPortLeases(
            now: Date,
            limit: number,
            cursor?: RuntimeAppGcPortLeaseCursor
        ): Promise<RuntimePortLeaseRecord[]> {
            const filters = [
                eq(runtimePortLeases.status, 'active'),
                isNotNull(runtimePortLeases.expiresAt),
                lte(runtimePortLeases.expiresAt, now),
            ]
            if (cursor !== undefined) {
                const filter = or(
                    gt(runtimePortLeases.expiresAt, cursor.expiresAt),
                    and(
                        eq(runtimePortLeases.expiresAt, cursor.expiresAt),
                        gt(runtimePortLeases.id, cursor.id)
                    )
                )
                if (filter !== undefined) filters.push(filter)
            }
            const rows = await this.db
                .select()
                .from(runtimePortLeases)
                .where(and(...filters))
                .orderBy(
                    asc(runtimePortLeases.expiresAt),
                    asc(runtimePortLeases.id)
                )
                .limit(limit)
            return rows.map(mapLeaseRow)
        }

        async getProcessById(
            processId: string
        ): Promise<RuntimeAppProcessRecord | null> {
            const rows = await this.db
                .select()
                .from(runtimeAppProcesses)
                .where(eq(runtimeAppProcesses.id, processId))
                .limit(1)
            return rows[0] === undefined ? null : mapProcessRow(rows[0])
        }

        async expirePortLease(input: {
            readonly leaseId: string
            readonly now: Date
            readonly reason: string
        }): Promise<RuntimePortLeaseRecord | null> {
            const rows = await this.db
                .update(runtimePortLeases)
                .set({
                    status: 'expired',
                    reason: input.reason,
                    releasedAt: input.now,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimePortLeases.id, input.leaseId),
                        eq(runtimePortLeases.status, 'active'),
                        isNotNull(runtimePortLeases.expiresAt),
                        lte(runtimePortLeases.expiresAt, input.now)
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapLeaseRow(rows[0])
        }

        async listExpiredTasks(
            now: Date,
            limit: number
        ): Promise<RuntimeAppTaskRecord[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppTasks)
                .where(
                    and(
                        inArray(runtimeAppTasks.status, ['pending', 'running']),
                        isNotNull(runtimeAppTasks.expiresAt),
                        lte(runtimeAppTasks.expiresAt, now)
                    )
                )
                .orderBy(
                    asc(runtimeAppTasks.expiresAt),
                    asc(runtimeAppTasks.id)
                )
                .limit(limit)
            return rows.map(mapTaskRow)
        }

        async expireTask(input: {
            readonly taskId: string
            readonly now: Date
        }): Promise<RuntimeAppTaskRecord | null> {
            const rows = await this.db
                .update(runtimeAppTasks)
                .set({
                    status: 'failed',
                    error: 'ttl_expired',
                    finishedAt: input.now,
                    updatedAt: input.now,
                })
                .where(
                    and(
                        eq(runtimeAppTasks.id, input.taskId),
                        inArray(runtimeAppTasks.status, ['pending', 'running']),
                        isNotNull(runtimeAppTasks.expiresAt),
                        lte(runtimeAppTasks.expiresAt, input.now)
                    )
                )
                .returning()
            return rows[0] === undefined ? null : mapTaskRow(rows[0])
        }

        async listExpiredStorageLeases(
            now: Date,
            limit: number
        ): Promise<RuntimeAppStorageLeaseGcRow[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppStorageCredentialLeases)
                .where(
                    and(
                        eq(runtimeAppStorageCredentialLeases.status, 'active'),
                        lte(runtimeAppStorageCredentialLeases.expiresAt, now)
                    )
                )
                .orderBy(
                    asc(runtimeAppStorageCredentialLeases.expiresAt),
                    asc(runtimeAppStorageCredentialLeases.id)
                )
                .limit(limit)
            return rows.map((row) => ({
                id: row.id,
                organizationId: row.organizationId,
                projectId: row.projectId,
                environmentId: row.environmentId,
                environment: row.environment,
                serviceId: row.serviceId,
                deploymentId: row.deploymentId,
                workloadId: row.workloadId,
                bucketId: row.bucketId,
                bucketName: row.bucketName,
                accessKeyId: row.accessKeyId,
                status: row.status,
                expiresAt: row.expiresAt,
            }))
        }

        async expireStorageLease(input: {
            readonly leaseId: string
            readonly now: Date
        }): Promise<RuntimeAppStorageLeaseGcRow | null> {
            const rows = await this.db
                .update(runtimeAppStorageCredentialLeases)
                .set({ status: 'expired', lastError: 'ttl_expired' })
                .where(
                    and(
                        eq(runtimeAppStorageCredentialLeases.id, input.leaseId),
                        eq(runtimeAppStorageCredentialLeases.status, 'active'),
                        lte(
                            runtimeAppStorageCredentialLeases.expiresAt,
                            input.now
                        )
                    )
                )
                .returning()
            const row = rows[0]
            if (row === undefined) return null
            return {
                id: row.id,
                organizationId: row.organizationId,
                projectId: row.projectId,
                environmentId: row.environmentId,
                environment: row.environment,
                serviceId: row.serviceId,
                deploymentId: row.deploymentId,
                workloadId: row.workloadId,
                bucketId: row.bucketId,
                bucketName: row.bucketName,
                accessKeyId: row.accessKeyId,
                status: row.status,
                expiresAt: row.expiresAt,
            }
        }

        async listExpiredSecretLeases(
            now: Date,
            limit: number
        ): Promise<RuntimeAppSecretLeaseGcRow[]> {
            const rows = await this.db
                .select()
                .from(runtimeAppSecretLeases)
                .where(
                    and(
                        inArray(runtimeAppSecretLeases.status, [
                            'active',
                            'used',
                        ]),
                        lte(runtimeAppSecretLeases.expiresAt, now)
                    )
                )
                .orderBy(
                    asc(runtimeAppSecretLeases.expiresAt),
                    asc(runtimeAppSecretLeases.id)
                )
                .limit(limit)
            return rows.map((row) => ({
                id: row.id,
                organizationId: row.organizationId,
                projectId: row.projectId,
                environmentId: row.environmentId,
                environment: row.environment,
                serviceId: row.serviceId,
                deploymentId: row.deploymentId,
                workloadId: row.workloadId,
                secretRef: row.secretRef,
                action: row.action,
                status: row.status,
                expiresAt: row.expiresAt,
            }))
        }

        async expireSecretLease(input: {
            readonly leaseId: string
            readonly now: Date
        }): Promise<RuntimeAppSecretLeaseGcRow | null> {
            const rows = await this.db
                .update(runtimeAppSecretLeases)
                .set({ status: 'expired', reason: 'ttl_expired' })
                .where(
                    and(
                        eq(runtimeAppSecretLeases.id, input.leaseId),
                        inArray(runtimeAppSecretLeases.status, [
                            'active',
                            'used',
                        ]),
                        lte(runtimeAppSecretLeases.expiresAt, input.now)
                    )
                )
                .returning()
            const row = rows[0]
            if (row === undefined) return null
            return {
                id: row.id,
                organizationId: row.organizationId,
                projectId: row.projectId,
                environmentId: row.environmentId,
                environment: row.environment,
                serviceId: row.serviceId,
                deploymentId: row.deploymentId,
                workloadId: row.workloadId,
                secretRef: row.secretRef,
                action: row.action,
                status: row.status,
                expiresAt: row.expiresAt,
            }
        }

        async pruneEvents(input: {
            readonly cutoff: Date
            readonly limit: number
        }): Promise<number> {
            const rows = await this.db
                .select({ sequence: runtimeAppEvents.sequence })
                .from(runtimeAppEvents)
                .where(lt(runtimeAppEvents.publishedAt, input.cutoff))
                .orderBy(
                    asc(runtimeAppEvents.publishedAt),
                    asc(runtimeAppEvents.sequence)
                )
                .limit(input.limit)
            if (rows.length === 0) return 0
            const deleted = await this.db
                .delete(runtimeAppEvents)
                .where(
                    inArray(
                        runtimeAppEvents.sequence,
                        rows.map((row) => row.sequence)
                    )
                )
                .returning({ sequence: runtimeAppEvents.sequence })
            return deleted.length
        }

        async countEventsBefore(cutoff: Date): Promise<number> {
            const rows = await this.db
                .select({ count: sql<number>`count(*)::int` })
                .from(runtimeAppEvents)
                .where(lt(runtimeAppEvents.publishedAt, cutoff))
            return (rows[0]?.count ?? 0)
        }
    }
}

export type InMemoryRuntimeAppGcSeed = {
    readonly processes?: readonly RuntimeAppProcessRecord[]
    readonly jobs?: readonly RuntimeJobRecord[]
    readonly scheduleRuns?: readonly RuntimeScheduleRunRecord[]
    readonly portLeases?: readonly RuntimePortLeaseRecord[]
    readonly tasks?: readonly RuntimeAppTaskRecord[]
    readonly storageLeases?: readonly RuntimeAppStorageLeaseGcRow[]
    readonly secretLeases?: readonly RuntimeAppSecretLeaseGcRow[]
    readonly events?: readonly {
        readonly sequence: number
        readonly publishedAt: Date
        readonly type?: string
    }[]
    readonly jobAttempts?: readonly RuntimeJobAttemptRecord[]
    readonly state?: Partial<RuntimeAppGcStateRecord>
}

export type InMemoryRuntimeAppGcState = {
    state: RuntimeAppGcStateRecord
    runs: RuntimeAppGcRunRecord[]
    audits: RuntimeAppGcAuditEvent[]
    processes: RuntimeAppProcessRecord[]
    jobs: RuntimeJobRecord[]
    scheduleRuns: RuntimeScheduleRunRecord[]
    portLeases: RuntimePortLeaseRecord[]
    tasks: RuntimeAppTaskRecord[]
    storageLeases: RuntimeAppStorageLeaseGcRow[]
    secretLeases: RuntimeAppSecretLeaseGcRow[]
    events: { sequence: number; publishedAt: Date; type?: string }[]
    jobAttempts: RuntimeJobAttemptRecord[]
    failWith: (() => never) | null
    failSelectors: Set<string>
}

/** In-memory guarded repository for deterministic GC tests. */
export class InMemoryRuntimeAppGcRepository implements RuntimeAppGcRepositoryShape {
    readonly state: InMemoryRuntimeAppGcState

    constructor(seed: InMemoryRuntimeAppGcSeed = {}) {
        this.state = {
            state: {
                id: 'global',
                leaseOwner: null,
                leaseExpiresAt: null,
                lastRunAt: null,
                updatedAt: new Date(0),
                ...seed.state,
            },
            runs: [],
            audits: [],
            processes: [...(seed.processes ?? [])],
            jobs: [...(seed.jobs ?? [])],
            scheduleRuns: [...(seed.scheduleRuns ?? [])],
            portLeases: [...(seed.portLeases ?? [])],
            tasks: [...(seed.tasks ?? [])],
            storageLeases: [...(seed.storageLeases ?? [])],
            secretLeases: [...(seed.secretLeases ?? [])],
            events: [...(seed.events ?? [])],
            jobAttempts: [...(seed.jobAttempts ?? [])],
            failWith: null,
            failSelectors: new Set(),
        }
    }

    private check(method: string): void {
        if (this.state.failWith !== null) this.state.failWith()
        if (this.state.failSelectors.has(method)) {
            throw new Error(`in-memory gc failure: ${method}`)
        }
    }

    private replaceProcess(
        index: number,
        next: RuntimeAppProcessRecord
    ): RuntimeAppProcessRecord {
        this.state.processes[index] = next
        return next
    }

    async getState(): Promise<RuntimeAppGcStateRecord> {
        await Promise.resolve();
        this.check('getState')
        return { ...this.state.state }
    }

    async claimLease(input: {
        readonly owner: string
        readonly now: Date
        readonly leaseMs: number
    }): Promise<boolean> {
        await Promise.resolve();
        this.check('claimLease')
        const current = this.state.state
        if (
            current.leaseOwner !== null &&
            current.leaseExpiresAt !== null &&
            current.leaseExpiresAt.getTime() > input.now.getTime()
        ) {
            return false
        }
        this.state.state = {
            ...current,
            leaseOwner: input.owner,
            leaseExpiresAt: new Date(input.now.getTime() + input.leaseMs),
            updatedAt: input.now,
        }
        return true
    }

    async renewLease(input: {
        readonly owner: string
        readonly now: Date
        readonly leaseMs: number
    }): Promise<boolean> {
        await Promise.resolve();
        this.check('renewLease')
        const current = this.state.state
        if (
            current.leaseOwner !== input.owner ||
            current.leaseExpiresAt === null ||
            current.leaseExpiresAt.getTime() <= input.now.getTime()
        ) {
            return false
        }
        this.state.state = {
            ...current,
            leaseExpiresAt: new Date(input.now.getTime() + input.leaseMs),
            updatedAt: input.now,
        }
        return true
    }

    async releaseLease(input: {
        readonly owner: string
        readonly now: Date
    }): Promise<boolean> {
        await Promise.resolve();
        this.check('releaseLease')
        const current = this.state.state
        if (current.leaseOwner !== input.owner) return false
        this.state.state = {
            ...current,
            leaseOwner: null,
            leaseExpiresAt: null,
            lastRunAt: input.now,
            updatedAt: input.now,
        }
        return true
    }

    async insertRun(
        input: RuntimeAppGcRunInsert
    ): Promise<RuntimeAppGcRunRecord> {
        await Promise.resolve();
        this.check('insertRun')
        const row: RuntimeAppGcRunRecord = {
            id: input.id ?? randomUUID(),
            trigger: input.trigger,
            status: input.status ?? 'running',
            dryRun: input.dryRun,
            cutoff: input.cutoff,
            ...emptyRuntimeAppGcCounts(),
            refusalCode: null,
            dependency: null,
            manualPath: null,
            error: null,
            details: input.details ?? {},
            actorId: input.actorId ?? null,
            startedAt: input.startedAt,
            finishedAt: null,
        }
        this.state.runs.push(row)
        return row
    }

    async finishRun(
        input: RuntimeAppGcRunFinish
    ): Promise<RuntimeAppGcRunRecord | null> {
        await Promise.resolve();
        this.check('finishRun')
        const index = this.state.runs.findIndex((row) => row.id === input.id)
        if (index < 0) return null
        const current = this.state.runs[index]
        if (current === undefined) return null
        const next: RuntimeAppGcRunRecord = {
            ...current,
            status: input.status,
            ...input.counts,
            refusalCode: input.refusalCode ?? null,
            dependency: input.dependency ?? null,
            manualPath: input.manualPath ?? null,
            error: input.error ?? null,
            details: input.details ?? current.details,
            finishedAt: input.finishedAt,
        }
        this.state.runs[index] = next
        return next
    }

    async insertAudit(event: RuntimeAppGcAuditEvent): Promise<void> {
        await Promise.resolve();
        this.check('insertAudit')
        this.state.audits.push(event)
    }

    async listExpiredProcesses(
        now: Date,
        limit: number
    ): Promise<RuntimeAppProcessRecord[]> {
        await Promise.resolve();
        this.check('listExpiredProcesses')
        return this.state.processes
            .filter(
                (row) =>
                    (row.status === 'starting' || row.status === 'running') &&
                    row.expiresAt !== null &&
                    row.expiresAt.getTime() <= now.getTime()
            )
            .sort(
                (a, b) =>
                    (a.expiresAt?.getTime() ?? 0) -
                        (b.expiresAt?.getTime() ?? 0) ||
                    a.id.localeCompare(b.id)
            )
            .slice(0, limit)
    }

    async markProcessExpired(input: {
        readonly processId: string
        readonly now: Date
    }): Promise<RuntimeAppProcessRecord | null> {
        await Promise.resolve();
        this.check('markProcessExpired')
        const index = this.state.processes.findIndex(
            (row) => row.id === input.processId
        )
        if (index < 0) return null
        const row = this.state.processes[index]
        if (row === undefined) return null
        if (
            (row.status !== 'starting' && row.status !== 'running') ||
            row.expiresAt === null ||
            row.expiresAt.getTime() > input.now.getTime()
        ) {
            return null
        }
        return this.replaceProcess(index, {
            ...row,
            status: 'stopped',
            stoppedAt: input.now,
            lastError: 'ttl_expired',
            updatedAt: input.now,
        })
    }

    async listProcessesForOrphanCheck(
        limit: number,
        cursor?: RuntimeAppGcProcessCursor
    ): Promise<RuntimeAppProcessRecord[]> {
        await Promise.resolve();
        this.check('listProcessesForOrphanCheck')
        return [...this.state.processes]
            .filter((row) => row.containerId !== null)
            .filter(
                (row) =>
                    cursor === undefined ||
                    row.createdAt.getTime() > cursor.createdAt.getTime() ||
                    (row.createdAt.getTime() === cursor.createdAt.getTime() &&
                        row.id.localeCompare(cursor.id) > 0)
            )
            .sort(
                (a, b) =>
                    a.createdAt.getTime() - b.createdAt.getTime() ||
                    a.id.localeCompare(b.id)
            )
            .slice(0, limit)
    }

    async countProcessRows(): Promise<number> {
        await Promise.resolve();
        this.check('countProcessRows')
        return this.state.processes.length
    }

    async markOrphanProcessReaped(input: {
        readonly processId: string
        readonly containerId: string
        readonly now: Date
        readonly reason: string
    }): Promise<RuntimeAppProcessRecord | null> {
        await Promise.resolve();
        this.check('markOrphanProcessReaped')
        const index = this.state.processes.findIndex(
            (row) => row.id === input.processId
        )
        if (index < 0) return null
        const row = this.state.processes[index]
        if (row === undefined) return null
        const terminal = row.status === 'stopped' || row.status === 'failed'
        const expired =
            row.expiresAt !== null &&
            row.expiresAt.getTime() <= input.now.getTime()
        if (row.containerId !== input.containerId || (!terminal && !expired)) {
            return null
        }
        return this.replaceProcess(index, {
            ...row,
            containerId: null,
            status: terminal ? row.status : 'stopped',
            stoppedAt: row.stoppedAt ?? input.now,
            lastError: input.reason,
            updatedAt: input.now,
        })
    }

    async listExpiredJobs(
        now: Date,
        limit: number
    ): Promise<RuntimeJobRecord[]> {
        await Promise.resolve();
        this.check('listExpiredJobs')
        return this.state.jobs
            .filter(
                (row) =>
                    (row.status === 'queued' || row.status === 'leased') &&
                    row.expiresAt.getTime() <= now.getTime()
            )
            .sort(
                (a, b) =>
                    a.expiresAt.getTime() - b.expiresAt.getTime() ||
                    a.id.localeCompare(b.id)
            )
            .slice(0, limit)
    }

    async expireJob(input: {
        readonly jobId: string
        readonly now: Date
    }): Promise<RuntimeJobRecord | null> {
        await Promise.resolve();
        this.check('expireJob')
        const index = this.state.jobs.findIndex((row) => row.id === input.jobId)
        if (index < 0) return null
        const row = this.state.jobs[index]
        if (row === undefined) return null
        if (
            (row.status !== 'queued' && row.status !== 'leased') ||
            row.expiresAt.getTime() > input.now.getTime()
        ) {
            return null
        }
        const next: RuntimeJobRecord = {
            ...row,
            status: 'failed',
            error: 'ttl_expired',
            completedAt: input.now,
            leaseOwner: null,
            leaseExpiresAt: null,
            updatedAt: input.now,
        }
        this.state.jobs[index] = next
        for (
            let attemptIndex = 0;
            attemptIndex < this.state.jobAttempts.length;
            attemptIndex += 1
        ) {
            const attempt = this.state.jobAttempts[attemptIndex]
            if (attempt === undefined) continue
            if (attempt.jobId === input.jobId && attempt.status === 'leased') {
                this.state.jobAttempts[attemptIndex] = {
                    ...attempt,
                    status: 'expired',
                    finishedAt: input.now,
                    error: 'ttl_expired',
                }
            }
        }
        return next
    }

    async listOrphanScheduleRuns(
        limit: number
    ): Promise<RuntimeAppScheduleRunOrphan[]> {
        await Promise.resolve();
        this.check('listOrphanScheduleRuns')
        const orphans: RuntimeAppScheduleRunOrphan[] = []
        for (const run of this.state.scheduleRuns
            .filter(
                (candidate) =>
                    candidate.status === 'enqueued' &&
                    !isExternalScheduleRun(candidate)
            )
            .sort(
                (a, b) =>
                    a.createdAt.getTime() - b.createdAt.getTime() ||
                    a.id.localeCompare(b.id)
            )) {
            const job =
                run.jobId === null
                    ? null
                    : (this.state.jobs.find(
                          (candidate) => candidate.id === run.jobId
                      ) ?? null)
            if (job === null) {
                orphans.push({ run, job: null })
            } else if (
                job.status === 'completed' ||
                job.status === 'failed' ||
                job.status === 'cancelled'
            ) {
                orphans.push({ run, job })
            }
            if (orphans.length >= limit) break
        }
        return orphans
    }

    async reconcileScheduleRun(input: {
        readonly runId: string
        readonly now: Date
        readonly status: 'succeeded' | 'failed'
        readonly error: string | null
    }): Promise<RuntimeScheduleRunRecord | null> {
        await Promise.resolve();
        this.check('reconcileScheduleRun')
        const index = this.state.scheduleRuns.findIndex(
            (row) => row.id === input.runId
        )
        if (index < 0) return null
        const row = this.state.scheduleRuns[index]
        if (row === undefined) return null
        if (row.status !== 'enqueued' || isExternalScheduleRun(row)) return null
        const next: RuntimeScheduleRunRecord = {
            ...row,
            status: input.status,
            finishedAt: input.now,
            error: input.error,
            updatedAt: input.now,
        }
        this.state.scheduleRuns[index] = next
        return next
    }

    async listExpiredPortLeases(
        now: Date,
        limit: number,
        cursor?: RuntimeAppGcPortLeaseCursor
    ): Promise<RuntimePortLeaseRecord[]> {
        await Promise.resolve();
        this.check('listExpiredPortLeases')
        return this.state.portLeases
            .filter(
                (row) =>
                    row.status === 'active' &&
                    row.expiresAt !== null &&
                    row.expiresAt.getTime() <= now.getTime()
            )
            .filter(
                (row) =>
                    cursor === undefined ||
                    (row.expiresAt?.getTime() ?? 0) >
                        cursor.expiresAt.getTime() ||
                    ((row.expiresAt?.getTime() ?? 0) ===
                        cursor.expiresAt.getTime() &&
                        row.id.localeCompare(cursor.id) > 0)
            )
            .sort(
                (a, b) =>
                    (a.expiresAt?.getTime() ?? 0) -
                        (b.expiresAt?.getTime() ?? 0) ||
                    a.id.localeCompare(b.id)
            )
            .slice(0, limit)
    }

    async getProcessById(
        processId: string
    ): Promise<RuntimeAppProcessRecord | null> {
        await Promise.resolve();
        this.check('getProcessById')
        return this.state.processes.find((row) => row.id === processId) ?? null
    }

    async expirePortLease(input: {
        readonly leaseId: string
        readonly now: Date
        readonly reason: string
    }): Promise<RuntimePortLeaseRecord | null> {
        await Promise.resolve();
        this.check('expirePortLease')
        const index = this.state.portLeases.findIndex(
            (row) => row.id === input.leaseId
        )
        if (index < 0) return null
        const row = this.state.portLeases[index]
        if (row === undefined) return null
        if (
            row.status !== 'active' ||
            row.expiresAt === null ||
            row.expiresAt.getTime() > input.now.getTime()
        ) {
            return null
        }
        const next: RuntimePortLeaseRecord = {
            ...row,
            status: 'expired',
            reason: input.reason,
            releasedAt: input.now,
            updatedAt: input.now,
        }
        this.state.portLeases[index] = next
        return next
    }

    async listExpiredTasks(
        now: Date,
        limit: number
    ): Promise<RuntimeAppTaskRecord[]> {
        await Promise.resolve();
        this.check('listExpiredTasks')
        return this.state.tasks
            .filter(
                (row) =>
                    (row.status === 'pending' || row.status === 'running') &&
                    row.expiresAt !== null &&
                    row.expiresAt.getTime() <= now.getTime()
            )
            .sort(
                (a, b) =>
                    (a.expiresAt?.getTime() ?? 0) -
                        (b.expiresAt?.getTime() ?? 0) ||
                    a.taskId.localeCompare(b.taskId)
            )
            .slice(0, limit)
    }

    async expireTask(input: {
        readonly taskId: string
        readonly now: Date
    }): Promise<RuntimeAppTaskRecord | null> {
        await Promise.resolve();
        this.check('expireTask')
        const index = this.state.tasks.findIndex(
            (row) => row.taskId === input.taskId
        )
        if (index < 0) return null
        const row = this.state.tasks[index]
        if (row === undefined) return null
        if (
            (row.status !== 'pending' && row.status !== 'running') ||
            row.expiresAt === null ||
            row.expiresAt.getTime() > input.now.getTime()
        ) {
            return null
        }
        const next: RuntimeAppTaskRecord = {
            ...row,
            status: 'failed',
            error: 'ttl_expired',
            finishedAt: input.now,
            updatedAt: input.now,
        }
        this.state.tasks[index] = next
        return next
    }

    async listExpiredStorageLeases(
        now: Date,
        limit: number
    ): Promise<RuntimeAppStorageLeaseGcRow[]> {
        await Promise.resolve();
        this.check('listExpiredStorageLeases')
        return this.state.storageLeases
            .filter(
                (row) =>
                    row.status === 'active' &&
                    row.expiresAt.getTime() <= now.getTime()
            )
            .sort(
                (a, b) =>
                    a.expiresAt.getTime() - b.expiresAt.getTime() ||
                    a.id.localeCompare(b.id)
            )
            .slice(0, limit)
    }

    async expireStorageLease(input: {
        readonly leaseId: string
        readonly now: Date
    }): Promise<RuntimeAppStorageLeaseGcRow | null> {
        await Promise.resolve();
        this.check('expireStorageLease')
        const index = this.state.storageLeases.findIndex(
            (row) => row.id === input.leaseId
        )
        if (index < 0) return null
        const row = this.state.storageLeases[index]
        if (row === undefined) return null
        if (
            row.status !== 'active' ||
            row.expiresAt.getTime() > input.now.getTime()
        ) {
            return null
        }
        const next: RuntimeAppStorageLeaseGcRow = {
            ...row,
            status: 'expired',
        }
        this.state.storageLeases[index] = next
        return next
    }

    async listExpiredSecretLeases(
        now: Date,
        limit: number
    ): Promise<RuntimeAppSecretLeaseGcRow[]> {
        await Promise.resolve();
        this.check('listExpiredSecretLeases')
        return this.state.secretLeases
            .filter(
                (row) =>
                    (row.status === 'active' || row.status === 'used') &&
                    row.expiresAt.getTime() <= now.getTime()
            )
            .sort(
                (a, b) =>
                    a.expiresAt.getTime() - b.expiresAt.getTime() ||
                    a.id.localeCompare(b.id)
            )
            .slice(0, limit)
    }

    async expireSecretLease(input: {
        readonly leaseId: string
        readonly now: Date
    }): Promise<RuntimeAppSecretLeaseGcRow | null> {
        await Promise.resolve();
        this.check('expireSecretLease')
        const index = this.state.secretLeases.findIndex(
            (row) => row.id === input.leaseId
        )
        if (index < 0) return null
        const row = this.state.secretLeases[index]
        if (row === undefined) return null
        if (
            (row.status !== 'active' && row.status !== 'used') ||
            row.expiresAt.getTime() > input.now.getTime()
        ) {
            return null
        }
        const next: RuntimeAppSecretLeaseGcRow = {
            ...row,
            status: 'expired',
        }
        this.state.secretLeases[index] = next
        return next
    }

    async pruneEvents(input: {
        readonly cutoff: Date
        readonly limit: number
    }): Promise<number> {
        await Promise.resolve();
        this.check('pruneEvents')
        const eligible = this.state.events
            .filter((row) => row.publishedAt.getTime() < input.cutoff.getTime())
            .sort(
                (a, b) =>
                    a.publishedAt.getTime() - b.publishedAt.getTime() ||
                    a.sequence - b.sequence
            )
            .slice(0, input.limit)
        const sequences = new Set(eligible.map((row) => row.sequence))
        this.state.events = this.state.events.filter(
            (row) => !sequences.has(row.sequence)
        )
        return eligible.length
    }

    async countEventsBefore(cutoff: Date): Promise<number> {
        await Promise.resolve();
        this.check('countEventsBefore')
        return this.state.events.filter(
            (row) => row.publishedAt.getTime() < cutoff.getTime()
        ).length
    }
}

export type RuntimeAppGcAuditOutcome = RuntimeAppAuditOutcome
