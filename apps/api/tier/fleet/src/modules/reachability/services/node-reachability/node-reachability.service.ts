import { Context, Effect, Stream } from 'effect'

import type { RequirementsOf } from '@n0safe-labs/effect-core'

import { EgressService } from '@deployer/shared/core/modules/egress/egress.service'
import { platformTraefikContainerName } from '@deployer/shared/core/modules/platform-ingress/services/platform-names'
import type { NodeNetworkConfigData } from '@deployer/shared/core/modules/reachability/services/node-network-config.mapper'
import {
    PublicAccessPointService,
    type PublicAccessPointServiceShape,
} from '@deployer/shared/core/modules/reachability/services/public-access-point.service'
import {
    ReachabilityService,
    type ReachabilityServiceShape,
} from '@deployer/shared/core/modules/reachability/services/reachability.service'
import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

/** A node's own network config as the contract sees it (the public edge belongs to the stack). */
type NodeNetworkView = NodeNetworkConfigData

/** What the shared services answer, so this layer's types follow them rather than restate them. */
type DomainCheck = Effect.Success<
    ReturnType<ReachabilityServiceShape['checkDomainReachability']>
>
type DomainGate = Effect.Success<
    ReturnType<ReachabilityServiceShape['checkDomainGate']>
>
type AccessPointState = Effect.Success<
    ReturnType<PublicAccessPointServiceShape['getAccessPoint']>
>
type NodeConfigUpdate = Parameters<
    ReachabilityServiceShape['updateNodeNetworkConfig']
>[0]

/** Live availability of the stack's public URL. */
type PublicUrlProbe = {
    publicUrl: string | null
    lastCheckedAt: string | null
    lastStatus: string | null
    reachable: boolean | null
}

const describe = (error: unknown, fallback: string) =>
    error instanceof Error ? error.message : fallback

/**
 * What the reachability service reads from the Effect context while it runs.
 *
 * Each line is the collaborator plus the requirements that collaborator's own methods leave open
 * (`ClusterSettings` behind the lanes, `DatabasePort` behind the repositories): `yield*` on a
 * collaborator's method widens the channel to what that method needs.
 */
export type NodeReachabilityPorts =
    | ReachabilityService
    | RequirementsOf<ReachabilityServiceShape>
    | PublicAccessPointService
    | RequirementsOf<PublicAccessPointServiceShape>
    | EgressService
    | TraefikConfigRefresher

export type NodeReachabilityServiceShape = {
    /** Probe a URL through the operator egress policy; failures are reported as a category. */
    readonly check: (url: string) => Effect.Effect<
        {
            url: string
            reachable: boolean
            latencyMs: number
            statusCode?: number
            error?: string
        },
        never,
        NodeReachabilityPorts
    >
    /**
     * The stack's public URL, live. The URL is derived and never stored, so `getConfig` and
     * `updateConfig` are the same question and must not drift apart.
     */
    readonly probePublicUrl: () => Effect.Effect<
        PublicUrlProbe,
        unknown,
        NodeReachabilityPorts
    >
    readonly checkDomain: (
        domain: string,
        expectedIp?: string
    ) => Effect.Effect<DomainCheck, unknown, NodeReachabilityPorts>
    readonly getPublicIp: () => Effect.Effect<
        { ip: string | null },
        unknown,
        NodeReachabilityPorts
    >
    readonly getNodeNetworkConfig: (
        nodeId: Parameters<ReachabilityServiceShape['getNodeNetworkConfig']>[0]
    ) => Effect.Effect<NodeNetworkView, unknown, NodeReachabilityPorts>
    readonly listNodeNetworkConfigs: () => Effect.Effect<
        { configs: NodeNetworkView[] },
        unknown,
        NodeReachabilityPorts
    >
    /** Changing a node's address makes Traefik publish the new Host rule: re-converge now. */
    readonly updateNodeNetworkConfig: (
        input: NodeConfigUpdate
    ) => Effect.Effect<NodeNetworkView, unknown, NodeReachabilityPorts>
    readonly checkDomainGate: () => Effect.Effect<
        Pick<
            DomainGate,
            'allowed' | 'reason' | 'publicAddress' | 'addressKind'
        >,
        unknown,
        NodeReachabilityPorts
    >
    /** Request, live re-check, push onto the global relay, return the fresh state. */
    readonly getPublicAccessPoint: () => Effect.Effect<
        AccessPointState,
        unknown,
        NodeReachabilityPorts
    >
    /** Emits the current state and every subsequent push. */
    readonly watchPublicAccessPoint: () => Effect.Effect<
        Stream.Stream<AccessPointState>,
        unknown,
        NodeReachabilityPorts
    >
}

