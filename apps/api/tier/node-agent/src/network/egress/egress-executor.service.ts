import { Context, Duration, Effect, Semaphore } from 'effect'

import {
    parseWorkloadEgressPolicy,
    renderWorkloadEgressJump,
    renderWorkloadEgressJumpRemoval,
    renderWorkloadEgressRules,
    resolveWorkloadEgress,
    WORKLOAD_EGRESS_POLICY_LABEL,
    WorkloadEgressRulesError,
    workloadEgressCidr,
    workloadEgressPolicy,
    type WorkloadEgressPlan,
    type WorkloadEgressPolicy,
} from '@deployer/node-agent-contracts/node/egress-rules'
import type {
    WorkloadEgressApplyInput,
    WorkloadEgressEnforcement,
    WorkloadEgressRemoveResult,
    WorkloadEgressScope,
    WorkloadEgressStatusInput,
    WorkloadEgressStatusList,
} from '@deployer/node-agent-contracts/node/egress'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    DockerEngine,
    type DockerEngineShape,
    type DockerNetworkSummary,
} from '../doors/docker-engine'
import { HostCommands } from '../host-commands.port'

import { EgressInvalid, EgressUnavailable } from './egress.errors'
import {
    bareAddress,
    missingRules,
    parseChainRules,
    parseEgressJumps,
    probeEgressCapability,
    runIptables,
    type EgressIptables,
} from './egress-iptables'

/** How often the reconciler re-reads the labelled workloads and converges the kernel. */
export const EGRESS_RECONCILE_INTERVAL_MS = 15_000

/**
 * How long a chain the runtime explicitly asked about stays protected from orphan cleanup.
 *
 * A worker agent may not be able to list the Swarm service before its task lands on this
 * node; without this window the next tick would remove the jump the runtime just verified.
 * The window is short enough that a genuinely removed workload is still cleaned up.
 */
export const EGRESS_CONFIRMED_CHAIN_TTL_MS = 5 * 60_000

/** The services an executor method yields; the module provides all of them. */
export type EgressExecutorServices = HostCommands | DockerEngine

export type EgressExecutorShape = {
    /** Reconcile one chain now, then answer with the state read back from the kernel. */
    readonly apply: (
        input: WorkloadEgressApplyInput
    ) => Effect.Effect<
        WorkloadEgressEnforcement,
        EgressUnavailable | EgressInvalid,
        EgressExecutorServices
    >
    /** Re-check the kernel without changing it. `enforced` is only reported after the read-back. */
    readonly status: (
        input?: WorkloadEgressStatusInput
    ) => Effect.Effect<
        WorkloadEgressStatusList,
        EgressUnavailable | EgressInvalid,
        EgressExecutorServices
    >
    /** Remove every jump to a chain and the chain itself. */
    readonly remove: (
        chain: string
    ) => Effect.Effect<
        WorkloadEgressRemoveResult,
        EgressUnavailable | EgressInvalid,
        EgressExecutorServices
    >
    /** One reconcile pass over every labelled workload on this node. */
    readonly reconcile: () => Effect.Effect<
        void,
        never,
        EgressExecutorServices
    >
} & ServiceLifecycleShape<EgressExecutorServices>

type DesiredEgress = {
    readonly policy: WorkloadEgressPolicy
    /** IPv4 addresses of this node's tasks/containers for the chain (no prefix). */
    readonly addresses: readonly string[]
}

type DesiredInventory = {
    readonly nodeId: string
    readonly byChain: ReadonlyMap<string, DesiredEgress>
    readonly dockerReachable: boolean
}

const policyOf = (
    labels: Readonly<Record<string, string>>
): WorkloadEgressPolicy | null => {
    if (labels[WORKLOAD_EGRESS_POLICY_LABEL] === undefined) return null
    const parsed = parseWorkloadEgressPolicy(labels)
    return parsed.ok ? parsed.policy : null
}

const addressesOf = (
    addresses: Readonly<Record<string, readonly string[]>>
): readonly string[] => [
    ...new Set(Object.values(addresses).flat()),
]

const selectorsFor = (
    addresses: readonly string[]
): readonly { readonly kind: 'source'; readonly value: string }[] =>
    [...new Set(addresses)]
        .sort()
        .map((address) => {
            try {
                return {
                    kind: 'source' as const,
                    value: workloadEgressCidr(address, 'A task address'),
                }
            } catch {
                return null
            }
        })
        .filter(
            (
                selector
            ): selector is { readonly kind: 'source'; readonly value: string } =>
                selector !== null
        )

