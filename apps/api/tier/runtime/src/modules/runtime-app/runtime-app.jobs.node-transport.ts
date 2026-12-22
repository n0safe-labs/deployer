import { existsSync } from 'node:fs'

import { Context, Effect } from 'effect'

import { agentLink, createMeshClient } from '@deployer/mesh-client'
import {
    runtimeAdminJobExecInputSchema,
    runtimeAdminJobExecOutputSchema,
    runtimeAdminJobHeartbeatOutputSchema,
    type RuntimeAdminJobExecInput,
    type RuntimeAdminJobExecOutput,
    type RuntimeAdminJobHeartbeatInput,
    type RuntimeAdminJobHeartbeatOutput,
    type RuntimeAdminJobPayload,
    type RuntimeAdminJobResult,
} from '@deployer/node-agent-contracts/node/runtime-job'

import {
    JOB_EXECUTOR_MANUAL_PATH,
    NODE_ADMIN_SOCKET_MANUAL_PATH,
    sanitizeJobError,
} from './runtime-app.jobs.rules'

import type { ClientContext, ClientLink } from '@orpc/client'

export type JobNodeAdminResultSummary = RuntimeAdminJobResult

export type JobNodeAdminTransportRefusal = {
    readonly ok: false
    readonly code: string
    readonly dependency: string
    readonly manualPath: string
    readonly message: string
    readonly retryable: boolean
}

export type JobNodeAdminTransportResponse =
    | { readonly ok: true; readonly result: JobNodeAdminResultSummary }
    | JobNodeAdminTransportRefusal

export type JobNodeAdminSocketResolution =
    | { readonly ok: true; readonly socketPath: string }
    | JobNodeAdminTransportRefusal

export type JobNodeAdminExecuteTaskInput = {
    readonly nodeId: string
    readonly jobId: string
    readonly payload: RuntimeAdminJobPayload | Record<string, unknown>
    readonly leaseOwner?: string
    readonly attempt?: number
    readonly leaseMs?: number
    readonly idempotencyKey?: string
    readonly heartbeatMs?: number
}

export type JobNodeAdminTransportPortShape = {
    readonly resolveNodeAdminSocket: (
        nodeId: string
    ) => JobNodeAdminSocketResolution
    readonly executeNodeTask: (
        input: JobNodeAdminExecuteTaskInput
    ) => Promise<JobNodeAdminTransportResponse>
}

export type JobNodeAdminTransportOptions = {
    readonly link?: (socketPath: string) => ClientLink<ClientContext>
    readonly now?: () => number
    readonly heartbeatMs?: number
    readonly timeoutMs?: number
    readonly exists?: (path: string) => boolean
}

const DEFAULT_JOB_LEASE_MS = 30_000
const DEFAULT_HEARTBEAT_MS = 5_000

type AdminNodeAgentJobApi = {
    readonly runtimeAdminJob: {
        readonly exec: (
            input: RuntimeAdminJobExecInput
        ) => Promise<RuntimeAdminJobExecOutput>
        readonly heartbeat: (
            input: RuntimeAdminJobHeartbeatInput
        ) => Promise<RuntimeAdminJobHeartbeatOutput>
    }
}

function refusal(
    code: string,
    message: string,
    options: {
        readonly dependency?: string
        readonly manualPath?: string
        readonly retryable?: boolean
    } = {}
): JobNodeAdminTransportRefusal {
    return {
        ok: false,
        code,
        dependency: options.dependency ?? 'node-admin-transport',
        manualPath: options.manualPath ?? NODE_ADMIN_SOCKET_MANUAL_PATH,
        message: sanitizeJobError(message, 200),
        retryable: options.retryable ?? false,
    }
}

function usableSocketPath(value: unknown): value is string {
    return (
        typeof value === 'string' &&
        value.trim().length > 0 &&
        !value.includes('\0') &&
        value.trim().startsWith('/')
    )
}

function parseSocketMap(
    raw: string
):
    | { readonly ok: true; readonly sockets: Record<string, string> }
    | { readonly ok: false; readonly message: string } {
    let parsed: unknown
    try {
        parsed = JSON.parse(raw) as unknown
    } catch {
        return {
            ok: false,
            message: 'NODE_AGENT_ADMIN_SOCKETS is not valid JSON',
        }
    }
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
    ) {
        return {
            ok: false,
            message:
                'NODE_AGENT_ADMIN_SOCKETS must be a JSON object of nodeId to socket path',
        }
    }
    const sockets: Record<string, string> = {}
    for (const [nodeId, socketPath] of Object.entries(parsed)) {
        if (nodeId.length > 0 && usableSocketPath(socketPath)) {
            sockets[nodeId] = socketPath.trim()
        }
    }
    return { ok: true, sockets }
}

