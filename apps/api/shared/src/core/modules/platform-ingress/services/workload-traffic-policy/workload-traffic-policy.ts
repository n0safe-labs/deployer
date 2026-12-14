/**
 * workload-traffic-policy.ts — what the ingress can HONESTLY enforce for a
 * group/service network policy, and what it cannot.
 *
 * Pure: no I/O, no clock, no readers. The settings/publish path feeds it the
 * values it already resolved and gets back a plan, a fail-closed refusal and
 * the Traefik dynamic fragments that are safe to publish.
 *
 * ── THE CLAIM ──────────────────────────────────────────────────────────────
 * `deny-all` is enforceable at the edge on every runtime: Traefik has no route
 * for traffic nothing decided, so an unmatched request is refused (the
 * ingress-wide default deny). `allow-inside` is a routing default, NOT mutual
 * authentication and not an east-west firewall; the mTLS concerns below carry
 * identity, and this module never treats the stance as an mTLS claim.
 *
 * Edge mTLS (client → Traefik) needs a mounted client CA file and works on
 * every runtime. Workload mTLS (Traefik or in-cluster → workload identity)
 * needs a workload certificate AND an identity plane. Docker, Swarm, Nomad and
 * Compose have neither workload identity nor certificate injection here, so
 * the claim is unsupported on them; only Kubernetes meets it.
 *
 * When mutual TLS is requested and either leg is missing, `claimable` is
 * false and `assertTrafficPolicyClaimable` returns the refusal. A caller MUST
 * fail closed: publish nothing that would silently allow unauthenticated
 * traffic. A `partial` state is a report, never permission to publish an mTLS
 * claim.
 */

export type RuntimeKind =
    'docker' | 'swarm' | 'kubernetes' | 'nomad' | 'compose'

export type TrafficStance = 'allow-inside' | 'deny-all'

/** Short alias for callers that already know they are in the traffic-policy module. */
export type Stance = TrafficStance

export type TrafficPolicyState = 'enforced' | 'partial' | 'unsupported'

export type TrafficPolicyMechanism =
    | 'traefik-ingress-default-deny'
    | 'traefik-ingress-default-allow'
    | 'traefik-tls-client-auth'
    | 'workload-identity-mtls'

/**
 * One concern, in force or not. `enforced` false always carries the precise
 * `reason`; it is never null on a refusal.
 */
export type TrafficPolicyConcern = {
    readonly enforced: boolean
    readonly mechanism: TrafficPolicyMechanism
    readonly reason: string | null
}

/** What material is actually available, never a path or a secret. */
export type TrafficPolicyMaterial = {
    readonly edgeCaFile: boolean
    readonly workloadCert: boolean
}

export type WorkloadTrafficPolicyInput = {
    readonly runtimeKind: RuntimeKind
    readonly stance: TrafficStance
    readonly mutualTls: boolean
    readonly material: TrafficPolicyMaterial
}

/** Alias for the settings/publish caller. */
export type TrafficPolicyInput = WorkloadTrafficPolicyInput

export type WorkloadTrafficPolicyPlan = {
    readonly runtimeKind: RuntimeKind
    readonly stance: TrafficStance
    readonly mutualTls: boolean
    readonly concerns: {
        readonly stance: TrafficPolicyConcern
        readonly edgeMtls: TrafficPolicyConcern
        readonly workloadMtls: TrafficPolicyConcern
    }
    /**
     * The requested policy only: when mutual TLS is off, the stance is the
     * whole request. `partial` means some requested legs are in force and
     * others are not; it never means the missing leg may be claimed.
     */
    readonly state: TrafficPolicyState
    readonly claimable: boolean
}

/** Alias used by the publish path's parameter name (`plan`). */
export type TrafficPolicyPlan = WorkloadTrafficPolicyPlan

/**
 * The mechanism that would carry an unsupported claim is still named, so the
 * reason can say what is missing; `enforced: false` keeps it honest.
 */
