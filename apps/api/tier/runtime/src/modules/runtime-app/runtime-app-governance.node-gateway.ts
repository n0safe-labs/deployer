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
    readonly verify: () => Effect.Effect<
        NodeAgentRawVerification,
        NodeAgentGovernanceUnavailableError
    >
    readonly createCheckpoint: () => Effect.Effect<
        {
            readonly nodeId: string
            readonly checkpoint: NodeAgentRawCheckpoint
        },
        NodeAgentGovernanceUnavailableError
    >
    readonly listCheckpoints: () => Effect.Effect<
        {
            readonly nodeId: string
            readonly checkpoints: readonly NodeAgentRawCheckpoint[]
        },
        NodeAgentGovernanceUnavailableError
    >
    readonly exportJsonl: () => Effect.Effect<
        NodeAgentRawExport,
        NodeAgentGovernanceUnavailableError
    >
    readonly retentionStats: () => Effect.Effect<
        NodeAgentRawRetentionStats,
        NodeAgentGovernanceUnavailableError
    >
    readonly applyRetention: (
        input: NodeAgentRawApplyRetentionInput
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
    readonly link?: (socketPath: string) => ClientLink<ClientContext>
    readonly timeoutMs?: number
}

const DEFAULT_TIMEOUT_MS = 5_000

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

        verify(): ReturnType<NodeAgentGovernancePortShape['verify']> {
            return this.effect(async (client) =>
                Effect.runPromise(client.runtimeAudit.verify({}))
            )
        }

        createCheckpoint(): ReturnType<
            NodeAgentGovernancePortShape['createCheckpoint']
        > {
            return this.effect(async (client) =>
                Effect.runPromise(client.runtimeAudit.createCheckpoint({}))
            )
        }

        listCheckpoints(): ReturnType<
            NodeAgentGovernancePortShape['listCheckpoints']
        > {
            return this.effect(async (client) =>
                Effect.runPromise(client.runtimeAudit.listCheckpoints({}))
            )
        }

        exportJsonl(): ReturnType<NodeAgentGovernancePortShape['exportJsonl']> {
            return this.effect(async (client) =>
                Effect.runPromise(client.runtimeAudit.exportJsonl({}))
            )
        }

        retentionStats(): ReturnType<
            NodeAgentGovernancePortShape['retentionStats']
        > {
            return this.effect(async (client) =>
                Effect.runPromise(client.runtimeAudit.retentionStats({}))
            )
        }

        applyRetention(
            input: NodeAgentRawApplyRetentionInput
        ): ReturnType<NodeAgentGovernancePortShape['applyRetention']> {
            return this.effect(async (client) =>
                Effect.runPromise(client.runtimeAudit.applyRetention(input))
            )
        }

        private effect<A>(
            call: (
                client: ReturnType<typeof createMeshClient<AdminNodeAgentApi>>
            ) => Promise<A>
        ): Effect.Effect<A, NodeAgentGovernanceUnavailableError> {
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await this.withClient(call)
                    signal.throwIfAborted()
                    return result
                },
                catch: (error) =>
                    error instanceof NodeAgentGovernanceUnavailableError
                        ? error
                        : new NodeAgentGovernanceUnavailableError(
                              'call_failed'
                          ),
            })
        }

        private socketPath(): string {
            const configured = this.options.socketPath?.()
            if (configured !== undefined && configured.length > 0)
                return configured
            // eslint-disable-next-line turbo/no-undeclared-env-vars -- admin socket mount, not a build input
            const fromEnv = process.env.NODE_AGENT_ADMIN_SOCKET
            if (typeof fromEnv === 'string' && fromEnv.length > 0)
                return fromEnv
            return DEFAULT_AGENT_ADMIN_SOCKET
        }

        private async withClient<A>(
            call: (
                client: ReturnType<typeof createMeshClient<AdminNodeAgentApi>>
            ) => Promise<A>
        ): Promise<A> {
            const socketPath = this.socketPath()
            const injected = this.options.link !== undefined
            if (!injected && !existsSync(socketPath)) {
                throw new NodeAgentGovernanceUnavailableError(
                    'admin_socket_missing'
                )
            }
            const link =
                this.options.link !== undefined
                    ? this.options.link(socketPath)
                    : agentLink(socketPath)
            try {
                const client = createMeshClient<AdminNodeAgentApi>(link)
                return await withTimeout(call(client), this.timeoutMs)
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