/** The capability refusal, or null when the host can enforce. */
const capabilityFailure = (
    host: EgressIptables
): Effect.Effect<EgressUnavailable | null> =>
    probeEgressCapability(host).pipe(
        Effect.map(() => null as EgressUnavailable | null),
        Effect.catch((error) => Effect.succeed(error))
    )

/**
 * Resolve the two subnets the plan needs: the workload boundary (siblings) and the shared
 * platform overlay (cross-project isolation). A policy label is preferred; the engine is the
 * fallback because Docker may assign the subnet after the label was written.
 */
const resolveSubnets = (
    policy: WorkloadEgressPolicy,
    networks: readonly DockerNetworkSummary[]
): { readonly boundary: string | null; readonly platform: string | null } => {
    const boundaryName = policy.boundaryNetworkName ?? policy.networkName
    const boundary =
        policy.boundarySubnet ??
        (boundaryName === null
            ? null
            : (networks.find((network) => network.name === boundaryName)
                  ?.subnets[0] ?? null))
    const platformFromName =
        policy.platformNetworkName === null
            ? null
            : (networks.find(
                  (network) => network.name === policy.platformNetworkName
              )?.subnets[0] ?? null)
    const platformFromLabel =
        networks.find(
            (network) => network.labels['deployer.platform'] === 'true'
        )?.subnets[0] ?? null
    const platform =
        policy.platformSubnet !== null
            ? policy.platformSubnet
            : (platformFromName ?? platformFromLabel)
    return { boundary, platform }
}

/** Rebuild the validated plan from a policy payload, refusing anything the rules did not produce. */
const planFromPolicy = (
    policy: WorkloadEgressPolicy,
    networks: readonly DockerNetworkSummary[]
): WorkloadEgressPlan => {
    const subnets = resolveSubnets(policy, networks)
    return resolveWorkloadEgress({
        mode: policy.mode,
        serviceName: policy.serviceName,
        boundaryId: policy.boundaryId,
        chainKey: policy.chainKey,
        chain: policy.chain,
        networkName: policy.networkName,
        boundaryNetworkName: policy.boundaryNetworkName,
        platformNetworkName: policy.platformNetworkName,
        interfaceName: policy.interfaceName,
        boundarySubnet: subnets.boundary,
        platformSubnet: subnets.platform,
        staticDestinations: policy.staticDestinations,
        dnsResolvers: policy.dnsResolvers,
    })
}

const asEgressInvalid = (error: unknown): EgressInvalid =>
    new EgressInvalid({
        reason:
            error instanceof WorkloadEgressRulesError
                ? error.reason
                : `The workload egress policy is invalid: ${error instanceof Error ? error.message : String(error)}`,
    })

/**
 * The host firewall executor.
 *
 * The agent is the only process in the host network namespace, so this is the one place
 * `iptables` runs for a workload. It is deliberately fail-closed: every method proves the
 * capability first, and `enforced` is only returned after `iptables -S` was read back.
 */
export class EgressExecutor extends Context.Service<
    EgressExecutor,
    EgressExecutorShape
