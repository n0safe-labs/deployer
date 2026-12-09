/**
 * Workload egress — what a workload network may reach.
 *
 * This is deliberately NOT the SSRF guard (`EgressService`): that protects requests the
 * platform itself makes to targets a user influences. This module decides what a workload's
 * own containers may reach, from the `network.egress` boundary setting:
 *
 *   platform  the workload uses the platform's normal NAT path. Rules name the egress
 *             interface so the traffic leaves through it, and Docker's default policy does
 *             the rest.
 *   static    only the named destinations are reachable. A dedicated iptables chain allows
 *             established/related traffic and the configured CIDRs, then drops everything
 *             else. DNS is allowed to the configured resolvers because a name that cannot be
 *             resolved is not a working allow-list.
 *   none      the network is `internal` at the engine level (no external route) and the
 *             chain drops anything that would still be forwarded, so a second attachment
 *             cannot silently restore egress.
 *
 * The plan is pure. Runtime network/container creation renders it and the Docker package
 * executes the commands; both halves are testable without a daemon.
 */

export const WORKLOAD_EGRESS_MODES = ['platform', 'static', 'none'] as const
export type WorkloadEgressMode = (typeof WORKLOAD_EGRESS_MODES)[number]

/** A destination the workload may reach under `static`. CIDR or a single address. */
export type WorkloadEgressDestination = string

/** What the boundary setting resolves to before a network name is known. */
export type WorkloadEgressSetting = {
    readonly mode: WorkloadEgressMode
    /** Interface egress leaves through. */
    readonly interfaceName: string
    /** The boundary network's CIDR, when one is configured. */
    readonly subnet: string | null
    /** Named static destinations; only `static` reads these. */
    readonly staticDestinations: readonly string[]
    /** DNS resolvers reachable under `static` even when no destination names them. */
    readonly dnsResolvers: readonly string[]
}

export type WorkloadEgressInput = {
    readonly mode: WorkloadEgressMode
    /** The workload network the rules attach to (bridge or overlay name). */
    readonly networkName: string
    readonly interfaceName?: string | null
    readonly subnet?: string | null
    readonly staticDestinations?: readonly string[]
    readonly dnsResolvers?: readonly string[]
    /**
     * How the DOCKER-USER jump selects this workload's traffic. A bridge network can use its
     * interface (`-i br-…`); an overlay has no host bridge, so its subnet (`-s …`) is the
     * selector. Without one the plan is not enforceable and `static` is refused.
     */
    readonly selector?:
        | { readonly kind: 'interface'; readonly value: string }
        | { readonly kind: 'source'; readonly value: string }
        | null
}

export type WorkloadEgressPlan = WorkloadEgressSetting & {
    readonly networkName: string
    /** True when the engine itself blocks egress (`internal`). */
    readonly internal: boolean
    /** The dedicated iptables chain. Deterministic for a network name, so re-apply is idempotent. */
    readonly chain: string
    readonly selector:
        | { readonly kind: 'interface'; readonly value: string }
        | { readonly kind: 'source'; readonly value: string }
        | null
    /** False when `static` has no selector or no destination: refusing is the safe answer. */
    readonly enforceable: boolean
    /** Why `static` cannot be enforced, when it cannot. */
    readonly unenforceableReason: string | null
}

/** A command the firewall executes; `ifMissing` is a `-C` pre-check for idempotent inserts. */
export type WorkloadEgressCommand = {
    /** Full iptables argv (without the `iptables` binary). */
    readonly argv: readonly string[]
    /** Run this first; a zero exit means the change already exists. */
    readonly ifMissing?: readonly string[]
    /** Safe to skip when the object is already absent (a delete of a missing chain). */
    readonly ignoreFailure?: boolean
}

export type WorkloadEgressRules = {
    readonly chain: string
    readonly enable: readonly WorkloadEgressCommand[]
    readonly disable: readonly WorkloadEgressCommand[]
}

const DEFAULT_INTERFACE = 'eth0'
const DEFAULT_DNS_RESOLVERS = ['1.1.1.1', '8.8.8.8'] as const
const CHAIN_PREFIX = 'DEPLOYER-EG-'

/** iptables chain names are capped at 28 characters and have no stable hash function available here. */
function chainNameFor(networkName: string): string {
    let hash = 0
    for (const char of networkName) {
        hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0
    }
    return `${CHAIN_PREFIX}${hash.toString(16).padStart(8, '0')}`
}

/** A CIDR (or a single address) as iptables renders it. */
function destination(value: string): string {
    const trimmed = value.trim()
    return trimmed.includes('/') ? trimmed : trimmed
}

/**
 * Resolve the boundary setting into the concrete plan for one workload network.
 *
 * `none` is enforceable by the engine alone; `platform` is the platform default and needs
 * no selector to be safe (its rules only name the interface); `static` needs to scope the
 * drop to this workload, so a missing selector is reported rather than silently applying a
 * host-wide drop.
 */
export function resolveWorkloadEgress(
    input: WorkloadEgressInput
): WorkloadEgressPlan {
    const selector = input.selector ?? null
    const configuredInterface = input.interfaceName?.trim()
    const interfaceName =
        configuredInterface !== undefined && configuredInterface !== ''
            ? configuredInterface
            : DEFAULT_INTERFACE
    const staticDestinations = [
        ...new Set(
            (input.staticDestinations ?? [])
                .map((value) => destination(value))
                .filter((value) => value !== '')
        ),
    ].sort()
    const dnsResolvers = [
        ...new Set(
            (input.dnsResolvers ?? DEFAULT_DNS_RESOLVERS)
                .map((value) => value.trim())
                .filter((value) => value !== '')
        ),
    ]
    const unenforceableReason =
        input.mode !== 'static'
            ? null
            : selector === null
              ? 'Static egress needs a bridge interface or a network CIDR to scope its rules'
              : staticDestinations.length === 0
                ? 'Static egress has no allow-listed destinations'
                : null

    return {
        mode: input.mode,
        networkName: input.networkName,
        interfaceName,
        subnet: input.subnet?.trim() === '' ? null : (input.subnet ?? null),
        staticDestinations,
        dnsResolvers,
        internal: input.mode === 'none',
        chain: chainNameFor(input.networkName),
        selector,
        enforceable: input.mode !== 'static' || unenforceableReason === null,
        unenforceableReason,
    }
}

