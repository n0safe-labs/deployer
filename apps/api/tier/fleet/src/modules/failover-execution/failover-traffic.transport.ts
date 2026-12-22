import { Effect } from 'effect'

import {
    DNS_SWITCH_MANUAL_PATH,
    DNS_SWITCH_UNAVAILABLE_CODE,
    DNS_SWITCH_DEPENDENCY,
} from '@deployer/fleet-contracts/modules/failover-execution/schemas'
import { NodeNetworkConfigRepository } from '@deployer/shared/core/modules/reachability/repositories/node-network-config.repository'

import {
    DnsProviderRegistryService,
    type DnsProviderRegistryServiceShape,
} from '@/shared/dns/dns-provider-registry.service'
import {
    DEPLOYER_DNS_COMMENT,
    type DnsProviderAccountRef,
    type DnsProviderRecordType,
} from '@/shared/dns/dns-provider.interface'

import { NodeInventoryPort } from '../cluster/cluster.ports'

import {
    FAILOVER_TRAFFIC_DNS_DEPENDENCY,
    FailoverCapabilityRefusal,
    isSwitchableTrafficRoute,
    normalizeTrafficValue,
    type FailoverTrafficCapability,
    type FailoverTrafficEndpoint,
    type FailoverTrafficEndpointInput,
    type FailoverTrafficEndpoints,
    type FailoverTrafficRoute,
    type FailoverTrafficTransportShape,
    type NewFailoverTrafficRoute,
} from './failover-execution.traffic'

function describe(error: unknown): string {
    if (error instanceof Error) return error.message
    if (
        typeof error === 'object' &&
        error !== null &&
        'reason' in error &&
        typeof error.reason === 'string'
    ) {
        return error.reason
    }
    return String(error)
}

function providerFailure(
    code: string,
    dependency: string,
    action: string,
    error: unknown
): FailoverCapabilityRefusal {
    return new FailoverCapabilityRefusal({
        code,
        dependency,
        reason: `${action}: ${describe(error)}`,
        manualPath: DNS_SWITCH_MANUAL_PATH,
    })
}

function registryOrRefusal(): Effect.Effect<
    DnsProviderRegistryServiceShape,
    FailoverCapabilityRefusal
> {
    return Effect.gen(function* () {
        const option = yield* Effect.serviceOption(DnsProviderRegistryService)
        if (option._tag === 'None') {
            return yield* Effect.fail(
                new FailoverCapabilityRefusal({
                    code: DNS_SWITCH_UNAVAILABLE_CODE,
                    dependency: DNS_SWITCH_DEPENDENCY,
                    reason: 'No DNS provider registry is wired to live failover traffic switching.',
                    manualPath: DNS_SWITCH_MANUAL_PATH,
                })
            )
        }
        return option.value
    })
}

function accountForRoute(
    route: Pick<FailoverTrafficRoute, 'accountId' | 'provider' | 'zoneId'>
): Effect.Effect<DnsProviderAccountRef, FailoverCapabilityRefusal> {
    const providerId = route.accountId
    const zoneId = route.zoneId
    if (providerId === null || zoneId === null) {
        return Effect.fail(
            new FailoverCapabilityRefusal({
                code: 'dns_provider_missing',
                dependency: FAILOVER_TRAFFIC_DNS_DEPENDENCY,
                reason: 'The DNS route is missing its provider account or zone id, so it cannot be written.',
                manualPath: DNS_SWITCH_MANUAL_PATH,
            })
        )
    }
    return Effect.succeed({
        providerId,
        providerType: route.provider,
    })
}

/**
 * Live traffic-routing transport over the configured DNS provider adapters.
 *
 * It discovers region endpoints from active nodes in the node inventory and
 * their persisted `node_network_config` public addresses, then flips A/AAAA/
 * CNAME/ALIAS records that currently resolve to the source region over to
 * the target region's endpoints. Weighted in-place record edits are refused
 * with a typed `weighted_traffic_unsupported` error because the shared DNS
 * provider interface has no weighted-routing field; a fake/edge transport can
 * provide weighted switching.
 *
 * Every missing collaborator (DNS provider registry, accounts, node
 * inventory, network config) is a typed refusal naming the dependency and the
 * manual runbook path; nothing here fabricates a successful switch.
 */
