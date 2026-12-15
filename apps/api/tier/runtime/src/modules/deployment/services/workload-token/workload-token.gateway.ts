import { existsSync } from 'node:fs'

import { Effect } from 'effect'

import {
    DEFAULT_AGENT_ADMIN_SOCKET,
    agentLink,
    createMeshClient,
} from '@deployer/mesh-client'

import { WorkloadCredentialSyncError } from './workload-token.errors'

import type {
    WorkloadCredentialProjection,
    WorkloadCredentialSyncSnapshot,
} from './workload-token.policy'
import type { ClientContext, ClientLink } from '@orpc/client'

/**
 * The admin node-agent surface needed by the runtime. The contract lives in
 * the node-agent (`workload.credentials`); this structural copy keeps the
 * runtime free of a node-agent app import.
 */
type AdminNodeAgentApi = {
    readonly node: {
        readonly statePublic: (input: Record<string, never>) => Promise<{
            readonly agentId: string
        }>
    }
    readonly workload: {
        readonly credentials: (input: {
            readonly nodeId: string
            readonly syncedAt: number
            readonly credentials: readonly WorkloadCredentialProjection[]
        }) => Promise<{
            readonly nodeId: string
            readonly syncedAt: number
            readonly synced: number
        }>
    }
}

export type WorkloadCredentialGateway = {
    /** The local agent's node id (`NodeIdentity.nodeId`, not the platform node id). */
    resolveNodeId(): Promise<string>
    /** Push a projection snapshot to the local node agent over the ADMIN socket. */
    sync(snapshot: WorkloadCredentialSyncSnapshot): Promise<void>
}

export type AdminNodeAgentGatewayOptions = {
    /** Resolve the admin socket path; defaults to `NODE_AGENT_ADMIN_SOCKET` then the mesh-client default. */
    readonly socketPath?: () => string | undefined
    /** Test seam: build a link for the path instead of dialling the real socket. */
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

/**
 * Production gateway: reads `NODE_AGENT_ADMIN_SOCKET` (falling back to the
 * mesh-client default), opens the admin link lazily per call, and closes it
 * after the call. Never falls back to the service/node socket. The sync
 * snapshot contains hashes and claims metadata only — no plaintext token.
 */
export class AdminNodeAgentWorkloadCredentialGateway implements WorkloadCredentialGateway {
    private readonly timeoutMs: number

    constructor(private readonly options: AdminNodeAgentGatewayOptions = {}) {
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    }

    resolveNodeId(): Promise<string> {
        return this.withClient(async (client) => {
            const state: unknown = await Effect.runPromise(
                client.node.statePublic({})
            )
            if (
                !isRecord(state) ||
                typeof state.agentId !== 'string' ||
                state.agentId.length === 0
            ) {
                throw new WorkloadCredentialSyncError({
                    reason: 'the node agent returned no node identity',
                })
            }
            return state.agentId
        }).catch((error: unknown) => {
            if (error instanceof WorkloadCredentialSyncError) throw error
            throw new WorkloadCredentialSyncError({
                reason: `could not resolve node identity: ${describeError(error)}`,
            })
        })
    }

    sync(snapshot: WorkloadCredentialSyncSnapshot): Promise<void> {
        return this.withClient(async (client) => {
            const result: unknown = await Effect.runPromise(
                client.workload.credentials({
                    nodeId: snapshot.nodeId,
                    syncedAt: snapshot.syncedAt,
                    credentials: snapshot.credentials,
                })
            )
            if (!isRecord(result) || result.nodeId !== snapshot.nodeId) {
                throw new WorkloadCredentialSyncError({
                    reason: 'the node agent acknowledged a different node identity',
                })
            }
        }).catch((error: unknown) => {
            if (error instanceof WorkloadCredentialSyncError) throw error
            throw new WorkloadCredentialSyncError({
                reason: describeError(error),
            })
        })
    }

    private socketPath(): string {
        const configured = this.options.socketPath?.()
        if (configured !== undefined && configured.length > 0) {
            return configured
        }
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- admin socket mount, not a build input
        const fromEnv = process.env.NODE_AGENT_ADMIN_SOCKET
        if (typeof fromEnv === 'string' && fromEnv.length > 0) {
            return fromEnv
        }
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
            throw new WorkloadCredentialSyncError({
                reason: 'the admin socket is not available',
            })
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
