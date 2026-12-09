/**
 * Workload egress — the ONE plan/render implementation, shared by the runtime and the node agent.
 *
 * This is deliberately NOT the SSRF guard (`EgressService`): that protects requests the
 * platform itself makes to targets a user influences. This module decides what a workload's
 * own containers may reach, from the `network.egress` boundary setting:
 *
 *   platform  the workload keeps the platform's normal NAT path. The chain still drops NEW
 *             connections to the shared platform-overlay subnet, so project A cannot initiate
 *             to project B through the overlay while the ingress's inbound requests and their
 *             replies still work.
 *   static    only the named destinations are reachable. The chain allows established/related
 *             traffic, this boundary's own subnet (siblings keep working), DNS resolvers and
 *             the configured destinations, then drops everything else.
 *   none      the boundary network is `internal` at the engine level and the workload does not
 *             join the platform overlay at all; the chain additionally ends in a real DROP, so
 *             a second attachment cannot silently restore egress.
 *
 * The plan is pure and validated: the agent builds the iptables argv itself from this module and
 * never accepts arbitrary argv over RPC. Chain names are `DEPLOYER-EG-<8 hex>`; CIDRs, addresses
 * and interface names are checked before a rule is rendered.
 *
 * All rendered commands place the return-traffic and intra-boundary returns BEFORE any drop.
 * The returned commands are chain-relative; the per-workload jumps in `DOCKER-USER` are rendered
 * separately (`renderWorkloadEgressJump`) because the executor resolves this node's task IPs.
 */

export const WORKLOAD_EGRESS_MODES = ['platform', 'static', 'none'] as const
export type WorkloadEgressMode = (typeof WORKLOAD_EGRESS_MODES)[number]

/** A destination the workload may reach under `static`. CIDR or a single address. */
export type WorkloadEgressDestination = string

export const WORKLOAD_EGRESS_CHAIN_PATTERN = /^DEPLOYER-EG-[0-9a-f]{8}$/
export const WORKLOAD_EGRESS_POLICY_VERSION = 1
export const WORKLOAD_EGRESS_POLICY_LABEL = 'deployer.egress.policy'
export const WORKLOAD_EGRESS_MODE_LABEL = 'deployer.egress.mode'
export const WORKLOAD_EGRESS_CHAIN_LABEL = 'deployer.egress.chain'
export const WORKLOAD_EGRESS_SERVICE_LABEL = 'deployer.egress.service'
export const WORKLOAD_EGRESS_PROJECT_LABEL = 'deployer.egress.project'
export const WORKLOAD_EGRESS_BOUNDARY_SUBNET_LABEL =
    'deployer.egress.boundary_subnet'
export const WORKLOAD_EGRESS_PLATFORM_SUBNET_LABEL =
    'deployer.egress.platform_subnet'

const DEFAULT_INTERFACE = 'eth0'
const DEFAULT_DNS_RESOLVERS = ['1.1.1.1', '8.8.8.8'] as const
const CHAIN_PREFIX = 'DEPLOYER-EG-'
const MAX_SERVICE_NAME_LENGTH = 128
const MAX_NETWORK_NAME_LENGTH = 128
const MAX_INTERFACE_NAME_LENGTH = 15
const INTERFACE_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_.-]*$/
const NETWORK_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/
const IPV4_PATTERN = /^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$/

/** A strict input refusal, so callers can surface an actionable reason instead of a host-wide rule. */
export class WorkloadEgressRulesError extends Error {
    constructor(readonly reason: string) {
        super(reason)
        this.name = 'WorkloadEgressRulesError'
    }
}

/** The IPv4 address (with `/32`) or CIDR an iptables rule names, or a thrown refusal. */
export function workloadEgressCidr(value: string, field: string): string {
    const trimmed = value.trim()
    const [address, prefixText, extra] = trimmed.split('/')
    if (address === undefined || extra !== undefined) {
        throw new WorkloadEgressRulesError(`${field} is not an IPv4 CIDR`)
    }
    if (!IPV4_PATTERN.test(address)) {
        throw new WorkloadEgressRulesError(
            `${field} must be an IPv4 address or CIDR`
        )
    }
    for (const octet of address.split('.')) {
        if (Number(octet) > 255) {
            throw new WorkloadEgressRulesError(
                `${field} has an octet above 255`
            )
        }
    }
    if (prefixText === undefined) return `${address}/32`
    if (!/^(?:[0-9]|[12][0-9]|3[0-2])$/.test(prefixText)) {
        throw new WorkloadEgressRulesError(
            `${field} has an invalid IPv4 prefix length`
        )
    }
    return `${address}/${prefixText}`
}

