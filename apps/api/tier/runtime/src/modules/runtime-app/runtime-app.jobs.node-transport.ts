import { Context } from 'effect'

import {
    NODE_ADMIN_SOCKET_MANUAL_PATH,
    sanitizeJobError,
} from './runtime-app.jobs.rules'

export type JobNodeAdminTransportRefusal = {
    readonly ok: false
    readonly code:
        'job_executor_unavailable' | 'node_agent_executor_unavailable'
    readonly dependency: 'node-admin-transport'
    readonly manualPath: string
    readonly message: string
}

export type JobNodeAdminTransportResponse =
    | { readonly ok: true; readonly result: unknown }
    | JobNodeAdminTransportRefusal

export type JobNodeAdminSocketResolution =
    | { readonly ok: true; readonly socketPath: string }
    | JobNodeAdminTransportRefusal

export type JobNodeAdminTransportPortShape = {
    readonly resolveNodeAdminSocket: (
        nodeId: string
    ) => JobNodeAdminSocketResolution
    readonly executeNodeTask: (input: {
        readonly nodeId: string
        readonly jobId: string
        readonly payload: Record<string, unknown>
    }) => Promise<JobNodeAdminTransportResponse>
}

function refusal(
    code: JobNodeAdminTransportRefusal['code'],
    message: string,
    manualPath = NODE_ADMIN_SOCKET_MANUAL_PATH
): JobNodeAdminTransportRefusal {
    return {
        ok: false,
        code,
        dependency: 'node-admin-transport',
        manualPath,
        message: sanitizeJobError(message, 200),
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
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- admin socket mount, not a build input
    const legacy = env.NODE_AGENT_ADMIN_SOCKET
    if (!usableSocketPath(legacy)) {
        return refusal(
            'job_executor_unavailable',
            `No usable admin socket is configured for node '${nodeId}'`
        )
    }
    return { ok: true, socketPath: legacy.trim() }
}

/**
 * Live node-admin transport. It validates the configured admin socket target
 * but always refuses typed because no node-agent admin job executor procedure
 * exists yet: jobs are never silently executed on the local runtime instead.
 */
export const liveJobNodeAdminTransportPort = (
    env?: Readonly<Record<string, string | undefined>>
): JobNodeAdminTransportPortShape => ({
    resolveNodeAdminSocket(nodeId: string): JobNodeAdminSocketResolution {
        return resolveNodeAdminSocketFromEnv(nodeId, env ?? process.env)
    },
    async executeNodeTask(input: {
        readonly nodeId: string
        readonly jobId: string
        readonly payload: Record<string, unknown>
    }): Promise<JobNodeAdminTransportResponse> {
        const resolved = this.resolveNodeAdminSocket(input.nodeId)
        if (!resolved.ok) return resolved
        return refusal(
            'node_agent_executor_unavailable',
            `Node agent admin job execution is unavailable for node '${input.nodeId}' (no admin job procedure exists)`,
            'Operator → Runtime → node agent (upgrade the node agent to expose an admin task executor procedure)'
        )
    },
})

export class JobNodeAdminTransportPort extends Context.Service<
    JobNodeAdminTransportPort,
    JobNodeAdminTransportPortShape
>()('runtime/JobNodeAdminTransportPort') {}
