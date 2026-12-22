export const RUNTIME_APP_HEALTH_PROBE_DEFAULT_INTERVAL_MS = 60_000
export const RUNTIME_APP_HEALTH_PROBE_DEFAULT_FAILURE_THRESHOLD = 3
export const RUNTIME_APP_HEALTH_PROBE_DEFAULT_RECOVERY_THRESHOLD = 2
export const RUNTIME_APP_HEALTH_PROBE_DEFAULT_BATCH_LIMIT = 50
export const RUNTIME_APP_HEALTH_PROBE_DEFAULT_LEASE_MS = 60_000
export const RUNTIME_APP_HEALTH_PROBE_DEFAULT_TIMEOUT_MS = 5_000
export const RUNTIME_APP_HEALTH_PROBE_MAX_BATCH_LIMIT = 500

export const RUNTIME_APP_HEALTH_PROBE_DEPENDENCY = 'node-admin-transport'
export const RUNTIME_APP_HEALTH_REPORT_DEPENDENCY = 'health-report-endpoint'
export const RUNTIME_APP_HEALTH_NOTIFICATION_DEPENDENCY = 'notification-hook'
export const RUNTIME_APP_HEALTH_PLATFORM_SECRET_DEPENDENCY = 'platform-secret'

export const RUNTIME_APP_HEALTH_NODE_ADMIN_MANUAL_PATH =
    'Mount NODE_AGENT_ADMIN_SOCKETS (JSON map of nodeId to admin socket path) or NODE_AGENT_ADMIN_SOCKET into the runtime service and retry; otherwise run the node-agent admin CLI on the node host.'
export const RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH =
    'Configure DEPLOYER_APP_ORIGIN_HEALTH (or HEALTH_SERVICE_URL) to the health domain app and provide the workload assertion signing secret (PlatformSecret), then retry; the probe verdict is still persisted in runtime-app health history.'
export const RUNTIME_APP_HEALTH_NOTIFICATION_MANUAL_PATH =
    'Configure a runtime-app notification hook (notification-hook) and retry; the probe state was persisted and the transition remains visible in runtime-app health history.'
export const RUNTIME_APP_HEALTH_PROBE_MANUAL_PATH =
    'Verify the node-agent admin socket mount (NODE_AGENT_ADMIN_SOCKETS/NODE_AGENT_ADMIN_SOCKET) and node health, then retry; unknown is never reported as healthy.'

export type RuntimeAppHealthProbeTargetKind = 'deployment' | 'app'
export type RuntimeAppHealthProbeKind = 'node-admin' | 'http'
export type RuntimeAppHealthProbeStatus = 'healthy' | 'unhealthy' | 'unknown'
export type RuntimeAppHealthProbeTransition = 'first' | 'changed' | 'unchanged'
export type RuntimeAppHealthProbeReportStatus =
    'not_configured' | 'reported' | 'failed' | 'refused'
export type RuntimeAppHealthNotificationStatus =
    'not_configured' | 'sent' | 'failed' | 'refused'

export type RuntimeAppHealthProbeConfig = {
    readonly enabled: boolean
    readonly intervalMs: number
    readonly failureThreshold: number
    readonly recoveryThreshold: number
    readonly batchLimit: number
    readonly leaseMs: number
    readonly timeoutMs: number
}

const trimmed = (value: string | undefined): string | undefined => {
    if (typeof value !== 'string') return undefined
    const next = value.trim()
    return next.length > 0 ? next : undefined
}

const positiveInt = (value: string | undefined, fallback: number): number => {
    const raw = trimmed(value)
    if (raw === undefined) return fallback
    const parsed = Number(raw)
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback
}

export function resolveRuntimeAppHealthProbeConfig(
    env: Readonly<Record<string, string | undefined>> = process.env
): RuntimeAppHealthProbeConfig {
    const enabledRaw = trimmed(env.RUNTIME_APP_HEALTH_PROBE_ENABLED)
    return {
        enabled: enabledRaw?.toLowerCase() !== 'false',
        intervalMs: positiveInt(
            env.RUNTIME_APP_HEALTH_PROBE_INTERVAL_MS,
            RUNTIME_APP_HEALTH_PROBE_DEFAULT_INTERVAL_MS
        ),
        failureThreshold: positiveInt(
            env.RUNTIME_APP_HEALTH_PROBE_FAILURE_THRESHOLD,
            RUNTIME_APP_HEALTH_PROBE_DEFAULT_FAILURE_THRESHOLD
        ),
        recoveryThreshold: positiveInt(
            env.RUNTIME_APP_HEALTH_PROBE_RECOVERY_THRESHOLD,
            RUNTIME_APP_HEALTH_PROBE_DEFAULT_RECOVERY_THRESHOLD
        ),
        batchLimit: Math.min(
            RUNTIME_APP_HEALTH_PROBE_MAX_BATCH_LIMIT,
            positiveInt(
                env.RUNTIME_APP_HEALTH_PROBE_BATCH_LIMIT,
                RUNTIME_APP_HEALTH_PROBE_DEFAULT_BATCH_LIMIT
            )
        ),
        leaseMs: positiveInt(
            env.RUNTIME_APP_HEALTH_PROBE_LEASE_MS,
            RUNTIME_APP_HEALTH_PROBE_DEFAULT_LEASE_MS
        ),
        timeoutMs: positiveInt(
            env.RUNTIME_APP_HEALTH_PROBE_TIMEOUT_MS,
            RUNTIME_APP_HEALTH_PROBE_DEFAULT_TIMEOUT_MS
        ),
    }
}