/** A CIDR as an inclusive integer range, or null when it is not IPv4. */
function cidrRange(value: string): { start: number; end: number } | null {
    const [address, prefixText] = value.split('/')
    if (address === undefined || prefixText === undefined) return null
    const octets = address.split('.').map(Number)
    if (
        octets.length !== 4 ||
        octets.some((octet) => !Number.isInteger(octet))
    ) {
        return null
    }
    const prefix = Number(prefixText)
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null
    const base =
        ((octets[0] ?? 0) * 2 ** 24 +
            (octets[1] ?? 0) * 2 ** 16 +
            (octets[2] ?? 0) * 2 ** 8 +
            (octets[3] ?? 0)) >>>
        0
    const size = 2 ** (32 - prefix)
    if (size >= 2 ** 32) return { start: 0, end: 0xffffffff }
    const start = base - (base % size)
    return { start, end: start + size - 1 }
}

/** True when two IPv4 CIDRs share at least one address. */
export function workloadEgressCidrsOverlap(
    left: string,
    right: string
): boolean {
    const a = cidrRange(left)
    const b = cidrRange(right)
    if (a === null || b === null) return false
    return a.start <= b.end && b.start <= a.end
}

export function workloadEgressInterfaceName(value: string): string {
    const trimmed = value.trim()
    if (
        trimmed.length === 0 ||
        trimmed.length > MAX_INTERFACE_NAME_LENGTH ||
        !INTERFACE_NAME_PATTERN.test(trimmed)
    ) {
        throw new WorkloadEgressRulesError(
            'The egress interface name is not a valid Linux interface name'
        )
    }
    return trimmed
}

export function isWorkloadEgressChain(value: string): boolean {
    return WORKLOAD_EGRESS_CHAIN_PATTERN.test(value)
}

export function assertWorkloadEgressChain(value: string): string {
    if (!isWorkloadEgressChain(value)) {
        throw new WorkloadEgressRulesError(
            'The egress chain name must match DEPLOYER-EG-<8 lowercase hex>'
        )
    }
    return value
}

function chainNameFor(key: string): string {
    let hash = 0
    for (const char of key) {
        hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0
    }
    return `${CHAIN_PREFIX}${hash.toString(16).padStart(8, '0')}`
}

function networkName(value: string | null | undefined): string | null {
    if (value === undefined || value === null || value.trim() === '')
        return null
    const trimmed = value.trim()
    if (
        trimmed.length > MAX_NETWORK_NAME_LENGTH ||
        !NETWORK_NAME_PATTERN.test(trimmed)
    ) {
        throw new WorkloadEgressRulesError(
            'The workload network name is not a valid Docker network name'
        )
    }
    return trimmed
}

/**
 * How the DOCKER-USER jump selects this workload's traffic.
 *
 * The executor replaces the boundary selector with one jump per task IP when it can resolve
 * them; `boundary` is the honest fallback, never a silent host-wide jump.
 */
export type WorkloadEgressSelector = {
    readonly kind: 'source'
    /** The boundary subnet, or a resolved task address (normalized with `/32`). */
    readonly value: string
}