const jumpSelector = (
    selector: NonNullable<WorkloadEgressPlan['selector']>
): string[] =>
    selector.kind === 'interface'
        ? ['-i', selector.value]
        : ['-s', selector.value]

/**
 * Render the iptables program for a plan.
 *
 * The dedicated chain is jumped from `DOCKER-USER` first, so it sees forwarded traffic
 * before Docker's own accept rules. `RETURN` means "let Docker handle it"; `DROP` is the
 * policy. Rules never name a container: the selector on the jump is the workload boundary.
 */
export function renderWorkloadEgressRules(
    plan: WorkloadEgressPlan
): WorkloadEgressRules {
    const chain = plan.chain
    const enable: WorkloadEgressCommand[] = [
        { argv: ['-N', chain], ignoreFailure: true },
        { argv: ['-F', chain] },
    ]

    // Scope the chain at the jump. A missing selector leaves the chain unreachable, which
    // is the honest representation of "not enforceable"; callers refuse `static` first.
    if (plan.selector !== null) {
        enable.push({
            argv: [
                '-I',
                'DOCKER-USER',
                '1',
                ...jumpSelector(plan.selector),
                '-j',
                chain,
            ],
            ifMissing: [
                '-C',
                'DOCKER-USER',
                ...jumpSelector(plan.selector),
                '-j',
                chain,
            ],
        })
    }

    if (plan.mode === 'none') {
        // The engine's `internal` network has no external route; this catches traffic a
        // second attachment would otherwise forward.
        enable.push({ argv: ['-A', chain, '-j', 'DROP'] })
        return {
            chain,
            enable,
            disable: disableRules(chain, plan.selector),
        }
    }

    // A reply is always allowed: an allow-list that breaks return traffic is not a policy.
    enable.push({
        argv: [
            '-A',
            chain,
            '-m',
            'conntrack',
            '--ctstate',
            'RELATED,ESTABLISHED',
            '-j',
            'RETURN',
        ],
    })

    if (plan.mode === 'static') {
        for (const resolver of plan.dnsResolvers) {
            enable.push(
                {
                    argv: [
                        '-A',
                        chain,
                        '-p',
                        'udp',
                        '--dport',
                        '53',
                        '-d',
                        resolver,
                        '-j',
                        'RETURN',
                    ],
                },
                {
                    argv: [
                        '-A',
                        chain,
                        '-p',
                        'tcp',
                        '--dport',
                        '53',
                        '-d',
                        resolver,
                        '-j',
                        'RETURN',
                    ],
                }
            )
        }
        for (const allowed of plan.staticDestinations) {
            enable.push({ argv: ['-A', chain, '-d', allowed, '-j', 'RETURN'] })
        }
        enable.push({ argv: ['-A', chain, '-j', 'DROP'] })
        if (plan.subnet !== null) {
            enable.push({
                argv: [
                    '-t',
                    'nat',
                    '-A',
                    'POSTROUTING',
                    '-s',
                    plan.subnet,
                    '-o',
                    plan.interfaceName,
                    '-j',
                    'MASQUERADE',
                ],
                ifMissing: [
                    '-t',
                    'nat',
                    '-C',
                    'POSTROUTING',
                    '-s',
                    plan.subnet,
                    '-o',
                    plan.interfaceName,
                    '-j',
                    'MASQUERADE',
                ],
            })
        }
        return {
            chain,
            enable,
            disable: disableRules(chain, plan.selector),
        }
    }

    // Platform: Docker's default NAT already handles egress. Name the interface so an
    // operator can see which one the boundary was resolved against, and keep the chain
    // open (RETURN) so no traffic is accidentally denied by this feature.
    enable.push(
        { argv: ['-A', chain, '-o', plan.interfaceName, '-j', 'RETURN'] },
        { argv: ['-A', chain, '-j', 'RETURN'] }
    )
    if (plan.subnet !== null) {
        enable.push({
            argv: [
                '-t',
                'nat',
                '-A',
                'POSTROUTING',
                '-s',
                plan.subnet,
                '-o',
                plan.interfaceName,
                '-j',
                'MASQUERADE',
            ],
            ifMissing: [
                '-t',
                'nat',
                '-C',
                'POSTROUTING',
                '-s',
                plan.subnet,
                '-o',
                plan.interfaceName,
                '-j',
                'MASQUERADE',
            ],
        })
    }
    return {
        chain,
        enable,
        disable: disableRules(chain, plan.selector),
    }
}

function disableRules(
    chain: string,
    selector: WorkloadEgressPlan['selector']
): readonly WorkloadEgressCommand[] {
    const commands: WorkloadEgressCommand[] = []
    if (selector !== null) {
        commands.push({
            argv: ['-D', 'DOCKER-USER', ...jumpSelector(selector), '-j', chain],
            ignoreFailure: true,
        })
    }
    commands.push(
        { argv: ['-F', chain], ignoreFailure: true },
        { argv: ['-X', chain], ignoreFailure: true }
    )
    return commands
}
