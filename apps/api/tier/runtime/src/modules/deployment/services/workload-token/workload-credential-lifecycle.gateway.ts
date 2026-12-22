import { existsSync } from 'node:fs'

import { Effect } from 'effect'

import {
    DEFAULT_AGENT_ADMIN_SOCKET,
    agentLink,
    createMeshClient,
} from '@deployer/mesh-client'

import { WorkloadCredentialTargetError } from './workload-credential-lifecycle.errors'
import { normalizeTargetNodeIds } from './workload-credential-lifecycle.policy'
import { WorkloadCredentialSyncError } from './workload-token.errors'

import type {
    WorkloadCredentialProjection,
    WorkloadCredentialSyncSnapshot,
} from './workload-token.policy'
import type { ClientContext, ClientLink } from '@orpc/client'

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

export type ResolveTargetNodeIdsInput = {
    readonly deploymentId?: string
    /** Explicit operator/workflow target node set. */
    readonly explicitTargetNodeIds?: readonly string[]
    /** Placement/selector resolved node ids from the deployment plan. */
    readonly placementNodeIds?: readonly string[]
}

export type MultiNodeWorkloadCredentialGatewayShape = {
    resolveTargetNodeIds(
        input: ResolveTargetNodeIdsInput
    ): Promise<readonly string[]>
    /** Push one node-local projection snapshot over that node's admin socket. */
    syncNode(
        nodeId: string,
        snapshot: WorkloadCredentialSyncSnapshot
    ): Promise<void>
}

