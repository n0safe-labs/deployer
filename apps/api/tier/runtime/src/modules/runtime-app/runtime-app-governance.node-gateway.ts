import { existsSync } from 'node:fs'

import { Context, Effect } from 'effect'

import {
    DEFAULT_AGENT_ADMIN_SOCKET,
    agentLink,
    createMeshClient,
} from '@deployer/mesh-client'
import type { RuntimeGovernanceAuditBrokenReason } from '@deployer/runtime-contracts'

import {
    NODE_AGENT_ADMIN_SOCKET_DEPENDENCY,
    NODE_AGENT_ADMIN_SOCKET_MANUAL_PATH,
} from './runtime-app-governance.errors'

import type { ClientContext, ClientLink } from '@orpc/client'

export type NodeAgentRawCheckpoint = {
    readonly id: number
    readonly headSeq: number
    readonly headHash: string
    readonly digest: string
    readonly createdAt: number
}

export type NodeAgentRawVerification = {
    readonly nodeId: string
    readonly ok: boolean
    readonly checked: number
    readonly headSeq: number
    readonly headHash: string
    readonly firstBroken: {
        readonly seq: number
        readonly reason: RuntimeGovernanceAuditBrokenReason
    } | null
}

export type NodeAgentRawExport = {
    readonly nodeId: string
    readonly jsonl: string
    readonly contentHash: string
    readonly eventCount: number
    readonly firstSeq: number | null
    readonly lastSeq: number | null
}

export type NodeAgentRawRetentionStats = {
    readonly nodeId: string
    readonly eventCount: number
    readonly bytes: number
    readonly oldestSeq: number | null
    readonly newestSeq: number | null
    readonly oldestOccurredAt: number | null
    readonly newestOccurredAt: number | null
    readonly checkpointCount: number
    readonly prunedCount: number
}

export type NodeAgentRawApplyRetentionInput = {
    readonly maxAgeMs: number | null
    readonly maxEvents: number | null
    readonly maxBytes: number | null
    readonly dryRun: boolean
}

export type NodeAgentRawApplyRetentionResult = {
    readonly nodeId: string
    readonly ok: boolean
    readonly pruned: number
    readonly prunedThroughSeq: number | null
    readonly retained: number
    readonly reason: string | null
}

/** The admin socket is missing, unreachable, timed out or refused the call. */
export class NodeAgentGovernanceUnavailableError extends Error {
    readonly dependency = NODE_AGENT_ADMIN_SOCKET_DEPENDENCY
    readonly manualPath = NODE_AGENT_ADMIN_SOCKET_MANUAL_PATH
    readonly reason: string

    constructor(reason: string) {
        super(
            `The ${NODE_AGENT_ADMIN_SOCKET_DEPENDENCY} is unavailable (${reason})`
        )
        this.name = 'NodeAgentGovernanceUnavailableError'
        this.reason = reason
    }
}

export type NodeAgentGovernancePortShape = {
    readonly nodes: () => Effect.Effect<
        readonly string[],
        NodeAgentGovernanceUnavailableError
    >
    readonly verify: (
        nodeId?: string
    ) => Effect.Effect<
        NodeAgentRawVerification,
        NodeAgentGovernanceUnavailableError
    >
    readonly createCheckpoint: (nodeId?: string) => Effect.Effect<
        {
            readonly nodeId: string
            readonly checkpoint: NodeAgentRawCheckpoint
        },
        NodeAgentGovernanceUnavailableError
    >
    readonly listCheckpoints: (nodeId?: string) => Effect.Effect<
        {
            readonly nodeId: string
            readonly checkpoints: readonly NodeAgentRawCheckpoint[]
        },
        NodeAgentGovernanceUnavailableError
    >
    readonly exportJsonl: (
        nodeId?: string
    ) => Effect.Effect<NodeAgentRawExport, NodeAgentGovernanceUnavailableError>
    readonly retentionStats: (
        nodeId?: string
    ) => Effect.Effect<
        NodeAgentRawRetentionStats,
        NodeAgentGovernanceUnavailableError
    >
    readonly applyRetention: (
        input: NodeAgentRawApplyRetentionInput,
        nodeId?: string
    ) => Effect.Effect<
        NodeAgentRawApplyRetentionResult,
        NodeAgentGovernanceUnavailableError
    >
}

