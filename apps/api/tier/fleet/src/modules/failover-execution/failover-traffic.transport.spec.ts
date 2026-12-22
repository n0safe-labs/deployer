import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { NodeNetworkConfigRepository } from '@deployer/shared/core/modules/reachability/repositories/node-network-config.repository'

import { DnsProviderRegistryService } from '@/shared/dns/dns-provider-registry.service'

import { NodeInventoryPort } from '../cluster/cluster.ports'

import {
    FailoverSwitchPort,
    FailoverTrafficTransport,
    type FailoverTrafficRoute,
} from './failover-execution.ports'
import { DnsFailoverTrafficTransport } from './failover-traffic.transport'
import {
    FakeDnsProviderRegistry,
    goodFacts,
} from './failover-execution.test-fakes'

type FakeNode = {
    readonly nodeId: string
    readonly state: string
    readonly availability: string
    readonly labels: Record<string, string>
}

type FakeNodeConfig = {
    readonly nodeId: string
    readonly publicAddress: string | null
}

const nodes: FakeNode[] = [
    {
        nodeId: 'node-eu',
        state: 'active',
        availability: 'active',
        labels: { 'deployer.region': 'eu-1' },
    },
    {
        nodeId: 'node-us',
        state: 'active',
        availability: 'active',
        labels: { 'deployer.region': 'us-1' },
    },
    {
        nodeId: 'node-down',
        state: 'down',
        availability: 'drain',
        labels: { 'deployer.region': 'us-1' },
    },
]

const configs: FakeNodeConfig[] = [
    { nodeId: 'node-eu', publicAddress: '198.51.100.10' },
    { nodeId: 'node-us', publicAddress: 'https://203.0.113.20/path' },
    { nodeId: 'node-down', publicAddress: '203.0.113.99' },
]

const registryWithRecord = (): FakeDnsProviderRegistry =>
    new FakeDnsProviderRegistry({
        providerTypes: ['cloudflare'],
        accounts: {
            cloudflare: [
                { providerId: 'dns-account-1', providerType: 'cloudflare' },
            ],
        },
        zones: {
            'dns-account-1': [
                {
                    id: 'zone-1',
                    name: 'example.com',
                    status: 'active',
                    nameServers: [],
                },
            ],
        },
        records: {
            'dns-account-1|zone-1': [
                {
                    id: 'dns-eu',
                    zoneId: 'zone-1',
                    name: 'app.example.com',
                    type: 'A',
                    content: '198.51.100.10',
                    ttl: 1,
                    proxied: false,
                    comment: null,
                    tags: [],
                },
            ],
        },
    })

function provideLiveEnvironment<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    input: {
        readonly registry: FakeDnsProviderRegistry
        readonly nodes?: readonly FakeNode[] | undefined
        readonly configs?: readonly FakeNodeConfig[] | undefined
        readonly inventoryMissing?: boolean | undefined
        readonly configMissing?: boolean | undefined
    }
): Effect.Effect<A, E, never> {
    let provided: Effect.Effect<A, E, never> = effect.pipe(
        Effect.provideService(
            DnsProviderRegistryService,
            input.registry as never
        ),
        Effect.provideService(
            FailoverTrafficTransport,
            new DnsFailoverTrafficTransport()
        )
    ) as never
    if (input.inventoryMissing !== true) {
        provided = provided.pipe(
            Effect.provideService(NodeInventoryPort, {
                list: () => Effect.succeed(input.nodes ?? nodes),
            } as never)
        ) as never
    }
    if (input.configMissing !== true) {
        provided = provided.pipe(
            Effect.provideService(NodeNetworkConfigRepository, {
                list: () => Effect.succeed(input.configs ?? configs),
                findByNodeId: (nodeId: string) =>
                    Effect.succeed(
                        (input.configs ?? configs).find(
                            (row) => row.nodeId === nodeId
                        ) ?? null
                    ),
                upsert: () => Effect.void,
                deleteByNodeId: () => Effect.succeed(0),
            } as never)
        ) as never
    }
    return provided
}