export type MultiNodeWorkloadCredentialGatewayOptions = {
    /** Per-node socket resolver; wins over env map and default socket. */
    readonly socketForNode?: (nodeId: string) => string | undefined
    /** Env map resolver (`NODE_AGENT_ADMIN_SOCKETS` JSON by default). */
    readonly sockets?: () => Readonly<Record<string, string>>
    /** Default local admin socket, used for single-target compatibility. */
    readonly defaultSocketPath?: () => string | undefined
    /** Resolve placement/selector node ids for a deployment when not explicit. Null/undefined means the deployment has no persisted placement (legacy local fallback). */
    readonly resolvePlacement?: (
        deploymentId: string
    ) => Promise<readonly string[] | null | undefined>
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

function parseEnvSockets(): Readonly<Record<string, string>> {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- admin socket map mount, not a build input
    const raw = process.env.NODE_AGENT_ADMIN_SOCKETS
    if (typeof raw !== 'string' || raw.trim().length === 0) return {}
    let parsed: unknown
    try {
        parsed = JSON.parse(raw) as unknown
    } catch {
        throw new WorkloadCredentialSyncError({
            reason: 'NODE_AGENT_ADMIN_SOCKETS is not valid JSON',
        })
    }
    if (!isRecord(parsed)) {
        throw new WorkloadCredentialSyncError({
            reason: 'NODE_AGENT_ADMIN_SOCKETS must be a JSON object of nodeId to socket path',
        })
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

/**
 * Multi-node admin-socket gateway. Each target node has its own admin socket
 * (`NODE_AGENT_ADMIN_SOCKETS` JSON map, injectable resolver, or the legacy
 * single `NODE_AGENT_ADMIN_SOCKET` when no map is configured). Every failure
 * names the node and the socket it tried, so deployment failures are actionable.
 */
export class MultiNodeWorkloadCredentialGateway implements MultiNodeWorkloadCredentialGatewayShape {
    private readonly timeoutMs: number

    constructor(
        private readonly options: MultiNodeWorkloadCredentialGatewayOptions = {}
    ) {
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    }

    async resolveTargetNodeIds(
        input: ResolveTargetNodeIdsInput
    ): Promise<readonly string[]> {
        if (input.explicitTargetNodeIds !== undefined) {
            const explicit = normalizeTargetNodeIds(input.explicitTargetNodeIds)
            if (explicit.length === 0) {
                throw new WorkloadCredentialTargetError({
                    reason: 'the explicit target node set is empty',
                })
            }
            return explicit
        }
        if (input.placementNodeIds !== undefined) {
            const placement = normalizeTargetNodeIds(input.placementNodeIds)
            if (placement.length === 0) {
                throw new WorkloadCredentialTargetError({
                    reason: 'the placement node set is empty',
                })
            }
            return placement
        }
        if (
            input.deploymentId !== undefined &&
            this.options.resolvePlacement !== undefined
        ) {
            let rawResolved: readonly string[] | null | undefined
            try {
                rawResolved = await this.options.resolvePlacement(
                    input.deploymentId
                )
            } catch (error) {
                if (error instanceof WorkloadCredentialTargetError) throw error
                throw new WorkloadCredentialSyncError({
                    reason: `could not resolve placement for deployment '${input.deploymentId}': ${describeError(error)}`,
                })
            }
            if (rawResolved !== null && rawResolved !== undefined) {
                const resolved = normalizeTargetNodeIds(rawResolved)
                if (resolved.length === 0) {
                    throw new WorkloadCredentialTargetError({
                        reason: `placement resolved no target nodes for deployment '${input.deploymentId}'`,
                    })
                }
                return resolved
            }
        }
        const configuredSockets = this.configuredSockets()
        if (Object.keys(configuredSockets).length > 0) {
            const nodes = Object.keys(configuredSockets).sort().join(', ')
            throw new WorkloadCredentialTargetError({
                reason: `no placement or explicit target nodes resolved${input.deploymentId === undefined ? '' : ` for deployment '${input.deploymentId}'`}; node-admin-transport has NODE_AGENT_ADMIN_SOCKETS configured for [${nodes}] so a missing target placement cannot fall back to a local node`,
            })
        }
        // Legacy single-node compatibility: resolve the local admin socket node.
        const local = await this.resolveLocalNodeId()
        if (local.length === 0) {
            throw new WorkloadCredentialTargetError({
                reason: 'no target nodes were resolved for the workload credential (no placement, target node set or node-admin-transport local identity)',
            })
        }
        return [local]
    }

    async syncNode(
        nodeId: string,
        snapshot: WorkloadCredentialSyncSnapshot
    ): Promise<void> {
        if (snapshot.nodeId !== nodeId) {
            throw new WorkloadCredentialSyncError({
                reason: `node ${nodeId}: snapshot is bound to '${snapshot.nodeId}'`,
            })
        }
        const socketPath = this.resolveSocketPath(nodeId)
        if (socketPath === undefined) {
            throw new WorkloadCredentialSyncError({
                reason: `node ${nodeId}: no admin socket configured for node-admin-transport (set NODE_AGENT_ADMIN_SOCKETS with an entry for node ${nodeId}, or the legacy NODE_AGENT_ADMIN_SOCKET)`,
            })
        }
        const injected = this.options.link !== undefined
        if (!injected && !existsSync(socketPath)) {
            throw new WorkloadCredentialSyncError({
                reason: `node ${nodeId}: admin socket ${socketPath} is not available`,
            })
        }
        const rawLink: unknown = injected
            ? this.options.link(socketPath)
            : agentLink(socketPath)
        if (rawLink === undefined) {
            throw new WorkloadCredentialSyncError({
                reason: `node ${nodeId}: admin socket ${socketPath} returned no link`,
            })
        }
        const link = rawLink as ClientLink<ClientContext>
        try {
            const client = createMeshClient<AdminNodeAgentApi>(link)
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
            if (!isRecord(result) || result.nodeId !== snapshot.nodeId) {
                throw new Error(
                    'the node agent acknowledged a different node identity'
                )
            }
        } catch (error) {
            if (error instanceof WorkloadCredentialSyncError) {
                if (error.reason.includes(`node ${nodeId}`)) throw error
                throw new WorkloadCredentialSyncError({
                    reason: `node ${nodeId} (admin socket ${socketPath}): ${error.reason}`,
                })
            }
            throw new WorkloadCredentialSyncError({
                reason: `node ${nodeId} (admin socket ${socketPath}): ${describeError(error)}`,
            })
        } finally {
            const pooled = link as ClientLink<ClientContext> & {
                closeAll?: () => Promise<void>
            }
            if (typeof pooled.closeAll === 'function') {
                await pooled.closeAll().catch(() => undefined)
            }
        }
    }

    private async resolveLocalNodeId(): Promise<string> {
        const socketPath = this.defaultSocketPath()
        const injected = this.options.link !== undefined
        if (!injected && !existsSync(socketPath)) {
            throw new WorkloadCredentialSyncError({
                reason: `could not resolve node identity: admin socket ${socketPath} is not available`,
            })
        }
        const rawLink: unknown = injected
            ? this.options.link(socketPath)
            : agentLink(socketPath)
        if (rawLink === undefined) {
            throw new WorkloadCredentialSyncError({
                reason: 'could not resolve node identity: no admin link',
            })
        }
        const link = rawLink as ClientLink<ClientContext>
        try {
            const client = createMeshClient<AdminNodeAgentApi>(link)
            const state: unknown = await withTimeout(
                Effect.runPromise(client.node.statePublic({})),
                this.timeoutMs
            )
            if (
                !isRecord(state) ||
                typeof state.agentId !== 'string' ||
                state.agentId.length === 0
            ) {
                throw new Error('the node agent returned no node identity')
            }
            return state.agentId
        } catch (error) {
            throw new WorkloadCredentialSyncError({
                reason: `could not resolve node identity: ${describeError(error)}`,
            })
        } finally {
            const pooled = link as ClientLink<ClientContext> & {
                closeAll?: () => Promise<void>
            }
            if (typeof pooled.closeAll === 'function') {
                await pooled.closeAll().catch(() => undefined)
            }
        }
    }

    private configuredSockets(): Readonly<Record<string, string>> {
        return this.options.sockets !== undefined
            ? this.options.sockets()
            : parseEnvSockets()
    }

    private resolveSocketPath(nodeId: string): string | undefined {
        const direct = this.options.socketForNode?.(nodeId)
        if (direct !== undefined && direct.length > 0) return direct
        const sockets = this.configuredSockets()
        const mapped = sockets[nodeId]
        if (mapped !== undefined && mapped.length > 0) return mapped
        // Only fall back to the legacy single socket when no per-node map has
        // been configured; with a map, an unmapped node is a typed refusal.
        if (Object.keys(sockets).length > 0) return undefined
        return this.defaultSocketPath()
    }

    private defaultSocketPath(): string {
        const configured = this.options.defaultSocketPath?.()
        if (configured !== undefined && configured.length > 0) return configured
         
        const fromEnv = process.env.NODE_AGENT_ADMIN_SOCKET
        if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv
        return DEFAULT_AGENT_ADMIN_SOCKET
    }
}
