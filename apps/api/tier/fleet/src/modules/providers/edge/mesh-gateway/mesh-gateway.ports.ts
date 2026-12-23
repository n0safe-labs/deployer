import { isIP } from 'node:net'

import { and, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { NODE_ID_LABEL, nodeDoorFromEnv } from '@deployer/mesh-client'
import { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import { PlatformRoutesSource } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'
import { NodeNetworkConfigRepository } from '@deployer/shared/core/modules/reachability/repositories/node-network-config.repository'
import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

import {
    DnsProviderRegistryService,
    type DnsProviderRegistryServices,
} from '@/shared/dns/dns-provider-registry.service'
import {
    DEPLOYER_DNS_COMMENT,
    type DnsProviderAccountRef,
} from '@/shared/dns/dns-provider.interface'

import {
    MESH_GATEWAY_MANUAL_PATHS,
    MeshGatewayRefused,
    meshGatewayDnsManualPath,
} from './mesh-gateway.errors'

const describe = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const addressKindOf = (value: string | null): 'ip' | 'hostname' | null => {
    const clean = value?.trim()
    if (!clean) return null
    const host =
        clean
            .replace(/^https?:\/\//i, '')
            .split('/')[0]
            ?.split(':')[0] ?? ''
    return isIP(host) !== 0 ? 'ip' : 'hostname'
}

/** One existing member row the mesh-gateway selection reads. */
export type MeshGatewayMember = {
    readonly nodeId: string
    readonly labels: Readonly<Record<string, string>>
    readonly publicAddress: string | null
    readonly addressKind: 'ip' | 'hostname' | null
}

/**
 * Existing member data (cluster_nodes labels + node_network_config addresses).
 *
 * The provider never trusts caller-supplied node ids: selection comes from the
 * `deployer.edge=gateway` label persisted on the member and the address comes
 * from that member's network config row.
 */
export type MeshGatewayMembersShape = {
    readonly list: () => Effect.Effect<
        readonly MeshGatewayMember[],
        unknown,
        DatabasePort | NodeNetworkConfigRepository
    >
}

export class MeshGatewayMembersPort extends Context.Service<
    MeshGatewayMembersPort,
    MeshGatewayMembersShape
>()('fleet/MeshGatewayMembersPort') {
    static readonly live = class MeshGatewayMembersPortImpl implements MeshGatewayMembersShape {
        list(): ReturnType<MeshGatewayMembersShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const nodeConfigs = yield* NodeNetworkConfigRepository
                const [rows, configs] = yield* Effect.all([
                    storage(database, (db) =>
                        db
                            .select({
                                nodeId: clusterNodes.nodeId,
                                labels: clusterNodes.labels,
                            })
                            .from(clusterNodes)
                            .where(
                                and(
                                    eq(clusterNodes.status, 'active'),
                                    eq(clusterNodes.healthy, true)
                                )
                            )
                    ),
                    nodeConfigs.list(),
                ])
                const addresses = new Map(
                    configs.map((row) => [row.nodeId, row] as const)
                )
                return rows.map((row) => {
                    const address =
                        addresses.get(row.nodeId)?.publicAddress?.trim() ?? null
                    const publicAddress =
                        address !== null && address !== '' ? address : null
                    return {
                        nodeId: row.nodeId,
                        labels: row.labels ?? {},
                        publicAddress,
                        addressKind: addressKindOf(publicAddress),
                    } satisfies MeshGatewayMember
                })
            })
        }
    }
}

/** What the mesh agent/overlay says about one gateway member. */
export type MeshGatewayAgentProbe = {
    readonly nodeId: string
    readonly present: boolean
    readonly reachable: boolean
    readonly overlayAddress: string | null
    readonly lastSeenAt: number | null
    readonly detail: string | null
}

export type MeshGatewayAgentShape = {
    readonly probe: (
        nodeId: string
    ) => Effect.Effect<MeshGatewayAgentProbe, unknown>
}

const MEMBER_STALE_MS = 60_000

/**
 * The node door reports this node's roster and status; remote members count as
 * reachable only when the roster heard directly from them recently and they
 * have an overlay address. Missing agent or overlay is reported as a probe
 * result, and the service turns it into a typed refusal.
 */
