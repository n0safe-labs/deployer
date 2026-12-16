import { existsSync } from 'node:fs'

import { Context, Effect } from 'effect'

import {
    DEFAULT_AGENT_ADMIN_SOCKET,
    agentLink,
    createMeshClient,
} from '@deployer/mesh-client'

import { RuntimeAppWorkloadCredentialSyncError } from '../runtime-app-workload-credentials.errors'

import type { ClientContext, ClientLink } from '@orpc/client'

type Projection = {
    readonly credentialId: string
    readonly tokenHash: string
    readonly organizationId: string
    readonly projectId: string
    readonly workloadId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly environment: string
    readonly nodeId: string
    readonly scopes: readonly string[]
    readonly status: 'active' | 'retiring' | 'revoked'
    readonly generation: number
    readonly issuedAt: number
    readonly expiresAt: number
    readonly rotatedFrom: string | null
    readonly overlapExpiresAt: number | null
    readonly revokedAt: number | null
}

export type RuntimeAppWorkloadCredentialSnapshot = {
    readonly nodeId: string
    readonly syncedAt: number
    readonly credentials: readonly Projection[]
}

type AdminNodeAgentApi = {
    readonly workload: {
        readonly credentials: (input: {
            readonly nodeId: string
            readonly syncedAt: number
            readonly credentials: readonly Projection[]
        }) => Promise<{
            readonly nodeId: string
            readonly syncedAt: number
            readonly synced: number
        }>
    }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const describeError = (error: unknown): string => {
    if (error instanceof Error && error.message.length > 0) return error.message
    return 'the node agent is unavailable or refused the request'
}

const withTimeout = async <A>(
    promise: Promise<A>,
    timeoutMs: number
): Promise<A> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    reject(
                        new Error(
                            `the node agent did not answer within ${String(timeoutMs)} ms`
                        )
                    )
                }, timeoutMs)
            }),
        ])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}

export type RuntimeAppWorkloadCredentialNodeGatewayShape = {
    readonly syncNode: (
        nodeId: string,
        snapshot: RuntimeAppWorkloadCredentialSnapshot
    ) => Effect.Effect<void, RuntimeAppWorkloadCredentialSyncError>
}

export type RuntimeAppWorkloadCredentialNodeGatewayOptions = {
    readonly socketForNode?: (nodeId: string) => string | undefined
    readonly sockets?: () => Readonly<Record<string, string>>
    readonly defaultSocketPath?: () => string
    readonly link?: (socketPath: string) => ClientLink<ClientContext>
    readonly timeoutMs?: number
}

function parseEnvSockets(): Readonly<Record<string, string>> {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- admin socket map mount, not a build input
    const raw = process.env.NODE_AGENT_ADMIN_SOCKETS
    if (typeof raw !== 'string' || raw.trim().length === 0) return {}
    const parsed: unknown = JSON.parse(raw) as unknown
    if (!isRecord(parsed)) {
        throw new Error(
            'NODE_AGENT_ADMIN_SOCKETS must be a JSON object of nodeId to socket path'
        )
    }
    const sockets: Record<string, string> = {}
    for (const [nodeId, socketPath] of Object.entries(parsed)) {
        if (
            typeof socketPath === 'string' &&
            socketPath.length > 0 &&
            nodeId.length > 0
        ) {
            sockets[nodeId] = socketPath
        }
    }
    return sockets
}

/** Real admin-socket push per target node for operator rotate/revoke. */
export class RuntimeAppWorkloadCredentialNodeGatewayImpl implements RuntimeAppWorkloadCredentialNodeGatewayShape {
    private readonly timeoutMs: number

    constructor(
        private readonly options: RuntimeAppWorkloadCredentialNodeGatewayOptions = {}
    ) {
        this.timeoutMs = options.timeoutMs ?? 5_000
    }

