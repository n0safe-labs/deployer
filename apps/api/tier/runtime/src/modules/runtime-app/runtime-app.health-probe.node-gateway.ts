import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'

import { Context, Effect } from 'effect'

import { DEFAULT_AGENT_ADMIN_SOCKET, agentLink } from '@deployer/mesh-client'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
} from '@deployer/runtime-app-contracts'

import {
    RUNTIME_APP_HEALTH_NODE_ADMIN_MANUAL_PATH,
    RUNTIME_APP_HEALTH_NOTIFICATION_DEPENDENCY,
    RUNTIME_APP_HEALTH_NOTIFICATION_MANUAL_PATH,
    RUNTIME_APP_HEALTH_PLATFORM_SECRET_DEPENDENCY,
    RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
    RUNTIME_APP_HEALTH_PROBE_MANUAL_PATH,
    RUNTIME_APP_HEALTH_REPORT_DEPENDENCY,
    RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH,
    errorMessageOf,
    healthReportComponentFor,
    type RuntimeAppHealthProbeKind,
    type RuntimeAppHealthProbeStatus,
    type RuntimeAppHealthProbeTarget,
} from './runtime-app.health-probe.rules'

import type { ClientContext, ClientLink } from '@orpc/client'

export type AppHealthProbeResult = {
    readonly outcome: RuntimeAppHealthProbeStatus
    readonly reason?: string | null
    readonly dependency?: string | null
    readonly manualPath?: string | null
    readonly durationMs: number
    readonly details?: Record<string, unknown>
    readonly probeKind?: RuntimeAppHealthProbeKind
}

export type AppHealthProbeInput = {
    readonly now: Date
    readonly timeoutMs: number
}

export type AppHealthProbePortShape = {
    readonly probe: (
        target: RuntimeAppHealthProbeTarget,
        input: AppHealthProbeInput
    ) => Promise<AppHealthProbeResult>
}

export type AppHealthReportInput = {
    readonly target: RuntimeAppHealthProbeTarget
    readonly probeRunId: string
    readonly outcome: RuntimeAppHealthProbeStatus
    readonly reason: string | null
    readonly dependency: string | null
    readonly checkedAt: Date
    readonly details: Record<string, unknown>
}

export type AppHealthReportResult = {
    readonly status: 'reported' | 'failed' | 'refused'
    readonly error?: string | null
}

export type AppHealthReportPortShape = {
    readonly report: (
        input: AppHealthReportInput
    ) => Promise<AppHealthReportResult>
}

export type AppHealthNotificationInput = {
    readonly target: RuntimeAppHealthProbeTarget
    readonly probeRunId: string
    readonly previousStatus: RuntimeAppHealthProbeStatus | null
    readonly status: RuntimeAppHealthProbeStatus
    readonly reason: string | null
    readonly checkedAt: Date
    readonly details: Record<string, unknown>
}

export type AppHealthNotificationResult = {
    readonly status: 'sent' | 'failed' | 'refused'
    readonly error?: string | null
}

export type AppHealthNotificationPortShape = {
    readonly notify: (
        input: AppHealthNotificationInput
    ) => Promise<AppHealthNotificationResult>
}

export class AppHealthProbePort extends Context.Service<
    AppHealthProbePort,
    AppHealthProbePortShape
>()('runtime/AppHealthProbePort') {}

export class AppHealthReportPort extends Context.Service<
    AppHealthReportPort,
    AppHealthReportPortShape
>()('runtime/AppHealthReportPort') {}

export class AppHealthNotificationPort extends Context.Service<
    AppHealthNotificationPort,
    AppHealthNotificationPortShape
>()('runtime/AppHealthNotificationPort') {}

/** Short aliases matching the optional-port vocabulary. */
export const HealthReportPort = AppHealthReportPort
export const HealthNotificationPort = AppHealthNotificationPort
export type HealthReportPortShape = AppHealthReportPortShape
export type HealthNotificationPortShape = AppHealthNotificationPortShape
export type HealthReportResult = AppHealthReportResult
export type HealthNotificationResult = AppHealthNotificationResult

type ResolvedSocketTarget = {
    readonly nodeId: string | undefined
    readonly socketPath: string
}