export function resolveNodeAdminSocketFromEnv(
    nodeId: string,
    env: Readonly<Record<string, string | undefined>> = process.env
): JobNodeAdminSocketResolution {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- admin socket map mount, not a build input
    const rawMap = env.NODE_AGENT_ADMIN_SOCKETS
    if (typeof rawMap === 'string' && rawMap.trim().length > 0) {
        const parsed = parseSocketMap(rawMap)
        if (!parsed.ok) {
            return refusal('job_executor_unavailable', parsed.message)
        }
        const mapped = parsed.sockets[nodeId]
        if (mapped === undefined) {
            return refusal(
                'job_executor_unavailable',
                `No admin socket is configured for node '${nodeId}'`
            )
        }
        return { ok: true, socketPath: mapped }
    }
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- admin socket map mount, not a build input
    const legacy = env.NODE_AGENT_ADMIN_SOCKET
    if (!usableSocketPath(legacy)) {
        return refusal(
            'job_executor_unavailable',
            `No usable admin socket is configured for node '${nodeId}'`
        )
    }
    return { ok: true, socketPath: legacy.trim() }
}

function describeError(error: unknown): string {
    if (error instanceof Error && error.message.length > 0) return error.message
    return 'the node agent is unavailable or refused the request'
}

async function withTimeout<A>(
    promise: Promise<A>,
    timeoutMs: number,
    onTimeout: string
): Promise<A> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(
                    () => {
                        reject(new Error(onTimeout))
                    },
                    Math.max(1, timeoutMs)
                )
            }),
        ])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}

function positiveAttempt(value: number | undefined): number {
    return typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= 1
        ? value
        : 1
}

/**
 * Live node-admin transport: resolves the target node's admin socket, calls
 * `runtimeAdminJob.exec` over the mesh admin door, and keeps the node-local
 * lease alive with periodic heartbeat RPCs while the task runs. It never
 * throws; every transport, timeout, malformed-response or node-mismatch
 * failure becomes a typed refusal.
 */
