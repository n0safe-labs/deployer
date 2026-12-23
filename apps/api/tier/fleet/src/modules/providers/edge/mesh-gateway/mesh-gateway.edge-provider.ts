/**
 * Mesh Gateway — the public lane fronted by a member the operator owns (a BYO VPS).
 *
 * Members labelled `deployer.edge=gateway` are the front door: only their
 * declared public IPv4 addresses are published as A records, only they are
 * asked to publish :80/:443, and Traefik on the gateway routes over the mesh
 * overlay to workloads on NATed home nodes. No third-party tunnel account is
 * involved; the gateway terminates TLS and therefore sees decrypted traffic.
 *
 * Selection and addresses are read from existing member data (`cluster_nodes`
 * labels + `node_network_config.publicAddress`) — never from caller-supplied
 * ids. DNS publication, member/overlay health and route convergence go through
 * injectable ports so a missing dependency becomes a typed refusal naming the
 * dependency and manual path, never a fabricated healthy/empty answer.
 */

import { isIP } from 'node:net'

import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type {
    EdgeProviderDescriptor,
    EdgeStatus,
    PublicJoinPath,
    PublicLane,
} from '@deployer/contracts-entities/entities/ingress/index'
import type { EffectHostShape } from '@deployer/nest-effect'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type {
    EdgeContext,
    EdgeDnsRecord,
    EdgeIngressPlan,
    EdgeProvider,
} from '@deployer/shared/core/modules/edge/edge-provider'
import { EdgeStateStore } from '@deployer/shared/core/modules/edge/edge-state.store'
import type { PlatformRoutesSource } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'
import type { NodeNetworkConfigRepository } from '@deployer/shared/core/modules/reachability/repositories/node-network-config.repository'
import type { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

import type { DnsProviderRegistryServices } from '@/shared/dns/dns-provider-registry.service'

import {
    MESH_GATEWAY_MANUAL_PATHS,
    MeshGatewayRefused,
    meshGatewayDnsManualPath,
} from './mesh-gateway.errors'
import {
    MeshGatewayAgentPort,
    MeshGatewayDnsPort,
    MeshGatewayMembersPort,
    MeshGatewayRoutesPort,
    type MeshGatewayAgentShape,
    type MeshGatewayMember,
    type MeshGatewayMembersShape,
    type MeshGatewayRoutePlan,
} from './mesh-gateway.ports'

export const MESH_GATEWAY_EDGE_ID = 'mesh-gateway'
/** The label an operator sets on a member to make it the public gateway. */
export const MESH_GATEWAY_EDGE_LABEL = 'deployer.edge'
export const MESH_GATEWAY_EDGE_LABEL_VALUE = 'gateway'

const DESCRIPTOR: EdgeProviderDescriptor = {
    id: MESH_GATEWAY_EDGE_ID,
    label: 'Mesh Gateway (BYO VPS)',
    kind: 'inbound',
    summary:
        'A member labelled deployer.edge=gateway is the public front door; home nodes stay behind NAT.',
    description:
        'Publish :80/:443 only on members labelled deployer.edge=gateway, point the public wildcard at their declared public IPv4 addresses, and let Traefik on the gateway route over the mesh overlay to workloads on other members. No third-party tunnel account; the gateway terminates TLS and therefore sees decrypted traffic (a trust concentrator).',
    opensInboundPorts: true,
    usesProviderAccount: false,
    servesHttps: true,
    options: [],
}

const stateSchema = z.object({
    domain: z.string().min(1),
    dnsName: z.string().min(1),
    gateways: z.array(
        z.object({
            nodeId: z.string().min(1),
            address: z.string().min(1),
            overlayAddress: z.string().min(1),
        })
    ),
})
type MeshGatewayState = z.output<typeof stateSchema>

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** Whether a member carries the gateway label. Pure. */
export function isGatewayMember(member: MeshGatewayMember): boolean {
    return (
        member.labels[MESH_GATEWAY_EDGE_LABEL] === MESH_GATEWAY_EDGE_LABEL_VALUE
    )
}

/** The gateway members, sorted by node id for deterministic DNS/state. Pure. */
export function selectGatewayMembers(
    members: readonly MeshGatewayMember[]
): MeshGatewayMember[] {
    return members
        .filter(isGatewayMember)
        .slice()
        .sort((left, right) => left.nodeId.localeCompare(right.nodeId))
}

/** The member's declared bare IPv4 address, or null when it is absent/hostname/IPv6. Pure. */
export function declaredGatewayAddress(
    member: MeshGatewayMember
): string | null {
    const raw = member.publicAddress?.trim()
    if (raw === undefined || raw === '') return null
    const host =
        raw
            .replace(/^https?:\/\//i, '')
            .split('/')[0]
            ?.split(':')[0] ?? ''
    return isIP(host) === 4 ? host : null
}

/** The wildcard the public lane owns. Pure. */
export function meshGatewayDnsName(domain: string): string {
    return `*.${domain}`
}

const sortedAddresses = (
    gateways: readonly { readonly address: string }[]
): string[] => [...new Set(gateways.map((gateway) => gateway.address))].sort()

const dnsFailure = (
    cause: unknown,
    name: string,
    addresses: readonly string[]
): MeshGatewayRefused =>
    cause instanceof MeshGatewayRefused
        ? cause
        : new MeshGatewayRefused({
              code: 'dns_unavailable',
              dependency: 'dns',
              reason: describe(cause),
              manualPath: meshGatewayDnsManualPath(name, addresses),
          })

const routeFailure = (cause: unknown): MeshGatewayRefused =>
    cause instanceof MeshGatewayRefused
        ? cause
        : new MeshGatewayRefused({
              code: 'route_source_unavailable',
              dependency: 'route-source',
              reason: describe(cause),
              manualPath: MESH_GATEWAY_MANUAL_PATHS.route,
          })

const STATE_MANUAL_PATH =
    'Retry publishing the public lane; if it keeps failing, inspect the edge state store and the Traefik ingress supervisor logs.'

const stateFailure = (cause: unknown): MeshGatewayRefused =>
    cause instanceof MeshGatewayRefused
        ? cause
        : new MeshGatewayRefused({
              code: 'state_unavailable',
              dependency: 'state',
              reason: `The mesh gateway edge state could not be persisted: ${describe(cause)}`,
              manualPath: STATE_MANUAL_PATH,
          })

const withRollbackFailures = (
    base: MeshGatewayRefused,
    failures: readonly string[]
): MeshGatewayRefused =>
    failures.length === 0
        ? base
        : new MeshGatewayRefused({
              code: base.code,
              dependency: base.dependency,
              reason: `${base.reason} Rollback incomplete: ${failures.join('; ')}.`,
              manualPath: base.manualPath,
          })

const readMembers = (port: MeshGatewayMembersShape) =>
    port.list().pipe(
        Effect.mapError((cause) =>
            cause instanceof MeshGatewayRefused
                ? cause
                : new MeshGatewayRefused({
                      code: 'members_unavailable',
                      dependency: 'members',
                      reason: `The member directory could not be read: ${describe(cause)}`,
                      manualPath: MESH_GATEWAY_MANUAL_PATHS.members,
                  })
        )
    )

type SelectedGateway = {
    readonly member: MeshGatewayMember
    readonly address: string
}

const resolveGatewayAddresses = (
    gateways: readonly MeshGatewayMember[]
): Effect.Effect<SelectedGateway[], MeshGatewayRefused> =>
    Effect.gen(function* () {
        const selected: SelectedGateway[] = []
        for (const member of gateways) {
            const address = declaredGatewayAddress(member)
            if (address === null) {
                return yield* new MeshGatewayRefused({
                    code: 'declared_address_missing',
                    dependency: 'declared-address',
                    reason:
                        member.publicAddress === null
                            ? `Gateway member ${member.nodeId} has no declared public IPv4 address.`
                            : `Gateway member ${member.nodeId} declares ${member.publicAddress}, which is not a bare public IPv4 address (A records require IPv4).`,
                    manualPath: MESH_GATEWAY_MANUAL_PATHS.address,
                })
            }
            selected.push({ member, address })
        }
        return selected
    })

type HealthyGateway = {
    readonly nodeId: string
    readonly address: string
    readonly overlayAddress: string
}

const probeGateways = (
    agent: MeshGatewayAgentShape,
    selected: readonly SelectedGateway[]
): Effect.Effect<HealthyGateway[], MeshGatewayRefused> =>
    Effect.gen(function* () {
        const healthy: HealthyGateway[] = []
        for (const { member, address } of selected) {
            const probe = yield* agent.probe(member.nodeId).pipe(
                Effect.mapError(
                    (cause) =>
                        new MeshGatewayRefused({
                            code: 'agent_unavailable',
                            dependency: 'agent',
                            reason: `The mesh agent probe for gateway ${member.nodeId} failed: ${describe(cause)}`,
                            manualPath: MESH_GATEWAY_MANUAL_PATHS.agent,
                        })
                )
            )
            if (!probe.reachable) {
                return yield* new MeshGatewayRefused({
                    code: 'agent_unavailable',
                    dependency: 'agent',
                    reason: `Gateway member ${member.nodeId} is not reachable through its mesh agent: ${probe.detail ?? 'no recent direct roster contact'}.`,
                    manualPath: MESH_GATEWAY_MANUAL_PATHS.agent,
                })
            }
            if (probe.overlayAddress === null) {
                return yield* new MeshGatewayRefused({
                    code: 'overlay_unavailable',
                    dependency: 'overlay',
                    reason: `Gateway member ${member.nodeId} has no mesh overlay address.`,
                    manualPath: MESH_GATEWAY_MANUAL_PATHS.overlay,
                })
            }
            healthy.push({
                nodeId: member.nodeId,
                address,
                overlayAddress: probe.overlayAddress,
            })
        }
        return healthy
    })

const emptySelectionRefusal = (): MeshGatewayRefused =>
    new MeshGatewayRefused({
        code: 'gateway_members_missing',
        dependency: 'gateway-members',
        reason: 'No active member is labelled deployer.edge=gateway, so there is no public front door to publish.',
        manualPath: MESH_GATEWAY_MANUAL_PATHS.members,
    })

export type MeshGatewayHealth = {
    readonly gateways: readonly HealthyGateway[]
    readonly addresses: readonly string[]
    readonly dnsName: string
    readonly routes: number
}

type MeshGatewayEdgeNeeds =
    | EdgeStateStore
    | MeshGatewayMembersPort
    | MeshGatewayAgentPort
    | MeshGatewayDnsPort
    | MeshGatewayRoutesPort
    | DnsProviderRegistryServices
    | DatabasePort
    | NodeNetworkConfigRepository
    | PlatformRoutesSource
    | TraefikConfigRefresher

export type MeshGatewayEdgeShape = {
    /** Publish DNS + routes for the selected gateway members and persist the snapshot. Idempotent. */
    readonly publish: (
        ctx: EdgeContext
    ) => Effect.Effect<void, unknown, MeshGatewayEdgeNeeds>
    /** Live health of the selected gateways, overlay, DNS records and route source. */
    readonly health: (
        ctx: EdgeContext
    ) => Effect.Effect<MeshGatewayHealth, unknown, MeshGatewayEdgeNeeds>
    /** Remove the published DNS records and re-converge the ingress, then forget state. Idempotent. */
    readonly teardown: () => Effect.Effect<void, unknown, MeshGatewayEdgeNeeds>
    /** No connector process: the gateway members are existing cluster nodes. */
    readonly connector: (ctx: EdgeContext) => Effect.Effect<null>
    /** The A records the public lane needs: declared IPv4 addresses of gateway members only. */
    readonly dnsRecords: (
        ctx: EdgeContext
    ) => Effect.Effect<EdgeDnsRecord[], unknown, MeshGatewayEdgeNeeds>
    readonly status: (
        ctx: EdgeContext
    ) => Effect.Effect<EdgeStatus, unknown, MeshGatewayEdgeNeeds>
}

const healthOf = (
    ctx: EdgeContext
): Effect.Effect<MeshGatewayHealth, unknown, MeshGatewayEdgeNeeds> =>
    Effect.gen(function* () {
        const membersPort = yield* MeshGatewayMembersPort
        const members = yield* readMembers(membersPort)
        const gateways = selectGatewayMembers(members)
        if (gateways.length === 0) return yield* emptySelectionRefusal()
        const selected = yield* resolveGatewayAddresses(gateways)
        const agentPort = yield* MeshGatewayAgentPort
        const healthy = yield* probeGateways(agentPort, selected)
        const addresses = sortedAddresses(healthy)
        const domain = ctx.lane.domain
        const dnsName = meshGatewayDnsName(domain)
        const dnsPort = yield* MeshGatewayDnsPort
        const dns = yield* dnsPort
            .inspect({ name: dnsName, domain, addresses })
            .pipe(
                Effect.mapError((cause) =>
                    dnsFailure(cause, dnsName, addresses)
                )
            )
        if (!dns.ok) {
            return yield* new MeshGatewayRefused({
                code: 'dns_records_missing',
                dependency: 'dns',
                reason:
                    dns.detail ??
                    `DNS records for ${dnsName} are not converged.`,
                manualPath: meshGatewayDnsManualPath(dnsName, addresses),
            })
        }
        const routesPort = yield* MeshGatewayRoutesPort
        const plan: MeshGatewayRoutePlan = {
            name: ctx.resourceName,
            domain,
            ingressTarget: ctx.ingressTarget,
            gateways: healthy,
        }
        const routes = yield* routesPort
            .inspect(plan)
            .pipe(Effect.mapError(routeFailure))
        if (!routes.ok) {
            return yield* new MeshGatewayRefused({
                code: 'routes_unavailable',
                dependency: 'route-source',
                reason:
                    routes.detail ??
                    'The platform route source is not readable.',
                manualPath: MESH_GATEWAY_MANUAL_PATHS.route,
            })
        }
        return {
            gateways: healthy,
            addresses,
            dnsName,
            routes: routes.routes,
        } satisfies MeshGatewayHealth
    })

type MeshGatewayIngressPlan = EdgeIngressPlan & {
    readonly publishOnlyOn: {
        readonly label: 'deployer.edge'
        readonly value: 'gateway'
    }
}

const ingressPlan = (): MeshGatewayIngressPlan => ({
    publishedPorts: [
        { published: 80, entrypoint: 'public' },
        { published: 443, entrypoint: 'public-tls' },
    ],
    tls: 'acme',
    publishOnlyOn: {
        label: MESH_GATEWAY_EDGE_LABEL,
        value: MESH_GATEWAY_EDGE_LABEL_VALUE,
    },
})

/**
 * The mesh gateway provider service. Collaborators are yielded when an
 * operation runs; state is the replicated `EdgeStateStore` entry for this
 * provider id.
 */
export class MeshGatewayEdge extends Context.Service<
    MeshGatewayEdge,
    MeshGatewayEdgeShape
>()('fleet/MeshGatewayEdge') {
    static readonly live = class MeshGatewayEdgeImpl implements MeshGatewayEdgeShape {
        publish(ctx: EdgeContext): ReturnType<MeshGatewayEdgeShape['publish']> {
            return Effect.gen(function* () {
                const membersPort = yield* MeshGatewayMembersPort
                const members = yield* readMembers(membersPort)
                const gateways = selectGatewayMembers(members)
                if (gateways.length === 0) return yield* emptySelectionRefusal()
                const selected = yield* resolveGatewayAddresses(gateways)
                const agentPort = yield* MeshGatewayAgentPort
                const healthy = yield* probeGateways(agentPort, selected)
                const addresses = sortedAddresses(healthy)
                const domain = ctx.lane.domain
                const dnsName = meshGatewayDnsName(domain)
                const dnsPort = yield* MeshGatewayDnsPort
                const routesPort = yield* MeshGatewayRoutesPort
                const store = yield* EdgeStateStore

                const current = yield* store
                    .read(MESH_GATEWAY_EDGE_ID, stateSchema)
                    .pipe(Effect.mapError(stateFailure))
                const previousAddresses =
                    current === null
                        ? []
                        : current.gateways.map((gateway) => gateway.address)
                const rollbackDns = Effect.gen(function* () {
                    const failures: string[] = []
                    if (current === null || current.dnsName !== dnsName) {
                        yield* dnsPort.remove({ name: dnsName, domain }).pipe(
                            Effect.catch((cause) => {
                                failures.push(
                                    `remove new DNS ${dnsName}: ${describe(cause)}`
                                )
                                return Effect.void
                            })
                        )
                        return failures
                    }
                    yield* dnsPort
                        .publish({
                            name: current.dnsName,
                            domain: current.domain,
                            addresses: previousAddresses,
                        })
                        .pipe(
                            Effect.catch((cause) => {
                                failures.push(
                                    `restore DNS ${current.dnsName}: ${describe(cause)}`
                                )
                                return Effect.void
                            })
                        )
                    return failures
                })
                const restoreState = Effect.gen(function* () {
                    const failures: string[] = []
                    if (current === null) {
                        yield* store.clear(MESH_GATEWAY_EDGE_ID).pipe(
                            Effect.catch((cause) => {
                                failures.push(`clear state: ${describe(cause)}`)
                                return Effect.void
                            })
                        )
                        return failures
                    }
                    yield* store
                        .write(MESH_GATEWAY_EDGE_ID, stateSchema, current)
                        .pipe(
                            Effect.catch((cause) => {
                                failures.push(
                                    `restore state: ${describe(cause)}`
                                )
                                return Effect.void
                            })
                        )
                    return failures
                })

                yield* dnsPort
                    .publish({ name: dnsName, domain, addresses })
                    .pipe(
                        Effect.mapError((cause) =>
                            dnsFailure(cause, dnsName, addresses)
                        )
                    )
                const snapshot: MeshGatewayState = {
                    domain,
                    dnsName,
                    gateways: healthy,
                }
                yield* store
                    .write(MESH_GATEWAY_EDGE_ID, stateSchema, snapshot)
                    .pipe(
                        Effect.mapError(stateFailure),
                        Effect.catch((cause) =>
                            Effect.gen(function* () {
                                const dnsFailures = yield* rollbackDns
                                const stateFailures = yield* restoreState
                                return yield* Effect.fail(
                                    withRollbackFailures(cause, [
                                        ...dnsFailures,
                                        ...stateFailures,
                                    ])
                                )
                            })
                        )
                    )
                const plan: MeshGatewayRoutePlan = {
                    name: ctx.resourceName,
                    domain,
                    ingressTarget: ctx.ingressTarget,
                    gateways: healthy,
                }
                yield* routesPort.publish(plan).pipe(
                    Effect.mapError(routeFailure),
                    Effect.catch((cause) =>
                        Effect.gen(function* () {
                            const dnsFailures = yield* rollbackDns
                            const stateFailures = yield* restoreState
                            return yield* Effect.fail(
                                withRollbackFailures(cause, [
                                    ...dnsFailures,
                                    ...stateFailures,
                                ])
                            )
                        })
                    )
                )
                if (current !== null && current.dnsName !== dnsName) {
                    yield* dnsPort
                        .remove({
                            name: current.dnsName,
                            domain: current.domain,
                        })
                        .pipe(
                            Effect.mapError((cause) =>
                                dnsFailure(
                                    cause,
                                    current.dnsName,
                                    previousAddresses
                                )
                            ),
                            Effect.catch((cause) =>
                                Effect.gen(function* () {
                                    const rollbackFailures: string[] = []
                                    yield* dnsPort
                                        .publish({
                                            name: current.dnsName,
                                            domain: current.domain,
                                            addresses: previousAddresses,
                                        })
                                        .pipe(
                                            Effect.catch((restoreCause) => {
                                                rollbackFailures.push(
                                                    `restore old DNS ${current.dnsName}: ${describe(restoreCause)}`
                                                )
                                                return Effect.void
                                            })
                                        )
                                    const dnsFailures = yield* rollbackDns
                                    const stateFailures = yield* restoreState
                                    const oldPlan: MeshGatewayRoutePlan = {
                                        name: ctx.resourceName,
                                        domain: current.domain,
                                        ingressTarget: ctx.ingressTarget,
                                        gateways: current.gateways,
                                    }
                                    yield* routesPort.publish(oldPlan).pipe(
                                        Effect.catch((restoreCause) => {
                                            rollbackFailures.push(
                                                `restore old routes: ${describe(restoreCause)}`
                                            )
                                            return Effect.void
                                        })
                                    )
                                    return yield* Effect.fail(
                                        withRollbackFailures(cause, [
                                            ...rollbackFailures,
                                            ...dnsFailures,
                                            ...stateFailures,
                                        ])
                                    )
                                })
                            )
                        )
                }
            })
        }

        health(ctx: EdgeContext): ReturnType<MeshGatewayEdgeShape['health']> {
            return healthOf(ctx)
        }

        teardown(): ReturnType<MeshGatewayEdgeShape['teardown']> {
            return Effect.gen(function* () {
                const store = yield* EdgeStateStore
                const current = yield* store.read(
                    MESH_GATEWAY_EDGE_ID,
                    stateSchema
                )
                if (current === null) return
                const dnsPort = yield* MeshGatewayDnsPort
                yield* dnsPort
                    .remove({
                        name: current.dnsName,
                        domain: current.domain,
                    })
                    .pipe(
                        Effect.mapError((cause) =>
                            dnsFailure(
                                cause,
                                current.dnsName,
                                current.gateways.map((g) => g.address)
                            )
                        )
                    )
                const routesPort = yield* MeshGatewayRoutesPort
                yield* routesPort
                    .withdraw(current.dnsName)
                    .pipe(Effect.mapError(routeFailure))
                yield* store.clear(MESH_GATEWAY_EDGE_ID)
                yield* Effect.logInfo(
                    `Tore down mesh gateway edge for ${current.dnsName}`
                )
            })
        }

        connector(_ctx: EdgeContext): Effect.Effect<null> {
            return Effect.succeed(null)
        }

        dnsRecords(
            ctx: EdgeContext
        ): ReturnType<MeshGatewayEdgeShape['dnsRecords']> {
            return Effect.gen(function* () {
                const membersPort = yield* MeshGatewayMembersPort
                const members = yield* readMembers(membersPort)
                const gateways = selectGatewayMembers(members)
                if (gateways.length === 0) return yield* emptySelectionRefusal()
                const selected = yield* resolveGatewayAddresses(gateways)
                const addresses = sortedAddresses(selected)
                return [
                    {
                        name: meshGatewayDnsName(ctx.lane.domain),
                        type: 'A' as const,
                        contents: addresses,
                        proxied: false,
                        preferredAccountId: null,
                    },
                ] satisfies EdgeDnsRecord[]
            })
        }

        status(ctx: EdgeContext): ReturnType<MeshGatewayEdgeShape['status']> {
            return Effect.gen(function* () {
                const store = yield* EdgeStateStore
                const current = yield* store.read(
                    MESH_GATEWAY_EDGE_ID,
                    stateSchema
                )
                if (current === null) {
                    return {
                        provisioned: false,
                        health: 'down',
                        detail: 'The mesh gateway edge is not published yet. Save the public lane to publish DNS and routes for the nodes labelled deployer.edge=gateway.',
                        facts: [],
                        resources: [],
                    } satisfies EdgeStatus
                }
                const health = yield* healthOf(ctx)
                return {
                    provisioned: true,
                    health: 'healthy',
                    detail: null,
                    facts: [
                        {
                            label: 'Gateways',
                            value: health.gateways
                                .map(
                                    (gateway) =>
                                        `${gateway.nodeId} (${gateway.address})`
                                )
                                .join(', '),
                        },
                        {
                            label: 'Public addresses',
                            value: health.addresses.join(', '),
                        },
                        {
                            label: 'Overlay',
                            value: health.gateways
                                .map(
                                    (gateway) =>
                                        `${gateway.nodeId} → ${gateway.overlayAddress}`
                                )
                                .join(', '),
                        },
                        {
                            label: 'DNS',
                            value: `${health.dnsName} A → ${health.addresses.join(', ')}`,
                        },
                        {
                            label: 'Routes',
                            value: `${String(health.routes)} platform route(s) via ${ctx.ingressTarget} over the overlay`,
                        },
                    ],
                    resources: health.gateways.map((gateway) => ({
                        kind: 'gateway',
                        id: gateway.nodeId,
                        accountId: null,
                    })),
                } satisfies EdgeStatus
            })
        }
    }
}

const joinPathOf = (ctx: EdgeContext, status: EdgeStatus): PublicJoinPath => {
    const host = ctx.surfaces?.api.host ?? `api.${ctx.lane.domain}`
    const gateways = status.resources.filter(
        (resource) => resource.kind === 'gateway'
    ).length
    return {
        via: DESCRIPTOR.label,
        available: status.provisioned,
        target: `https://${host}${ctx.surfaces?.api.path ?? ''}`,
        hostHeader: null,
        sources: status.provisioned ? gateways : 0,
        detail: status.provisioned
            ? `A node anywhere dials the public domain; ${String(gateways)} gateway member(s) terminate TLS and route over the mesh overlay. The gateway sees decrypted traffic.`
            : (status.detail ?? 'The mesh gateway edge is not published yet.'),
    }
}

/**
 * The provider as the shared plugin contract wants it: Effects with an empty
 * requirement channel, each operation providing the app's Effect context to
 * the `MeshGatewayEdge` service.
 */
export class MeshGatewayEdgeProvider extends Context.Service<
    MeshGatewayEdgeProvider,
    EdgeProvider
>()('fleet/MeshGatewayEdgeProvider') {
    static readonly live = class MeshGatewayEdgeProviderImpl implements EdgeProvider {
        readonly descriptor = DESCRIPTOR

        constructor(private readonly host: EffectHostShape) {}

        private withContext<A, E, R>(
            effect: Effect.Effect<A, E, R>
        ): Effect.Effect<A, E> {
            return Effect.promise(() => this.host.context()).pipe(
                Effect.flatMap((context) =>
                    Effect.provideContext(effect, context as Context.Context<R>)
                )
            )
        }

        private use<A, E, R>(
            run: (edge: MeshGatewayEdgeShape) => Effect.Effect<A, E, R>
        ): Effect.Effect<A, E> {
            return this.withContext(
                Effect.gen(function* () {
                    return yield* run(yield* MeshGatewayEdge)
                })
            )
        }

        ingress(_lane: PublicLane): EdgeIngressPlan {
            return ingressPlan()
        }

        provision(ctx: EdgeContext): Effect.Effect<void, unknown> {
            return this.use((edge) => edge.publish(ctx))
        }

        teardown(): Effect.Effect<void, unknown> {
            return this.use((edge) => edge.teardown())
        }

        connector(ctx: EdgeContext): Effect.Effect<null, unknown> {
            return this.use((edge) => edge.connector(ctx))
        }

        dnsRecords(ctx: EdgeContext): Effect.Effect<EdgeDnsRecord[], unknown> {
            return this.use((edge) => edge.dnsRecords(ctx))
        }

        status(ctx: EdgeContext): Effect.Effect<EdgeStatus, unknown> {
            return this.use((edge) => edge.status(ctx))
        }

        joinPath(ctx: EdgeContext, status: EdgeStatus): PublicJoinPath {
            return joinPathOf(ctx, status)
        }
    }
}