describe('DnsFailoverTrafficTransport', () => {
    it('refuses with a typed dependency when the DNS provider registry is missing', async () => {
        const transport = new DnsFailoverTrafficTransport()
        const capability = await Effect.runPromise(
            transport.capability() as never
        )
        expect(capability).toMatchObject({
            available: false,
            code: 'dns_switch_unavailable',
            dependency: 'global-dns-switch',
            manualPath: expect.stringContaining('B05-dr-runbook.md'),
        })
    })

    it('reports dns_provider_missing when no DNS provider account is configured', async () => {
        const registry = new FakeDnsProviderRegistry({
            providerTypes: ['cloudflare'],
            accounts: { cloudflare: [] },
        })
        const transport = new DnsFailoverTrafficTransport()
        const capability = await Effect.runPromise(
            provideLiveEnvironment(transport.capability(), { registry })
        )
        expect(capability).toMatchObject({
            available: false,
            code: 'dns_provider_missing',
            dependency: 'dns-provider',
            manualPath: expect.stringContaining('B05-dr-runbook.md'),
        })
    })

    it('reports an available flip capability for configured DNS provider accounts', async () => {
        const registry = registryWithRecord()
        const transport = new DnsFailoverTrafficTransport()
        const capability = await Effect.runPromise(
            provideLiveEnvironment(transport.capability(), { registry })
        )
        expect(capability).toMatchObject({
            available: true,
            dependency: 'dns-provider',
            mode: 'flip',
        })
    })

    it('resolves region endpoints from active inventoried nodes and their persisted public addresses', async () => {
        const registry = registryWithRecord()
        const transport = new DnsFailoverTrafficTransport()
        const endpoints = await Effect.runPromise(
            provideLiveEnvironment(
                transport.endpoints({
                    organizationId: 'org-a',
                    fromRegion: 'eu-1',
                    toRegion: 'us-1',
                }),
                { registry }
            )
        )
        expect(endpoints.from).toEqual([
            { region: 'eu-1', kind: 'dns', value: '198.51.100.10' },
        ])
        expect(endpoints.to).toEqual([
            { region: 'us-1', kind: 'dns', value: '203.0.113.20' },
        ])
    })

    it('refuses endpoints with the missing node dependency named', async () => {
        const registry = registryWithRecord()
        const transport = new DnsFailoverTrafficTransport()
        const missingInventory = await Effect.runPromise(
            provideLiveEnvironment(
                Effect.result(
                    transport.endpoints({
                        organizationId: 'org-a',
                        fromRegion: 'eu-1',
                        toRegion: 'us-1',
                    })
                ),
                { registry, inventoryMissing: true }
            )
        )
        expect(missingInventory).toMatchObject({
            _tag: 'Failure',
            failure: {
                code: 'region_endpoints_unavailable',
                dependency: 'node-inventory',
            },
        })
        const missingConfig = await Effect.runPromise(
            provideLiveEnvironment(
                Effect.result(
                    transport.endpoints({
                        organizationId: 'org-a',
                        fromRegion: 'eu-1',
                        toRegion: 'us-1',
                    })
                ),
                { registry, configMissing: true }
            )
        )
        expect(missingConfig).toMatchObject({
            _tag: 'Failure',
            failure: {
                code: 'region_endpoints_unavailable',
                dependency: 'node-network-config',
            },
        })
    })

    it('refuses weighted in-place updates with a typed refusal', async () => {
        const registry = registryWithRecord()
        const transport = new DnsFailoverTrafficTransport()
        const routes = await Effect.runPromise(
            provideLiveEnvironment(transport.listRoutes(), { registry })
        )
        const route = routes[0]
        if (route === undefined) throw new Error('missing route')
        const update = await Effect.runPromise(
            provideLiveEnvironment(
                Effect.result(transport.updateRoute(route, { weight: 70 })),
                { registry }
            )
        )
        expect(update).toMatchObject({
            _tag: 'Failure',
            failure: {
                code: 'weighted_traffic_unsupported',
                dependency: 'dns-provider:cloudflare',
                manualPath: expect.stringContaining('B05-dr-runbook.md'),
            },
        })
    })
})