export class MeshGatewayAgentPort extends Context.Service<
    MeshGatewayAgentPort,
    MeshGatewayAgentShape
>()('fleet/MeshGatewayAgentPort') {
    static readonly live = class MeshGatewayAgentPortImpl implements MeshGatewayAgentShape {
        constructor(private readonly env: Pick<EnvService, 'get'>) {}

        probe(nodeId: string): ReturnType<MeshGatewayAgentShape['probe']> {
            const door = nodeDoorFromEnv(this.env)
            const missing = (detail: string): MeshGatewayAgentProbe => ({
                nodeId,
                present: false,
                reachable: false,
                overlayAddress: null,
                lastSeenAt: null,
                detail,
            })
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const [view, status] = await Promise.all([
                        door.view(),
                        door.status(),
                    ])
                    signal.throwIfAborted()
                    if (view === null)
                        return missing(
                            'The mesh agent did not answer its node door.'
                        )
                    const agents = [view.self, ...view.agents]
                    const found = agents.find(
                        (agent) =>
                            agent.nodeId === nodeId ||
                            agent.labels[NODE_ID_LABEL] === nodeId
                    )
                    if (found === undefined)
                        return missing(
                            `Member ${nodeId} is not in the mesh roster.`
                        )
                    const self = found.nodeId === view.self.nodeId
                    const lastSeenAt = found.lastSeenAt ?? null
                    const fresh =
                        lastSeenAt !== null &&
                        Date.now() - lastSeenAt <= MEMBER_STALE_MS
                    const reachable = self ? status !== null : fresh
                    const overlayUp =
                        status !== null &&
                        status.interfaceUp &&
                        (status.overlayState === undefined ||
                            status.overlayState === 'up')
                    const overlayAddress = self
                        ? status !== null && overlayUp
                            ? (status.meshAddress ??
                              found.overlay?.meshAddress ??
                              null)
                            : null
                        : (found.overlay?.meshAddress ?? null)
                    return {
                        nodeId,
                        present: true,
                        reachable,
                        overlayAddress,
                        lastSeenAt,
                        detail: reachable
                            ? null
                            : self
                              ? 'The mesh agent did not answer its status.'
                              : 'The mesh roster has not heard directly from this member recently.',
                    } satisfies MeshGatewayAgentProbe
                },
                catch: (cause) => cause,
            }).pipe(
                Effect.catch((cause) =>
                    Effect.succeed(
                        missing(`The node door call failed: ${describe(cause)}`)
                    )
                )
            )
        }
    }
}

export type MeshGatewayDnsPublishInput = {
    readonly name: string
    readonly domain: string
    readonly addresses: readonly string[]
}

export type MeshGatewayDnsInspectResult = {
    readonly ok: boolean
    readonly missing: readonly string[]
    readonly detail: string | null
}

export type MeshGatewayDnsShape = {
    readonly publish: (
        input: MeshGatewayDnsPublishInput
    ) => Effect.Effect<void, unknown, DnsProviderRegistryServices>
    readonly inspect: (
        input: MeshGatewayDnsPublishInput
    ) => Effect.Effect<
        MeshGatewayDnsInspectResult,
        unknown,
        DnsProviderRegistryServices
    >
    readonly remove: (input: {
        readonly name: string
        readonly domain: string
    }) => Effect.Effect<void, unknown, DnsProviderRegistryServices>
}

const DNS_OWNED_TYPES = new Set(['A', 'AAAA', 'CNAME', 'ALIAS'])

const dnsRefusal = (
    code: string,
    reason: string,
    input: Pick<MeshGatewayDnsPublishInput, 'name' | 'addresses'>
) =>
    new MeshGatewayRefused({
        code,
        dependency: 'dns',
        reason,
        manualPath: meshGatewayDnsManualPath(input.name, input.addresses),
    })

const asDnsRefusal = (
    cause: unknown,
    code: string,
    input: Pick<MeshGatewayDnsPublishInput, 'name' | 'addresses'>
): MeshGatewayRefused =>
    cause instanceof MeshGatewayRefused
        ? cause
        : dnsRefusal(code, describe(cause), input)

/** Converges A records through whichever configured DNS account owns the zone. */
export class MeshGatewayDnsPort extends Context.Service<
    MeshGatewayDnsPort,
    MeshGatewayDnsShape