>()('node-agent/EgressExecutor') {
    static readonly live = class EgressExecutorImpl implements EgressExecutorShape {
        private readonly oneAtATime = Semaphore.makeUnsafe(1)
        private readonly now: () => number
        private readonly intervalMs: number
        private readonly confirmedTtlMs: number
        /** Chains the runtime named explicitly, with the time they were last confirmed. */
        private readonly confirmedChains = new Map<string, number>()

        constructor(
            options: {
                readonly now?: () => number
                readonly intervalMs?: number
                readonly confirmedTtlMs?: number
            } = {}
        ) {
            this.now = options.now ?? (() => Date.now())
            this.intervalMs =
                options.intervalMs ?? EGRESS_RECONCILE_INTERVAL_MS
            this.confirmedTtlMs =
                options.confirmedTtlMs ?? EGRESS_CONFIRMED_CHAIN_TTL_MS
        }

        private confirm(chain: string): void {
            this.confirmedChains.set(chain, this.now())
        }

        private isConfirmed(chain: string): boolean {
            const at = this.confirmedChains.get(chain)
            if (at === undefined) return false
            if (this.now() - at <= this.confirmedTtlMs) return true
            this.confirmedChains.delete(chain)
            return false
        }

        private locked<A, E, R>(
            effect: Effect.Effect<A, E, R>
        ): Effect.Effect<A, E, R> {
            return this.oneAtATime.withPermits(1)(effect)
        }

        apply(
            input: WorkloadEgressApplyInput
        ): ReturnType<EgressExecutorShape['apply']> {
            return this.locked(
                Effect.gen({ self: this }, function* () {
                    const host = yield* HostCommands
                    const docker = yield* DockerEngine
                    const inventory = yield* this.inventory(docker)
                    const fromLabel = inventory.byChain.get(input.chain)
                    const supplied =
                        input.policy === undefined
                            ? null
                            : yield* this.policyFromPayload(input.policy)
                    const desired: DesiredEgress | null =
                        fromLabel ??
                        (supplied === null
                            ? null
                            : { policy: supplied, addresses: [] })
                    if (desired === null) {
                        return yield* Effect.fail(
                            new EgressInvalid({
                                reason: `No workload on this node declares egress chain ${input.chain}; label the service/container with ${WORKLOAD_EGRESS_POLICY_LABEL} and retry`,
                            })
                        )
                    }
                    if (desired.policy.chain !== input.chain) {
                        return yield* Effect.fail(
                            new EgressInvalid({
                                reason: `The supplied policy is for chain ${desired.policy.chain}, not ${input.chain}`,
                            })
                        )
                    }
                    this.confirm(input.chain)
                    const networks = yield* this.networksOrEmpty(docker)
                    const plan = yield* Effect.try({
                        try: () => planFromPolicy(desired.policy, networks),
                        catch: asEgressInvalid,
                    })
                    if (!plan.enforceable) {
                        return yield* Effect.fail(
                            new EgressInvalid({
                                reason: `Workload egress '${plan.mode}' cannot be enforced for ${plan.serviceName}: ${plan.unenforceableReason ?? 'the boundary is not resolvable'}`,
                            })
                        )
                    }
                    yield* probeEgressCapability(host)
                    const selectors = selectorsFor(desired.addresses)
                    const scoped =
                        selectors.length > 0
                            ? selectors
                            : plan.boundarySubnet === null
                              ? []
                              : [
                                    {
                                        kind: 'source' as const,
                                        value: plan.boundarySubnet,
                                    },
                                ]
                    if (scoped.length === 0) {
                        return this.statusOf(
                            plan,
                            inventory.nodeId,
                            'unavailable',
                            'none',
                            [],
                            'The workload has no task address and no boundary subnet to scope the chain; refusing to claim enforcement'
                        )
                    }
                    yield* this.applyChain(host, plan)
                    yield* this.applyJumps(host, plan, scoped)
                    const checked = yield* this.verify(
                        host,
                        plan,
                        scoped
                    )
                    return this.statusOf(
                        plan,
                        inventory.nodeId,
                        checked.state,
                        selectors.length > 0 ? 'tasks' : 'boundary',
                        checked.selectors,
                        checked.detail
                    )
                })
            )
        }

        status(
            input: WorkloadEgressStatusInput = {}
        ): ReturnType<EgressExecutorShape['status']> {
            return this.locked(
                Effect.gen({ self: this }, function* () {
                    const host = yield* HostCommands
                    const docker = yield* DockerEngine
                    const inventory = yield* this.inventory(docker)
                    const networks = yield* this.networksOrEmpty(docker)
                    const supplied =
                        input.policy === undefined
                            ? null
                            : yield* this.policyFromPayload(input.policy)
                    const requested =
                        input.chain === undefined
                            ? null
                            : (inventory.byChain.get(input.chain) ??
                              (supplied === null
                                  ? null
                                  : { policy: supplied, addresses: [] }))
                    if (input.chain !== undefined && requested === null) {
                        return yield* Effect.fail(
                            new EgressInvalid({
                                reason: `No workload on this node declares egress chain ${input.chain}`,
                            })
                        )
                    }
                    if (input.chain !== undefined) this.confirm(input.chain)
                    const targets =
                        requested === null
                            ? [...inventory.byChain.values()]
                            : [requested]
                    const capabilityError = yield* capabilityFailure(host)
                    const statuses: WorkloadEgressEnforcement[] = []
                    for (const desired of targets) {
                        const plan = yield* Effect.try({
                            try: () => planFromPolicy(desired.policy, networks),
                            catch: asEgressInvalid,
                        })
                        const selectors = selectorsFor(desired.addresses)
                        const scoped =
                            selectors.length > 0
                                ? selectors
                                : plan.boundarySubnet === null
                                  ? []
                                  : [
                                        {
                                            kind: 'source' as const,
                                            value: plan.boundarySubnet,
                                        },
                                    ]
                        if (capabilityError !== null) {
                            statuses.push(
                                this.statusOf(
                                    plan,
                                    inventory.nodeId,
                                    'unavailable',
                                    'none',
                                    [],
                                    capabilityError.reason
                                )
                            )
                            continue
                        }
                        if (!plan.enforceable) {
                            statuses.push(
                                this.statusOf(
                                    plan,
                                    inventory.nodeId,
                                    'unavailable',
                                    'none',
                                    [],
                                    plan.unenforceableReason ??
                                        'The policy is not enforceable'
                                )
                            )
                            continue
                        }
                        if (scoped.length === 0) {
                            statuses.push(
                                this.statusOf(
                                    plan,
                                    inventory.nodeId,
                                    'unavailable',
                                    'none',
                                    [],
                                    'The workload has no task address and no boundary subnet to scope the chain'
                                )
                            )
                            continue
                        }
                        const checked = yield* this.verify(
                            host,
                            plan,
                            scoped
                        )
                        statuses.push(
                            this.statusOf(
                                plan,
                                inventory.nodeId,
                                checked.state,
                                selectors.length > 0 ? 'tasks' : 'boundary',
                                checked.selectors,
                                checked.detail
                            )
                        )
                    }
                    return { statuses }
                })
            )
        }

        remove(
            chain: string
        ): ReturnType<EgressExecutorShape['remove']> {
            return this.locked(
                Effect.gen({ self: this }, function* () {
                    const host = yield* HostCommands
                    this.confirmedChains.delete(chain)
                    yield* probeEgressCapability(host)
                    const rules = yield* runIptables(host, [
                        '-S',
                        'DOCKER-USER',
                    ])
                    const jumps = parseEgressJumps(
                        rules.stdout.split('\n')
                    ).filter((jump) => jump.chain === chain)
                    for (const jump of jumps) {
                        yield* runIptables(host, [
                            '-D',
                            'DOCKER-USER',
                            '-s',
                            jump.source,
                            '-j',
                            chain,
                        ])
                    }
                    yield* runIptables(host, ['-F', chain])
                    yield* runIptables(host, ['-X', chain])
                    const remaining = yield* runIptables(host, ['-S', chain])
                    return {
                        chain,
                        removed: remaining.code !== 0,
                        detail:
                            remaining.code === 0
                                ? 'The chain still exists after the removal'
                                : `Removed ${String(jumps.length)} jump(s) and the chain`,
                    }
                })
            )
        }

        reconcile(): ReturnType<EgressExecutorShape['reconcile']> {
            return this.locked(
                Effect.gen({ self: this }, function* () {
                    const host = yield* HostCommands
                    const docker = yield* DockerEngine
                    const inventory = yield* Effect.exit(
                        this.inventory(docker)
                    )
                    if (inventory._tag === 'Failure') {
                        yield* Effect.logWarning(
                            'Egress reconcile skipped: the Docker engine could not be read'
                        )
                        return
                    }
                    const networks = yield* this.networksOrEmpty(docker)
                    const capabilityError = yield* capabilityFailure(host)
                    if (capabilityError !== null) {
                        yield* Effect.logWarning(
                            `Egress reconcile skipped: ${capabilityError.reason}`
                        )
                        return
                    }
                    for (const desired of inventory.value.byChain.values()) {
                        const plan = yield* Effect.try({
                            try: () => planFromPolicy(desired.policy, networks),
                            catch: asEgressInvalid,
                        }).pipe(
                            Effect.match({
                                onFailure: (error) => error,
                                onSuccess: (value) => value,
                            })
                        )
                        if (plan instanceof EgressInvalid) {
                            yield* Effect.logWarning(
                                `Egress policy for ${desired.policy.chain} is invalid: ${plan.reason}`
                            )
                            continue
                        }
                        if (!plan.enforceable) {
                            yield* Effect.logWarning(
                                `Egress chain ${desired.policy.chain} is not enforceable: ${plan.unenforceableReason ?? 'unknown reason'}`
                            )
                            continue
                        }
                        const selectors = selectorsFor(desired.addresses)
                        const scoped =
                            selectors.length > 0
                                ? selectors
                                : plan.boundarySubnet === null
                                  ? []
                                  : [
                                        {
                                            kind: 'source' as const,
                                            value: plan.boundarySubnet,
                                        },
                                    ]
                        if (scoped.length === 0) {
                            yield* Effect.logWarning(
                                `Egress chain ${desired.policy.chain} has no selector; leaving it uninstalled`
                            )
                            continue
                        }
                        yield* this.applyChain(host, plan).pipe(
                            Effect.catch((error) =>
                                Effect.logWarning(
                                    `Egress chain ${desired.policy.chain} failed to apply: ${error.reason}`
                                )
                            )
                        )
                        yield* this.applyJumps(
                            host,
                            plan,
                            scoped
                        ).pipe(
                            Effect.catch((error) =>
                                Effect.logWarning(
                                    `Egress chain ${desired.policy.chain} jumps failed: ${error.reason}`
                                )
                            )
                        )
                    }
                    yield* this.removeOrphanChains(
                        host,
                        new Set(inventory.value.byChain.keys())
                    )
                })
            )
        }

        run(): ReturnType<
            NonNullable<EgressExecutorShape['run']>
        > {
            return Effect.gen({ self: this }, function* () {
                while (true) {
                    yield* this.reconcile().pipe(
                        // A defective pass must not kill the loop: the next tick retries, and
                        // the log names the failure. Refusals are handled inside `reconcile`.
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Egress reconcile pass failed: ${String(cause)}`
                            )
                        )
                    )
                    yield* Effect.sleep(Duration.millis(this.intervalMs))
                }
            })
        }

        /** The policy payload is parsed through exactly the same pure parser as a label. */
        private policyFromPayload(
            payload: unknown
        ): Effect.Effect<WorkloadEgressPolicy, EgressInvalid> {
            const parsed = parseWorkloadEgressPolicy({
                [WORKLOAD_EGRESS_POLICY_LABEL]: JSON.stringify(payload),
            })
            return parsed.ok
                ? Effect.succeed(parsed.policy)
                : Effect.fail(new EgressInvalid({ reason: parsed.reason }))
        }

        private networksOrEmpty(
            docker: DockerEngineShape
        ): Effect.Effect<readonly DockerNetworkSummary[]> {
            return docker.listNetworks().pipe(
                Effect.catch((error) =>
                    Effect.logWarning(
                        `Could not read Docker networks for workload egress: ${error.message}`
                    ).pipe(Effect.as([]))
                )
            )
        }

        /**
         * Every labelled workload on this node, with its addresses.
         *
         * Services are the authority for a Swarm workload (a service with no task yet still
         * declares its policy); tasks add the addresses this node actually forwards. Containers
         * cover the standalone runner. A worker that cannot list services is not fatal as long as
         * tasks or containers answered.
         */
        private inventory(
            docker: DockerEngineShape
        ): Effect.Effect<DesiredInventory, EgressUnavailable> {
            return Effect.gen(function* () {
                const nodeId = yield* docker.swarmNodeId().pipe(
                    Effect.map((id): string | null => id),
                    Effect.catch(() => Effect.succeed(null))
                )
                const listed = <A>(effect: Effect.Effect<A, { message: string }>) =>
                    effect.pipe(
                        Effect.match({
                            onFailure: (error) => ({
                                ok: false as const,
                                message: error.message,
                            }),
                            onSuccess: (value) => ({ ok: true as const, value }),
                        })
                    )
                const services = yield* listed(docker.listServices())
                const tasks = yield* listed(docker.listTasks())
                const containers = yield* listed(docker.listContainers())
                const reachable =
                    services.ok || tasks.ok || containers.ok
                if (!reachable) {
                    const message =
                        [services, tasks, containers].flatMap((result) =>
                            result.ok ? [] : [result.message]
                        )[0] ?? 'no answer'
                    return yield* Effect.fail(
                        new EgressUnavailable({
                            reason: `The Docker engine cannot be read, so workload egress cannot be enforced: ${message}`,
                        })
                    )
                }
                const byChain = new Map<string, DesiredEgress>()
                const addPolicy = (
                    policy: WorkloadEgressPolicy,
                    addresses: readonly string[]
                ) => {
                    const existing = byChain.get(policy.chain)
                    byChain.set(policy.chain, {
                        policy,
                        addresses: [
                            ...new Set([
                                ...(existing?.addresses ?? []),
                                ...addresses,
                            ]),
                        ],
                    })
                }
                if (services.ok) {
                    for (const service of services.value) {
                        const policy = policyOf({
                            ...service.labels,
                            ...service.containerLabels,
                        })
                        if (policy !== null) addPolicy(policy, [])
                    }
                }
                if (tasks.ok) {
                    for (const task of tasks.value) {
                        if (
                            nodeId !== null &&
                            task.nodeId !== null &&
                            task.nodeId !== nodeId
                        ) {
                            continue
                        }
                        const policy = policyOf(task.labels)
                        if (policy !== null) {
                            addPolicy(policy, addressesOf(task.networkAddresses))
                        }
                    }
                }
                if (containers.ok) {
                    for (const container of containers.value) {
                        const policy = policyOf(container.labels)
                        if (policy === null) continue
                        const inspected = yield* docker
                            .inspectContainer(container.id)
                            .pipe(
                                Effect.map((summary) =>
                                    summary === null
                                        ? []
                                        : addressesOf(
                                              summary.networkAddresses
                                          )
                                ),
                                Effect.catch(() =>
                                    Effect.succeed(
                                        [] as readonly string[]
                                    )
                                )
                            )
                        addPolicy(policy, inspected)
                    }
                }
                return { nodeId: nodeId ?? 'standalone', byChain, dockerReachable: true }
            })
        }

        private applyChain(
            host: EgressIptables,
            plan: WorkloadEgressPlan
        ): Effect.Effect<void, EgressUnavailable> {
            return Effect.gen(function* () {
                const rules = renderWorkloadEgressRules(plan)
                for (const command of rules.enable) {
                    const result = yield* runIptables(host, command.argv)
                    if (result.code === 0) continue
                    if (command.ignoreFailure === true) continue
                    return yield* Effect.fail(
                        new EgressUnavailable({
                            reason: `iptables ${command.argv.join(' ')} failed: ${
                                result.stderr.trim() ||
                                `exit ${String(result.code)}`
                            }`,
                        })
                    )
                }
            })
        }

        private applyJumps(
            host: EgressIptables,
            plan: WorkloadEgressPlan,
            selectors: readonly {
                readonly kind: 'source'
                readonly value: string
            }[]
        ): Effect.Effect<void, EgressUnavailable> {
            return Effect.gen(function* () {
                const rules = yield* runIptables(host, [
                    '-S',
                    'DOCKER-USER',
                ])
                if (rules.code !== 0) {
                    return yield* Effect.fail(
                        new EgressUnavailable({
                            reason: `Cannot read DOCKER-USER: ${
                                rules.stderr.trim() ||
                                `exit ${String(rules.code)}`
                            }`,
                        })
                    )
                }
                const desired = new Set(selectors.map((s) => s.value))
                const existing = parseEgressJumps(rules.stdout.split('\n')).filter(
                    (jump) => jump.chain === plan.chain
                )
                for (const jump of existing) {
                    if (desired.has(jump.source)) continue
                    // The kernel prints `10.0.0.5/32`; a selector may have the same bare form.
                    if (
                        [...desired].some(
                            (selector) =>
                                bareAddress(selector) ===
                                bareAddress(jump.source)
                        )
                    ) {
                        continue
                    }
                    const removal = renderWorkloadEgressJumpRemoval(
                        plan.chain,
                        { kind: 'source', value: jump.source }
                    )
                    yield* runIptables(host, removal.argv)
                }
                for (const selector of selectors) {
                    const jump = renderWorkloadEgressJump(
                        plan.chain,
                        selector
                    )
                    if (jump.ifMissing !== undefined) {
                        const present = yield* runIptables(
                            host,
                            jump.ifMissing
                        )
                        if (present.code === 0) continue
                    }
                    const inserted = yield* runIptables(host, jump.argv)
                    if (inserted.code !== 0) {
                        return yield* Effect.fail(
                            new EgressUnavailable({
                                reason: `iptables ${jump.argv.join(' ')} failed: ${
                                    inserted.stderr.trim() ||
                                    `exit ${String(inserted.code)}`
                                }`,
                            })
                        )
                    }
                }
            })
        }

        private verify(
            host: EgressIptables,
            plan: WorkloadEgressPlan,
            selectors: readonly {
                readonly kind: 'source'
                readonly value: string
            }[]
        ): Effect.Effect<
            {
                readonly state: WorkloadEgressEnforcement['state']
                readonly selectors: readonly string[]
                readonly detail: string
            },
            EgressUnavailable
        > {
            return Effect.gen(function* () {
                const chainRules = yield* runIptables(host, [
                    '-S',
                    plan.chain,
                ])
                if (chainRules.code !== 0) {
                    return {
                        state: 'failed' as const,
                        selectors: [],
                        detail: `The chain ${plan.chain} is not present after the apply`,
                    }
                }
                const expected = renderWorkloadEgressRules(plan)
                    .enable.filter(
                        (command) =>
                            command.argv[0] === '-A' &&
                            command.argv[1] === plan.chain
                    )
                    .map((command) => command.argv.join(' '))
                const missing = missingRules(
                    expected,
                    parseChainRules(plan.chain, chainRules.stdout.split('\n'))
                )
                const dockerUser = yield* runIptables(host, [
                    '-S',
                    'DOCKER-USER',
                ])
                const installed = parseEgressJumps(
                    dockerUser.stdout.split('\n')
                ).filter((jump) => jump.chain === plan.chain)
                const installedSources = new Set(
                    installed.map((jump) => bareAddress(jump.source))
                )
                const missingSelectors = selectors.filter(
                    (selector) =>
                        !installedSources.has(bareAddress(selector.value))
                )
                if (missing.length > 0 || missingSelectors.length > 0) {
                    return {
                        state: 'failed' as const,
                        selectors: selectors.map((s) => s.value),
                        detail: [
                            missing.length > 0
                                ? `missing rules: ${missing.join('; ')}`
                                : null,
                            missingSelectors.length > 0
                                ? `missing jumps: ${missingSelectors.map((s) => s.value).join(', ')}`
                                : null,
                        ]
                            .filter((part): part is string => part !== null)
                            .join('; '),
                    }
                }
                return {
                    state: 'enforced' as const,
                    selectors: selectors.map((s) => s.value),
                    detail:
                        selectors[0]?.value === plan.boundarySubnet &&
                        selectors.length === 1
                            ? 'Chain verified; scoped by the boundary subnet'
                            : `Chain verified; scoped by ${String(selectors.length)} task address(es)`,
                }
            })
        }

        private statusOf(
            plan: WorkloadEgressPlan,
            nodeId: string,
            state: WorkloadEgressEnforcement['state'],
            scope: WorkloadEgressScope,
            selectors: readonly string[],
            detail: string
        ): WorkloadEgressEnforcement {
            return {
                chain: plan.chain,
                mode: plan.mode,
                state,
                scope,
                serviceName: plan.serviceName,
                nodeId,
                detail,
                selectors: [...selectors],
                boundarySubnet: plan.boundarySubnet,
                platformSubnet: plan.platformSubnet,
                checkedAt: this.now(),
            }
        }

        /** A chain whose policy disappeared from Docker must not keep dropping (or allowing) traffic. */
        private removeOrphanChains(
            host: EgressIptables,
            desired: ReadonlySet<string>
        ): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                const rules = yield* runIptables(host, [
                    '-S',
                    'DOCKER-USER',
                ])
                if (rules.code !== 0) return
                const orphaned = new Set(
                    parseEgressJumps(rules.stdout.split('\n'))
                        .map((jump) => jump.chain)
                        .filter(
                            (chain) =>
                                !desired.has(chain) &&
                                !this.isConfirmed(chain)
                        )
                )
                for (const chain of orphaned) {
                    const jumps = parseEgressJumps(
                        rules.stdout.split('\n')
                    ).filter((jump) => jump.chain === chain)
                    for (const jump of jumps) {
                        yield* runIptables(host, [
                            '-D',
                            'DOCKER-USER',
                            '-s',
                            jump.source,
                            '-j',
                            chain,
                        ])
                    }
                    yield* runIptables(host, ['-F', chain])
                    yield* runIptables(host, ['-X', chain])
                }
            })
        }
    }
}
