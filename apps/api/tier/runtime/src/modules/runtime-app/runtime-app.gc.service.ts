import { randomUUID } from 'node:crypto'

import { Context, Effect, Option } from 'effect'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import {
    processEngineErrorKind,
    ProcessEnginePort,
    type ProcessEnginePortShape,
} from './runtime-app.g04.engine'
import {
    selectOrphanProcessContainers,
    type ProcessContainerSummary,
    type RuntimeAppProcessRecord,
    type RuntimeAppTaskRecord,
    type RuntimeJobRecord,
    type RuntimePortLeaseRecord,
    type RuntimeScheduleRunRecord,
} from './runtime-app.g04.rules'
import {
    RuntimeAppGcRepository,
    type RuntimeAppGcPortLeaseCursor,
    type RuntimeAppGcProcessCursor,
    type RuntimeAppGcRepositoryShape,
} from './runtime-app.gc.repository'
import {
    activeLeaseOwnerRow,
    boundedBatchLimit,
    boundedMaxBatches,
    decidePortLeaseAfterProbes,
    emptyRuntimeAppGcCounts,
    gcEventCutoff,
    isExternalScheduleRun,
    RUNTIME_APP_GC_LEASE_DEPENDENCY,
    RUNTIME_APP_GC_LEASE_LOST_REASON,
    RUNTIME_APP_GC_LEASE_MANUAL_PATH,
    RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY,
    RUNTIME_APP_GC_NODE_ADMIN_MANUAL_PATH,
    RUNTIME_APP_GC_ORPHAN_ROW_SCAN_LIMIT,
    RUNTIME_APP_GC_PROCESS_ENGINE_DEPENDENCY,
    RUNTIME_APP_GC_PROCESS_ENGINE_MANUAL_PATH,
    RUNTIME_APP_GC_STORE_DEPENDENCY,
    RUNTIME_APP_GC_STORE_MANUAL_PATH,
    resolveRuntimeAppGcConfig,
    scheduleRunReconciliation,
    type RuntimeAppGcAuditEvent,
    type RuntimeAppGcCandidates,
    type RuntimeAppGcConfig,
    type RuntimeAppGcCounts,
    type RuntimeAppGcDependencyFailure,
    type RuntimeAppGcEstimate,
    type RuntimeAppGcRunRecord,
    type RuntimeAppGcTrigger,
    type RuntimeAppSecretLeaseGcRow,
    type RuntimeAppStorageLeaseGcRow,
} from './runtime-app.gc.rules'

export type RuntimeAppGcRequirements = RuntimeAppGcRepository

export type RuntimeAppGcServiceOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
    readonly actorId?: string
    readonly localNodeId?: string
    readonly batchLimit?: number
    readonly maxBatches?: number
    readonly eventRetentionHours?: number
    readonly leaseMs?: number
}

export type RuntimeAppGcRunInput = {
    readonly now?: Date
    readonly dryRun?: boolean
    readonly trigger?: Exclude<RuntimeAppGcTrigger, 'dry_run'>
    readonly actorId?: string
    readonly batchLimit?: number
    readonly maxBatches?: number
    readonly eventRetentionHours?: number
    readonly leaseOwner?: string
    readonly leaseAlreadyAcquired?: boolean
}

export type RuntimeAppGcEstimateOptions = {
    readonly now?: Date
    readonly actorId?: string
    readonly batchLimit?: number
    readonly maxBatches?: number
    readonly leaseOwner?: string
    readonly leaseAlreadyAcquired?: boolean
}

export type RuntimeAppGcServiceShape = {
    readonly estimate: (
        nowInput?: Date,
        options?: RuntimeAppGcEstimateOptions
    ) => Effect.Effect<
        RuntimeAppGcEstimate,
        RuntimeAppG03ServiceError,
        RuntimeAppGcRequirements
    >
    readonly run: (
        input?: RuntimeAppGcRunInput
    ) => Effect.Effect<
        RuntimeAppGcRunRecord,
        RuntimeAppG03ServiceError,
        RuntimeAppGcRequirements
    >
}

type GcRunOutcome = {
    readonly status: 'succeeded' | 'partial' | 'failed'
    readonly counts: RuntimeAppGcCounts
    readonly refusalCode: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly error: string | null
    readonly details: Record<string, unknown>
}

type GcRunExecution = {
    readonly outcome: GcRunOutcome
    readonly fatal: RuntimeAppG03ServiceError | null
}

type EstimateOutcome = {
    readonly counts: RuntimeAppGcCounts
    readonly candidates: RuntimeAppGcCandidates
    readonly truncated: boolean
    readonly failure: RuntimeAppGcDependencyFailure | null
    readonly details: Record<string, unknown>
}

type PortLeaseProbeResult =
    | {
          readonly action: 'expire'
          readonly reason: string
          readonly conflict: boolean
      }
    | {
          readonly action: 'skip'
          readonly reason: string
          readonly dependency: string | null
          readonly failure: RuntimeAppGcDependencyFailure | null
          readonly skipEntry: {
              readonly leaseId: string
              readonly reason: string
              readonly dependency?: string | null
          }
          readonly auditOwnerAlive: boolean
          readonly metadata: Record<string, unknown>
      }

class GcLeaseLostError extends Error {
    constructor() {
        super('Runtime-app GC lease was lost')
    }
}

const storeFailure = () =>
    new RuntimeAppG03UnavailableError(
        'runtime_store_unavailable',
        'Runtime app store is unavailable',
        {
            dependency: RUNTIME_APP_GC_STORE_DEPENDENCY,
            manualPath: RUNTIME_APP_GC_STORE_MANUAL_PATH,
        }
    )

function storeCall<T>(
    fn: () => Promise<T>
): Effect.Effect<T, RuntimeAppG03UnavailableError> {
    return Effect.tryPromise({
        try: async (signal) => {
            signal.throwIfAborted()
            const result = await fn()
            signal.throwIfAborted()
            return result
        },
        catch: () => storeFailure(),
    })
}

function errorText(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}

