import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'

import { Context, Effect, Option } from 'effect'

import {
    RuntimeAppG03Error,
    RuntimeAppG03UnavailableError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import {
    AppHealthNotificationPort,
    AppHealthProbePort,
    AppHealthReportPort,
    healthReportRefusalError,
    notificationRefusalError,
    type AppHealthNotificationPortShape,
    type AppHealthProbePortShape,
    type AppHealthReportPortShape,
} from './runtime-app.health-probe.node-gateway'
import {
    RuntimeAppHealthProbeRepository,
    type RuntimeAppHealthProbeRepositoryShape,
} from './runtime-app.health-probe.repository'
import {
    RUNTIME_APP_HEALTH_NODE_ADMIN_MANUAL_PATH,
    RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
    RUNTIME_APP_HEALTH_PROBE_MANUAL_PATH,
    errorMessageOf,
    evaluateHealthProbeOutcome,
    healthProbeSlotKey,
    resolveRuntimeAppHealthProbeConfig,
    type RuntimeAppHealthAuditEvent,
    type RuntimeAppHealthNotificationStatus,
    type RuntimeAppHealthProbeConfig,
    type RuntimeAppHealthProbeKind,
    type RuntimeAppHealthProbeRunRecord,
    type RuntimeAppHealthProbeReportStatus,
    type RuntimeAppHealthProbeStatus,
    type RuntimeAppHealthProbeTarget,
} from './runtime-app.health-probe.rules'

export type RuntimeAppHealthProbeRequirements = RuntimeAppHealthProbeRepository

export type RuntimeAppHealthProbeServiceOptions = {
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly now?: () => Date
    readonly workerId?: string
    readonly intervalMs?: number
    readonly failureThreshold?: number
    readonly recoveryThreshold?: number
    readonly batchLimit?: number
    readonly leaseMs?: number
    readonly timeoutMs?: number
}

export type RuntimeAppHealthProbeCounts = {
    readonly reported: number
    readonly failed: number
    readonly refused: number
    readonly notConfigured: number
}

export type RuntimeAppHealthNotificationCounts = {
    readonly sent: number
    readonly failed: number
    readonly refused: number
    readonly notConfigured: number
}

export type RuntimeAppHealthProbeTickResult = {
    readonly slotKey: string
    readonly targets: number
    readonly probed: number
    readonly replayed: number
    readonly leaseSkipped: number
    readonly transitions: number
    readonly reports: RuntimeAppHealthProbeCounts
    readonly notifications: RuntimeAppHealthNotificationCounts
    readonly errors: readonly string[]
}

export type RuntimeAppHealthProbeServiceShape = {
    readonly tick: (input?: {
        readonly now?: Date
    }) => Effect.Effect<
        RuntimeAppHealthProbeTickResult,
        RuntimeAppG03ServiceError,
        RuntimeAppHealthProbeRequirements
    >
}

function storeFailure() {
    return new RuntimeAppG03UnavailableError(
        'runtime_store_unavailable',
        'Runtime app health probe store is unavailable',
        {
            dependency: 'platform-database',
            manualPath:
                'Apply migration 0327_runtime_app_gc_health_probes and verify the platform Postgres connection, then retry health auto-probe.',
        }
    )
}

type NormalizedProbe = {
    readonly outcome: RuntimeAppHealthProbeStatus
    readonly reason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly durationMs: number
    readonly details: Record<string, unknown>
    readonly probeKind: RuntimeAppHealthProbeKind
}

/**
 * Runtime-app health auto-probe service: bounded target sweep, per-target CAS
 * lease, slot-keyed idempotent history, threshold state transitions, optional
 * health report/notification ports with honest refusal recording, internal
 * events and audit rows. Unknown (transport/probe) never counts toward the
 * failure threshold and never becomes healthy.
 */
export class RuntimeAppHealthProbeService extends Context.Service<
    RuntimeAppHealthProbeService,
    RuntimeAppHealthProbeServiceShape
>()('runtime/RuntimeAppHealthProbeService') {
    static readonly live = class RuntimeAppHealthProbeServiceImpl implements RuntimeAppHealthProbeServiceShape {
        private readonly config: RuntimeAppHealthProbeConfig
        private readonly nowOverride: (() => Date) | undefined
        private readonly workerId: string
        private cursor: string | null = null

        constructor(options: RuntimeAppHealthProbeServiceOptions = {}) {
            const envConfig = resolveRuntimeAppHealthProbeConfig(
                options.env ?? process.env
            )
            this.config = {
                ...envConfig,
                intervalMs: options.intervalMs ?? envConfig.intervalMs,
                failureThreshold:
                    options.failureThreshold ?? envConfig.failureThreshold,
                recoveryThreshold:
                    options.recoveryThreshold ?? envConfig.recoveryThreshold,
                batchLimit: options.batchLimit ?? envConfig.batchLimit,
                leaseMs: options.leaseMs ?? envConfig.leaseMs,
                timeoutMs: options.timeoutMs ?? envConfig.timeoutMs,
            }
            this.nowOverride = options.now
            this.workerId =
                options.workerId ??
                `runtime-app-health-probe:${hostname()}:${String(process.pid)}`
        }

        private now(override?: Date): Date {
            return override ?? (this.nowOverride ?? (() => new Date()))()
        }

        private async executeTick(input: {
            readonly repo: RuntimeAppHealthProbeRepositoryShape
            readonly probePort: AppHealthProbePortShape | undefined
            readonly reportPort: AppHealthReportPortShape | undefined
            readonly notifyPort: AppHealthNotificationPortShape | undefined
            readonly now: Date
        }): Promise<RuntimeAppHealthProbeTickResult> {
            const { repo, probePort, reportPort, notifyPort, now } = input
            const repoCall = async <T>(fn: () => Promise<T>): Promise<T> => {
                try {
                    return await fn()
                } catch (cause) {
                    if (cause instanceof RuntimeAppG03Error) throw cause
                    throw storeFailure()
                }
            }
            const slotKey = healthProbeSlotKey(now, this.config.intervalMs)
            const targets = await repoCall(() =>
                repo.listTargets({
                    limit: this.config.batchLimit,
                    cursor: this.cursor,
                })
            )
            if (targets.length < this.config.batchLimit) {
                this.cursor = null
            } else {
                this.cursor = targets[targets.length - 1]?.deploymentId ?? null
            }
            const reports = {
                reported: 0,
                failed: 0,
                refused: 0,
                notConfigured: 0,
            }
            const notifications = {
                sent: 0,
                failed: 0,
                refused: 0,
                notConfigured: 0,
            }
            let probed = 0
            let replayed = 0
            let leaseSkipped = 0
            let transitions = 0
            const errors: string[] = []

            const audit = async (event: RuntimeAppHealthAuditEvent) => {
                await repoCall(() =>
                    repo.insertAudit({ ...event, createdAt: now })
                )
            }

            for (const target of targets) {
                const existing = await repoCall(() =>
                    repo.getProbeRun(target.deploymentId, slotKey)
                )
                if (existing !== null) {
                    replayed += 1
                    continue
                }
                const state = await repoCall(() =>
                    repo.claimTargetLease({
                        target,
                        owner: this.workerId,
                        now,
                        leaseMs: this.config.leaseMs,
                        failureThreshold: this.config.failureThreshold,
                        recoveryThreshold: this.config.recoveryThreshold,
                    })
                )
                if (state === null) {
                    leaseSkipped += 1
                    continue
                }
                let probe: NormalizedProbe
                if (probePort === undefined) {
                    probe = {
                        outcome: 'unknown',
                        reason: 'probe_port_unavailable',
                        dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
                        manualPath: RUNTIME_APP_HEALTH_NODE_ADMIN_MANUAL_PATH,
                        durationMs: 0,
                        details: {},
                        probeKind: 'node-admin',
                    }
                } else {
                    try {
                        const result = await probePort.probe(target, {
                            now,
                            timeoutMs: this.config.timeoutMs,
                        })
                        probe = {
                            outcome:
                                result.outcome === 'healthy' ||
                                result.outcome === 'unhealthy' ||
                                result.outcome === 'unknown'
                                    ? result.outcome
                                    : 'unknown',
                            reason: result.reason ?? null,
                            dependency: result.dependency ?? null,
                            manualPath: result.manualPath ?? null,
                            durationMs: Math.max(
                                0,
                                Math.trunc(result.durationMs ?? 0)
                            ),
                            details: result.details ?? {},
                            probeKind: result.probeKind ?? 'node-admin',
                        }
                    } catch (cause) {
                        probe = {
                            outcome: 'unknown',
                            reason: 'probe_port_failed',
                            dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
                            manualPath: RUNTIME_APP_HEALTH_PROBE_MANUAL_PATH,
                            durationMs: 0,
                            details: { cause: errorMessageOf(cause) },
                            probeKind: 'node-admin',
                        }
                    }
                }
                const evaluation = evaluateHealthProbeOutcome({
                    outcome: probe.outcome,
                    reason: probe.reason,
                    state,
                    failureThreshold: this.config.failureThreshold,
                    recoveryThreshold: this.config.recoveryThreshold,
                })
                const runId = randomUUID()
                const runRecord: RuntimeAppHealthProbeRunRecord = {
                    id: runId,
                    organizationId: target.organizationId,
                    projectId: target.projectId,
                    serviceId: target.serviceId,
                    deploymentId: target.deploymentId,
                    environment: target.environment,
                    nodeId: target.nodeId,
                    targetKind: target.targetKind,
                    probeKind: probe.probeKind,
                    status: evaluation.runStatus,
                    previousStatus: evaluation.previousStatus,
                    transition: evaluation.transition,
                    reason: probe.reason,
                    dependency: probe.dependency,
                    manualPath: probe.manualPath,
                    durationMs: probe.durationMs,
                    checkedAt: now,
                    slotKey,
                    reportStatus: 'not_configured',
                    reportError: null,
                    notificationStatus: 'not_configured',
                    notificationError: null,
                    details: probe.details,
                    createdAt: now,
                }
                const inserted = await repoCall(() =>
                    repo.insertProbeRun(runRecord)
                )
                if (!inserted.inserted) {
                    await repo
                        .releaseTargetLease({
                            deploymentId: target.deploymentId,
                            owner: this.workerId,
                            now,
                        })
                        .catch(() => false)
                    replayed += 1
                    continue
                }
                const updatedState = await repoCall(() =>
                    repo.updateState({
                        deploymentId: target.deploymentId,
                        owner: this.workerId,
                        expectedRevision: state.revision,
                        now,
                        patch: {
                            status: evaluation.nextStatus,
                            consecutiveFailures: evaluation.consecutiveFailures,
                            consecutiveSuccesses:
                                evaluation.consecutiveSuccesses,
                            lastProbeRunId: runId,
                            lastCheckedAt: now,
                            lastTransitionAt:
                                evaluation.transition === 'unchanged'
                                    ? state.lastTransitionAt
                                    : now,
                        },
                    })
                )
                if (updatedState === null) {
                    await repo
                        .releaseTargetLease({
                            deploymentId: target.deploymentId,
                            owner: this.workerId,
                            now,
                        })
                        .catch(() => false)
                    errors.push(
                        `state_update_skipped:${target.deploymentId}:lease_or_revision_lost`
                    )
                }

                let reportStatus: RuntimeAppHealthProbeReportStatus = 'refused'
                let reportError: string | null = healthReportRefusalError()
                if (reportPort !== undefined) {
                    reportStatus = 'not_configured'
                    reportError = null
                    try {
                        const reportResult = await reportPort.report({
                            target,
                            probeRunId: runId,
                            outcome: evaluation.runStatus,
                            reason: probe.reason,
                            dependency: probe.dependency,
                            checkedAt: now,
                            details: probe.details,
                        })
                        if (reportResult.status === 'reported') {
                            reportStatus = 'reported'
                            reportError = null
                        } else if (reportResult.status === 'refused') {
                            reportStatus = 'refused'
                            reportError =
                                reportResult.error ?? 'health_report_refused'
                        } else {
                            reportStatus = 'failed'
                            reportError =
                                reportResult.error ?? 'health_report_failed'
                        }
                    } catch (cause) {
                        reportStatus = 'failed'
                        reportError = `health_report_failed: ${errorMessageOf(cause)}`
                    }
                }

                let notificationStatus: RuntimeAppHealthNotificationStatus =
                    'not_configured'
                let notificationError: string | null = null
                if (evaluation.transition === 'changed') {
                    if (notifyPort === undefined) {
                        notificationStatus = 'refused'
                        notificationError = notificationRefusalError()
                    } else {
                        try {
                            const notifyResult = await notifyPort.notify({
                                target,
                                probeRunId: runId,
                                previousStatus: evaluation.previousStatus,
                                status: evaluation.nextStatus,
                                reason: probe.reason,
                                checkedAt: now,
                                details: probe.details,
                            })
                            if (notifyResult.status === 'sent') {
                                notificationStatus = 'sent'
                                notificationError = null
                            } else if (notifyResult.status === 'refused') {
                                notificationStatus = 'refused'
                                notificationError =
                                    notifyResult.error ?? 'notification_refused'
                            } else {
                                notificationStatus = 'failed'
                                notificationError =
                                    notifyResult.error ?? 'notification_failed'
                            }
                        } catch (cause) {
                            notificationStatus = 'failed'
                            notificationError = `notification_failed: ${errorMessageOf(cause)}`
                        }
                    }
                }
                const updatedRun = await repoCall(() =>
                    repo.updateProbeRun({
                        runId,
                        reportStatus,
                        reportError,
                        notificationStatus,
                        notificationError,
                    })
                )
                void updatedRun
                if (reportStatus === 'reported') reports.reported += 1
                else if (reportStatus === 'failed') reports.failed += 1
                else if (reportStatus === 'refused') reports.refused += 1
                else reports.notConfigured += 1
                if (notificationStatus === 'sent') notifications.sent += 1
                else if (notificationStatus === 'failed')
                    notifications.failed += 1
                else if (notificationStatus === 'refused')
                    notifications.refused += 1
                else notifications.notConfigured += 1

                const safePayload = {
                    probeRunId: runId,
                    deploymentId: target.deploymentId,
                    serviceId: target.serviceId,
                    status: evaluation.runStatus,
                    stateStatus: evaluation.nextStatus,
                    previousStatus: evaluation.previousStatus,
                    transition: evaluation.transition,
                    probeKind: probe.probeKind,
                    durationMs: probe.durationMs,
                    reason: probe.reason,
                    dependency: probe.dependency,
                    reportStatus,
                    notificationStatus,
                }
                try {
                    await repo.insertEvent({
                        eventId: `health-probe:${target.deploymentId}:${slotKey}:${evaluation.runStatus}`,
                        target,
                        type: 'app.health.probe',
                        payload: safePayload,
                        publishedAt: now,
                    })
                } catch {
                    // Event emission is best effort after the required audit.
                }
                try {
                    if (evaluation.transition === 'changed') {
                        await repo.insertEvent({
                            eventId: `health-status:${target.deploymentId}:${slotKey}:${evaluation.nextStatus}:${evaluation.previousStatus ?? 'none'}`,
                            target,
                            type: 'app.health.status.changed',
                            payload: {
                                probeRunId: runId,
                                deploymentId: target.deploymentId,
                                serviceId: target.serviceId,
                                previousStatus: evaluation.previousStatus,
                                status: evaluation.nextStatus,
                                transition: evaluation.transition,
                                reason: probe.reason,
                                probeKind: probe.probeKind,
                                checkedAt: now.toISOString(),
                            },
                            publishedAt: now,
                        })
                    }
                } catch {
                    // Event emission is best effort after the required audit.
                }

                const auditTenant = {
                    organizationId: target.organizationId,
                    projectId: target.projectId,
                    environmentId: target.environmentId,
                    environment: target.environment,
                    serviceId: target.serviceId,
                    deploymentId: target.deploymentId,
                    workloadId: null,
                }
                await audit({
                    ...auditTenant,
                    action: 'health.probe',
                    resourceType: 'runtime_app_health_probe',
                    resourceId: runId,
                    outcome: 'allowed',
                    reason: probe.reason,
                    metadata: safePayload,
                })
                if (evaluation.transition === 'changed') {
                    await audit({
                        ...auditTenant,
                        action: 'health.status_changed',
                        resourceType: 'runtime_app_health_probe',
                        resourceId: runId,
                        outcome: 'allowed',
                        reason: `${evaluation.previousStatus ?? 'unknown'}->${evaluation.nextStatus}`,
                        metadata: {
                            previousStatus: evaluation.previousStatus,
                            status: evaluation.nextStatus,
                            transition: evaluation.transition,
                            probeRunId: runId,
                        },
                    })
                }
                probed += 1
                if (evaluation.transition === 'changed') transitions += 1
            }

            return {
                slotKey,
                targets: targets.length,
                probed,
                replayed,
                leaseSkipped,
                transitions,
                reports,
                notifications,
                errors,
            }
        }

        tick(input?: {
            readonly now?: Date
        }): ReturnType<RuntimeAppHealthProbeServiceShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                const repo = yield* RuntimeAppHealthProbeRepository
                const probePort = Option.getOrUndefined(
                    yield* Effect.serviceOption(AppHealthProbePort)
                )
                const reportPort = Option.getOrUndefined(
                    yield* Effect.serviceOption(AppHealthReportPort)
                )
                const notifyPort = Option.getOrUndefined(
                    yield* Effect.serviceOption(AppHealthNotificationPort)
                )
                const now = this.now(input?.now)
                return yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await this.executeTick({
                            repo,
                            probePort,
                            reportPort,
                            notifyPort,
                            now,
                        })
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (cause) =>
                        cause instanceof RuntimeAppG03Error
                            ? (cause as RuntimeAppG03ServiceError)
                            : storeFailure(),
                })
            })
        }
    }
}
