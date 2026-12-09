import { Context, Duration, Effect, Option } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { DockerodeNetworkSummary } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import {
    workloadEgressEnforcementSchema,
    workloadEgressStatusListSchema,
    type WorkloadEgressEnforcement,
} from '@deployer/node-agent-contracts/node/egress'
import {
    resolveWorkloadEgress,
    WorkloadEgressRulesError,
    workloadEgressLabels,
    workloadEgressPolicy,
    type WorkloadEgressMode,
    type WorkloadEgressPlan,
    type WorkloadEgressPolicy,
} from '@deployer/node-agent-contracts/node/egress-rules'
import {
    WorkloadEgressEnforcementRepository,
    type WorkloadEgressEnforcementRepositoryShape,
} from '@deployer/shared/core/modules/egress/workload-egress-enforcement.repository'

import { RuntimeInvalid } from '../../../core/runtime.errors'

import { NodeAgentLink, type NodeAgentLinkShape } from './node-agent-link'

import type { ClientContext, ClientLink } from '@orpc/client'

/**
 * How many apply/status rounds a deployment waits for the kernel before it is refused.
 *
 * A Swarm task may need a few seconds to land on this node before its address exists; the
 * window is long enough for that, and still bounded so a broken agent fails the deploy
 * instead of hanging it. The tests inject a smaller value.
 */
export const EGRESS_VERIFY_MAX_ATTEMPTS = 30
/** The pause between verification rounds; bounded so a deploy cannot hang on a broken agent. */
export const EGRESS_VERIFY_RETRY_MS = 1_000
/** The agent answers in-process; a call that takes longer than this is a broken link, not slow work. */
const EGRESS_CALL_TIMEOUT_MS = 10_000

export type WorkloadEgressRequest = {
    readonly mode: WorkloadEgressMode
    /** The workload this policy belongs to (one chain per workload). */
    readonly serviceName: string
    readonly deploymentId: string
    readonly serviceId: string
    readonly projectId: string | null
    readonly boundaryId?: string | null
    readonly chainKey?: string | null
    readonly networkName?: string | null
    readonly boundaryNetworkName?: string | null
    readonly platformNetworkName?: string | null
    readonly boundarySubnet?: string | null
    readonly platformSubnet?: string | null
    /** Swarm defaults to required; the standalone Docker runner passes optional. */
    readonly platformIsolation?: 'required' | 'optional'
    readonly interfaceName?: string | null
    readonly staticDestinations?: readonly string[]
    readonly dnsResolvers?: readonly string[]
}

export type WorkloadEgressPlanResult = {
    readonly policy: WorkloadEgressPolicy
    /** The labels to put on the Swarm service / standalone container. */
    readonly labels: Record<string, string>
    readonly plan: WorkloadEgressPlan
}

/** What a caller must provide to run `enforce`. */
export type WorkloadEgressServices =
    | DockerEngine
    | NodeAgentLink
    | WorkloadEgressEnforcementRepository

export type WorkloadEgressShape = {
    /**
     * Resolve the policy and the labels BEFORE the workload is created, so the agent can
     * reconcile the same policy from Docker on every node.
     */
    readonly plan: (
        request: WorkloadEgressRequest
    ) => Effect.Effect<WorkloadEgressPlanResult, RuntimeInvalid, DockerEngine>
    /**
     * Install, verify and record the enforcement. Fails with `RuntimeInvalid` when the local
     * agent is absent, the policy is not enforceable, or the kernel never confirms it — there is
     * no fallback that silently allows egress.
     */
    readonly enforce: (
        request: WorkloadEgressRequest
    ) => Effect.Effect<
        WorkloadEgressEnforcement,
        RuntimeInvalid,
        WorkloadEgressServices
    >
}

/** One network's IPv4 subnet, or null when the engine reports none. */
const subnetOf = (network: DockerodeNetworkSummary): string | null => {
    const ipam = network.IPAM
    if (ipam === undefined) return null
    return (
        ipam.Config.find(
            (config) =>
                typeof config.Subnet === 'string' &&
                !config.Subnet.includes(':')
        )?.Subnet ?? null
    )
}

const networkSubnet = (
    networks: readonly DockerodeNetworkSummary[],
    name: string | null | undefined
): string | null => {
    if (name === undefined || name === null || name === '') return null
    const network = networks.find((entry) => entry.Name === name)
    return network === undefined ? null : subnetOf(network)
}

const platformSubnetOf = (
    networks: readonly DockerodeNetworkSummary[],
    name: string | null | undefined
): string | null => {
    // Only an explicit platform network counts. The standalone Docker runner passes
    // `null` on purpose: it has no shared project overlay, so the label fallback would
    // reintroduce a cross-project DROP that blocks its own platform services.
    return networkSubnet(networks, name)
}

const failure = (reason: string): RuntimeInvalid =>
    new RuntimeInvalid({ reason })

type CallOutcome =
    | { readonly ok: true; readonly status: WorkloadEgressEnforcement }
    | { readonly ok: false; readonly reason: string }