const toNodeNetworkView = (config: NodeNetworkConfigData): NodeNetworkView => ({
    nodeId: config.nodeId,
    publicAddress: config.publicAddress,
    addressKind: config.addressKind,
    updatedAt: config.updatedAt,
})

/** 2xx, the one definition of "the probe answered". */
const isOk = (status: number) => status >= 200 && status < 300

/** Below 400: the name was routed to something that answered, even if it redirected. */
const isRouted = (status: number) => status >= 200 && status < 400

/**
 * The request that reaches a `localhost` console through this node's ingress, or null when the URL does
 * not name a loopback host (or is not a URL). The ingress alias and the console's port are the platform's
 * own; only the `Host` carries the console's name.
 */
export function loopbackConsole(
    url: string
): { url: string; host: string } | null {
    let parsed: URL
    try {
        parsed = new URL(url)
    } catch {
        return null
    }
    const host = parsed.hostname
    if (host !== 'localhost' && !host.endsWith('.localhost')) return null
    const ingress = platformTraefikContainerName(process.env.DEPLOYER_PREFIX)
    const port = parsed.port === '' ? '80' : parsed.port
    return {
        // The ingress listens in plain HTTP inside the platform network; TLS ends at the edge, never here.
        url: `http://${ingress}:${port}/`,
        host: parsed.host,
    }
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class NodeReachabilityService extends Context.Service<
    NodeReachabilityService,
    NodeReachabilityServiceShape
>()('fleet/NodeReachabilityService') {
    /** The ports are yielded when a method runs, so this is a class the module provides with `useClass`. */
    static readonly live = class NodeReachabilityServiceImpl implements NodeReachabilityServiceShape {
        check(url: string): ReturnType<NodeReachabilityServiceShape['check']> {
            return Effect.gen(function* () {
                const egress = yield* EgressService
                const start = Date.now()
                const viaIngress = loopbackConsole(url)
                if (viaIngress !== null) {
                    // A `*.localhost` console is a name for THIS node's ingress. Inside the container that makes the
                    // request the name resolves to the container's own loopback, where nothing listens, so the
                    // request goes to the platform ingress by its in-network alias with the console's `Host`.
                    // The destination host is fixed (never caller-chosen), which is why this does not use the
                    // egress client: that client pins the connection to the resolved address and sends it as `Host`,
                    // so a routed name could never be asked for. A redirect (the console's sign-in) is not followed:
                    // any status below 400 proves the ingress routed the name.
                    return yield* Effect.tryPromise({
                        try: () =>
                            fetch(viaIngress.url, {
                                headers: { host: viaIngress.host },
                                redirect: 'manual',
                                signal: AbortSignal.timeout(5000),
                            }),
                        catch: () => 'Connection failed',
                    }).pipe(
                        Effect.map((resp) => ({
                            url,
                            reachable: isRouted(resp.status),
                            latencyMs: Date.now() - start,
                            statusCode: resp.status,
                            error: isRouted(resp.status)
                                ? undefined
                                : `HTTP ${String(resp.status)}`,
                        })),
                        Effect.catch((error: string) =>
                            Effect.succeed({
                                url,
                                reachable: false,
                                latencyMs: Date.now() - start,
                                error,
                            })
                        )
                    )
                }
                // Any authenticated user can name this URL: it goes through the operator egress policy
                // (no loopback / link-local / metadata, no redirects) and failures are reported as a
                // category, never as a resolved address or a transport error.
                //
                // The URL is the surface itself, not a `/mesh/ping` path: a lane's console is a web app
                // (or the API's HTML console), and appending the agent's probe path made every public
                // lane check answer 404 from a perfectly healthy edge.
                return yield* egress
                    .operator({ url: url.replace(/\/$/, '') })
                    .pipe(
                        Effect.map((resp) => ({
                            url,
                            reachable: isRouted(resp.status),
                            latencyMs: Date.now() - start,
                            statusCode: resp.status,
                            error: isRouted(resp.status)
                                ? undefined
                                : `HTTP ${String(resp.status)}`,
                        })),
                        Effect.catch((err) =>
                            Effect.succeed({
                                url,
                                reachable: false,
                                latencyMs: Date.now() - start,
                                error: describe(err, 'Connection failed'),
                            })
                        )
                    )
            })
        }

        probePublicUrl(): ReturnType<
            NodeReachabilityServiceShape['probePublicUrl']
        > {
            return Effect.gen(function* () {
                const reachability = yield* ReachabilityService
                const egress = yield* EgressService
                const publicUrl = yield* reachability.getNodePublicUrl()
                if (!publicUrl)
                    return {
                        publicUrl: null,
                        lastCheckedAt: null,
                        lastStatus: null,
                        reachable: null,
                    }
                return yield* egress
                    .operator({ url: `${publicUrl}/health` })
                    .pipe(
                        Effect.map((resp): PublicUrlProbe => ({
                            publicUrl,
                            lastCheckedAt: new Date().toISOString(),
                            lastStatus: isOk(resp.status)
                                ? 'reachable'
                                : `http_${String(resp.status)}`,
                            reachable: isOk(resp.status),
                        })),
                        Effect.catch((err) =>
                            Effect.succeed<PublicUrlProbe>({
                                publicUrl,
                                lastCheckedAt: new Date().toISOString(),
                                lastStatus: describe(err, 'unreachable'),
                                reachable: false,
                            })
                        )
                    )
            })
        }

        checkDomain(
            domain: string,
            expectedIp?: string
        ): ReturnType<NodeReachabilityServiceShape['checkDomain']> {
            return Effect.gen(function* () {
                const reachability = yield* ReachabilityService
                return yield* reachability.checkDomainReachability(
                    domain,
                    expectedIp
                )
            })
        }

        getPublicIp(): ReturnType<NodeReachabilityServiceShape['getPublicIp']> {
            return Effect.gen(function* () {
                const reachability = yield* ReachabilityService
                return { ip: yield* reachability.getPublicIp() }
            })
        }

        getNodeNetworkConfig(
            nodeId: Parameters<
                ReachabilityServiceShape['getNodeNetworkConfig']
            >[0]
        ): ReturnType<NodeReachabilityServiceShape['getNodeNetworkConfig']> {
            return Effect.gen(function* () {
                const reachability = yield* ReachabilityService
                return toNodeNetworkView(
                    yield* reachability.getNodeNetworkConfig(nodeId)
                )
            })
        }

        listNodeNetworkConfigs(): ReturnType<
            NodeReachabilityServiceShape['listNodeNetworkConfigs']
        > {
            return Effect.gen(function* () {
                const reachability = yield* ReachabilityService
                const configs = yield* reachability.listNodeNetworkConfigs()
                return { configs: configs.map(toNodeNetworkView) }
            })
        }

        updateNodeNetworkConfig(
            input: NodeConfigUpdate
        ): ReturnType<NodeReachabilityServiceShape['updateNodeNetworkConfig']> {
            return Effect.gen(function* () {
                const reachability = yield* ReachabilityService
                const refresher = yield* TraefikConfigRefresher
                const updated =
                    yield* reachability.updateNodeNetworkConfig(input)
                refresher.refresh()
                return toNodeNetworkView(updated)
            })
        }

        checkDomainGate(): ReturnType<
            NodeReachabilityServiceShape['checkDomainGate']
        > {
            return Effect.gen(function* () {
                const reachability = yield* ReachabilityService
                const gate = yield* reachability.checkDomainGate()
                return {
                    allowed: gate.allowed,
                    reason: gate.reason,
                    publicAddress: gate.publicAddress,
                    addressKind: gate.addressKind,
                }
            })
        }

        getPublicAccessPoint(): ReturnType<
            NodeReachabilityServiceShape['getPublicAccessPoint']
        > {
            return Effect.gen(function* () {
                const accessPoint = yield* PublicAccessPointService
                const state = yield* accessPoint.getAccessPoint()
                yield* Effect.logInfo(
                    `Public access point requested: kind=${String(state.kind)} url=${state.publicUrl ?? 'none'} reachable=${String(state.reachable)}`
                )
                return state
            })
        }

        watchPublicAccessPoint(): ReturnType<
            NodeReachabilityServiceShape['watchPublicAccessPoint']
        > {
            return Effect.gen(function* () {
                const accessPoint = yield* PublicAccessPointService
                // The relay is already a Stream: returning it lets the procedure boundary convert
                // it once, instead of this method running it on a fiber for an Observable wrapper.
                return accessPoint.watchAccessPoint()
            })
        }
    }
}