describe('live failover switch over DNS provider transport', () => {
    const switchInput = {
        organizationId: 'org-a',
        executionId: 'exec-1',
        environmentId: null,
        projectId: null,
        fromRegion: 'eu-1',
        toRegion: 'us-1',
        mode: 'live',
    } as const

    it('preflights health, flips DNS records idempotently, verifies, and restores on relinquish', async () => {
        const registry = registryWithRecord()
        const liveSwitch = new FailoverSwitchPort.live()
        const env = {
            registry,
            nodes,
            configs,
        }
        const availability = await Effect.runPromise(
            provideLiveEnvironment(
                liveSwitch.availability({
                    organizationId: 'org-a',
                    environmentId: null,
                    projectId: null,
                    fromRegion: 'eu-1',
                    toRegion: 'us-1',
                    facts: goodFacts(),
                }),
                env
            )
        )
        expect(availability).toMatchObject({
            available: true,
            dependency: 'dns-provider',
        })

        const switched = await Effect.runPromise(
            provideLiveEnvironment(liveSwitch.switchTraffic(switchInput), env)
        )
        expect(switched.detail).toContain(
            "Switched traffic from 'eu-1' to 'us-1'"
        )
        expect(switched.output?.traffic).toMatchObject({
            mode: 'flip',
            dependency: 'dns-provider',
            already: false,
            previous: [
                expect.objectContaining({
                    id: 'dns-eu',
                    value: '198.51.100.10',
                }),
            ],
        })
        const afterFlip = registry.records.get('dns-account-1|zone-1') ?? []
        expect(afterFlip).toHaveLength(1)
        expect(afterFlip[0]).toMatchObject({
            name: 'app.example.com',
            type: 'A',
            content: '203.0.113.20',
        })

        const verified = await Effect.runPromise(
            provideLiveEnvironment(liveSwitch.verifyTraffic(switchInput), env)
        )
        expect(verified.output?.trafficVerify).toMatchObject({
            verified: true,
            mode: 'flip',
            targetRoutes: 1,
            sourceRoutes: 0,
        })

        // Idempotent switch replay is a no-op success.
        const replayed = await Effect.runPromise(
            provideLiveEnvironment(liveSwitch.switchTraffic(switchInput), env)
        )
        expect(replayed.detail).toContain('already resolves to target')
        expect(replayed.output?.traffic).toMatchObject({
            already: true,
            changes: 0,
        })
        expect(registry.records.get('dns-account-1|zone-1') ?? []).toHaveLength(
            1
        )

        // Rollback with no snapshot restores symmetrically to the source region.
        const restored = await Effect.runPromise(
            provideLiveEnvironment(liveSwitch.rollbackTraffic(switchInput), env)
        )
        expect(restored.detail).toContain(
            "Restored traffic to source region 'eu-1'"
        )
        const afterRestore = registry.records.get('dns-account-1|zone-1') ?? []
        expect(afterRestore).toHaveLength(1)
        expect(afterRestore[0]).toMatchObject({
            name: 'app.example.com',
            type: 'A',
            content: '198.51.100.10',
        })

        const restoredAgain = await Effect.runPromise(
            provideLiveEnvironment(liveSwitch.rollbackTraffic(switchInput), env)
        )
        expect(restoredAgain.detail).toContain('already resolves to source')
        expect(registry.records.get('dns-account-1|zone-1') ?? []).toHaveLength(
            1
        )
    })

    it('restores the exact persisted snapshot routes (relinquish) after a switch', async () => {
        const registry = registryWithRecord()
        const liveSwitch = new FailoverSwitchPort.live()
        const env = { registry, nodes, configs }
        const switched = await Effect.runPromise(
            provideLiveEnvironment(liveSwitch.switchTraffic(switchInput), env)
        )
        const traffic = switched.output?.traffic as
            { readonly previous?: readonly FailoverTrafficRoute[] } | undefined
        const restore = traffic?.previous ?? []
        expect(restore).toHaveLength(1)
        const restored = await Effect.runPromise(
            provideLiveEnvironment(
                liveSwitch.rollbackTraffic({ ...switchInput, restore }),
                env
            )
        )
        expect(restored.output?.trafficRollback).toMatchObject({
            restored: true,
            already: false,
        })
        const after = registry.records.get('dns-account-1|zone-1') ?? []
        expect(after).toHaveLength(1)
        expect(after[0]).toMatchObject({ content: '198.51.100.10' })
    })

    it('refuses preflight health failures before touching DNS routes', async () => {
        const registry = registryWithRecord()
        const liveSwitch = new FailoverSwitchPort.live()
        const availability = await Effect.runPromise(
            provideLiveEnvironment(
                liveSwitch.availability({
                    organizationId: 'org-a',
                    environmentId: null,
                    projectId: null,
                    fromRegion: 'eu-1',
                    toRegion: 'us-1',
                    facts: goodFacts({
                        targetRegion: {
                            available: false,
                            source: 'node-inventory',
                            dependency: 'node-inventory',
                            reason: 'Target region facts are unavailable.',
                        },
                    }),
                }),
                { registry, nodes, configs }
            )
        )
        expect(availability).toMatchObject({
            available: false,
            code: 'target_region_facts_unavailable',
            dependency: 'node-inventory',
            manualPath: expect.stringContaining('B05-dr-runbook.md'),
        })
        expect(registry.records.get('dns-account-1|zone-1')).toHaveLength(1)
    })

    it('refuses the switch when the DNS provider dependency is missing', async () => {
        const registry = new FakeDnsProviderRegistry({
            providerTypes: ['cloudflare'],
            accounts: { cloudflare: [] },
        })
        const liveSwitch = new FailoverSwitchPort.live()
        const result = await Effect.runPromise(
            provideLiveEnvironment(
                Effect.result(liveSwitch.switchTraffic(switchInput)),
                { registry }
            )
        )
        expect(result).toMatchObject({
            _tag: 'Failure',
            failure: {
                code: 'dns_provider_missing',
                dependency: 'dns-provider',
                manualPath: expect.stringContaining('B05-dr-runbook.md'),
            },
        })
    })
})