function classifyEngineError(cause: unknown): {
    readonly dependency: string
    readonly reason: string
    readonly message: string
} {
    const message = errorText(cause)
    const lower = message.toLowerCase()
    if (
        lower.includes('node-admin-transport') ||
        lower.includes('node_admin') ||
        lower.includes('admin socket') ||
        lower.includes('admin_socket')
    ) {
        return {
            dependency: RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY,
            reason: 'node_admin_transport_unavailable',
            message,
        }
    }
    return {
        dependency: RUNTIME_APP_GC_PROCESS_ENGINE_DEPENDENCY,
        reason: 'process_engine_unavailable',
        message,
    }
}

function manualPathForDependency(dependency: string): string {
    return dependency === RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY
        ? RUNTIME_APP_GC_NODE_ADMIN_MANUAL_PATH
        : RUNTIME_APP_GC_PROCESS_ENGINE_MANUAL_PATH
}

function auditForProcess(row: RuntimeAppProcessRecord) {
    return {
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
    }
}

function auditForJob(row: RuntimeJobRecord) {
    return {
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
    }
}

function auditForTask(row: RuntimeAppTaskRecord) {
    return {
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
    }
}

function auditForLease(row: RuntimePortLeaseRecord) {
    return {
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
    }
}

function auditForScheduleRun(row: RuntimeScheduleRunRecord) {
    return {
        organizationId: row.organizationId,
        projectId: null,
        environmentId: null,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: null,
    }
}

function auditForStorage(
    row: RuntimeAppStorageLeaseGcRow
): Omit<RuntimeAppGcAuditEvent, 'action' | 'resourceType' | 'outcome'> {
    return {
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        resourceId: row.id,
    }
}

function auditForSecret(
    row: RuntimeAppSecretLeaseGcRow
): Omit<RuntimeAppGcAuditEvent, 'action' | 'resourceType' | 'outcome'> {
    return {
        organizationId: row.organizationId,
        projectId: row.projectId,
        environmentId: row.environmentId,
        environment: row.environment,
        serviceId: row.serviceId,
        deploymentId: row.deploymentId,
        workloadId: row.workloadId,
        resourceId: row.id,
    }
}

function auditForContainer(
    container: ProcessContainerSummary,
    row: RuntimeAppProcessRecord | null
) {
    if (row !== null) return auditForProcess(row)
    const labels = container.labels
    return {
        organizationId: labels['deployer.organization_id'] ?? 'system',
        projectId: null,
        environmentId: null,
        environment: labels['deployer.environment'] ?? null,
        serviceId: labels['deployer.service_id'] ?? null,
        deploymentId: labels['deployer.deployment_id'] ?? null,
        workloadId: labels['deployer.workload_id'] ?? null,
    }
}

/**
 * Runtime-app orphan/TTL GC: bounded expiry of processes, jobs, orphan
 * schedule runs, port/task/storage/secret leases and old events, plus orphan
 * child-container reaping. One global singleton lease serializes runs; manual
 * runs refuse with 409 `gc_lease_held` while a worker holds it. Dependency
 * failures (engine/admin transport) are recorded as honest partial runs.
 */
export class RuntimeAppGcService extends Context.Service<
    RuntimeAppGcService,
    RuntimeAppGcServiceShape