type AdminNodeAgentApi = {
    readonly runtimeAudit: {
        readonly verify: (
            input: Record<string, never>
        ) => Promise<NodeAgentRawVerification>
        readonly createCheckpoint: (input: Record<string, never>) => Promise<{
            readonly nodeId: string
            readonly checkpoint: NodeAgentRawCheckpoint
        }>
        readonly listCheckpoints: (input: Record<string, never>) => Promise<{
            readonly nodeId: string
            readonly checkpoints: readonly NodeAgentRawCheckpoint[]
        }>
        readonly exportJsonl: (
            input: Record<string, never>
        ) => Promise<NodeAgentRawExport>
        readonly retentionStats: (
            input: Record<string, never>
        ) => Promise<NodeAgentRawRetentionStats>
        readonly applyRetention: (
            input: NodeAgentRawApplyRetentionInput
        ) => Promise<NodeAgentRawApplyRetentionResult>
    }
}

export type AdminNodeAgentGovernanceGatewayOptions = {
    readonly socketPath?: () => string | undefined
    /** Per-node admin socket map; defaults to the `NODE_AGENT_ADMIN_SOCKETS` JSON env map. */
    readonly sockets?: () => Readonly<Record<string, string>>
    readonly link?: (socketPath: string) => ClientLink<ClientContext>
    readonly timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 5_000

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

function describeError(error: unknown): string {
    if (error instanceof Error && error.message.length > 0) return error.message
    return 'the node agent is unavailable or refused the request'
}

function validateSockets(raw: unknown): Record<string, string> {
    if (!isRecord(raw)) {
        throw new NodeAgentGovernanceUnavailableError(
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
            throw new NodeAgentGovernanceUnavailableError(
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
    let parsed: unknown
    try {
        parsed = JSON.parse(raw) as unknown
    } catch {
        throw new NodeAgentGovernanceUnavailableError(
            'admin_sockets_invalid: NODE_AGENT_ADMIN_SOCKETS is not valid JSON'
        )
    }
    return validateSockets(parsed)
}

type ResolvedSocketTarget = {
    readonly nodeId: string | undefined
    readonly socketPath: string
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
                timer = setTimeout(() => {
                    reject(new NodeAgentGovernanceUnavailableError('timeout'))
                }, timeoutMs)
            }),
        ])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}

export class NodeAgentGovernancePort extends Context.Service<
    NodeAgentGovernancePort,
    NodeAgentGovernancePortShape