export class DnsFailoverTrafficTransport implements FailoverTrafficTransportShape {
    capability(): ReturnType<FailoverTrafficTransportShape['capability']> {
        return Effect.gen(function* () {
            const option = yield* Effect.serviceOption(
                DnsProviderRegistryService
            )
            if (option._tag === 'None') {
                return {
                    available: false,
                    code: DNS_SWITCH_UNAVAILABLE_CODE,
                    dependency: DNS_SWITCH_DEPENDENCY,
                    reason: 'No DNS provider registry is wired to live failover traffic switching.',
                    manualPath: DNS_SWITCH_MANUAL_PATH,
                } satisfies FailoverTrafficCapability
            }
            const registry = option.value
            const types = yield* registry.listProviderTypes().pipe(
                Effect.match({
                    onFailure: () => null,
                    onSuccess: (value) => value,
                })
            )
            if (types === null) {
                return {
                    available: false,
                    code: 'dns_provider_read_failed',
                    dependency: FAILOVER_TRAFFIC_DNS_DEPENDENCY,
                    reason: 'The DNS provider registry could not list provider types.',
                    manualPath: DNS_SWITCH_MANUAL_PATH,
                } satisfies FailoverTrafficCapability
            }
            let accountCount = 0
            for (const type of types) {
                const accounts = yield* registry.listAccounts(type).pipe(
                    Effect.match({
                        onFailure: (error) =>
                            ({
                                ok: false as const,
                                reason: describe(error),
                            }) as const,
                        onSuccess: (value) =>
                            ({ ok: true as const, value }) as const,
                    })
                )
                if (!accounts.ok) {
                    return {
                        available: false,
                        code: 'dns_provider_read_failed',
                        dependency: `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${type}`,
                        reason: `DNS provider accounts for '${type}' could not be read: ${accounts.reason}`,
                        manualPath: DNS_SWITCH_MANUAL_PATH,
                    } satisfies FailoverTrafficCapability
                }
                accountCount += accounts.value.length
            }
            if (accountCount === 0) {
                return {
                    available: false,
                    code: 'dns_provider_missing',
                    dependency: FAILOVER_TRAFFIC_DNS_DEPENDENCY,
                    reason: 'No active DNS provider account is configured for failover traffic switching. Connect a DNS provider or switch traffic manually using the runbook.',
                    manualPath: DNS_SWITCH_MANUAL_PATH,
                } satisfies FailoverTrafficCapability
            }
            return {
                available: true,
                dependency: FAILOVER_TRAFFIC_DNS_DEPENDENCY,
                mode: 'flip' as const,
                detail: `DNS provider transport is available (${types.join(', ') || 'dns'}) with ${String(accountCount)} active account(s); traffic is switched by flipping A/AAAA/CNAME records between region endpoints.`,
            } satisfies FailoverTrafficCapability
        })
    }