>()('runtime/RuntimeAppGcService') {
    static readonly live = class RuntimeAppGcServiceImpl implements RuntimeAppGcServiceShape {
        private readonly config: RuntimeAppGcConfig
        private readonly nowOverride: (() => Date) | undefined
        private readonly actorId: string | undefined
        private readonly localNodeId: string | undefined

        constructor(options: RuntimeAppGcServiceOptions = {}) {
            const envConfig = resolveRuntimeAppGcConfig(
                options.env ?? process.env
            )
            this.config = {
                ...envConfig,
                batchLimit:
                    options.batchLimit === undefined
                        ? envConfig.batchLimit
                        : boundedBatchLimit(options.batchLimit),
                maxBatches:
                    options.maxBatches === undefined
                        ? envConfig.maxBatches
                        : boundedMaxBatches(options.maxBatches),
                leaseMs: options.leaseMs ?? envConfig.leaseMs,
                eventRetentionHours:
                    options.eventRetentionHours ??
                    envConfig.eventRetentionHours,
            }
            this.nowOverride = options.now
            this.actorId = options.actorId
            this.localNodeId = options.localNodeId
        }

        private now(override?: Date): Date {
            return override ?? (this.nowOverride ?? (() => new Date()))()
        }

        private retentionHours(override?: number): number {
            const retain = override ?? this.config.eventRetentionHours
            return Number.isFinite(retain) && retain > 0 ? retain : 168
        }

        private async safeAudit(
            repo: RuntimeAppGcRepositoryShape,
            event: RuntimeAppGcAuditEvent
        ): Promise<void> {
            try {
                await repo.insertAudit(event)
            } catch {
                // Audit is best effort and never masks the GC outcome.
            }
        }

        private dependencyFailure(
            failures: RuntimeAppGcDependencyFailure[],
            details: Record<string, unknown>,
            failure: RuntimeAppGcDependencyFailure
        ): void {
            failures.push(failure)
            const list = Array.isArray(details.dependencyFailures)
                ? (details.dependencyFailures as RuntimeAppGcDependencyFailure[])
                : []
            if (list.length < 100) {
                details.dependencyFailures = [...list, failure]
            }
        }

        private skippedLease(
            details: Record<string, unknown>,
            entry: {
                readonly leaseId: string
                readonly reason: string
                readonly dependency?: string | null
            }
        ): void {
            const list = Array.isArray(details.skippedPortLeases)
                ? (details.skippedPortLeases as Record<string, unknown>[])
                : []
            if (list.length < 100) details.skippedPortLeases = [...list, entry]
        }

        private async scanOrphanOwnershipRows(input: {
            readonly repo: RuntimeAppGcRepositoryShape
            readonly maxBatches: number
            readonly beforePage?: () => Promise<void>
            readonly afterPage?: () => Promise<void>
        }): Promise<{
            readonly rows: RuntimeAppProcessRecord[]
            readonly truncated: boolean
            readonly pages: number
        }> {
            const rows: RuntimeAppProcessRecord[] = []
            let cursor: RuntimeAppGcProcessCursor | undefined
            let truncated = false
            let pages = 0
            for (let page = 0; page < input.maxBatches; page += 1) {
                if (input.beforePage !== undefined) await input.beforePage()
                const pageRows = await input.repo.listProcessesForOrphanCheck(
                    RUNTIME_APP_GC_ORPHAN_ROW_SCAN_LIMIT,
                    cursor
                )
                if (pageRows.length === 0) break
                pages += 1
                rows.push(...pageRows)
                const last = pageRows[pageRows.length - 1]
                if (last === undefined) break
                cursor = { createdAt: last.createdAt, id: last.id }
                if (input.afterPage !== undefined) await input.afterPage()
                if (pageRows.length < RUNTIME_APP_GC_ORPHAN_ROW_SCAN_LIMIT) {
                    break
                }
                if (page === input.maxBatches - 1) {
                    const remaining =
                        await input.repo.listProcessesForOrphanCheck(1, cursor)
                    truncated = remaining.length > 0
                }
            }
            return { rows, truncated, pages }
        }

        private async probePortLease(input: {
            readonly repo: RuntimeAppGcRepositoryShape
            readonly engine: ProcessEnginePortShape | undefined
            readonly lease: RuntimePortLeaseRecord
            readonly now: Date
        }): Promise<PortLeaseProbeResult> {
            const { repo, engine, lease, now } = input
            const skip = (
                reason: string,
                dependency: string | null,
                options: {
                    readonly failure?: RuntimeAppGcDependencyFailure | null
                    readonly auditOwnerAlive?: boolean
                    readonly metadata?: Record<string, unknown>
                } = {}
            ): PortLeaseProbeResult => ({
                action: 'skip',
                reason,
                dependency,
                failure: options.failure ?? null,
                skipEntry: {
                    leaseId: lease.id,
                    reason,
                    ...(dependency === null ? {} : { dependency }),
                },
                auditOwnerAlive: options.auditOwnerAlive === true,
                metadata: options.metadata ?? {
                    processId: lease.processId,
                    nodeId: lease.nodeId,
                },
            })
            if (
                lease.nodeId.length > 0 &&
                this.localNodeId !== undefined &&
                lease.nodeId !== this.localNodeId
            ) {
                return skip(
                    'node_admin_transport_unavailable',
                    RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY,
                    {
                        failure: {
                            reason: 'node_admin_transport_unavailable',
                            dependency: RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY,
                            manualPath: RUNTIME_APP_GC_NODE_ADMIN_MANUAL_PATH,
                            resourceId: lease.id,
                            details: { nodeId: lease.nodeId },
                        },
                        metadata: {
                            processId: lease.processId,
                            nodeId: lease.nodeId,
                        },
                    }
                )
            }
            const ownerProcess =
                lease.processId === null
                    ? null
                    : await repo.getProcessById(lease.processId)
            if (activeLeaseOwnerRow(lease, ownerProcess, now)) {
                return skip('owner_alive', null, {
                    auditOwnerAlive: true,
                    metadata: {
                        processId: lease.processId,
                        nodeId: lease.nodeId,
                    },
                })
            }
            const containerId = ownerProcess?.containerId ?? null
            if (containerId !== null) {
                if (engine === undefined) {
                    return skip(
                        'owner_alive_probe_unavailable',
                        RUNTIME_APP_GC_PROCESS_ENGINE_DEPENDENCY,
                        {
                            failure: {
                                reason: 'owner_alive_probe_unavailable',
                                dependency:
                                    RUNTIME_APP_GC_PROCESS_ENGINE_DEPENDENCY,
                                manualPath:
                                    RUNTIME_APP_GC_PROCESS_ENGINE_MANUAL_PATH,
                                resourceId: lease.id,
                            },
                            metadata: {
                                processId: lease.processId,
                                containerId,
                                nodeId: lease.nodeId,
                            },
                        }
                    )
                }
                try {
                    const inspected = await engine.inspectProcess(containerId)
                    if (
                        inspected.status === 'running' ||
                        inspected.status === 'starting'
                    ) {
                        return skip('owner_alive', null, {
                            auditOwnerAlive: true,
                            metadata: {
                                processId: lease.processId,
                                containerId,
                                containerStatus: inspected.status,
                                nodeId: lease.nodeId,
                            },
                        })
                    }
                } catch (cause) {
                    if (processEngineErrorKind(cause) !== 'not_found') {
                        const classified = classifyEngineError(cause)
                        return skip(
                            'owner_alive_probe_unavailable',
                            classified.dependency,
                            {
                                failure: {
                                    reason: 'owner_alive_probe_unavailable',
                                    dependency: classified.dependency,
                                    manualPath: manualPathForDependency(
                                        classified.dependency
                                    ),
                                    resourceId: lease.id,
                                    details: { message: classified.message },
                                },
                                metadata: {
                                    processId: lease.processId,
                                    containerId,
                                    nodeId: lease.nodeId,
                                },
                            }
                        )
                    }
                }
            }
            if (engine === undefined) {
                return skip(
                    'port_conflict_probe_unavailable',
                    RUNTIME_APP_GC_PROCESS_ENGINE_DEPENDENCY,
                    {
                        failure: {
                            reason: 'port_conflict_probe_unavailable',
                            dependency:
                                RUNTIME_APP_GC_PROCESS_ENGINE_DEPENDENCY,
                            manualPath:
                                RUNTIME_APP_GC_PROCESS_ENGINE_MANUAL_PATH,
                            resourceId: lease.id,
                        },
                    }
                )
            }
            let conflict: boolean
            try {
                conflict = await engine.findPortConflicts({
                    nodeId: lease.nodeId,
                    port: lease.port,
                    protocol: lease.protocol,
                })
            } catch (cause) {
                const classified = classifyEngineError(cause)
                const reason =
                    classified.dependency ===
                    RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY
                        ? 'node_admin_transport_unavailable'
                        : 'port_conflict_probe_unavailable'
                return skip(reason, classified.dependency, {
                    failure: {
                        reason,
                        dependency: classified.dependency,
                        manualPath: manualPathForDependency(
                            classified.dependency
                        ),
                        resourceId: lease.id,
                        details: { message: classified.message },
                    },
                })
            }
            const decision = decidePortLeaseAfterProbes({
                ownerAlive: false,
                conflict,
            })
            if (decision.action !== 'expire') {
                return skip(decision.reason, decision.dependency, {
                    failure:
                        decision.dependency === null
                            ? null
                            : {
                                  reason: decision.reason,
                                  dependency: decision.dependency,
                                  manualPath: manualPathForDependency(
                                      decision.dependency
                                  ),
                                  resourceId: lease.id,
                              },
                })
            }
            return {
                action: 'expire',
                reason: decision.reason,
                conflict: decision.conflict,
            }
        }

        private async executeEstimate(input: {
            readonly repo: RuntimeAppGcRepositoryShape
            readonly engine: ProcessEnginePortShape | undefined
            readonly now: Date
            readonly batchLimit: number
            readonly maxBatches: number
            readonly cutoff: Date
        }): Promise<EstimateOutcome> {
            const { repo, engine, now, batchLimit, maxBatches, cutoff } = input
            const processes = await repo.listExpiredProcesses(now, batchLimit)
            const jobs = await repo.listExpiredJobs(now, batchLimit)
            const scheduleRuns = (
                await repo.listOrphanScheduleRuns(batchLimit)
            ).filter((entry) => !isExternalScheduleRun(entry.run))
            const portLeaseCandidates = await repo.listExpiredPortLeases(
                now,
                batchLimit
            )
            const tasks = await repo.listExpiredTasks(now, batchLimit)
            const storage = await repo.listExpiredStorageLeases(now, batchLimit)
            const secret = await repo.listExpiredSecretLeases(now, batchLimit)
            const eventsCount = await repo.countEventsBefore(cutoff)
            const eventCap = batchLimit * maxBatches
            const failures: RuntimeAppGcDependencyFailure[] = []
            const details: Record<string, unknown> = { dryRun: true }
            const scan = await this.scanOrphanOwnershipRows({
                repo,
                maxBatches,
            })
            let orphanContainers: string[] = []
            if (scan.truncated) {
                failures.push({
                    reason: 'orphan_ownership_scan_truncated',
                    dependency: RUNTIME_APP_GC_STORE_DEPENDENCY,
                    manualPath: RUNTIME_APP_GC_STORE_MANUAL_PATH,
                })
            } else if (engine === undefined) {
                failures.push({
                    reason: 'process_engine_unavailable',
                    dependency: RUNTIME_APP_GC_PROCESS_ENGINE_DEPENDENCY,
                    manualPath: RUNTIME_APP_GC_PROCESS_ENGINE_MANUAL_PATH,
                })
            } else {
                try {
                    const containers = await engine.listChildProcesses()
                    orphanContainers = selectOrphanProcessContainers(
                        containers,
                        scan.rows,
                        now
                    ).map((container) => container.id)
                } catch (cause) {
                    const classified = classifyEngineError(cause)
                    failures.push({
                        reason: classified.reason,
                        dependency: classified.dependency,
                        manualPath: manualPathForDependency(
                            classified.dependency
                        ),
                    })
                }
            }
            const expirablePortLeases: RuntimePortLeaseRecord[] = []
            for (const lease of portLeaseCandidates) {
                const probe = await this.probePortLease({
                    repo,
                    engine,
                    lease,
                    now,
                })
                if (probe.action === 'skip') {
                    if (probe.failure !== null) failures.push(probe.failure)
                    this.skippedLease(details, probe.skipEntry)
                    continue
                }
                expirablePortLeases.push(lease)
            }
            const truncated =
                processes.length >= batchLimit ||
                jobs.length >= batchLimit ||
                scheduleRuns.length >= batchLimit ||
                portLeaseCandidates.length >= batchLimit ||
                tasks.length >= batchLimit ||
                storage.length >= batchLimit ||
                secret.length >= batchLimit ||
                eventsCount > eventCap ||
                scan.truncated ||
                orphanContainers.length >= batchLimit
            const counts: RuntimeAppGcCounts = {
                processesExpired: processes.length,
                orphanContainersRemoved: orphanContainers.length,
                jobsExpired: jobs.length,
                scheduleRunsReconciled: scheduleRuns.length,
                portLeasesExpired: expirablePortLeases.length,
                tasksExpired: tasks.length,
                storageLeasesExpired: storage.length,
                secretLeasesExpired: secret.length,
                eventsPruned: Math.min(eventsCount, eventCap),
                batches: 0,
                truncated,
            }
            const candidates: RuntimeAppGcCandidates = {
                processes: processes.map((row) => row.id),
                orphanContainers,
                jobs: jobs.map((row) => row.id),
                scheduleRuns: scheduleRuns.map((entry) => entry.run.id),
                portLeases: expirablePortLeases.map((row) => row.id),
                tasks: tasks.map((row) => row.taskId),
                storageLeases: storage.map((row) => row.id),
                secretLeases: secret.map((row) => row.id),
            }
            const failure = failures[0] ?? null
            return {
                counts,
                candidates,
                truncated,
                failure,
                details: {
                    ...details,
                    dryRun: true,
                    estimated: counts,
                    candidates: {
                        processes: candidates.processes,
                        orphanContainers: candidates.orphanContainers,
                        jobs: candidates.jobs,
                        scheduleRuns: candidates.scheduleRuns,
                        portLeases: candidates.portLeases,
                        tasks: candidates.tasks,
                        storageLeases: candidates.storageLeases,
                        secretLeases: candidates.secretLeases,
                        events: Math.min(eventsCount, eventCap),
                    },
                    ...(failures.length === 0
                        ? {}
                        : { dependencyFailures: failures }),
                },
            }
        }

        private async executeRun(input: {
            readonly repo: RuntimeAppGcRepositoryShape
            readonly engine: ProcessEnginePortShape | undefined
            readonly now: Date
            readonly batchLimit: number
            readonly maxBatches: number
            readonly cutoff: Date
            readonly leaseOwner: string
            readonly leaseMs: number
        }): Promise<GcRunExecution> {
            const {
                repo,
                engine,
                now,
                batchLimit,
                maxBatches,
                cutoff,
                leaseOwner,
                leaseMs,
            } = input
            const mutable = {
                processesExpired: 0,
                orphanContainersRemoved: 0,
                jobsExpired: 0,
                scheduleRunsReconciled: 0,
                portLeasesExpired: 0,
                tasksExpired: 0,
                storageLeasesExpired: 0,
                secretLeasesExpired: 0,
                eventsPruned: 0,
            }
            const failures: RuntimeAppGcDependencyFailure[] = []
            const details: Record<string, unknown> = { dryRun: false }
            let batches = 0
            let truncated = false
            let leaseLost = false

            const countsSnapshot = (): RuntimeAppGcCounts => ({
                processesExpired: mutable.processesExpired,
                orphanContainersRemoved: mutable.orphanContainersRemoved,
                jobsExpired: mutable.jobsExpired,
                scheduleRunsReconciled: mutable.scheduleRunsReconciled,
                portLeasesExpired: mutable.portLeasesExpired,
                tasksExpired: mutable.tasksExpired,
                storageLeasesExpired: mutable.storageLeasesExpired,
                secretLeasesExpired: mutable.secretLeasesExpired,
                eventsPruned: mutable.eventsPruned,
                batches,
                truncated,
            })

            const buildOutcome = (
                status: GcRunOutcome['status'],
                refusal: {
                    readonly refusalCode: string | null
                    readonly dependency: string | null
                    readonly manualPath: string | null
                    readonly error: string | null
                }
            ): GcRunOutcome => {
                details.batches = batches
                details.truncated = truncated
                return {
                    status,
                    counts: countsSnapshot(),
                    refusalCode: refusal.refusalCode,
                    dependency: refusal.dependency,
                    manualPath: refusal.manualPath,
                    error: refusal.error,
                    details,
                }
            }

            const renewLease = async (): Promise<void> => {
                if (leaseLost) throw new GcLeaseLostError()
                const renewed = await repo.renewLease({
                    owner: leaseOwner,
                    now: this.now(),
                    leaseMs,
                })
                if (!renewed) {
                    leaseLost = true
                    throw new GcLeaseLostError()
                }
            }

            const audit = async (event: RuntimeAppGcAuditEvent) => {
                await this.safeAudit(repo, { ...event, createdAt: now })
            }

            const perTarget = async <T>(
                list: (limit: number) => Promise<T[]>,
                apply: (row: T) => Promise<void>
            ): Promise<void> => {
                let endedFull = false
                for (let index = 0; index < maxBatches; index += 1) {
                    await renewLease()
                    const rows = await list(batchLimit)
                    if (rows.length === 0) {
                        endedFull = false
                        break
                    }
                    batches += 1
                    for (const row of rows) {
                        await renewLease()
                        await apply(row)
                    }
                    await renewLease()
                    if (rows.length < batchLimit) {
                        endedFull = false
                        break
                    }
                    endedFull = true
                }
                if (endedFull) truncated = true
            }

            try {
                await renewLease()

                // 1. Process TTL.
                await perTarget(
                    (limit) => repo.listExpiredProcesses(now, limit),
                    async (row) => {
                        const updated = await repo.markProcessExpired({
                            processId: row.id,
                            now,
                        })
                        if (updated === null) return
                        mutable.processesExpired += 1
                        await audit({
                            ...auditForProcess(row),
                            action: 'gc.process.expired',
                            resourceType: 'runtime_app_process',
                            resourceId: row.id,
                            outcome: 'allowed',
                            reason: 'ttl_expired',
                            metadata: {
                                previousStatus: row.status,
                                status: updated.status,
                            },
                        })
                    }
                )

                // 2. Orphan child containers (safe selection only).
                const scan = await this.scanOrphanOwnershipRows({
                    repo,
                    maxBatches,
                    beforePage: renewLease,
                    afterPage: renewLease,
                })
                batches += scan.pages
                if (scan.truncated) {
                    truncated = true
                    this.dependencyFailure(failures, details, {
                        reason: 'orphan_ownership_scan_truncated',
                        dependency: RUNTIME_APP_GC_STORE_DEPENDENCY,
                        manualPath: RUNTIME_APP_GC_STORE_MANUAL_PATH,
                    })
                } else if (engine === undefined) {
                    this.dependencyFailure(failures, details, {
                        reason: 'process_engine_unavailable',
                        dependency: RUNTIME_APP_GC_PROCESS_ENGINE_DEPENDENCY,
                        manualPath: RUNTIME_APP_GC_PROCESS_ENGINE_MANUAL_PATH,
                    })
                } else {
                    let containers: ProcessContainerSummary[] | null = null
                    try {
                        await renewLease()
                        containers = await engine.listChildProcesses()
                    } catch (cause) {
                        if (cause instanceof GcLeaseLostError) throw cause
                        const classified = classifyEngineError(cause)
                        this.dependencyFailure(failures, details, {
                            reason: classified.reason,
                            dependency: classified.dependency,
                            manualPath: manualPathForDependency(
                                classified.dependency
                            ),
                            details: { message: classified.message },
                        })
                    }
                    if (containers !== null) {
                        const orphans = selectOrphanProcessContainers(
                            containers,
                            scan.rows,
                            now
                        )
                        details.orphanCandidates = orphans.map(
                            (container) => container.id
                        )
                        for (const container of orphans) {
                            await renewLease()
                            try {
                                await engine.removeProcess(container.id, {
                                    force: true,
                                })
                            } catch (cause) {
                                const classified = classifyEngineError(cause)
                                this.dependencyFailure(failures, details, {
                                    reason: 'orphan_remove_failed',
                                    dependency: classified.dependency,
                                    manualPath: manualPathForDependency(
                                        classified.dependency
                                    ),
                                    resourceId: container.id,
                                    details: {
                                        message: classified.message,
                                    },
                                })
                                await audit({
                                    ...auditForContainer(container, null),
                                    action: 'gc.orphan_container.remove_failed',
                                    resourceType: 'runtime_process_container',
                                    resourceId: container.id,
                                    outcome: 'failed',
                                    reason: 'orphan_remove_failed',
                                    metadata: { message: classified.message },
                                })
                                continue
                            }
                            mutable.orphanContainersRemoved += 1
                            const row =
                                scan.rows.find(
                                    (candidate) =>
                                        candidate.containerId === container.id
                                ) ?? null
                            const reaped =
                                row === null
                                    ? null
                                    : await repo.markOrphanProcessReaped({
                                          processId: row.id,
                                          containerId: container.id,
                                          now,
                                          reason: 'orphan_reaped',
                                      })
                            await audit({
                                ...auditForContainer(container, reaped ?? row),
                                action: 'gc.orphan_container.removed',
                                resourceType: 'runtime_process_container',
                                resourceId: container.id,
                                outcome: 'allowed',
                                reason: 'orphan_reaped',
                                metadata: {
                                    containerName: container.name,
                                    rowUpdated: reaped !== null,
                                },
                            })
                        }
                        await renewLease()
                    }
                }

                // 3. Job TTL expiry.
                await perTarget(
                    (limit) => repo.listExpiredJobs(now, limit),
                    async (row) => {
                        const updated = await repo.expireJob({
                            jobId: row.id,
                            now,
                        })
                        if (updated === null) return
                        mutable.jobsExpired += 1
                        await audit({
                            ...auditForJob(row),
                            action: 'gc.job.expired',
                            resourceType: 'runtime_job',
                            resourceId: row.id,
                            outcome: 'allowed',
                            reason: 'ttl_expired',
                            metadata: {
                                previousStatus: row.status,
                                status: updated.status,
                            },
                        })
                    }
                )

                // 4. Orphan schedule runs (Docker-only; external runs are owned by their providers).
                await perTarget(
                    (limit) => repo.listOrphanScheduleRuns(limit),
                    async (entry) => {
                        if (isExternalScheduleRun(entry.run)) return
                        const decision = scheduleRunReconciliation(entry)
                        const updated = await repo.reconcileScheduleRun({
                            runId: entry.run.id,
                            now,
                            status: decision.status,
                            error: decision.error,
                        })
                        if (updated === null) return
                        mutable.scheduleRunsReconciled += 1
                        await audit({
                            ...auditForScheduleRun(updated),
                            action: 'gc.schedule_run.reconciled',
                            resourceType: 'runtime_app_schedule_run',
                            resourceId: updated.id,
                            outcome:
                                updated.status === 'failed'
                                    ? 'failed'
                                    : 'allowed',
                            reason: decision.error,
                            metadata: {
                                status: updated.status,
                                jobId: entry.run.jobId,
                                jobStatus: entry.job?.status ?? null,
                            },
                        })
                    }
                )

                // 5. Port leases with owner-alive / port-conflict probes.
                let portCursor: RuntimeAppGcPortLeaseCursor | undefined
                let portEndedFull = false
                for (let index = 0; index < maxBatches; index += 1) {
                    await renewLease()
                    const leases = await repo.listExpiredPortLeases(
                        now,
                        batchLimit,
                        portCursor
                    )
                    if (leases.length === 0) {
                        portEndedFull = false
                        break
                    }
                    batches += 1
                    const lastLease = leases[leases.length - 1]
                    if (lastLease === undefined) {
                        portEndedFull = false
                        break
                    }
                    portCursor = {
                        expiresAt: lastLease.expiresAt ?? now,
                        id: lastLease.id,
                    }
                    for (const lease of leases) {
                        const probe = await this.probePortLease({
                            repo,
                            engine,
                            lease,
                            now,
                        })
                        if (probe.action === 'skip') {
                            if (probe.failure !== null) {
                                this.dependencyFailure(
                                    failures,
                                    details,
                                    probe.failure
                                )
                            }
                            this.skippedLease(details, probe.skipEntry)
                            if (probe.auditOwnerAlive) {
                                await audit({
                                    ...auditForLease(lease),
                                    action: 'gc.port_lease.skipped',
                                    resourceType: 'runtime_port_lease',
                                    resourceId: lease.id,
                                    outcome: 'denied',
                                    reason: probe.reason,
                                    metadata: probe.metadata,
                                })
                            }
                            continue
                        }
                        await renewLease()
                        const updated = await repo.expirePortLease({
                            leaseId: lease.id,
                            now,
                            reason: probe.reason,
                        })
                        if (updated === null) continue
                        mutable.portLeasesExpired += 1
                        await audit({
                            ...auditForLease(lease),
                            action: 'gc.port_lease.expired',
                            resourceType: 'runtime_port_lease',
                            resourceId: lease.id,
                            outcome: 'allowed',
                            reason: probe.reason,
                            metadata: {
                                conflictDetected: probe.conflict,
                                processId: lease.processId,
                                nodeId: lease.nodeId,
                                port: lease.port,
                                protocol: lease.protocol,
                            },
                        })
                    }
                    await renewLease()
                    if (leases.length < batchLimit) {
                        portEndedFull = false
                        break
                    }
                    portEndedFull = true
                }
                if (portEndedFull) {
                    const remaining = await repo.listExpiredPortLeases(
                        now,
                        1,
                        portCursor
                    )
                    truncated = remaining.length > 0
                }

                // 6. Tasks.
                await perTarget(
                    (limit) => repo.listExpiredTasks(now, limit),
                    async (row) => {
                        const updated = await repo.expireTask({
                            taskId: row.taskId,
                            now,
                        })
                        if (updated === null) return
                        mutable.tasksExpired += 1
                        await audit({
                            ...auditForTask(row),
                            action: 'gc.task.expired',
                            resourceType: 'runtime_app_task',
                            resourceId: row.taskId,
                            outcome: 'allowed',
                            reason: 'ttl_expired',
                            metadata: {
                                previousStatus: row.status,
                                status: updated.status,
                            },
                        })
                    }
                )

                // 7. Storage credential leases.
                await perTarget(
                    (limit) => repo.listExpiredStorageLeases(now, limit),
                    async (row) => {
                        const updated = await repo.expireStorageLease({
                            leaseId: row.id,
                            now,
                        })
                        if (updated === null) return
                        mutable.storageLeasesExpired += 1
                        await audit({
                            ...auditForStorage(row),
                            action: 'gc.storage_lease.expired',
                            resourceType:
                                'runtime_app_storage_credential_lease',
                            outcome: 'allowed',
                            reason: 'ttl_expired',
                            metadata: {
                                bucketName: row.bucketName,
                                status: updated.status,
                            },
                        })
                    }
                )

                // 8. Secret leases.
                await perTarget(
                    (limit) => repo.listExpiredSecretLeases(now, limit),
                    async (row) => {
                        const updated = await repo.expireSecretLease({
                            leaseId: row.id,
                            now,
                        })
                        if (updated === null) return
                        mutable.secretLeasesExpired += 1
                        await audit({
                            ...auditForSecret(row),
                            action: 'gc.secret_lease.expired',
                            resourceType: 'runtime_app_secret_lease',
                            outcome: 'allowed',
                            reason: 'ttl_expired',
                            metadata: {
                                secretRef: row.secretRef,
                                action: row.action,
                                status: updated.status,
                            },
                        })
                    }
                )

                // 9. Event retention prune (bounded batches).
                let eventsEndedFull = false
                for (let index = 0; index < maxBatches; index += 1) {
                    await renewLease()
                    const pruned = await repo.pruneEvents({
                        cutoff,
                        limit: batchLimit,
                    })
                    if (pruned === 0) {
                        eventsEndedFull = false
                        break
                    }
                    batches += 1
                    mutable.eventsPruned += pruned
                    await audit({
                        organizationId: 'system',
                        action: 'gc.events.pruned',
                        resourceType: 'runtime_app_events',
                        outcome: 'allowed',
                        reason: 'retention',
                        metadata: {
                            pruned,
                            cutoff: cutoff.toISOString(),
                        },
                    })
                    await renewLease()
                    if (pruned < batchLimit) {
                        eventsEndedFull = false
                        break
                    }
                    eventsEndedFull = true
                }
                if (eventsEndedFull) truncated = true

                const firstFailure = failures[0] ?? null
                return {
                    outcome: buildOutcome(
                        failures.length > 0 ? 'partial' : 'succeeded',
                        {
                            refusalCode: firstFailure?.reason ?? null,
                            dependency: firstFailure?.dependency ?? null,
                            manualPath: firstFailure?.manualPath ?? null,
                            error: null,
                        }
                    ),
                    fatal: null,
                }
            } catch (cause) {
                if (cause instanceof GcLeaseLostError) {
                    return {
                        outcome: buildOutcome('failed', {
                            refusalCode: RUNTIME_APP_GC_LEASE_LOST_REASON,
                            dependency: RUNTIME_APP_GC_LEASE_DEPENDENCY,
                            manualPath: RUNTIME_APP_GC_LEASE_MANUAL_PATH,
                            error: 'Runtime-app GC lease was lost before completion',
                        }),
                        fatal: null,
                    }
                }
                this.dependencyFailure(failures, details, {
                    reason: 'runtime_store_unavailable',
                    dependency: RUNTIME_APP_GC_STORE_DEPENDENCY,
                    manualPath: RUNTIME_APP_GC_STORE_MANUAL_PATH,
                })
                const outcome = buildOutcome('failed', {
                    refusalCode: 'runtime_store_unavailable',
                    dependency: RUNTIME_APP_GC_STORE_DEPENDENCY,
                    manualPath: RUNTIME_APP_GC_STORE_MANUAL_PATH,
                    error: 'runtime_store_unavailable',
                })
                return { outcome, fatal: storeFailure() }
            }
        }

        estimate(
            nowInput?: Date,
            options: RuntimeAppGcEstimateOptions = {}
        ): ReturnType<RuntimeAppGcServiceShape['estimate']> {
            return Effect.gen({ self: this }, function* () {
                const repo = yield* RuntimeAppGcRepository
                const engine = Option.getOrUndefined(
                    yield* Effect.serviceOption(ProcessEnginePort)
                )
                const now = this.now(nowInput ?? options.now)
                const batchLimit = boundedBatchLimit(
                    options.batchLimit ?? this.config.batchLimit
                )
                const maxBatches = boundedMaxBatches(
                    options.maxBatches ?? this.config.maxBatches
                )
                const leaseOwner =
                    options.leaseOwner ?? `gc:estimate:${randomUUID()}`
                const leaseAcquired = options.leaseAlreadyAcquired !== true
                const cutoff = gcEventCutoff(now, this.retentionHours())
                if (leaseAcquired) {
                    const claimed = yield* storeCall(() =>
                        repo.claimLease({
                            owner: leaseOwner,
                            now,
                            leaseMs: this.config.leaseMs,
                        })
                    )
                    if (!claimed) {
                        return yield* Effect.fail(
                            new RuntimeAppG03ConflictError(
                                'gc_lease_held',
                                'Runtime-app GC lease is held by another runner'
                            )
                        )
                    }
                }
                const flow = Effect.gen({ self: this }, function* () {
                    const run = yield* storeCall(() =>
                        repo.insertRun({
                            trigger: 'dry_run',
                            dryRun: true,
                            cutoff,
                            actorId: options.actorId ?? this.actorId ?? null,
                            startedAt: now,
                            details: { dryRun: true },
                        })
                    )
                    const outcome = yield* Effect.result(
                        Effect.tryPromise({
                            try: async (signal) => {
                                signal.throwIfAborted()
                                const result = await this.executeEstimate({
                                    repo,
                                    engine,
                                    now,
                                    batchLimit,
                                    maxBatches,
                                    cutoff,
                                })
                                signal.throwIfAborted()
                                return result
                            },
                            catch: () => storeFailure(),
                        })
                    )
                    if (outcome._tag === 'Failure') {
                        yield* Effect.promise(() =>
                            repo
                                .finishRun({
                                    id: run.id,
                                    status: 'failed',
                                    counts: emptyRuntimeAppGcCounts(),
                                    error: 'runtime_store_unavailable',
                                    finishedAt: now,
                                })
                                .catch(() => null)
                        )
                        return yield* Effect.fail(outcome.failure)
                    }
                    const result = outcome.success
                    const finished = yield* storeCall(() =>
                        repo.finishRun({
                            id: run.id,
                            status:
                                result.failure === null
                                    ? 'succeeded'
                                    : 'refused',
                            counts: {
                                ...emptyRuntimeAppGcCounts(),
                                truncated: result.truncated,
                            },
                            refusalCode: result.failure?.reason ?? null,
                            dependency: result.failure?.dependency ?? null,
                            manualPath: result.failure?.manualPath ?? null,
                            details: result.details,
                            finishedAt: now,
                        })
                    )
                    if (finished === null) {
                        return yield* Effect.fail(storeFailure())
                    }
                    return {
                        run: finished,
                        counts: result.counts,
                        candidates: result.candidates,
                        truncated: result.truncated,
                    }
                })
                if (!leaseAcquired) return yield* flow
                return yield* flow.pipe(
                    Effect.ensuring(
                        Effect.promise(() =>
                            repo
                                .releaseLease({ owner: leaseOwner, now })
                                .catch(() => false)
                        )
                    )
                )
            })
        }

        run(
            input: RuntimeAppGcRunInput = {}
        ): ReturnType<RuntimeAppGcServiceShape['run']> {
            return Effect.gen({ self: this }, function* () {
                if (input.dryRun === true) {
                    const estimate = yield* this.estimate(input.now, {
                        actorId: input.actorId,
                        batchLimit: input.batchLimit,
                        maxBatches: input.maxBatches,
                        leaseOwner: input.leaseOwner,
                        leaseAlreadyAcquired: input.leaseAlreadyAcquired,
                    })
                    return estimate.run
                }
                const repo = yield* RuntimeAppGcRepository
                const engine = Option.getOrUndefined(
                    yield* Effect.serviceOption(ProcessEnginePort)
                )
                const now = this.now(input.now)
                const batchLimit = boundedBatchLimit(
                    input.batchLimit ?? this.config.batchLimit
                )
                const maxBatches = boundedMaxBatches(
                    input.maxBatches ?? this.config.maxBatches
                )
                const retentionHours = this.retentionHours(
                    input.eventRetentionHours
                )
                const cutoff = gcEventCutoff(now, retentionHours)
                const leaseOwner = input.leaseOwner ?? `gc:${randomUUID()}`
                const leaseAcquired = input.leaseAlreadyAcquired !== true
                const trigger: RuntimeAppGcTrigger = input.trigger ?? 'manual'
                if (leaseAcquired) {
                    const claimed = yield* storeCall(() =>
                        repo.claimLease({
                            owner: leaseOwner,
                            now,
                            leaseMs: this.config.leaseMs,
                        })
                    )
                    if (!claimed) {
                        return yield* Effect.fail(
                            new RuntimeAppG03ConflictError(
                                'gc_lease_held',
                                'Runtime-app GC lease is held by another runner'
                            )
                        )
                    }
                }
                const flow = Effect.gen({ self: this }, function* () {
                    const run = yield* storeCall(() =>
                        repo.insertRun({
                            trigger,
                            dryRun: false,
                            cutoff,
                            actorId: input.actorId ?? this.actorId ?? null,
                            startedAt: now,
                            details: { dryRun: false },
                        })
                    )
                    const outcome = yield* Effect.result(
                        Effect.tryPromise({
                            try: async (signal) => {
                                signal.throwIfAborted()
                                const result = await this.executeRun({
                                    repo,
                                    engine,
                                    now,
                                    batchLimit,
                                    maxBatches,
                                    cutoff,
                                    leaseOwner,
                                    leaseMs: this.config.leaseMs,
                                })
                                signal.throwIfAborted()
                                return result
                            },
                            catch: () => storeFailure(),
                        })
                    )
                    if (outcome._tag === 'Failure') {
                        yield* Effect.promise(() =>
                            repo
                                .finishRun({
                                    id: run.id,
                                    status: 'failed',
                                    counts: emptyRuntimeAppGcCounts(),
                                    error: 'runtime_store_unavailable',
                                    finishedAt: now,
                                })
                                .catch(() => null)
                        )
                        return yield* Effect.fail(outcome.failure)
                    }
                    const execution = outcome.success
                    const result = execution.outcome
                    if (execution.fatal !== null) {
                        yield* Effect.promise(() =>
                            repo
                                .finishRun({
                                    id: run.id,
                                    status: result.status,
                                    counts: result.counts,
                                    refusalCode: result.refusalCode,
                                    dependency: result.dependency,
                                    manualPath: result.manualPath,
                                    error: result.error,
                                    details: result.details,
                                    finishedAt: now,
                                })
                                .catch(() => null)
                        )
                        return yield* Effect.fail(execution.fatal)
                    }
                    const finished = yield* storeCall(() =>
                        repo.finishRun({
                            id: run.id,
                            status: result.status,
                            counts: result.counts,
                            refusalCode: result.refusalCode,
                            dependency: result.dependency,
                            manualPath: result.manualPath,
                            error: result.error,
                            details: result.details,
                            finishedAt: now,
                        })
                    )
                    if (finished === null) {
                        return yield* Effect.fail(storeFailure())
                    }
                    return finished
                })
                if (!leaseAcquired) return yield* flow
                return yield* flow.pipe(
                    Effect.ensuring(
                        Effect.promise(() =>
                            repo
                                .releaseLease({ owner: leaseOwner, now })
                                .catch(() => false)
                        )
                    )
                )
            })
        }
    }
}