>()('fleet/MeshGatewayDnsPort') {
    static readonly live = class MeshGatewayDnsPortImpl implements MeshGatewayDnsShape {
        private locateZone(
            registry: Context.Service.Shape<typeof DnsProviderRegistryService>,
            domain: string
        ): Effect.Effect<
            {
                readonly account: {
                    readonly providerId: string
                    readonly providerType: string
                }
                readonly zoneId: string
                readonly zoneName: string
            } | null,
            unknown,
            DnsProviderRegistryServices
        > {
            return Effect.gen(function* () {
                const accounts: DnsProviderAccountRef[] = []
                for (const type of yield* registry.listProviderTypes()) {
                    accounts.push(...(yield* registry.listAccounts(type)))
                }
                for (const account of accounts) {
                    const zone = yield* registry.findZoneForHostname(
                        account,
                        domain
                    )
                    if (zone !== null) return { account, ...zone }
                }
                return null
            })
        }

        publish(
            input: MeshGatewayDnsPublishInput
        ): ReturnType<MeshGatewayDnsShape['publish']> {
            return Effect.gen({ self: this }, function* () {
                const registry = yield* DnsProviderRegistryService
                const zone = yield* this.locateZone(registry, input.domain)
                if (zone === null) {
                    return yield* dnsRefusal(
                        'dns_unavailable',
                        `No configured DNS provider owns the zone for ${input.domain}.`,
                        input
                    )
                }
                const created: {
                    readonly id: string
                    readonly content: string
                }[] = []
                const attempt = Effect.gen(function* () {
                    const existing = (yield* registry.listRecords(
                        zone.account,
                        zone.zoneId
                    )).filter(
                        (record) =>
                            record.name.toLowerCase() ===
                                input.name.toLowerCase() &&
                            DNS_OWNED_TYPES.has(record.type)
                    )
                    const present = new Set<string>()
                    for (const record of existing) {
                        const keep =
                            record.type === 'A' &&
                            input.addresses.includes(record.content) &&
                            !record.proxied
                        if (!keep) {
                            yield* registry.deleteRecord(
                                zone.account,
                                zone.zoneId,
                                record.id
                            )
                            continue
                        }
                        present.add(record.content)
                    }
                    for (const content of input.addresses) {
                        if (present.has(content)) continue
                        const record = yield* registry.createRecord(
                            zone.account,
                            {
                                zoneId: zone.zoneId,
                                type: 'A',
                                name: input.name,
                                content,
                                ttl: 1,
                                proxied: false,
                                comment: DEPLOYER_DNS_COMMENT,
                            }
                        )
                        if (!record.id) {
                            return yield* dnsRefusal(
                                'dns_unavailable',
                                `The DNS provider accepted A ${input.name} → ${content} but returned no record.`,
                                input
                            )
                        }
                        created.push({ id: record.id, content })
                        present.add(content)
                    }
                    const after = (yield* registry.listRecords(
                        zone.account,
                        zone.zoneId
                    )).filter(
                        (record) =>
                            record.name.toLowerCase() ===
                                input.name.toLowerCase() &&
                            DNS_OWNED_TYPES.has(record.type)
                    )
                    const settled = new Set(
                        after
                            .filter(
                                (record) =>
                                    record.type === 'A' &&
                                    !record.proxied &&
                                    input.addresses.includes(record.content)
                            )
                            .map((record) => record.content)
                    )
                    const missing = input.addresses.filter(
                        (content) => !settled.has(content)
                    )
                    const conflicting = after.filter(
                        (record) =>
                            !(
                                record.type === 'A' &&
                                !record.proxied &&
                                input.addresses.includes(record.content)
                            )
                    )
                    if (missing.length > 0 || conflicting.length > 0) {
                        const details: string[] = []
                        if (missing.length > 0) {
                            details.push(
                                `does not serve A ${input.name} → ${missing.join(', ')}`
                            )
                        }
                        if (conflicting.length > 0) {
                            details.push(
                                `${String(conflicting.length)} conflicting record(s) remain at ${input.name}`
                            )
                        }
                        return yield* dnsRefusal(
                            'dns_unavailable',
                            `The DNS provider ${details.join('; ')} after the write.`,
                            input
                        )
                    }
                })
                const rollback = Effect.gen(function* () {
                    const failures: string[] = []
                    for (const record of created.splice(0)) {
                        yield* registry
                            .deleteRecord(zone.account, zone.zoneId, record.id)
                            .pipe(
                                Effect.catch((cause) => {
                                    failures.push(
                                        `${record.content} (${record.id}): ${describe(cause)}`
                                    )
                                    return Effect.void
                                })
                            )
                    }
                    return failures
                })
                yield* attempt.pipe(
                    Effect.catch((cause) =>
                        Effect.gen(function* () {
                            const cleanupFailures = yield* rollback
                            const base = asDnsRefusal(
                                cause,
                                'dns_unavailable',
                                input
                            )
                            if (cleanupFailures.length === 0) {
                                return yield* Effect.fail(base)
                            }
                            return yield* Effect.fail(
                                new MeshGatewayRefused({
                                    code: base.code,
                                    dependency: base.dependency,
                                    reason: `${base.reason} Cleanup failed for the records created in this attempt: ${cleanupFailures.join('; ')}.`,
                                    manualPath: base.manualPath,
                                })
                            )
                        })
                    )
                )
            }).pipe(
                Effect.catch((cause) =>
                    Effect.fail(asDnsRefusal(cause, 'dns_unavailable', input))
                )
            )
        }

        inspect(
            input: MeshGatewayDnsPublishInput
        ): ReturnType<MeshGatewayDnsShape['inspect']> {
            return Effect.gen({ self: this }, function* () {
                const registry = yield* DnsProviderRegistryService
                const zone = yield* this.locateZone(registry, input.domain)
                if (zone === null) {
                    return yield* dnsRefusal(
                        'dns_unavailable',
                        `No configured DNS provider owns the zone for ${input.domain}.`,
                        input
                    )
                }
                const records = (yield* registry.listRecords(
                    zone.account,
                    zone.zoneId
                )).filter(
                    (record) =>
                        record.name.toLowerCase() ===
                            input.name.toLowerCase() &&
                        DNS_OWNED_TYPES.has(record.type)
                )
                const desired = new Set(input.addresses)
                const matching = new Set(
                    records
                        .filter(
                            (record) =>
                                record.type === 'A' &&
                                !record.proxied &&
                                desired.has(record.content)
                        )
                        .map((record) => record.content)
                )
                const extra = records.some(
                    (record) =>
                        record.type !== 'A' ||
                        record.proxied ||
                        !desired.has(record.content)
                )
                const missing = input.addresses.filter(
                    (address) => !matching.has(address)
                )
                if (missing.length > 0 || extra) {
                    return {
                        ok: false,
                        missing,
                        detail:
                            missing.length > 0
                                ? `Missing A ${input.name} → ${missing.join(', ')}${extra ? '; conflicting records remain at the name' : ''}.`
                                : `Conflicting DNS records remain at ${input.name}.`,
                    }
                }
                return { ok: true, missing: [], detail: null }
            }).pipe(
                Effect.catch((cause) =>
                    Effect.fail(asDnsRefusal(cause, 'dns_unavailable', input))
                )
            )
        }

        remove(input: {
            readonly name: string
            readonly domain: string
        }): ReturnType<MeshGatewayDnsShape['remove']> {
            const manualInput = { name: input.name, addresses: [] as string[] }
            return Effect.gen({ self: this }, function* () {
                const registry = yield* DnsProviderRegistryService
                const zone = yield* this.locateZone(registry, input.domain)
                if (zone === null) {
                    return yield* dnsRefusal(
                        'dns_unavailable',
                        `No configured DNS provider owns the zone for ${input.domain}, so ${input.name} cannot be removed.`,
                        manualInput
                    )
                }
                const records = (yield* registry.listRecords(
                    zone.account,
                    zone.zoneId
                )).filter(
                    (record) =>
                        record.name.toLowerCase() ===
                            input.name.toLowerCase() &&
                        DNS_OWNED_TYPES.has(record.type)
                )
                for (const record of records) {
                    yield* registry.deleteRecord(
                        zone.account,
                        zone.zoneId,
                        record.id
                    )
                }
                const remaining = (yield* registry.listRecords(
                    zone.account,
                    zone.zoneId
                )).filter(
                    (record) =>
                        record.name.toLowerCase() ===
                            input.name.toLowerCase() &&
                        DNS_OWNED_TYPES.has(record.type)
                )
                if (remaining.length > 0) {
                    return yield* dnsRefusal(
                        'dns_unavailable',
                        `The DNS provider still serves ${String(remaining.length)} record(s) at ${input.name} after deletion.`,
                        manualInput
                    )
                }
            }).pipe(
                Effect.catch((cause) =>
                    Effect.fail(
                        asDnsRefusal(cause, 'dns_unavailable', manualInput)
                    )
                )
            )
        }
    }
}