function edgeMtlsConcern(
    input: WorkloadTrafficPolicyInput
): TrafficPolicyConcern {
    if (!input.mutualTls) {
        return {
            enforced: false,
            mechanism: 'traefik-tls-client-auth',
            reason: 'Mutual TLS is not requested, so the edge does not require client certificates.',
        }
    }
    if (!input.material.edgeCaFile) {
        return {
            enforced: false,
            mechanism: 'traefik-tls-client-auth',
            reason: 'No edge client CA file is installed, so Traefik cannot require and verify client certificates.',
        }
    }
    return {
        enforced: true,
        mechanism: 'traefik-tls-client-auth',
        reason: null,
    }
}

function workloadMtlsConcern(
    input: WorkloadTrafficPolicyInput
): TrafficPolicyConcern {
    if (!input.mutualTls) {
        return {
            enforced: false,
            mechanism: 'workload-identity-mtls',
            reason: 'Mutual TLS is not requested, so workload identity is not verified.',
        }
    }
    if (input.runtimeKind !== 'kubernetes') {
        return {
            enforced: false,
            mechanism: 'workload-identity-mtls',
            reason: `The ${input.runtimeKind} runtime has no workload identity or certificate injection, so Traefik cannot require and verify a workload client certificate.`,
        }
    }
    if (!input.material.workloadCert) {
        return {
            enforced: false,
            mechanism: 'workload-identity-mtls',
            reason: 'The kubernetes runtime has no workload certificate material, so a workload client certificate cannot be required or verified.',
        }
    }
    return {
        enforced: true,
        mechanism: 'workload-identity-mtls',
        reason: null,
    }
}

/**
 * Build the plan from already-resolved settings. The stance is always in
 * force (default deny or default allow at the ingress); identity legs are in
 * force only when mutual TLS was requested and the material exists.
 */
export function planWorkloadTrafficPolicy(
    input: WorkloadTrafficPolicyInput
): WorkloadTrafficPolicyPlan {
    const stance: TrafficPolicyConcern =
        input.stance === 'deny-all'
            ? {
                  enforced: true,
                  mechanism: 'traefik-ingress-default-deny',
                  reason: null,
              }
            : {
                  enforced: true,
                  mechanism: 'traefik-ingress-default-allow',
                  reason: null,
              }
    const edgeMtls = edgeMtlsConcern(input)
    const workloadMtls = workloadMtlsConcern(input)

    const requested = input.mutualTls
        ? [stance, edgeMtls, workloadMtls]
        : [stance]
    const enforcedCount = requested.filter((concern) => concern.enforced).length
    const state: TrafficPolicyState =
        enforcedCount === requested.length
            ? 'enforced'
            : enforcedCount === 0
              ? 'unsupported'
              : 'partial'

    return {
        runtimeKind: input.runtimeKind,
        stance: input.stance,
        mutualTls: input.mutualTls,
        concerns: { stance, edgeMtls, workloadMtls },
        state,
        claimable:
            !input.mutualTls || (edgeMtls.enforced && workloadMtls.enforced),
    }
}

/**
 * Null when the plan's mutual-TLS request is fully enforceable. Otherwise a
 * refusal string naming the runtime and every missing leg, for the publish
 * path to surface instead of allowing the traffic.
 */
export function assertTrafficPolicyClaimable(
    plan: WorkloadTrafficPolicyPlan
): string | null {
    if (plan.claimable) return null
    const reasons = [plan.concerns.edgeMtls, plan.concerns.workloadMtls]
        .filter((concern) => !concern.enforced)
        .map((concern) => concern.reason)
        .filter((reason): reason is string => reason !== null)
    const detail =
        reasons.length > 0
            ? reasons.join(' ')
            : 'the required identity material is missing.'
    return `Mutual TLS cannot be claimed on ${plan.runtimeKind}: ${detail}`
}

export type TrafficPolicyCapabilityReport = {
    readonly runtime: RuntimeKind
    readonly stance: TrafficStance
    readonly mutualTls: boolean
    readonly state: TrafficPolicyState
    readonly claimable: boolean
    readonly concerns: WorkloadTrafficPolicyPlan['concerns']
}

/**
 * A compact, JSON-serializable report for an API response or a log line. It
 * carries booleans and reasons, never a CA path, a certificate or a secret.
 */