export type NodeAdminHealthProbePortOptions = {
    readonly socketPath?: () => string | undefined
    readonly sockets?: () => Readonly<Record<string, string>>
    readonly link?: (socketPath: string) => ClientLink<ClientContext>
    readonly timeoutMs?: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

function validateSockets(raw: unknown): Record<string, string> {
    if (!isRecord(raw)) {
        throw new Error(
            'admin_sockets_invalid: node admin sockets must be a JSON object of nodeId to socket path'
        )
    }
    const sockets: Record<string, string> = {}
    for (const [nodeId, socketPath] of Object.entries(raw)) {
        if (
            nodeId.length === 0 ||
            typeof socketPath !== 'string' ||
            socketPath.length === 0
        ) {
            throw new Error(
                `admin_sockets_invalid: entry '${nodeId}' must map a nodeId to a non-empty admin socket path`
            )
        }
        sockets[nodeId] = socketPath
    }
    return sockets
}

function parseEnvSockets(): Record<string, string> {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- admin socket map mount, not a build input
    const raw = process.env.NODE_AGENT_ADMIN_SOCKETS
    if (typeof raw !== 'string' || raw.trim().length === 0) return {}
    try {
        return validateSockets(JSON.parse(raw) as unknown)
    } catch (cause) {
        if (
            cause instanceof Error &&
            cause.message.startsWith('admin_sockets')
        ) {
            throw cause
        }
        throw new Error(
            'admin_sockets_invalid: NODE_AGENT_ADMIN_SOCKETS is not valid JSON'
        )
    }
}

async function withTimeout<A>(
    promise: Promise<A>,
    timeoutMs: number
): Promise<A> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(
                    () => {
                        reject(new Error('timeout'))
                    },
                    Math.max(1, timeoutMs)
                )
            }),
        ])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}

function unknownResult(input: {
    readonly reason: string
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly durationMs: number
    readonly details?: Record<string, unknown>
}): AppHealthProbeResult {
    return {
        outcome: 'unknown',
        reason: input.reason,
        dependency: input.dependency,
        manualPath: input.manualPath,
        durationMs: Math.max(0, input.durationMs),
        ...(input.details === undefined ? {} : { details: input.details }),
        probeKind: 'node-admin',
    }
}

function probePayload(
    target: RuntimeAppHealthProbeTarget,
    timeoutMs: number
): Record<string, unknown> {
    const command = target.healthCheckCommand?.trim() ?? ''
    const common = {
        ...(target.nodeId === null || target.nodeId.length === 0
            ? {}
            : { node: target.nodeId }),
        serviceId: target.serviceId,
        ...(target.environment === null || target.environment.length === 0
            ? {}
            : { environment: target.environment }),
        timeoutSeconds: Math.max(
            1,
            Math.min(30, Math.ceil(Math.max(1, timeoutMs) / 1_000))
        ),
    }
    if (command.length > 0) {
        return { ...common, mode: 'command', command }
    }
    const explicitUrl =
        target.healthCheckUrl?.trim() || target.domainUrl?.trim() || ''
    const port = target.healthCheckPort ?? target.port
    let url = explicitUrl
    if (url === '' && port !== null) {
        const scheme = target.healthCheckScheme?.trim() || 'http'
        const host = target.healthCheckHost?.trim() || '127.0.0.1'
        const path = target.healthCheckPath?.trim() || '/'
        const normalizedPath = path.startsWith('/') ? path : `/${path}`
        url = `${scheme}://${host}:${String(port)}${normalizedPath}`
    }
    if (url === '') {
        return { ...common, mode: 'health' }
    }
    const methodRaw = target.healthCheckMethod?.trim().toUpperCase()
    const method =
        methodRaw === 'HEAD' || methodRaw === 'POST' ? methodRaw : 'GET'
    return {
        ...common,
        mode: 'http',
        url,
        method,
        expectedStatus: target.healthCheckExpectedStatus,
        expectedText: target.healthCheckExpectedText,
    }
}

/**
 * Live auto-probe port: calls the existing node-agent mesh `probe.exec`
 * procedure over the node's admin unix socket. Every transport/parse failure
 * yields an honest `unknown` outcome with the node-admin-transport dependency
 * and manual path; it never throws and never fabricates healthy.
 */