export type RuntimeAppHealthProbeTarget = {
    readonly deploymentId: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string
    readonly environmentId: string | null
    readonly environment: string | null
    readonly nodeId: string | null
    readonly targetKind: RuntimeAppHealthProbeTargetKind
    readonly deploymentStatus: string | null
    readonly healthCheckUrl: string | null
    readonly domainUrl: string | null
    readonly healthCheckPath: string | null
    readonly port: number | null
    readonly healthCheckScheme: string | null
    readonly healthCheckHost: string | null
    readonly healthCheckPort: number | null
    readonly healthCheckMethod: string | null
    readonly healthCheckExpectedStatus: number | null
    readonly healthCheckExpectedText: string | null
    readonly healthCheckCommand: string | null
}

export type RuntimeAppHealthProbeStateRecord = {
    readonly deploymentId: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string
    readonly environment: string | null
    readonly nodeId: string | null
    readonly targetKind: RuntimeAppHealthProbeTargetKind
    readonly status: RuntimeAppHealthProbeStatus
    readonly consecutiveFailures: number
    readonly consecutiveSuccesses: number
    readonly failureThreshold: number
    readonly recoveryThreshold: number
    readonly lastProbeRunId: string | null
    readonly lastCheckedAt: Date | null
    readonly lastTransitionAt: Date | null
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: Date | null
    readonly revision: number
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RuntimeAppHealthProbeRunRecord = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string | null
    readonly nodeId: string | null
    readonly targetKind: RuntimeAppHealthProbeTargetKind
    readonly probeKind: RuntimeAppHealthProbeKind
    readonly status: RuntimeAppHealthProbeStatus
    readonly previousStatus: RuntimeAppHealthProbeStatus | null
    readonly transition: RuntimeAppHealthProbeTransition
    readonly reason: string | null
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly durationMs: number
    readonly checkedAt: Date
    readonly slotKey: string
    readonly reportStatus: RuntimeAppHealthProbeReportStatus
    readonly reportError: string | null
    readonly notificationStatus: RuntimeAppHealthNotificationStatus
    readonly notificationError: string | null
    readonly details: Record<string, unknown>
    readonly createdAt: Date
}

export type RuntimeAppHealthAuditEvent = {
    readonly organizationId: string
    readonly projectId?: string | null
    readonly environmentId?: string | null
    readonly environment?: string | null
    readonly serviceId?: string | null
    readonly deploymentId?: string | null
    readonly workloadId?: string | null
    readonly action: string
    readonly resourceType: string
    readonly resourceId?: string | null
    readonly outcome: 'allowed' | 'denied' | 'failed'
    readonly reason?: string | null
    readonly metadata?: Record<string, unknown> | null
    readonly createdAt?: Date
}

export type RuntimeAppHealthProbeEventInput = {
    readonly eventId: string
    readonly target: RuntimeAppHealthProbeTarget
    readonly type: string
    readonly payload: Record<string, unknown>
    readonly publishedAt: Date
}

export function healthProbeSlotKey(now: Date, intervalMs: number): string {
    const interval =
        Number.isFinite(intervalMs) && intervalMs > 0
            ? Math.trunc(intervalMs)
            : RUNTIME_APP_HEALTH_PROBE_DEFAULT_INTERVAL_MS
    return String(Math.floor(now.getTime() / interval))
}

export function hasPriorProbeState(
    state: Pick<
        RuntimeAppHealthProbeStateRecord,
        | 'lastCheckedAt'
        | 'lastProbeRunId'
        | 'consecutiveFailures'
        | 'consecutiveSuccesses'
        | 'status'
    > | null
): boolean {
    if (state === null) return false
    return (
        state.lastCheckedAt !== null ||
        state.lastProbeRunId !== null ||
        state.consecutiveFailures > 0 ||
        state.consecutiveSuccesses > 0 ||
        state.status !== 'unknown'
    )
}

export type RuntimeAppHealthProbeEvaluation = {
    readonly runStatus: RuntimeAppHealthProbeStatus
    readonly nextStatus: RuntimeAppHealthProbeStatus
    readonly consecutiveFailures: number
    readonly consecutiveSuccesses: number
    readonly transition: RuntimeAppHealthProbeTransition
    readonly previousStatus: RuntimeAppHealthProbeStatus | null
}

/**
 * Pure threshold/transition rule for an auto-probe verdict.
 *
 * - healthy increments successes and resets failures; from a non-healthy prior
 *   status the state flips to healthy only at recoveryThreshold, otherwise it
 *   stays at the prior status (unchanged).
 * - unhealthy increments failures and resets successes; the state flips to
 *   unhealthy at failureThreshold, otherwise it stays at the prior status.
 * - unknown is transport/probe uncertainty: it never counts as a failure or a
 *   success (counters reset, so it cannot push a later verdict over a
 *   threshold), and marks the state unknown when it previously differed.
 */