/**
 * The runtime's side of workload egress: label the workload, ask the local agent, verify, record.
 *
 * It never touches `iptables` itself (the API image has no binary and no NET_ADMIN). The agent is
 * the host executor; a runtime with no agent link refuses the deployment instead of allowing it.
 */
export class WorkloadEgress extends Context.Service<
    WorkloadEgress,
    WorkloadEgressShape
>()('runtime/WorkloadEgress') {
    static readonly live = class WorkloadEgressImpl implements WorkloadEgressShape {
        private readonly maxAttempts: number
        private readonly retryDelayMs: number

        constructor(
            options: {
                readonly maxAttempts?: number
                readonly retryDelayMs?: number
            } = {}
        ) {
            this.maxAttempts =
                options.maxAttempts ?? EGRESS_VERIFY_MAX_ATTEMPTS
            this.retryDelayMs =
                options.retryDelayMs ?? EGRESS_VERIFY_RETRY_MS
        }

        plan(
            request: WorkloadEgressRequest
        ): ReturnType<WorkloadEgressShape['plan']> {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const networks = yield* docker.networks.list().pipe(
                    Effect.catch(() =>
                        Effect.succeed([] as DockerodeNetworkSummary[])
                    )
                )
                let plan: WorkloadEgressPlan
                try {
                    plan = resolveWorkloadEgress({
                        mode: request.mode,
                        serviceName: request.serviceName,
                        boundaryId:
                            request.boundaryId ??
                            request.projectId ??
                            request.serviceId,
                        chainKey: request.chainKey ?? null,
                        networkName: request.networkName ?? null,
                        boundaryNetworkName:
                            request.boundaryNetworkName ?? null,
                        platformNetworkName:
                            request.platformNetworkName ?? null,
                        interfaceName: request.interfaceName ?? null,
                        boundarySubnet:
                            request.boundarySubnet ??
                            networkSubnet(
                                networks,
                                request.boundaryNetworkName
                            ),
                        platformSubnet:
                            request.platformSubnet ??
                            platformSubnetOf(
                                networks,
                                request.platformNetworkName
                            ),
                        ...(request.platformIsolation === undefined
                            ? {}
                            : {
                                  platformIsolation:
                                      request.platformIsolation,
                              }),
                        staticDestinations:
                            request.staticDestinations ?? [],
                        dnsResolvers: request.dnsResolvers ?? [],
                    })
                } catch (error) {
                    return yield* Effect.fail(
                        failure(
                            `Workload egress '${request.mode}' is invalid for ${request.serviceName}: ${
                                error instanceof WorkloadEgressRulesError
                                    ? error.reason
                                    : String(error)
                            }`
                        )
                    )
                }
                if (!plan.enforceable) {
                    return yield* Effect.fail(
                        failure(
                            `Workload egress '${request.mode}' cannot be enforced for ${request.serviceName}: ${
                                plan.unenforceableReason ??
                                'the boundary is not resolvable'
                            }. Set network.range on the boundary or choose platform/none.`
                        )
                    )
                }
                const policy = workloadEgressPolicy(plan)
                return {
                    plan,
                    policy,
                    labels: workloadEgressLabels(policy),
                }
            })
        }

        enforce(
            request: WorkloadEgressRequest
        ): ReturnType<WorkloadEgressShape['enforce']> {
            return Effect.gen({ self: this }, function* () {
                const planned = yield* this.plan(request)
                const holder: NodeAgentLinkShape = yield* NodeAgentLink
                const repository =
                    yield* WorkloadEgressEnforcementRepository
                const chain = planned.policy.chain
                const link = holder.current()
                if (link === undefined) {
                    yield* record(repository, request, {
                        chain,
                        mode: planned.policy.mode,
                        state: 'unavailable',
                        scope: 'none',
                        serviceName: planned.policy.serviceName,
                        nodeId: holder.nodeId() ?? 'unknown',
                        detail:
                            'The runtime has no node agent link; refusing to deploy with egress allowed',
                        selectors: [],
                        boundarySubnet: planned.policy.boundarySubnet,
                        platformSubnet: planned.policy.platformSubnet,
                        checkedAt: Date.now(),
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Could not record the unavailable egress enforcement: ${error instanceof Error ? error.message : String(error)}`
                            )
                        )
                    )
                    return yield* Effect.fail(
                        failure(
                            `Workload egress '${request.mode}' cannot be enforced for ${request.serviceName}: this runtime has no node agent link. The node agent must run on this host and NODE_AGENT_SOCKET must point at its local socket; refusing to deploy with egress allowed.`
                        )
                    )
                }
                let last: WorkloadEgressEnforcement | null = null
                let lastReason: string | null = null
                for (
                    let attempt = 0;
                    attempt < this.maxAttempts;
                    attempt += 1
                ) {
                    const outcome =
                        attempt === 0 || attempt % 3 === 0
                            ? yield* callApply(
                                  link,
                                  chain,
                                  planned.policy
                              )
                            : yield* callStatus(
                                  link,
                                  chain,
                                  planned.policy
                              )
                    if (outcome.ok) {
                        last = outcome.status
                        const samePolicy =
                            outcome.status.chain === chain &&
                            outcome.status.mode === planned.policy.mode &&
                            outcome.status.serviceName ===
                                planned.policy.serviceName
                        if (
                            outcome.status.state === 'enforced' &&
                            !samePolicy
                        ) {
                            lastReason = `the node agent answered for a different policy (chain ${outcome.status.chain}, mode ${outcome.status.mode}, service ${outcome.status.serviceName})`
                        } else if (
                            outcome.status.state === 'enforced'
                        ) {
                            yield* record(
                                repository,
                                request,
                                outcome.status
                            ).pipe(
                                Effect.mapError((error) =>
                                    failure(
                                        `Workload egress '${request.mode}' was verified for ${request.serviceName}, but the enforcement record could not be written: ${error instanceof Error ? error.message : String(error)}`
                                    )
                                )
                            )
                            return outcome.status
                        } else {
                            lastReason = outcome.status.detail
                        }
                    } else {
                        lastReason = outcome.reason
                    }
                    if (attempt < this.maxAttempts - 1) {
                        yield* Effect.sleep(
                            Duration.millis(this.retryDelayMs)
                        )
                    }
                }
                const state =
                    last === null ||
                    last.state === 'pending' ||
                    last.state === 'enforced'
                        ? 'unavailable'
                        : last.state
                yield* record(repository, request, {
                    chain,
                    mode: planned.policy.mode,
                    state,
                    scope: last?.scope ?? 'none',
                    serviceName: planned.policy.serviceName,
                    nodeId: last?.nodeId ?? holder.nodeId() ?? 'unknown',
                    detail:
                        lastReason ??
                        'The node agent did not confirm the chain',
                    selectors: last?.selectors ?? [],
                    boundarySubnet: planned.policy.boundarySubnet,
                    platformSubnet: planned.policy.platformSubnet,
                    checkedAt: Date.now(),
                }).pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Could not record the failed egress enforcement: ${error instanceof Error ? error.message : String(error)}`
                        )
                    )
                )
                return yield* Effect.fail(
                    failure(
                        `Workload egress '${request.mode}' could not be enforced for ${request.serviceName} (chain ${chain}): ${
                            lastReason ??
                            'the node agent did not confirm the chain'
                        }`
                    )
                )
            })
        }
    }
}