    syncNode(
        nodeId: string,
        snapshot: RuntimeAppWorkloadCredentialSnapshot
    ): Effect.Effect<void, RuntimeAppWorkloadCredentialSyncError> {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                if (snapshot.nodeId !== nodeId) {
                    throw new RuntimeAppWorkloadCredentialSyncError({
                        nodeId,
                        adminSocket: null,
                        reason: `the snapshot is bound to '${snapshot.nodeId}'`,
                    })
                }
                let socketPath: string | undefined
                try {
                    socketPath = this.resolveSocketPath(nodeId)
                } catch (error) {
                    throw new RuntimeAppWorkloadCredentialSyncError({
                        nodeId,
                        adminSocket: null,
                        reason: describeError(error),
                    })
                }
                if (socketPath === undefined) {
                    throw new RuntimeAppWorkloadCredentialSyncError({
                        nodeId,
                        adminSocket: null,
                        reason: 'no admin socket is configured for this node (set NODE_AGENT_ADMIN_SOCKETS or NODE_AGENT_ADMIN_SOCKET)',
                    })
                }
                const injected = this.options.link !== undefined
                if (!injected && !existsSync(socketPath)) {
                    throw new RuntimeAppWorkloadCredentialSyncError({
                        nodeId,
                        adminSocket: socketPath,
                        reason: 'the admin socket is not available',
                    })
                }
                const link =
                    this.options.link !== undefined
                        ? this.options.link(socketPath)
                        : agentLink(socketPath)
                try {
                    const client = createMeshClient<AdminNodeAgentApi>(link)
                    signal.throwIfAborted()
                    const result: unknown = await withTimeout(
                        Effect.runPromise(
                            client.workload.credentials({
                                nodeId: snapshot.nodeId,
                                syncedAt: snapshot.syncedAt,
                                credentials: snapshot.credentials,
                            })
                        ),
                        this.timeoutMs
                    )
                    signal.throwIfAborted()
                    if (
                        !isRecord(result) ||
                        result.nodeId !== snapshot.nodeId
                    ) {
                        throw new Error(
                            'the node agent acknowledged a different node identity'
                        )
                    }
                } catch (error) {
                    if (
                        error instanceof RuntimeAppWorkloadCredentialSyncError
                    ) {
                        throw error
                    }
                    throw new RuntimeAppWorkloadCredentialSyncError({
                        nodeId,
                        adminSocket: socketPath,
                        reason: describeError(error),
                    })
                } finally {
                    const pooled = link as ClientLink<ClientContext> & {
                        closeAll?: () => Promise<void>
                    }
                    if (typeof pooled.closeAll === 'function') {
                        await pooled.closeAll().catch(() => undefined)
                    }
                    signal.throwIfAborted()
                }
            },
            catch: (error) =>
                error instanceof RuntimeAppWorkloadCredentialSyncError
                    ? error
                    : new RuntimeAppWorkloadCredentialSyncError({
                          nodeId,
                          adminSocket: null,
                          reason: describeError(error),
                      }),
        })
    }

    private resolveSocketPath(nodeId: string): string | undefined {
        const direct = this.options.socketForNode?.(nodeId)
        if (direct !== undefined && direct.length > 0) return direct
        const sockets =
            this.options.sockets !== undefined
                ? this.options.sockets()
                : parseEnvSockets()
        const mapped = sockets[nodeId]
        if (mapped !== undefined && mapped.length > 0) return mapped
        if (Object.keys(sockets).length > 0) return undefined
        const configured = this.options.defaultSocketPath?.()
        if (configured !== undefined && configured.length > 0) return configured

        const fromEnv = process.env.NODE_AGENT_ADMIN_SOCKET
        if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv
        return DEFAULT_AGENT_ADMIN_SOCKET
    }
}

export class RuntimeAppWorkloadCredentialNodeGateway extends Context.Service<
    RuntimeAppWorkloadCredentialNodeGateway,
    RuntimeAppWorkloadCredentialNodeGatewayShape
>()('bff/RuntimeAppWorkloadCredentialNodeGateway') {
    static readonly live = RuntimeAppWorkloadCredentialNodeGatewayImpl
}