    endpoints(
        input: FailoverTrafficEndpointInput
    ): ReturnType<FailoverTrafficTransportShape['endpoints']> {
        return Effect.gen(function* () {
            const inventoryOption =
                yield* Effect.serviceOption(NodeInventoryPort)
            if (inventoryOption._tag === 'None') {
                return yield* Effect.fail(
                    new FailoverCapabilityRefusal({
                        code: 'region_endpoints_unavailable',
                        dependency: 'node-inventory',
                        reason: 'The persisted node inventory is not wired to failover traffic routing.',
                        manualPath: DNS_SWITCH_MANUAL_PATH,
                    })
                )
            }
            const configsOption = yield* Effect.serviceOption(
                NodeNetworkConfigRepository
            )
            if (configsOption._tag === 'None') {
                return yield* Effect.fail(
                    new FailoverCapabilityRefusal({
                        code: 'region_endpoints_unavailable',
                        dependency: 'node-network-config',
                        reason: 'The persisted node network config is not wired to failover traffic routing.',
                        manualPath: DNS_SWITCH_MANUAL_PATH,
                    })
                )
            }
            const rows = yield* inventoryOption.value
                .list()
                .pipe(
                    Effect.mapError((error) =>
                        providerFailure(
                            'region_endpoints_unavailable',
                            'node-inventory',
                            'The node inventory could not be read',
                            error
                        )
                    )
                )
            const configs = yield* configsOption.value
                .list()
                .pipe(
                    Effect.mapError((error) =>
                        providerFailure(
                            'region_endpoints_unavailable',
                            'node-network-config',
                            'The node network config could not be read',
                            error
                        )
                    )
                )
            const addresses = new Map<string, string>()
            for (const config of configs) {
                const value = normalizeTrafficValue(config.publicAddress ?? '')
                if (value !== '') addresses.set(config.nodeId, value)
            }
            const regionEndpoints = (
                region: string,
                role: 'source' | 'target'
            ): Effect.Effect<
                FailoverTrafficEndpoint[],
                FailoverCapabilityRefusal
            > => {
                const values = new Set<string>()
                for (const row of rows) {
                    if (
                        row.labels?.['deployer.region'] !== region ||
                        row.state !== 'active' ||
                        row.availability !== 'active'
                    ) {
                        continue
                    }
                    const address = addresses.get(row.nodeId)
                    if (address !== undefined) values.add(address)
                }
                if (values.size === 0) {
                    return Effect.fail(
                        new FailoverCapabilityRefusal({
                            code: `${role}_region_no_traffic_endpoints`,
                            dependency: `region:${region}`,
                            reason: `No active node in region '${region}' has a persisted public traffic endpoint (node inventory + node_network_config).`,
                            manualPath: DNS_SWITCH_MANUAL_PATH,
                        })
                    )
                }
                return Effect.succeed(
                    [...values]
                        .sort()
                        .map((value): FailoverTrafficEndpoint => ({
                            region,
                            kind: 'dns',
                            value,
                        }))
                )
            }
            return {
                from: yield* regionEndpoints(input.fromRegion, 'source'),
                to: yield* regionEndpoints(input.toRegion, 'target'),
            } satisfies FailoverTrafficEndpoints
        })
    }

    listRoutes(): ReturnType<FailoverTrafficTransportShape['listRoutes']> {
        return Effect.gen(function* () {
            const registry = yield* registryOrRefusal()
            const types = yield* registry
                .listProviderTypes()
                .pipe(
                    Effect.mapError((error) =>
                        providerFailure(
                            'dns_provider_read_failed',
                            FAILOVER_TRAFFIC_DNS_DEPENDENCY,
                            'Listing DNS provider types failed',
                            error
                        )
                    )
                )
            const routes: FailoverTrafficRoute[] = []
            for (const type of types) {
                const accounts = yield* registry
                    .listAccounts(type)
                    .pipe(
                        Effect.mapError((error) =>
                            providerFailure(
                                'dns_provider_read_failed',
                                `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${type}`,
                                `Listing DNS provider accounts for '${type}' failed`,
                                error
                            )
                        )
                    )
                for (const account of accounts) {
                    const zones = yield* registry
                        .listZones(account)
                        .pipe(
                            Effect.mapError((error) =>
                                providerFailure(
                                    'dns_provider_read_failed',
                                    `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${type}`,
                                    `Listing DNS zones for '${type}' failed`,
                                    error
                                )
                            )
                        )
                    for (const zone of zones) {
                        const records = yield* registry
                            .listRecords(account, zone.id)
                            .pipe(
                                Effect.mapError((error) =>
                                    providerFailure(
                                        'dns_provider_read_failed',
                                        `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${type}`,
                                        `Listing DNS records for zone '${zone.name}' failed`,
                                        error
                                    )
                                )
                            )
                        for (const record of records) {
                            if (
                                record.id === '' ||
                                !isSwitchableTrafficRoute(record)
                            ) {
                                continue
                            }
                            routes.push({
                                id: record.id,
                                kind: 'dns',
                                provider: account.providerType,
                                accountId: account.providerId,
                                zoneId: zone.id,
                                name: record.name,
                                type: record.type.toUpperCase(),
                                value: record.content,
                                weight: null,
                                ttl: record.ttl,
                                proxied: record.proxied,
                                comment: record.comment ?? null,
                                tags: record.tags ?? [],
                            })
                        }
                    }
                }
            }
            return routes
        })
    }

