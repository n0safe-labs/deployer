import { existsSync } from 'node:fs'

import { Context, Duration, Effect, Option, Result } from 'effect'

import { agentLink } from '@deployer/mesh-client'
import {
    workloadEgressEnforcementSchema,
    workloadEgressStatusListSchema,
    type WorkloadEgressEnforcement,
} from '@deployer/node-agent-contracts/node/egress'
import {
    resolveWorkloadEgress,
    workloadEgressPolicy,
    type WorkloadEgressPolicy,
} from '@deployer/node-agent-contracts/node/egress-rules'
import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import type { ClientContext, ClientLink } from '@orpc/client'

export const EGRESS_DEFAULT_DENY_DEPENDENCY = 'egress-default-deny'
export const EGRESS_DEFAULT_DENY_MANUAL_PATH =
    'Operator → Network → egress policy (ensure the node agent runs on this node and NODE_AGENT_SOCKET points at its local socket)'

const EGRESS_READBACK_TIMEOUT_MS = 5_000

export type RuntimeAppProcessDefaultDenyEgressPlan = {
    readonly chain: string
    readonly serviceName: string
    readonly policy: WorkloadEgressPolicy
}

/**
 * Pure default-deny plan for the runtime-app process workload. The chain key is
 * derived from the workload claims (boundary + workload id + mode `none`), and
 * the policy is the exact serialized payload the node agent validates.
 */
export function planProcessDefaultDenyEgress(
    claims: WorkloadAssertionClaims
): RuntimeAppProcessDefaultDenyEgressPlan {
    const serviceName = `runtime-app-${claims.sub}`.slice(0, 128)
    const plan = resolveWorkloadEgress({
        mode: 'none',
        serviceName,
        boundaryId: claims.projectId,
    })
    return {
        chain: plan.chain,
        serviceName: plan.serviceName,
        policy: workloadEgressPolicy(plan),
    }
}

export type RuntimeAppEgressDefaultDenyResult =
    | {
          readonly enforced: true
          readonly chain: string
          readonly mode: 'none'
          readonly serviceName: string
          readonly nodeId: string
          readonly detail: string
      }
    | {
          readonly enforced: false
          readonly reason: string
          readonly chain: string | null
      }

export type RuntimeAppEgressDefaultDenyPortShape = {
    readonly enforce: (
        claims: WorkloadAssertionClaims
    ) => Effect.Effect<RuntimeAppEgressDefaultDenyResult>
}

export type RuntimeAppEgressDefaultDenyPortOptions = {
    readonly socketPath?: () => string | undefined
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly link?: (socketPath: string) => ClientLink<ClientContext>
    readonly timeoutMs?: number
}

function errorMessageOf(cause: unknown): string {
    if (cause instanceof Error && cause.message.length > 0) {
        return cause.message.slice(0, 500)
    }
    return String(cause).slice(0, 500)
}

function verifyEnforcement(
    status: WorkloadEgressEnforcement,
    planned: RuntimeAppProcessDefaultDenyEgressPlan,
    phase: 'apply' | 'status'
): void {
    if (status.chain !== planned.chain) {
        throw new Error(
            `node agent egress ${phase} returned chain ${status.chain}, expected ${planned.chain}`
        )
    }
    if (status.mode !== 'none') {
        throw new Error(
            `node agent egress ${phase} returned mode ${status.mode}, expected none`
        )
    }
    if (status.serviceName !== planned.serviceName) {
        throw new Error(
            `node agent egress ${phase} returned service ${status.serviceName}, expected ${planned.serviceName}`
        )
    }
}

/**
 * Real default-deny egress capability check: asks the local node agent to
 * install the deny-all chain for the process workload, then reads the agent's
 * status back from the kernel and requires `state === 'enforced'` with the
 * exact chain/mode/service. Missing socket, non-enforced/pending/failed
 * readback, refusal or timeout all fail closed; never fabricates enforced.
 */
export class RuntimeAppEgressDefaultDenyPort extends Context.Service<
    RuntimeAppEgressDefaultDenyPort,
    RuntimeAppEgressDefaultDenyPortShape