>()('runtime/NodeAgentGovernancePort') {
    static readonly live = class NodeAgentGovernancePortImpl implements NodeAgentGovernancePortShape {
        private readonly timeoutMs: number

        constructor(
            private readonly options: AdminNodeAgentGovernanceGatewayOptions = {}
        ) {
            this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
        }

        nodes(): ReturnType<NodeAgentGovernancePortShape['nodes']> {
            return Effect.try({
                try: () => Object.keys(this.configuredSockets()).sort(),
                catch: (error) =>
                    error instanceof NodeAgentGovernanceUnavailableError
                        ? error
                        : new NodeAgentGovernanceUnavailableError(
                              `sockets_invalid: ${describeError(error)}`
                          ),
            })
        }

        verify(
            nodeId?: string
        ): ReturnType<NodeAgentGovernancePortShape['verify']> {
            return this.effect(nodeId, async (client) =>
                Effect.runPromise(client.runtimeAudit.verify({}))
            )
        }

        createCheckpoint(
            nodeId?: string
        ): ReturnType<NodeAgentGovernancePortShape['createCheckpoint']> {
            return this.effect(nodeId, async (client) =>
                Effect.runPromise(client.runtimeAudit.createCheckpoint({}))
            )
        }

        listCheckpoints(
            nodeId?: string
        ): ReturnType<NodeAgentGovernancePortShape['listCheckpoints']> {
            return this.effect(nodeId, async (client) =>
                Effect.runPromise(client.runtimeAudit.listCheckpoints({}))
            )
        }

        exportJsonl(
            nodeId?: string
        ): ReturnType<NodeAgentGovernancePortShape['exportJsonl']> {
            return this.effect(nodeId, async (client) =>
                Effect.runPromise(client.runtimeAudit.exportJsonl({}))
            )
        }

        retentionStats(
            nodeId?: string
        ): ReturnType<NodeAgentGovernancePortShape['retentionStats']> {
            return this.effect(nodeId, async (client) =>
                Effect.runPromise(client.runtimeAudit.retentionStats({}))
            )
        }

        applyRetention(
            input: NodeAgentRawApplyRetentionInput,
            nodeId?: string
        ): ReturnType<NodeAgentGovernancePortShape['applyRetention']> {
            return this.effect(nodeId, async (client) =>
                Effect.runPromise(client.runtimeAudit.applyRetention(input))
            )
        }

        private effect<A>(
            nodeId: string | undefined,
            call: (
                client: ReturnType<typeof createMeshClient<AdminNodeAgentApi>>
            ) => Promise<A>
        ): Effect.Effect<A, NodeAgentGovernanceUnavailableError> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const target = this.resolveSocketTarget(nodeId)
                    const result = await this.withClient(target, call)
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) =>
                    error instanceof NodeAgentGovernanceUnavailableError
                        ? error
                        : new NodeAgentGovernanceUnavailableError(
                              `call_failed: ${describeError(error)}`
                          ),
            })
        }

        private legacySocketPath(): string {
            const configured = this.options.socketPath?.()
            if (configured !== undefined && configured.length > 0)
                return configured
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- admin socket mount, not a build input
            const fromEnv = process.env.NODE_AGENT_ADMIN_SOCKET
            if (typeof fromEnv === 'string' && fromEnv.length > 0)
                return fromEnv
            return DEFAULT_AGENT_ADMIN_SOCKET
        }

        private configuredSockets(): Record<string, string> {
            return this.options.sockets !== undefined
                ? validateSockets(this.options.sockets())
                : parseEnvSockets()
        }

        private resolveSocketTarget(
            requestedNodeId?: string
        ): ResolvedSocketTarget {
            const sockets = this.configuredSockets()
            const entries = Object.entries(sockets)
            if (entries.length === 0) {
                return {
                    nodeId: requestedNodeId,
                    socketPath: this.legacySocketPath(),
                }
            }
            const configuredNodes = entries
                .map(([nodeId, socketPath]) => `${nodeId}=${socketPath}`)
                .sort()
                .join(', ')
            if (requestedNodeId === undefined) {
                if (entries.length === 1) {
                    const [nodeId, socketPath] = entries[0] ?? []
                    if (nodeId !== undefined && socketPath !== undefined) {
                        return { nodeId, socketPath }
                    }
                }
                throw new NodeAgentGovernanceUnavailableError(
                    `node_id_required: multiple node admin sockets are configured for [${configuredNodes}]; specify nodeId`
                )
            }
            const socketPath = sockets[requestedNodeId]
            if (socketPath === undefined) {
                throw new NodeAgentGovernanceUnavailableError(
                    `admin_socket_unmapped: node '${requestedNodeId}' (node-admin-transport) has no admin socket; configured nodes: [${configuredNodes}]`
                )
            }
            return { nodeId: requestedNodeId, socketPath }
        }

        private async withClient<A>(
            target: ResolvedSocketTarget,
            call: (
                client: ReturnType<typeof createMeshClient<AdminNodeAgentApi>>
            ) => Promise<A>
        ): Promise<A> {
            const { nodeId: expectedNodeId, socketPath } = target
            const targetLabel =
                expectedNodeId === undefined
                    ? `admin socket '${socketPath}'`
                    : `node '${expectedNodeId}' (admin socket '${socketPath}')`
            const injected = this.options.link !== undefined
            if (!injected && !existsSync(socketPath)) {
                throw new NodeAgentGovernanceUnavailableError(
                    `admin_socket_missing: ${targetLabel}`
                )
            }
            let link: ClientLink<ClientContext> | undefined
            try {
                link =
                    this.options.link !== undefined
                        ? this.options.link(socketPath)
                        : agentLink(socketPath)
            } catch (error) {
                throw new NodeAgentGovernanceUnavailableError(
                    `admin_link_failed: ${targetLabel}: ${describeError(error)}`
                )
            }
            if (link === undefined) {
                throw new NodeAgentGovernanceUnavailableError(
                    `admin_link_unavailable: ${targetLabel} returned no link`
                )
            }
            try {
                const client = createMeshClient<AdminNodeAgentApi>(link)
                const result = await withTimeout(call(client), this.timeoutMs)
                const returnedNodeId =
                    isRecord(result) && typeof result.nodeId === 'string'
                        ? result.nodeId
                        : null
                if (
                    expectedNodeId !== undefined &&
                    returnedNodeId !== expectedNodeId
                ) {
                    throw new NodeAgentGovernanceUnavailableError(
                        `node_id_mismatch: requested node '${expectedNodeId}' but admin socket '${socketPath}' answered ${
                            returnedNodeId === null
                                ? 'without a nodeId'
                                : `for '${returnedNodeId}'`
                        }`
                    )
                }
                return result
            } catch (error) {
                if (error instanceof NodeAgentGovernanceUnavailableError) {
                    if (error.reason.includes(socketPath)) throw error
                    throw new NodeAgentGovernanceUnavailableError(
                        `${error.reason}: ${targetLabel}`
                    )
                }
                throw new NodeAgentGovernanceUnavailableError(
                    `call_failed: ${targetLabel}: ${describeError(error)}`
                )
            } finally {
                const pooled = link as ClientLink<ClientContext> & {
                    closeAll?: () => Promise<void>
                }
                if (typeof pooled.closeAll === 'function') {
                    await pooled.closeAll().catch(() => undefined)
                }
            }
        }
    }
}