    createRoute(
        route: NewFailoverTrafficRoute
    ): ReturnType<FailoverTrafficTransportShape['createRoute']> {
        return Effect.gen(function* () {
            const registry = yield* registryOrRefusal()
            const account = yield* accountForRoute(route)
            const zoneId = route.zoneId
            if (zoneId === null) {
                return yield* Effect.fail(
                    new FailoverCapabilityRefusal({
                        code: 'dns_provider_missing',
                        dependency: `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${route.provider}`,
                        reason: 'The DNS route is missing its zone id.',
                        manualPath: DNS_SWITCH_MANUAL_PATH,
                    })
                )
            }
            if (!isSwitchableTrafficRoute(route)) {
                return yield* Effect.fail(
                    new FailoverCapabilityRefusal({
                        code: 'dns_record_type_unsupported',
                        dependency: `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${route.provider}`,
                        reason: `DNS record type '${route.type}' cannot be used for failover traffic switching.`,
                        manualPath: DNS_SWITCH_MANUAL_PATH,
                    })
                )
            }
            const type = route.type.toUpperCase() as DnsProviderRecordType
            const created = yield* registry
                .createRecord(account, {
                    zoneId,
                    type,
                    name: route.name,
                    content: route.value,
                    ttl: route.ttl ?? 1,
                    proxied: route.proxied ?? false,
                    comment: route.comment ?? DEPLOYER_DNS_COMMENT,
                })
                .pipe(
                    Effect.mapError((error) =>
                        providerFailure(
                            'dns_provider_write_failed',
                            `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${route.provider}`,
                            `Creating DNS record '${route.name}' failed`,
                            error
                        )
                    )
                )
            if (created.id === '') {
                return yield* Effect.fail(
                    new FailoverCapabilityRefusal({
                        code: 'dns_provider_write_failed',
                        dependency: `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${route.provider}`,
                        reason: `The DNS provider accepted ${type} '${route.name}' but returned no record id.`,
                        manualPath: DNS_SWITCH_MANUAL_PATH,
                    })
                )
            }
            return {
                id: created.id,
                kind: route.kind,
                provider: route.provider,
                accountId: route.accountId,
                zoneId: route.zoneId,
                name: created.name || route.name,
                type: created.type.toUpperCase() || type,
                value: created.content || route.value,
                weight: route.weight,
                ttl: created.ttl,
                proxied: created.proxied,
                comment: created.comment ?? route.comment ?? null,
                tags: route.tags ?? [],
            } satisfies FailoverTrafficRoute
        })
    }

    updateRoute(
        route: FailoverTrafficRoute,
        _update: { readonly weight: number | null }
    ): ReturnType<FailoverTrafficTransportShape['updateRoute']> {
        return Effect.fail(
            new FailoverCapabilityRefusal({
                code: 'weighted_traffic_unsupported',
                dependency: `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${route.provider}`,
                reason: 'The DNS provider transport cannot rewrite record weights in place; weighted failover requires an edge/weighted traffic transport.',
                manualPath: DNS_SWITCH_MANUAL_PATH,
            })
        )
    }

    deleteRoute(
        route: FailoverTrafficRoute
    ): ReturnType<FailoverTrafficTransportShape['deleteRoute']> {
        return Effect.gen(function* () {
            const registry = yield* registryOrRefusal()
            const account = yield* accountForRoute(route)
            const zoneId = route.zoneId
            if (zoneId === null) {
                return yield* Effect.fail(
                    new FailoverCapabilityRefusal({
                        code: 'dns_provider_missing',
                        dependency: `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${route.provider}`,
                        reason: 'The DNS route is missing its zone id.',
                        manualPath: DNS_SWITCH_MANUAL_PATH,
                    })
                )
            }
            yield* registry
                .deleteRecord(account, zoneId, route.id)
                .pipe(
                    Effect.mapError((error) =>
                        providerFailure(
                            'dns_provider_write_failed',
                            `${FAILOVER_TRAFFIC_DNS_DEPENDENCY}:${route.provider}`,
                            `Deleting DNS record '${route.name}' failed`,
                            error
                        )
                    )
                )
        })
    }
}