const callApply = (
    link: ClientLink<ClientContext>,
    chain: string,
    policy: WorkloadEgressPolicy
): Effect.Effect<CallOutcome> =>
    callAgent(link, ['node', 'egress', 'apply'], { chain, policy })

const callStatus = (
    link: ClientLink<ClientContext>,
    chain: string,
    policy: WorkloadEgressPolicy
): Effect.Effect<CallOutcome> =>
    callAgent(link, ['node', 'egress', 'status'], { chain, policy })

const callAgent = (
    link: ClientLink<ClientContext>,
    path: readonly string[],
    input: unknown
): Effect.Effect<CallOutcome> =>
    Effect.gen(function* () {
        const raw = yield* fromAbortable(
            () =>
                Promise.resolve(
                    link.call(path as never, input as never, { context: {} })
                ),
            (error) => (error instanceof Error ? error.message : String(error))
        ).pipe(
            Effect.timeoutOption(Duration.millis(EGRESS_CALL_TIMEOUT_MS)),
            Effect.map((option) =>
                Option.match(option, {
                    onNone: () => ({
                        ok: false as const,
                        reason: `the node agent did not answer within ${String(EGRESS_CALL_TIMEOUT_MS)}ms`,
                    }),
                    onSome: (value) => ({ ok: true as const, value }),
                })
            ),
            Effect.catch((reason) =>
                Effect.succeed({
                    ok: false as const,
                    reason,
                })
            )
        )
        if (!raw.ok) return raw
        const enforcement = workloadEgressEnforcementSchema.safeParse(
            raw.value
        )
        if (enforcement.success) {
            return { ok: true as const, status: enforcement.data }
        }
        const list = workloadEgressStatusListSchema.safeParse(raw.value)
        const status = list.success ? list.data.statuses[0] : undefined
        if (status !== undefined) {
            return { ok: true as const, status }
        }
        return {
            ok: false as const,
            reason: 'The node agent returned no recognizable egress status',
        }
    })

const record = (
    repository: WorkloadEgressEnforcementRepositoryShape,
    request: WorkloadEgressRequest,
    status: WorkloadEgressEnforcement
): Effect.Effect<void, unknown> =>
    repository
        .record({
            deploymentId: request.deploymentId,
            serviceId: request.serviceId,
            projectId: request.projectId,
            nodeId: status.nodeId,
            chain: status.chain,
            mode: status.mode,
            state: status.state,
            scope: status.scope,
            selector: {
                selectors: status.selectors,
                boundarySubnet: status.boundarySubnet,
                platformSubnet: status.platformSubnet,
            },
            detail: status.detail === '' ? null : status.detail,
            appliedAt:
                status.state === 'enforced'
                    ? new Date(status.checkedAt)
                    : null,
        })