export type WorkloadEgressInput = {
    readonly mode: WorkloadEgressMode
    /** The workload this policy belongs to: two services never share a chain. */
    readonly serviceName: string
    /** Stable boundary id (the project id), so a chain survives a rename. */
    readonly boundaryId?: string | null
    /** Optional explicit chain key; otherwise derived from boundary id and service name. */
    readonly chainKey?: string | null
    /** Explicit chain override, validated. */
    readonly chain?: string | null
    /** The workload network (bridge or overlay name). */
    readonly networkName?: string | null
    /** The network whose subnet defines "inside the boundary" (project overlay / egress bridge). */
    readonly boundaryNetworkName?: string | null
    /** The shared platform overlay, where cross-project isolation applies. */
    readonly platformNetworkName?: string | null
    readonly interfaceName?: string | null
    /** The boundary network's CIDR, when one is configured/resolved. */
    readonly boundarySubnet?: string | null
    /** The shared platform overlay CIDR, when one is configured/resolved. */
    readonly platformSubnet?: string | null
    /**
     * `required` (Swarm, the default) refuses `platform` when no platform subnet is
     * resolvable, because the cross-project DROP cannot be installed. `optional` is the
     * standalone Docker runner, which has no shared project overlay to isolate.
     */
    readonly platformIsolation?: 'required' | 'optional'
    /** Named static destinations; only `static` reads these. */
    readonly staticDestinations?: readonly string[]
    /** DNS resolvers reachable under `static` even when no destination names them. */
    readonly dnsResolvers?: readonly string[]
}

export type WorkloadEgressPlan = {
    readonly mode: WorkloadEgressMode
    readonly serviceName: string
    readonly boundaryId: string | null
    readonly chainKey: string
    readonly networkName: string | null
    readonly boundaryNetworkName: string | null
    readonly platformNetworkName: string | null
    readonly interfaceName: string
    readonly boundarySubnet: string | null
    readonly platformSubnet: string | null
    readonly platformIsolation: 'required' | 'optional'
    readonly staticDestinations: readonly string[]
    readonly dnsResolvers: readonly string[]
    /** The dedicated iptables chain, deterministic for a workload key. */
    readonly chain: string
    /** True when the engine itself blocks egress (`internal`). */
    readonly internal: boolean
    /** False when the policy cannot be enforced safely; the executor must refuse it. */
    readonly enforceable: boolean
    readonly unenforceableReason: string | null
}

/** A command the firewall executes; `ifMissing` is a `-C` pre-check for idempotent inserts. */
export type WorkloadEgressCommand = {
    readonly argv: readonly string[]
    readonly ifMissing?: readonly string[]
    readonly ignoreFailure?: boolean
}

export type WorkloadEgressRules = {
    readonly chain: string
    readonly enable: readonly WorkloadEgressCommand[]
    readonly disable: readonly WorkloadEgressCommand[]
}

/**
 * Resolve the boundary setting into the concrete plan for one workload.
 *
 * `none` and `static` are enforceable without the platform subnet (their final DROP already
 * excludes project B); `platform` needs it because its fall-through RETURN would otherwise let
 * project A initiate to project B through the shared overlay.
 */