export type MeshGatewayRouteTarget = {
    readonly nodeId: string
    readonly address: string
    readonly overlayAddress: string
}

export type MeshGatewayRoutePlan = {
    readonly name: string
    readonly domain: string
    readonly ingressTarget: string
    readonly gateways: readonly MeshGatewayRouteTarget[]
}

export type MeshGatewayRoutesInspectResult = {
    readonly ok: boolean
    readonly routes: number
    readonly detail: string | null
}

/**
 * Traefik routes over the overlay: the platform's existing route source owns
 * the routes and the ingress config builder publishes them on the public lane;
 * the provider only re-converges the ingress and reads the source as proof.
 */
export type MeshGatewayRoutesShape = {
    readonly publish: (
        input: MeshGatewayRoutePlan
    ) => Effect.Effect<
        { readonly routes: number },
        unknown,
        PlatformRoutesSource | TraefikConfigRefresher
    >
    readonly inspect: (
        input: MeshGatewayRoutePlan
    ) => Effect.Effect<
        MeshGatewayRoutesInspectResult,
        unknown,
        PlatformRoutesSource | TraefikConfigRefresher
    >
    readonly withdraw: (
        name: string
    ) => Effect.Effect<
        void,
        unknown,
        PlatformRoutesSource | TraefikConfigRefresher
    >
}