export function capabilityReport(
    plan: WorkloadTrafficPolicyPlan
): TrafficPolicyCapabilityReport {
    return {
        runtime: plan.runtimeKind,
        stance: plan.stance,
        mutualTls: plan.mutualTls,
        state: plan.state,
        claimable: plan.claimable,
        concerns: {
            stance: { ...plan.concerns.stance },
            edgeMtls: { ...plan.concerns.edgeMtls },
            workloadMtls: { ...plan.concerns.workloadMtls },
        },
    }
}

export const DEFAULT_TRAFFIC_POLICY_TLS_OPTION = 'workload-client-auth'
export const DEFAULT_TRAFFIC_POLICY_SERVER_TRANSPORT = 'workload-forwarding'

export type TrafficPolicyForwardingTimeouts = {
    readonly responseHeaderTimeout: string
    readonly dialTimeout?: string
    readonly idleConnTimeout?: string
}

export type TrafficPolicyDocumentOptions = {
    /**
     * The CA bundle paths already mounted into Traefik. Required to emit
     * client auth: without a real file the TLS fragment is absent rather than
     * a placeholder that pretends to verify anything.
     */
    readonly edgeCaFiles?: readonly string[]
    readonly tlsOptionName?: string
    readonly serverTransportName?: string
    /** Emitted only when the caller wants the forwarding-timeout policy. */
    readonly forwardingTimeouts?: TrafficPolicyForwardingTimeouts
}

export type TraefikClientAuthOption = {
    readonly clientAuth: {
        readonly caFiles: readonly string[]
        readonly clientAuthType: 'RequireAndVerifyClientCert'
    }
}

export type TraefikTrafficPolicyDocument = {
    readonly tls?: {
        readonly options: Readonly<Record<string, TraefikClientAuthOption>>
    }
    readonly http?: {
        readonly serversTransport: Readonly<
            Record<
                string,
                { readonly forwardingTimeouts: TrafficPolicyForwardingTimeouts }
            >
        >
    }
}

/**
 * The exact Traefik dynamic fragments this plan can enforce. Unsupported
 * legs have no fragment at all: the absence is the answer, and no placeholder
 * ever pretends a CA or a workload identity exists.
 *
 * `tls` appears only for a requested, enforced edge mTLS with real CA files;
 * `http.serversTransport` appears only when forwarding timeouts were given.
 * Names are deterministic so republishing the same policy is a no-op.
 */
export function traefikTrafficPolicyDocument(
    plan: WorkloadTrafficPolicyPlan,
    options: TrafficPolicyDocumentOptions = {}
): TraefikTrafficPolicyDocument {
    const document: {
        tls?: TraefikTrafficPolicyDocument['tls']
        http?: TraefikTrafficPolicyDocument['http']
    } = {}

    const caFiles = options.edgeCaFiles ?? []
    if (
        plan.mutualTls &&
        plan.concerns.edgeMtls.enforced &&
        caFiles.length > 0
    ) {
        document.tls = {
            options: {
                [options.tlsOptionName ?? DEFAULT_TRAFFIC_POLICY_TLS_OPTION]: {
                    clientAuth: {
                        caFiles: [...caFiles],
                        clientAuthType: 'RequireAndVerifyClientCert',
                    },
                },
            },
        }
    }

    if (options.forwardingTimeouts !== undefined) {
        document.http = {
            serversTransport: {
                [options.serverTransportName ??
                DEFAULT_TRAFFIC_POLICY_SERVER_TRANSPORT]: {
                    forwardingTimeouts: {
                        responseHeaderTimeout:
                            options.forwardingTimeouts.responseHeaderTimeout,
                        ...(options.forwardingTimeouts.dialTimeout === undefined
                            ? {}
                            : {
                                  dialTimeout:
                                      options.forwardingTimeouts.dialTimeout,
                              }),
                        ...(options.forwardingTimeouts.idleConnTimeout ===
                        undefined
                            ? {}
                            : {
                                  idleConnTimeout:
                                      options.forwardingTimeouts
                                          .idleConnTimeout,
                              }),
                    },
                },
            },
        }
    }

    return document
}