export class NodeAdminHealthProbePort implements AppHealthProbePortShape {
    static readonly live = NodeAdminHealthProbePort

    private readonly timeoutMs: number

    constructor(
        private readonly options: NodeAdminHealthProbePortOptions = {}
    ) {
        this.timeoutMs = options.timeoutMs ?? 5_000
    }

    private legacySocketPath(): string {
        const configured = this.options.socketPath?.()
        if (configured !== undefined && configured.length > 0) {
            return configured
        }
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- admin socket mount, not a build input
        const fromEnv = process.env.NODE_AGENT_ADMIN_SOCKET
        if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv
        return DEFAULT_AGENT_ADMIN_SOCKET
    }

    private configuredSockets(): Record<string, string> {
        return this.options.sockets !== undefined
            ? validateSockets(this.options.sockets())
            : parseEnvSockets()
    }

    private resolveSocketTarget(
        requestedNodeId: string | null
    ): ResolvedSocketTarget {
        const sockets = this.configuredSockets()
        const entries = Object.entries(sockets)
        if (entries.length === 0) {
            return {
                nodeId: requestedNodeId ?? undefined,
                socketPath: this.legacySocketPath(),
            }
        }
        const configuredNodes = entries
            .map(([nodeId, socketPath]) => `${nodeId}=${socketPath}`)
            .sort()
            .join(', ')
        if (requestedNodeId === null || requestedNodeId.length === 0) {
            if (entries.length === 1) {
                const [nodeId, socketPath] = entries[0] ?? []
                if (nodeId !== undefined && socketPath !== undefined) {
                    return { nodeId, socketPath }
                }
            }
            throw new Error(
                `node_id_required: multiple node admin sockets are configured for [${configuredNodes}]; specify nodeId`
            )
        }
        const socketPath = sockets[requestedNodeId]
        if (socketPath === undefined) {
            throw new Error(
                `admin_socket_unmapped: node '${requestedNodeId}' (node-admin-transport) has no admin socket; configured nodes: [${configuredNodes}]`
            )
        }
        return { nodeId: requestedNodeId, socketPath }
    }