>()('runtime/RuntimeAppEgressDefaultDenyPort') {
    static readonly live = class RuntimeAppEgressDefaultDenyPortImpl implements RuntimeAppEgressDefaultDenyPortShape {
        private readonly timeoutMs: number

        constructor(
            private readonly options: RuntimeAppEgressDefaultDenyPortOptions = {}
        ) {
            this.timeoutMs = options.timeoutMs ?? EGRESS_READBACK_TIMEOUT_MS
        }

        private resolveSocketPath(): string | null {
            const configured = this.options.socketPath?.()
            if (configured !== undefined && configured.trim() !== '') {
                return configured.trim()
            }
            const env = this.options.env
            const fromEnv =
                env !== undefined
                    ? env.NODE_AGENT_SOCKET
                    : // eslint-disable-next-line turbo/no-undeclared-env-vars -- socket mount path, not a build input
                      process.env.NODE_AGENT_SOCKET
            return typeof fromEnv === 'string' && fromEnv.trim() !== ''
                ? fromEnv.trim()
                : null
        }

        enforce(
            claims: WorkloadAssertionClaims
        ): ReturnType<RuntimeAppEgressDefaultDenyPortShape['enforce']> {
            const { options } = this
            return Effect.gen({ self: this }, function* () {
                let planned: RuntimeAppProcessDefaultDenyEgressPlan
                try {
                    planned = planProcessDefaultDenyEgress(claims)
                } catch (cause) {
                    return {
                        enforced: false as const,
                        reason: `default_deny_egress_plan_invalid: ${errorMessageOf(cause)}`,
                        chain: null,
                    }
                }
                const socketPath = this.resolveSocketPath()
                if (options.link === undefined) {
                    if (socketPath === null) {
                        return {
                            enforced: false as const,
                            reason: 'node_agent_socket_unconfigured: NODE_AGENT_SOCKET is not configured',
                            chain: planned.chain,
                        }
                    }
                    if (!existsSync(socketPath)) {
                        return {
                            enforced: false as const,
                            reason: `node_agent_socket_missing: NODE_AGENT_SOCKET path '${socketPath}' does not exist`,
                            chain: planned.chain,
                        }
                    }
                }
                const linkTarget = socketPath ?? 'injected-agent-link'
                const timeoutMs = this.timeoutMs
                const attempt = Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const link =
                            options.link === undefined
                                ? agentLink(linkTarget)
                                : options.link(linkTarget)
                        const pooled = link as ClientLink<ClientContext> & {
                            closeAll?: () => Promise<void>
                        }
                        try {
                            signal.throwIfAborted()
                            const applyRaw = await Promise.resolve(
                                link.call(
                                    ['node', 'egress', 'apply'] as never,
                                    {
                                        chain: planned.chain,
                                        policy: planned.policy,
                                    } as never,
                                    { context: {} }
                                )
                            )
                            signal.throwIfAborted()
                            const applied =
                                workloadEgressEnforcementSchema.safeParse(
                                    applyRaw
                                )
                            if (!applied.success) {
                                throw new Error(
                                    'node agent egress apply returned no recognizable enforcement'
                                )
                            }
                            verifyEnforcement(applied.data, planned, 'apply')
                            if (
                                applied.data.state !== 'enforced' &&
                                applied.data.state !== 'pending'
                            ) {
                                throw new Error(
                                    `node agent egress apply reported state '${applied.data.state}': ${applied.data.detail}`
                                )
                            }
                            const statusRaw = await Promise.resolve(
                                link.call(
                                    ['node', 'egress', 'status'] as never,
                                    {
                                        chain: planned.chain,
                                        policy: planned.policy,
                                    } as never,
                                    { context: {} }
                                )
                            )
                            signal.throwIfAborted()
                            const listed =
                                workloadEgressStatusListSchema.safeParse(
                                    statusRaw
                                )
                            if (!listed.success) {
                                throw new Error(
                                    'node agent egress status returned no recognizable status list'
                                )
                            }
                            const status = listed.data.statuses.find(
                                (entry) => entry.chain === planned.chain
                            )
                            if (status === undefined) {
                                throw new Error(
                                    `node agent egress status did not report chain ${planned.chain}`
                                )
                            }
                            verifyEnforcement(status, planned, 'status')
                            if (status.state !== 'enforced') {
                                throw new Error(
                                    `node agent egress status reported state '${status.state}': ${status.detail}`
                                )
                            }
                            return {
                                enforced: true as const,
                                chain: status.chain,
                                mode: 'none' as const,
                                serviceName: status.serviceName,
                                nodeId: status.nodeId,
                                detail: status.detail,
                            }
                        } finally {
                            if (typeof pooled.closeAll === 'function') {
                                await pooled.closeAll().catch(() => undefined)
                            }
                        }
                    },
                    catch: (cause) => errorMessageOf(cause),
                })
                const outcome = yield* Effect.result(
                    attempt.pipe(
                        Effect.timeoutOption(Duration.millis(timeoutMs))
                    )
                )
                if (Result.isFailure(outcome)) {
                    return {
                        enforced: false as const,
                        reason: outcome.failure,
                        chain: planned.chain,
                    }
                }
                if (Option.isNone(outcome.success)) {
                    return {
                        enforced: false as const,
                        reason: `node agent egress apply/readback timed out after ${String(timeoutMs)}ms`,
                        chain: planned.chain,
                    }
                }
                return outcome.success.value
            })
        }
    }
}