export function liveJobNodeAdminTransportPort(
    env: Readonly<Record<string, string | undefined>> = process.env,
    options: JobNodeAdminTransportOptions = {}
): JobNodeAdminTransportPortShape {
    const exists = options.exists ?? existsSync
    const resolve = (nodeId: string): JobNodeAdminSocketResolution =>
        resolveNodeAdminSocketFromEnv(nodeId, env)

    return {
        resolveNodeAdminSocket: resolve,

        async executeNodeTask(
            input: JobNodeAdminExecuteTaskInput
        ): Promise<JobNodeAdminTransportResponse> {
            const resolved = resolve(input.nodeId)
            if (!resolved.ok) return resolved
            const attempt = positiveAttempt(input.attempt)
            const leaseMs =
                typeof input.leaseMs === 'number' &&
                Number.isFinite(input.leaseMs)
                    ? Math.max(100, Math.trunc(input.leaseMs))
                    : DEFAULT_JOB_LEASE_MS
            const leaseOwner =
                typeof input.leaseOwner === 'string' &&
                input.leaseOwner.trim().length > 0
                    ? input.leaseOwner
                    : 'runtime-job-executor'
            const idempotencyKey =
                typeof input.idempotencyKey === 'string' &&
                input.idempotencyKey.trim().length > 0
                    ? input.idempotencyKey
                    : `runtime-job:${input.jobId}:${String(attempt)}`
            const parsedInput = runtimeAdminJobExecInputSchema.safeParse({
                jobId: input.jobId,
                nodeId: input.nodeId,
                leaseOwner,
                attempt,
                leaseMs,
                idempotencyKey,
                payload: input.payload,
            })
            if (options.link === undefined || options.exists !== undefined) {
                if (!exists(resolved.socketPath)) {
                    return refusal(
                        'node_agent_executor_unavailable',
                        `Node admin socket '${resolved.socketPath}' is missing for node '${input.nodeId}'`,
                        { retryable: true }
                    )
                }
            }
            if (!parsedInput.success) {
                return refusal(
                    'invalid_job_payload',
                    'Node task payload is invalid for admin job execution',
                    {
                        dependency: 'job-executor',
                        manualPath: JOB_EXECUTOR_MANUAL_PATH,
                        retryable: false,
                    }
                )
            }
            let link: ClientLink<ClientContext> | undefined
            try {
                link =
                    options.link !== undefined
                        ? options.link(resolved.socketPath)
                        : agentLink(resolved.socketPath)
            } catch (cause) {
                return refusal(
                    'node_agent_executor_unavailable',
                    `Could not open the node admin socket for node '${input.nodeId}': ${describeError(cause)}`,
                    { retryable: true }
                )
            }
            if (link === undefined) {
                return refusal(
                    'node_agent_executor_unavailable',
                    `Node admin socket for node '${input.nodeId}' returned no link`,
                    { retryable: true }
                )
            }
            let heartbeatTimer: ReturnType<typeof setInterval> | undefined
            let stopped = false
            try {
                const client = createMeshClient<AdminNodeAgentJobApi>(link)
                const request = parsedInput.data
                const configuredHeartbeat =
                    typeof input.heartbeatMs === 'number' &&
                    Number.isFinite(input.heartbeatMs)
                        ? input.heartbeatMs
                        : options.heartbeatMs !== undefined &&
                            Number.isFinite(options.heartbeatMs)
                          ? options.heartbeatMs
                          : Math.min(
                                DEFAULT_HEARTBEAT_MS,
                                Math.max(100, Math.floor(request.leaseMs / 3))
                            )
                const heartbeatIntervalMs = Math.max(
                    100,
                    Math.trunc(configuredHeartbeat)
                )
                const heartbeatInput: RuntimeAdminJobHeartbeatInput = {
                    jobId: request.jobId,
                    leaseOwner: request.leaseOwner,
                    attempt: request.attempt,
                    leaseMs: request.leaseMs,
                }
                const sendHeartbeat = (): void => {
                    if (stopped) return
                    try {
                        void Promise.resolve(
                            Effect.runPromise(
                                client.runtimeAdminJob.heartbeat(heartbeatInput)
                            )
                        )
                            .then((raw) => {
                                const parsedBeat =
                                    runtimeAdminJobHeartbeatOutputSchema.safeParse(
                                        raw
                                    )
                                if (
                                    parsedBeat.success &&
                                    parsedBeat.data.nodeId !== input.nodeId
                                ) {
                                    return
                                }
                            })
                            .catch(() => undefined)
                    } catch {
                        // A failed heartbeat never breaks the running exec; the
                        // next interval retries until the exec finishes.
                    }
                }
                heartbeatTimer = setInterval(sendHeartbeat, heartbeatIntervalMs)
                const timerWithUnref = heartbeatTimer as ReturnType<
                    typeof setInterval
                > & { readonly unref?: () => void }
                if (typeof timerWithUnref.unref === 'function') {
                    timerWithUnref.unref()
                }
                const timeoutMs =
                    options.timeoutMs !== undefined &&
                    Number.isFinite(options.timeoutMs)
                        ? Math.max(1, Math.trunc(options.timeoutMs))
                        : Math.max(1_000, request.payload.timeoutMs + 5_000)
                const raw: unknown = await withTimeout(
                    Effect.runPromise(client.runtimeAdminJob.exec(request)),
                    timeoutMs,
                    `Node admin job timed out after ${String(timeoutMs)}ms for node '${input.nodeId}'`
                )
                const parsedOutput =
                    runtimeAdminJobExecOutputSchema.safeParse(raw)
                if (!parsedOutput.success) {
                    return refusal(
                        'node_agent_executor_unavailable',
                        `Node admin job returned an invalid response for node '${input.nodeId}'`,
                        { retryable: true }
                    )
                }
                const output = parsedOutput.data
                if (output.jobId !== request.jobId) {
                    return refusal(
                        'node_agent_executor_unavailable',
                        `Node admin job returned a mismatched jobId for node '${input.nodeId}'`,
                        { retryable: true }
                    )
                }
                if (output.nodeId !== input.nodeId) {
                    return refusal(
                        'node_agent_executor_unavailable',
                        `Node admin socket for '${input.nodeId}' answered for node '${output.nodeId}'`,
                        { retryable: true }
                    )
                }
                if (output.ok) {
                    return { ok: true, result: output.result }
                }
                return {
                    ok: false,
                    code: output.code,
                    dependency: output.dependency,
                    manualPath: output.manualPath,
                    message: sanitizeJobError(output.message, 200),
                    retryable: output.retryable,
                }
            } catch (cause) {
                return refusal(
                    'node_agent_executor_unavailable',
                    `Node admin job call failed for node '${input.nodeId}': ${describeError(cause)}`,
                    { retryable: true }
                )
            } finally {
                stopped = true
                if (heartbeatTimer !== undefined) {
                    clearInterval(heartbeatTimer)
                }
                const pooled = link as ClientLink<ClientContext> & {
                    readonly closeAll?: () => Promise<void>
                }
                if (typeof pooled.closeAll === 'function') {
                    try {
                        await pooled.closeAll()
                    } catch {
                        // The link is being discarded; close errors are ignored.
                    }
                }
            }
        },
    }
}

export class JobNodeAdminTransportPort extends Context.Service<
    JobNodeAdminTransportPort,
    JobNodeAdminTransportPortShape
>()('runtime/JobNodeAdminTransportPort') {}