    async probe(
        target: RuntimeAppHealthProbeTarget,
        input: AppHealthProbeInput
    ): Promise<AppHealthProbeResult> {
        const startedAt = Date.now()
        try {
            const resolved = this.resolveSocketTarget(target.nodeId)
            const injected = this.options.link !== undefined
            if (!injected && !existsSync(resolved.socketPath)) {
                return unknownResult({
                    reason: 'node_admin_transport_unavailable',
                    dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
                    manualPath: RUNTIME_APP_HEALTH_NODE_ADMIN_MANUAL_PATH,
                    durationMs: Date.now() - startedAt,
                    details: {
                        cause: `admin_socket_missing: ${resolved.socketPath}`,
                    },
                })
            }
            const link = injected
                ? this.options.link!(resolved.socketPath)
                : agentLink(resolved.socketPath)
            try {
                const timeoutMs = Math.max(1, input.timeoutMs || this.timeoutMs)
                const payload = probePayload(target, timeoutMs)
                const raw = await withTimeout(
                    Promise.resolve(
                        link.call(['probe', 'exec'], payload, {
                            context: {},
                        }) as Promise<unknown>
                    ),
                    timeoutMs
                )
                const durationMs = Date.now() - startedAt
                if (!isRecord(raw)) {
                    return unknownResult({
                        reason: 'node_probe_invalid_response',
                        dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
                        manualPath: RUNTIME_APP_HEALTH_PROBE_MANUAL_PATH,
                        durationMs,
                    })
                }
                const found = raw.found
                const status = raw.status
                const healthy = raw.healthy
                if (
                    typeof found !== 'boolean' ||
                    typeof healthy !== 'boolean' ||
                    (status !== 'healthy' &&
                        status !== 'unhealthy' &&
                        status !== 'starting' &&
                        status !== 'unknown')
                ) {
                    return unknownResult({
                        reason: 'node_probe_invalid_response',
                        dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
                        manualPath: RUNTIME_APP_HEALTH_PROBE_MANUAL_PATH,
                        durationMs,
                    })
                }
                const safeDetails = {
                    nodeId:
                        typeof raw.nodeId === 'string'
                            ? raw.nodeId.slice(0, 200)
                            : null,
                    container:
                        typeof raw.container === 'string'
                            ? raw.container.slice(0, 200)
                            : null,
                    found,
                    healthStatus: status,
                    message:
                        typeof raw.message === 'string'
                            ? raw.message.slice(0, 300)
                            : null,
                    latencyMs:
                        typeof raw.latencyMs === 'number'
                            ? raw.latencyMs
                            : null,
                    httpStatus:
                        typeof raw.httpStatus === 'number'
                            ? raw.httpStatus
                            : null,
                    exitCode:
                        typeof raw.exitCode === 'number' ? raw.exitCode : null,
                }
                if (!found) {
                    return unknownResult({
                        reason: 'probe_container_not_found',
                        dependency: null,
                        manualPath: RUNTIME_APP_HEALTH_PROBE_MANUAL_PATH,
                        durationMs,
                        details: safeDetails,
                    })
                }
                if (status === 'healthy' && healthy) {
                    return {
                        outcome: 'healthy',
                        reason: null,
                        dependency: null,
                        manualPath: null,
                        durationMs,
                        details: safeDetails,
                        probeKind: 'node-admin',
                    }
                }
                if (status === 'unhealthy') {
                    return {
                        outcome: 'unhealthy',
                        reason: 'probe_unhealthy',
                        dependency: null,
                        manualPath: null,
                        durationMs,
                        details: safeDetails,
                        probeKind: 'node-admin',
                    }
                }
                return unknownResult({
                    reason:
                        status === 'starting'
                            ? 'probe_starting'
                            : 'probe_unknown',
                    dependency: null,
                    manualPath: RUNTIME_APP_HEALTH_PROBE_MANUAL_PATH,
                    durationMs,
                    details: safeDetails,
                })
            } finally {
                const pooled = link as ClientLink<ClientContext> & {
                    closeAll?: () => Promise<void>
                }
                if (typeof pooled.closeAll === 'function') {
                    await pooled.closeAll().catch(() => undefined)
                }
            }
        } catch (cause) {
            return unknownResult({
                reason: 'node_admin_transport_unavailable',
                dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
                manualPath: RUNTIME_APP_HEALTH_NODE_ADMIN_MANUAL_PATH,
                durationMs: Date.now() - startedAt,
                details: { cause: errorMessageOf(cause) },
            })
        }
    }
}

export type HttpAppHealthReportPortOptions = {
    readonly origin?: () => string | undefined
    readonly secret?: () => Promise<string | null> | string | null
    readonly fetch?: typeof fetch
    readonly timeoutMs?: number
    readonly now?: () => Date
}

/**
 * Live health-report port. Signs a short-lived workload delegation assertion
 * and POSTs the auto-probe verdict to `/app/v1/health/report` on the health
 * domain app. Missing origin or signing secret is a typed refusal, never a
 * silent success; it never writes the health-owned report table directly.
 */
export class HttpAppHealthReportPort implements AppHealthReportPortShape {
    static readonly live = HttpAppHealthReportPort

    constructor(
        private readonly options: HttpAppHealthReportPortOptions = {}
    ) {}

    private origin(): string | undefined {
        const raw =
            this.options.origin?.() ??
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- domain app origin, not a build input
            process.env.DEPLOYER_APP_ORIGIN_HEALTH?.trim() ??
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- domain app origin, not a build input
            process.env.HEALTH_SERVICE_URL?.trim()
        if (raw === undefined) return undefined
        const trimmed = raw.replace(/\/+$/u, '')
        return trimmed.length > 0 ? trimmed : undefined
    }