const routeRefusal = (reason: string) =>
    new MeshGatewayRefused({
        code: 'route_source_unavailable',
        dependency: 'route-source',
        reason,
        manualPath: MESH_GATEWAY_MANUAL_PATHS.route,
    })

const asRouteRefusal = (cause: unknown): MeshGatewayRefused =>
    cause instanceof MeshGatewayRefused ? cause : routeRefusal(describe(cause))

export class MeshGatewayRoutesPort extends Context.Service<
    MeshGatewayRoutesPort,
    MeshGatewayRoutesShape
>()('fleet/MeshGatewayRoutesPort') {
    static readonly live = class MeshGatewayRoutesPortImpl implements MeshGatewayRoutesShape {
        publish(
            input: MeshGatewayRoutePlan
        ): ReturnType<MeshGatewayRoutesShape['publish']> {
            return Effect.gen(function* () {
                const source = yield* PlatformRoutesSource
                const refresher = yield* TraefikConfigRefresher
                const routes = yield* source
                    .listSupervisedRoutes()
                    .pipe(Effect.mapError(asRouteRefusal))
                refresher.refresh()
                yield* Effect.logInfo(
                    `Mesh gateway routes refreshed for ${input.domain} via ${input.ingressTarget} (${String(routes.length)} platform route(s), ${String(input.gateways.length)} gateway member(s))`
                )
                return { routes: routes.length }
            })
        }

        inspect(
            input: MeshGatewayRoutePlan
        ): ReturnType<MeshGatewayRoutesShape['inspect']> {
            return Effect.gen(function* () {
                const source = yield* PlatformRoutesSource
                const routes = yield* source
                    .listSupervisedRoutes()
                    .pipe(Effect.mapError(asRouteRefusal))
                return {
                    ok: true,
                    routes: routes.length,
                    detail:
                        routes.length === 0
                            ? `The platform route source returned no routes for ${input.domain}.`
                            : null,
                }
            })
        }

        withdraw(name: string): ReturnType<MeshGatewayRoutesShape['withdraw']> {
            return Effect.gen(function* () {
                const refresher = yield* TraefikConfigRefresher
                refresher.refresh()
                yield* Effect.logInfo(
                    `Mesh gateway routes withdrawn (${name}); ingress re-converged`
                )
            })
        }
    }
}