export function evaluateHealthProbeOutcome(input: {
    readonly outcome: RuntimeAppHealthProbeStatus
    readonly reason?: string | null
    readonly state: RuntimeAppHealthProbeStateRecord | null
    readonly failureThreshold: number
    readonly recoveryThreshold: number
}): RuntimeAppHealthProbeEvaluation {
    void input.reason
    const state = hasPriorProbeState(input.state) ? input.state : null
    const previousStatus = state?.status ?? null
    const failureThreshold = state?.failureThreshold ?? input.failureThreshold
    const recoveryThreshold =
        state?.recoveryThreshold ?? input.recoveryThreshold

    if (input.outcome === 'unknown') {
        const transition: RuntimeAppHealthProbeTransition =
            state === null
                ? 'first'
                : state.status === 'unknown'
                  ? 'unchanged'
                  : 'changed'
        return {
            runStatus: 'unknown',
            nextStatus: 'unknown',
            consecutiveFailures: 0,
            consecutiveSuccesses: 0,
            transition,
            previousStatus,
        }
    }

    if (input.outcome === 'healthy') {
        const consecutiveSuccesses = (state?.consecutiveSuccesses ?? 0) + 1
        if (state === null) {
            return {
                runStatus: 'healthy',
                nextStatus: 'healthy',
                consecutiveFailures: 0,
                consecutiveSuccesses,
                transition: 'first',
                previousStatus: null,
            }
        }
        if (state.status === 'healthy') {
            return {
                runStatus: 'healthy',
                nextStatus: 'healthy',
                consecutiveFailures: 0,
                consecutiveSuccesses,
                transition: 'unchanged',
                previousStatus,
            }
        }
        if (consecutiveSuccesses >= recoveryThreshold) {
            return {
                runStatus: 'healthy',
                nextStatus: 'healthy',
                consecutiveFailures: 0,
                consecutiveSuccesses,
                transition: 'changed',
                previousStatus,
            }
        }
        return {
            runStatus: 'healthy',
            nextStatus: state.status,
            consecutiveFailures: 0,
            consecutiveSuccesses,
            transition: 'unchanged',
            previousStatus,
        }
    }

    const consecutiveFailures = (state?.consecutiveFailures ?? 0) + 1
    if (state === null) {
        return {
            runStatus: 'unhealthy',
            nextStatus:
                consecutiveFailures >= failureThreshold
                    ? 'unhealthy'
                    : 'unknown',
            consecutiveFailures,
            consecutiveSuccesses: 0,
            transition: 'first',
            previousStatus: null,
        }
    }
    if (state.status === 'unhealthy') {
        return {
            runStatus: 'unhealthy',
            nextStatus: 'unhealthy',
            consecutiveFailures,
            consecutiveSuccesses: 0,
            transition: 'unchanged',
            previousStatus,
        }
    }
    if (consecutiveFailures >= failureThreshold) {
        return {
            runStatus: 'unhealthy',
            nextStatus: 'unhealthy',
            consecutiveFailures,
            consecutiveSuccesses: 0,
            transition: 'changed',
            previousStatus,
        }
    }
    return {
        runStatus: 'unhealthy',
        nextStatus: state.status,
        consecutiveFailures,
        consecutiveSuccesses: 0,
        transition: 'unchanged',
        previousStatus,
    }
}

export function healthReportComponentFor(input: {
    readonly outcome: RuntimeAppHealthProbeStatus
    readonly reason?: string | null
    readonly dependency?: string | null
}): {
    readonly name: 'auto-probe'
    readonly liveness: 'alive' | 'dead' | 'unknown'
    readonly readiness: 'ready' | 'degraded' | 'not_ready' | 'unknown'
    readonly dependencies?: readonly {
        readonly name: string
        readonly status: 'healthy' | 'unhealthy' | 'unknown'
    }[]
    readonly details?: Record<string, unknown>
} {
    const dependencies =
        input.dependency === null || input.dependency === undefined
            ? undefined
            : [
                  {
                      name: input.dependency.slice(0, 100),
                      status:
                          input.outcome === 'unhealthy'
                              ? ('unhealthy' as const)
                              : ('unknown' as const),
                  },
              ]
    const base = {
        name: 'auto-probe' as const,
        ...(dependencies === undefined ? {} : { dependencies }),
        ...(input.reason === null || input.reason === undefined
            ? {}
            : { details: { reason: input.reason.slice(0, 500) } }),
    }
    if (input.outcome === 'healthy') {
        return { ...base, liveness: 'alive', readiness: 'ready' }
    }
    if (input.outcome === 'unhealthy') {
        return { ...base, liveness: 'unknown', readiness: 'not_ready' }
    }
    return { ...base, liveness: 'unknown', readiness: 'unknown' }
}

export function errorMessageOf(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}