    async report(input: AppHealthReportInput): Promise<AppHealthReportResult> {
        const origin = this.origin()
        if (origin === undefined) {
            return {
                status: 'refused',
                error: `health_report_unavailable: dependency ${RUNTIME_APP_HEALTH_REPORT_DEPENDENCY}; manual path ${RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH}`,
            }
        }
        let secret: string | null = null
        try {
            secret = (await this.options.secret?.()) ?? null
        } catch (cause) {
            return {
                status: 'refused',
                error: `health_report_unavailable: dependency ${RUNTIME_APP_HEALTH_PLATFORM_SECRET_DEPENDENCY}: ${errorMessageOf(cause)}; manual path ${RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH}`,
            }
        }
        if (typeof secret !== 'string' || secret.trim().length === 0) {
            return {
                status: 'refused',
                error: `health_report_unavailable: dependency ${RUNTIME_APP_HEALTH_PLATFORM_SECRET_DEPENDENCY}; manual path ${RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH}`,
            }
        }
        const now = this.options.now?.() ?? input.checkedAt
        const component = healthReportComponentFor({
            outcome: input.outcome,
            reason: input.reason,
            dependency: input.dependency,
        })
        const body = {
            runner: 'node-agent',
            reportedAt: input.checkedAt.toISOString(),
            components: [component],
            details: {
                probeRunId: input.probeRunId,
                deploymentId: input.target.deploymentId,
                probeKind: 'node-admin',
                reason: input.reason,
                dependency: input.dependency,
                ...(Object.keys(input.details).length === 0
                    ? {}
                    : { probe: input.details }),
            },
        }
        let assertion: string
        try {
            assertion = signWorkloadAssertion(
                secret,
                {
                    aud: 'health',
                    sub: `auto-probe:${input.target.deploymentId}`,
                    serviceId: input.target.serviceId,
                    deploymentId: input.target.deploymentId,
                    node: input.target.nodeId ?? 'auto-probe',
                    projectId:
                        input.target.projectId ??
                        '00000000-0000-0000-0000-000000000000',
                    organizationId: input.target.organizationId,
                    environment: input.target.environment ?? 'default',
                    environmentId:
                        input.target.environmentId ??
                        '00000000-0000-0000-0000-000000000000',
                    scopes: ['health.report'],
                    jti: randomUUID(),
                    requestId: `health-probe:${input.probeRunId}`,
                    traceparent: null,
                },
                Math.floor(now.getTime() / 1000)
            )
        } catch (cause) {
            return {
                status: 'refused',
                error: `health_report_unavailable: dependency ${RUNTIME_APP_HEALTH_PLATFORM_SECRET_DEPENDENCY}: ${errorMessageOf(cause)}; manual path ${RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH}`,
            }
        }
        const fetchImpl = this.options.fetch ?? fetch
        const controller = new AbortController()
        const timer = setTimeout(
            () => controller.abort(),
            Math.max(1, this.options.timeoutMs ?? 5_000)
        )
        try {
            const response = await fetchImpl(`${origin}/app/v1/health/report`, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    [WORKLOAD_ASSERTION_HEADER]: assertion,
                    'x-request-id': `health-probe:${input.probeRunId}`,
                },
                body: JSON.stringify(body),
                signal: controller.signal,
            })
            if (response.ok) return { status: 'reported', error: null }
            const status = response.status
            const error = `health_report_http_${String(status)}`
            if (
                status === 401 ||
                status === 403 ||
                status === 409 ||
                status === 412 ||
                status === 503
            ) {
                return { status: 'refused', error }
            }
            return { status: 'failed', error }
        } catch (cause) {
            return {
                status: 'failed',
                error: `health_report_request_failed: ${errorMessageOf(cause)}`,
            }
        } finally {
            clearTimeout(timer)
        }
    }
}

export function healthReportRefusalError(): string {
    return `health_report_unavailable: dependency ${RUNTIME_APP_HEALTH_REPORT_DEPENDENCY}; manual path ${RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH}`
}

export function liveHttpAppHealthReportPort(
    platformSecret: {
        readonly get: () => Effect.Effect<string | null>
    },
    options: Omit<HttpAppHealthReportPortOptions, 'secret'> = {}
): HttpAppHealthReportPort {
    return new HttpAppHealthReportPort({
        ...options,
        secret: () => Effect.runPromise(platformSecret.get()),
    })
}

export function notificationRefusalError(): string {
    return `notification_unavailable: dependency ${RUNTIME_APP_HEALTH_NOTIFICATION_DEPENDENCY}; manual path ${RUNTIME_APP_HEALTH_NOTIFICATION_MANUAL_PATH}`
}