export function resolveWorkloadEgress(
    input: WorkloadEgressInput
): WorkloadEgressPlan {
    if (!WORKLOAD_EGRESS_MODES.includes(input.mode)) {
        throw new WorkloadEgressRulesError(
            `Unknown workload egress mode '${input.mode}'`
        )
    }
    const serviceName = input.serviceName.trim()
    if (serviceName.length === 0) {
        throw new WorkloadEgressRulesError('The workload needs a service name')
    }
    if (serviceName.length > MAX_SERVICE_NAME_LENGTH) {
        throw new WorkloadEgressRulesError(
            `The workload service name exceeds ${String(MAX_SERVICE_NAME_LENGTH)} characters`
        )
    }
    const boundaryId =
        input.boundaryId === undefined ||
        input.boundaryId === null ||
        input.boundaryId.trim() === ''
            ? null
            : input.boundaryId.trim()
    const explicitKey =
        input.chainKey === undefined ||
        input.chainKey === null ||
        input.chainKey.trim() === ''
            ? null
            : input.chainKey.trim()
    // The mode is part of the chain key on purpose: changing `platform` → `static` must
    // never reuse a chain an old task still points at. A new mode is a new chain, and the
    // reconciler removes the orphaned one.
    const chainKey =
        explicitKey ??
        `${boundaryId ?? 'standalone'}:${serviceName}:${input.mode}`
    const derivedChain = chainNameFor(chainKey)
    const chain =
        input.chain === undefined || input.chain === null || input.chain === ''
            ? derivedChain
            : assertWorkloadEgressChain(input.chain)
    if (chain !== derivedChain) {
        throw new WorkloadEgressRulesError(
            'The egress chain does not match its workload key'
        )
    }

    const configuredInterface = input.interfaceName?.trim()
    const interfaceName =
        configuredInterface === undefined || configuredInterface === ''
            ? DEFAULT_INTERFACE
            : workloadEgressInterfaceName(configuredInterface)

    const boundarySubnet =
        input.boundarySubnet === undefined ||
        input.boundarySubnet === null ||
        input.boundarySubnet.trim() === ''
            ? null
            : workloadEgressCidr(input.boundarySubnet, 'The boundary subnet')
    const platformSubnet =
        input.platformSubnet === undefined ||
        input.platformSubnet === null ||
        input.platformSubnet.trim() === ''
            ? null
            : workloadEgressCidr(input.platformSubnet, 'The platform subnet')

    const staticDestinations = [
        ...new Set(
            (input.staticDestinations ?? []).map((value) =>
                workloadEgressCidr(value, 'A static egress destination')
            )
        ),
    ].sort()
    const dnsResolvers = [
        ...new Set(
            (input.dnsResolvers ?? DEFAULT_DNS_RESOLVERS).map((value) =>
                workloadEgressCidr(value, 'A DNS resolver')
            )
        ),
    ].sort()

    const unenforceableReason =
        boundarySubnet === '0.0.0.0/0'
            ? 'The boundary subnet cannot be 0.0.0.0/0: it would allow every destination'
            : boundarySubnet !== null &&
                platformSubnet !== null &&
                workloadEgressCidrsOverlap(boundarySubnet, platformSubnet)
              ? 'The boundary subnet overlaps the shared platform overlay; the cross-project drop would also drop the boundary'
              : input.mode === 'static' && staticDestinations.length === 0
                ? 'Static egress has no allow-listed destinations'
                : input.mode === 'static' && boundarySubnet === null
                  ? 'Static egress needs the boundary subnet so intra-boundary traffic keeps working'
                  : input.mode === 'platform' &&
                      platformSubnet === null &&
                      (input.platformIsolation ?? 'required') === 'required'
                    ? 'Platform egress needs the shared platform overlay subnet to enforce cross-project isolation'
                    : null

    return {
        mode: input.mode,
        serviceName,
        boundaryId,
        chainKey,
        networkName: networkName(input.networkName),
        boundaryNetworkName: networkName(input.boundaryNetworkName),
        platformNetworkName: networkName(input.platformNetworkName),
        interfaceName,
        boundarySubnet,
        platformSubnet,
        platformIsolation: input.platformIsolation ?? 'required',
        staticDestinations,
        dnsResolvers,
        chain,
        internal: input.mode === 'none',
        enforceable: unenforceableReason === null,
        unenforceableReason,
    }
}

const conntrackReturn = (chain: string): WorkloadEgressCommand => ({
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

const masquerade = (plan: WorkloadEgressPlan): WorkloadEgressCommand | null =>
    plan.boundarySubnet === null
        ? null
        : {
              argv: [
                  '-t',
                  'nat',
                  '-A',
                  'POSTROUTING',
                  '-s',
                  plan.boundarySubnet,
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
                  plan.boundarySubnet,
                  '-o',
                  plan.interfaceName,
                  '-j',
                  'MASQUERADE',
              ],
          }

/**
 * Render the iptables program for a plan.
 *
 * Order is the policy: replies, then the workload's own boundary, then the cross-project block,
 * then the mode's allow-list, then the drop. `RETURN` means "let Docker handle it"; `DROP` is the
 * final policy. The jump that scopes these rules to the workload lives in DOCKER-USER.
 */
export function renderWorkloadEgressRules(
    plan: WorkloadEgressPlan
): WorkloadEgressRules {
    const chain = plan.chain
    const enable: WorkloadEgressCommand[] = [
        { argv: ['-N', chain], ignoreFailure: true },
        { argv: ['-F', chain] },
        conntrackReturn(chain),
    ]

    if (plan.boundarySubnet !== null) {
        enable.push({
            argv: ['-A', chain, '-d', plan.boundarySubnet, '-j', 'RETURN'],
        })
    }

    const crossProjectBlock: WorkloadEgressCommand[] =
        plan.platformSubnet === null
            ? []
            : [
                  {
                      argv: [
                          '-A',
                          chain,
                          '-d',
                          plan.platformSubnet,
                          '-j',
                          'DROP',
                      ],
                  },
              ]

    if (plan.mode === 'none') {
        enable.push(...crossProjectBlock, {
            argv: ['-A', chain, '-j', 'DROP'],
        })
        return { chain, enable, disable: disableRules(chain) }
    }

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
        enable.push(...crossProjectBlock, {
            argv: ['-A', chain, '-j', 'DROP'],
        })
        const nat = masquerade(plan)
        if (nat !== null) enable.push(nat)
        return { chain, enable, disable: disableRules(chain) }
    }

    // Platform: Docker's default NAT carries egress. The one thing this chain refuses is a NEW
    // connection into the shared platform overlay, which is how projects would otherwise reach
    // each other; established replies already returned above, so the ingress keeps working.
    enable.push(...crossProjectBlock, { argv: ['-A', chain, '-j', 'RETURN'] })
    const nat = masquerade(plan)
    if (nat !== null) enable.push(nat)
    return { chain, enable, disable: disableRules(chain) }
}

function disableRules(chain: string): readonly WorkloadEgressCommand[] {
    return [
        { argv: ['-F', chain], ignoreFailure: true },
        { argv: ['-X', chain], ignoreFailure: true },
    ]
}

/** The `-s`/`-d` selector argv for a jump. The value is re-validated here. */
export function workloadEgressSelectorArgv(
    selector: WorkloadEgressSelector
): readonly string[] {
    const value = workloadEgressCidr(selector.value, 'An egress selector')
    return ['-s', value]
}

/** The idempotent DOCKER-USER jump that scopes a chain to one resolved selector. */
export function renderWorkloadEgressJump(
    chain: string,
    selector: WorkloadEgressSelector
): WorkloadEgressCommand {
    const safeChain = assertWorkloadEgressChain(chain)
    const selectorArgv = workloadEgressSelectorArgv(selector)
    return {
        argv: ['-I', 'DOCKER-USER', '1', ...selectorArgv, '-j', safeChain],
        ifMissing: ['-C', 'DOCKER-USER', ...selectorArgv, '-j', safeChain],
    }
}

/** The DOCKER-USER jump removal for one selector. */
export function renderWorkloadEgressJumpRemoval(
    chain: string,
    selector: WorkloadEgressSelector
): WorkloadEgressCommand {
    const safeChain = assertWorkloadEgressChain(chain)
    return {
        argv: [
            '-D',
            'DOCKER-USER',
            ...workloadEgressSelectorArgv(selector),
            '-j',
            safeChain,
        ],
        ignoreFailure: true,
    }
}

/** The serialized policy stored in Docker labels, and parsed by the agent. */
export type WorkloadEgressPolicy = {
    readonly version: typeof WORKLOAD_EGRESS_POLICY_VERSION
    readonly mode: WorkloadEgressMode
    readonly chain: string
    readonly chainKey: string
    readonly serviceName: string
    readonly boundaryId: string | null
    readonly networkName: string | null
    readonly boundaryNetworkName: string | null
    readonly platformNetworkName: string | null
    readonly interfaceName: string
    readonly boundarySubnet: string | null
    readonly platformSubnet: string | null
    readonly platformIsolation: 'required' | 'optional'
    readonly staticDestinations: readonly string[]
    readonly dnsResolvers: readonly string[]
}

export function workloadEgressPolicy(
    plan: WorkloadEgressPlan
): WorkloadEgressPolicy {
    return {
        version: WORKLOAD_EGRESS_POLICY_VERSION,
        mode: plan.mode,
        chain: plan.chain,
        chainKey: plan.chainKey,
        serviceName: plan.serviceName,
        boundaryId: plan.boundaryId,
        networkName: plan.networkName,
        boundaryNetworkName: plan.boundaryNetworkName,
        platformNetworkName: plan.platformNetworkName,
        interfaceName: plan.interfaceName,
        boundarySubnet: plan.boundarySubnet,
        platformSubnet: plan.platformSubnet,
        platformIsolation: plan.platformIsolation,
        staticDestinations: plan.staticDestinations,
        dnsResolvers: plan.dnsResolvers,
    }
}

/**
 * The labels the runtime puts on the Swarm service / standalone container. The JSON key is
 * authoritative; the explicit keys are what an operator reads with `docker inspect`.
 */
export function workloadEgressLabels(
    policy: WorkloadEgressPolicy
): Record<string, string> {
    return {
        [WORKLOAD_EGRESS_POLICY_LABEL]: JSON.stringify(policy),
        [WORKLOAD_EGRESS_MODE_LABEL]: policy.mode,
        [WORKLOAD_EGRESS_CHAIN_LABEL]: policy.chain,
        [WORKLOAD_EGRESS_SERVICE_LABEL]: policy.serviceName,
        [WORKLOAD_EGRESS_PROJECT_LABEL]: policy.boundaryId ?? '',
        [WORKLOAD_EGRESS_BOUNDARY_SUBNET_LABEL]: policy.boundarySubnet ?? '',
        [WORKLOAD_EGRESS_PLATFORM_SUBNET_LABEL]: policy.platformSubnet ?? '',
    }
}

export type WorkloadEgressPolicyParse =
    | { readonly ok: true; readonly policy: WorkloadEgressPolicy }
    | { readonly ok: false; readonly reason: string }

const optionalString = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value : null

/**
 * Parse a policy label. Everything is validated again: a label is data from another process,
 * and the agent must never turn it into unvalidated iptables arguments.
 */
export function parseWorkloadEgressPolicy(
    labels: Readonly<Record<string, string | undefined>>
): WorkloadEgressPolicyParse {
    const raw = labels[WORKLOAD_EGRESS_POLICY_LABEL]
    if (raw === undefined) {
        return {
            ok: false,
            reason: 'The workload carries no egress policy label',
        }
    }
    let value: unknown
    try {
        value = JSON.parse(raw)
    } catch {
        return {
            ok: false,
            reason: 'The egress policy label is not valid JSON',
        }
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { ok: false, reason: 'The egress policy must be a JSON object' }
    }
    const record = value as Record<string, unknown>
    if (record.version !== WORKLOAD_EGRESS_POLICY_VERSION) {
        return {
            ok: false,
            reason: `Unsupported egress policy version '${String(record.version)}'`,
        }
    }
    if (
        record.mode !== 'platform' &&
        record.mode !== 'static' &&
        record.mode !== 'none'
    ) {
        return { ok: false, reason: 'The egress policy mode is unknown' }
    }
    if (
        typeof record.chain !== 'string' ||
        !isWorkloadEgressChain(record.chain)
    ) {
        return { ok: false, reason: 'The egress policy chain is invalid' }
    }
    if (typeof record.serviceName !== 'string') {
        return { ok: false, reason: 'The egress policy names no service' }
    }
    const staticDestinations = Array.isArray(record.staticDestinations)
        ? record.staticDestinations.filter(
              (entry): entry is string => typeof entry === 'string'
          )
        : []
    const dnsResolvers = Array.isArray(record.dnsResolvers)
        ? record.dnsResolvers.filter(
              (entry): entry is string => typeof entry === 'string'
          )
        : []
    try {
        const plan = resolveWorkloadEgress({
            mode: record.mode,
            serviceName: record.serviceName,
            boundaryId: optionalString(record.boundaryId),
            chainKey: optionalString(record.chainKey),
            chain: record.chain,
            networkName: optionalString(record.networkName),
            boundaryNetworkName: optionalString(record.boundaryNetworkName),
            platformNetworkName: optionalString(record.platformNetworkName),
            interfaceName: optionalString(record.interfaceName),
            boundarySubnet: optionalString(record.boundarySubnet),
            platformSubnet: optionalString(record.platformSubnet),
            platformIsolation:
                record.platformIsolation === 'optional'
                    ? 'optional'
                    : 'required',
            staticDestinations,
            dnsResolvers,
        })
        if (plan.chain !== record.chain) {
            return {
                ok: false,
                reason: 'The egress policy chain does not match its workload key',
            }
        }
        return { ok: true, policy: workloadEgressPolicy(plan) }
    } catch (error) {
        return {
            ok: false,
            reason:
                error instanceof WorkloadEgressRulesError
                    ? error.reason
                    : 'The egress policy is invalid',
        }
    }
}
