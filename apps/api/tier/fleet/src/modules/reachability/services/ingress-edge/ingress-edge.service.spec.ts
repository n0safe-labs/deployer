import { Cause, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    defaultIngressLanes,
    type IngressLanes,
} from '@deployer/contracts-entities/entities/ingress/index'
import type {
    NodeDoorClient,
    NodeDoorStatus,
    NodeDoorView,
} from '@deployer/mesh-client'
import type { EnvService } from '@deployer/shared/config/env/env.module'
import type { EdgeContext } from '@deployer/shared/core/modules/edge/edge-provider'
import { EdgeProviderRegistry } from '@deployer/shared/core/modules/edge/edge-provider.registry'
import {
    TEST_TUNNEL_ID,
    testEdgeRegistry,
} from '@deployer/shared/core/modules/edge/testing/edge-registry.fixture'
import {
    ClusterSettings,
    type ClusterSettingsShape,
} from '@deployer/shared/core/modules/mesh-node/cluster-settings/cluster-settings'
import { EnvHostnameService } from '@deployer/shared/core/modules/platform-ingress/services/hostname/hostname.service'
import {
    IngressLanesService,
    type IngressLanesServiceShape,
} from '@deployer/shared/core/modules/platform-ingress/services/ingress-lanes/ingress-lanes.service'
import { NodeNetworkConfigRepository } from '@deployer/shared/core/modules/reachability/repositories/node-network-config.repository'
import type { NodeNetworkConfigRepositoryShape } from '@deployer/shared/core/modules/reachability/repositories/node-network-config.repository'
import { PublicEdgeService } from '@deployer/shared/core/modules/reachability/services/public-edge.service'
import {
    TraefikConfigRefresher,
    type TraefikConfigRefresherShape,
} from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

import { DnsProviderRegistryService } from '@/shared/dns/dns-provider-registry.service'

import { HostnamesPort, NodeAgentPort } from '../../reachability.ports'
import { EdgeDnsService } from '../edge-dns/edge-dns.service'

import { IngressEdgeService } from './ingress-edge.service'

import type { EdgeDnsServiceShape } from '../edge-dns/edge-dns.service'

/** Run an Effect and reject with the ORIGINAL failure, so `toThrow(/text/)` reads the real message. */
async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

/** The original failure, for asserting on its kind as well as its message. */
async function failure<A, E>(
    effect: Effect.Effect<A, E>
): Promise<E & { kind?: string; message?: string }> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) throw new Error('expected the effect to fail')
    return Cause.squash(exit.cause) as E & { kind?: string; message?: string }
}

/** A handshake 60 s old: fresh against the agent's 180 s window, whenever the suite runs. */
const HANDSHAKE = Date.now() - 60_000

const overlay = (meshAddress: string, endpoint: string) => ({
    wireguardKey: `wg-${meshAddress}`,
    meshAddress,
    endpoint,
    listenPort: 51_820,
})

/** The roster as the new agent's door answers it: node id, where its agent answers, its overlay when it has one. */
const doorView: NodeDoorView = {
    self: {
        nodeId: 'm1',
        address: '10.0.0.1:4318',
        labels: {},
        overlay: overlay('100.88.0.1', '198.51.100.1:51820'),
    },
    agents: [
        {
            nodeId: 'm1',
            address: '10.0.0.1:4318',
            labels: {},
            overlay: overlay('100.88.0.1', '198.51.100.1:51820'),
        },
        {
            nodeId: 'm2',
            address: '10.0.0.2:4318',
            labels: {},
            overlay: overlay('100.88.0.2', '198.51.100.2:51820'),
        },
        // A node registered before it had an overlay: address yes, kernel peer and handshake no.
        { nodeId: 'm3', address: '10.0.0.3:4318', labels: {}, overlay: null },
    ],
}

const doorStatus: NodeDoorStatus = {
    agentId: 'agent-1',
    swarmId: 'swarm-1',
    load: { eventLoopLagMs: 0, bytesPerSecond: 0, openStreams: 0 },
    interfaceUp: true,
    meshAddress: '100.88.0.1',
    listenPort: 51_820,
    peers: [
        {
            nodeId: 'm2',
            meshAddress: '100.88.0.2',
            endpoint: '198.51.100.2:51820',
            latestHandshakeAt: HANDSHAKE,
        },
    ],
}

function setup(initial: IngressLanes = defaultIngressLanes()) {
    let lanes = initial
    const order: string[] = []
    const lanesService = {
        getLanes: vi.fn(() => Effect.succeed(lanes)),
        setLanes: vi.fn((next: IngressLanes) => {
            order.push(`setLanes:${next.public?.provider ?? 'none'}`)
            lanes = next
            return Effect.succeed(next)
        }),
    } as unknown as IngressLanesServiceShape
    const { registry, tunnel } = testEdgeRegistry()
    tunnel.provisioned = true
    vi.spyOn(tunnel, 'provision').mockImplementation((ctx: EdgeContext) => {
        order.push(`provision:${ctx.lane.provider}`)
        return Effect.void
    })
    vi.spyOn(tunnel, 'teardown').mockImplementation(() => {
        order.push('teardown:test-tunnel')
        return Effect.void
    })
    vi.spyOn(tunnel, 'dnsRecords').mockImplementation(() =>
        Effect.succeed(
            lanes.public?.provider === TEST_TUNNEL_ID
                ? [
                      {
                          name: `*.${lanes.public.domain}`,
                          type: 'CNAME' as const,
                          contents: ['t.example'],
                          proxied: true,
                          preferredAccountId: 'acc-1',
                      },
                  ]
                : []
        )
    )
    const nodeConfigs = {
        list: vi.fn(() => Effect.succeed([])),
    } as unknown as NodeNetworkConfigRepositoryShape
    const env = { get: vi.fn(() => '') } as unknown as EnvService
    const publicEdge = new PublicEdgeService.live('')
    const dns = {
        results: vi.fn(() => Effect.succeed([])),
        reconcile: vi.fn(() => Effect.succeed([])),
        removeRecords: vi.fn(() => Effect.void),
    } as unknown as EdgeDnsServiceShape
    const mesh = {
        status: vi.fn((): Promise<NodeDoorStatus | null> =>
            Promise.resolve(doorStatus)
        ),
        view: vi.fn((): Promise<NodeDoorView | null> =>
            Promise.resolve(doorView)
        ),
        blockNode: vi.fn(() => Promise.resolve(['m2'] as readonly string[])),
    } as unknown as NodeDoorClient
    const refresher = {
        refresh: vi.fn(),
    } as unknown as TraefikConfigRefresherShape
    // One stored value, so a failed operation can be read back by `getState`.
    let edgeFailure: unknown = null
    const clusterSettings = {
        read: (_key: string, _schema: unknown, fallback: unknown) =>
            Effect.succeed(edgeFailure ?? fallback),
        readEntry: () =>
            Effect.succeed(
                edgeFailure === null
                    ? null
                    : { value: edgeFailure, revision: 1 }
            ),
        write: (_key: string, value: unknown) => {
            edgeFailure = value
            return Effect.void
        },
        available: () => Effect.succeed(true),
        readAll: () => Effect.succeed({}),
    } as unknown as ClusterSettingsShape // The fakes need nothing from the context beyond what is provided here, so the DNS registry's
    // adapter requirements are discharged.
    const service = provideTo(
        new IngressEdgeService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    IngressLanesService,
                    lanesService as never
                ),
                Effect.provideService(EdgeProviderRegistry, registry as never),
                Effect.provideService(
                    ClusterSettings,
                    clusterSettings as never
                ),
                Effect.provideService(PublicEdgeService, publicEdge as never),
                Effect.provideService(EdgeDnsService, dns as never),
                // The real public edge reads the registry and the nodes' rows; the fake
                // registry above is the one it resolves against.
                Effect.provideService(
                    NodeNetworkConfigRepository,
                    nodeConfigs as never
                ),
                // The fake DNS service reads no registry; the context only has to hold the tag.
                Effect.provideService(DnsProviderRegistryService, {} as never),
                Effect.provideService(NodeAgentPort, mesh as never),
                Effect.provideService(
                    HostnamesPort,
                    new EnvHostnameService(env) as never
                ),
                Effect.provideService(
                    TraefikConfigRefresher,
                    refresher as never
                )
            ) as Effect.Effect<unknown>
    )
    return {
        service,
        lanesService,
        tunnel,
        dns,
        mesh,
        refresher,
        order,
        getLanes: () => lanes,
    }
}

const tunnelInput = {
    provider: TEST_TUNNEL_ID,
    domain: 'apps.example.com',
    options: { account: 'acc-1' },
}

describe('IngressEdgeService', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    describe('getState', () => {
        it('reports a local-only install with the provider catalog and no active edge', async () => {
            const state = await run(setup().service.getState())
            expect(state.edge.active).toBeNull()
            expect(
                state.edge.providers.map((provider) => provider.id).sort()
            ).toEqual(['direct', TEST_TUNNEL_ID])
            expect(state.exposure.reachableFromInternet).toBe(false)
            expect(state.consoleUrls.public).toBeNull()
        })

        it("maps the door's roster to members: overlay address, declared endpoint, handshake", async () => {
            const { mesh } = await run(setup().service.getState())
            expect(mesh.available).toBe(true)
            expect(mesh.members.find((m) => m.self)).toMatchObject({
                memberId: 'm1',
                name: 'm1',
                kind: 'node',
                state: 'active',
                address: '100.88.0.1',
                link: {
                    path: 'self',
                    endpoint: '198.51.100.1:51820',
                    latestHandshakeAt: null,
                },
            })
            expect(mesh.members.find((m) => m.memberId === 'm2')).toMatchObject(
                {
                    self: false,
                    labels: {},
                    address: '100.88.0.2',
                    endpoints: [{ kind: 'declared', address: '10.0.0.2:4318' }],
                    link: {
                        path: 'direct',
                        endpoint: '198.51.100.2:51820',
                        latestHandshakeAt: new Date(HANDSHAKE).toISOString(),
                    },
                }
            )
            // A node with no overlay and no handshake is listed as waiting, with no invented endpoint.
            expect(mesh.members.find((m) => m.memberId === 'm3')?.link).toEqual(
                { path: 'passive', endpoint: null, latestHandshakeAt: null }
            )
        })

        it('reports a relayed peer as relay, never as a healthy direct link', async () => {
            const { service, mesh } = setup()
            vi.mocked(mesh.status).mockResolvedValue({
                ...doorStatus,
                peers: [
                    {
                        nodeId: 'm2',
                        meshAddress: '100.88.0.2',
                        endpoint: '100.88.0.9:41234',
                        latestHandshakeAt: HANDSHAKE,
                        relayed: true,
                    },
                ],
            })

            const { mesh: view } = await run(service.getState())

            expect(view.members.find((m) => m.memberId === 'm2')?.link).toEqual(
                {
                    path: 'relay',
                    // The handshake is with the relay's endpoint, so the detail is not proof of an end-to-end path.
                    endpoint: '100.88.0.9:41234',
                    latestHandshakeAt: new Date(HANDSHAKE).toISOString(),
                }
            )
        })

        it("reads the agent's explicit relayed path, not only the older boolean", async () => {
            const { service, mesh } = setup()
            vi.mocked(mesh.status).mockResolvedValue({
                ...doorStatus,
                peers: [
                    {
                        nodeId: 'm2',
                        meshAddress: '100.88.0.2',
                        endpoint: '100.88.0.9:41234',
                        latestHandshakeAt: HANDSHAKE,
                        path: 'relayed',
                    },
                ],
            })

            const { mesh: view } = await run(service.getState())

            expect(
                view.members.find((m) => m.memberId === 'm2')?.link.path
            ).toBe('relay')
        })

        it('marks a member it has not heard from as stale and reports the roster freshness', async () => {
            const { service, mesh } = setup()
            const heardAt = Date.now() - 5_000
            vi.mocked(mesh.view).mockResolvedValue({
                ...doorView,
                agents: doorView.agents.map((agent) =>
                    agent.nodeId === 'm2'
                        ? { ...agent, lastSeenAt: heardAt }
                        : agent
                ),
            })

            const { mesh: view } = await run(service.getState())

            expect(view.members.find((m) => m.memberId === 'm2')).toMatchObject(
                {
                    lastSeenAt: new Date(heardAt).toISOString(),
                    stale: false,
                }
            )
            // m3 was listed but has never answered this agent: stale, and never given a timestamp.
            expect(view.members.find((m) => m.memberId === 'm3')).toMatchObject(
                { lastSeenAt: null, stale: true }
            )
            expect(view.lastGossipAt).toBe(new Date(heardAt).toISOString())
            expect(view.health).toBe('degraded')
        })

        it('reports the mesh as unavailable when the agent does not answer at all', async () => {
            const { service, mesh } = setup()
            vi.mocked(mesh.status).mockResolvedValue(null)
            vi.mocked(mesh.view).mockResolvedValue(null)

            const { mesh: view } = await run(service.getState())

            expect(view).toMatchObject({
                available: false,
                health: 'unavailable',
                members: [],
                lastGossipAt: null,
                lastError: "This node's mesh agent did not answer.",
            })
        })

        it('reports a healthy mesh when every member answered recently', async () => {
            const { service, mesh } = setup()
            vi.mocked(mesh.view).mockResolvedValue({
                ...doorView,
                agents: doorView.agents.map((agent) => ({
                    ...agent,
                    lastSeenAt: Date.now(),
                })),
            })

            const { mesh: view } = await run(service.getState())

            expect(view.health).toBe('healthy')
        })

        it('does not call a stale handshake a live direct link', async () => {
            const { service, mesh } = setup()
            vi.mocked(mesh.status).mockResolvedValue({
                ...doorStatus,
                peers: [
                    {
                        nodeId: 'm2',
                        meshAddress: '100.88.0.2',
                        endpoint: '198.51.100.2:51820',
                        // One millisecond past the agent's 180 s freshness window.
                        latestHandshakeAt: Date.now() - 180_001,
                    },
                ],
            })

            const { mesh: view } = await run(service.getState())

            expect(
                view.members.find((m) => m.memberId === 'm2')?.link.path
            ).toBe('trying')
        })

        it('leaves what the door cannot answer null or empty, never fabricated', async () => {
            const { mesh } = await run(setup().service.getState())
            expect(mesh.clusterId).toBeNull()
            expect(mesh.cidr).toBeNull()
            expect(mesh.doors).toEqual([])
            expect(mesh.lastGossipAt).toBeNull()
            expect(mesh.lastError).toBeNull()
            expect(mesh.address).toBe('100.88.0.1')
            expect(mesh.listenPort).toBe(51_820)
            expect(mesh.interfaceUp).toBe(true)
        })

        it('reports no mesh when the node has no new agent, instead of inventing one', async () => {
            const { service, mesh } = setup()
            vi.mocked(mesh.status).mockResolvedValue(null)
            vi.mocked(mesh.view).mockResolvedValue(null)
            const { mesh: view } = await run(service.getState())
            expect(view.available).toBe(false)
            expect(view.members).toEqual([])
            expect(view.lastError).toMatch(/did not answer/)
        })

        it('takes the public join path from the active provider', async () => {
            const { service } = setup({
                ...defaultIngressLanes(),
                public: { ...tunnelInput, acknowledgedInboundPorts: false },
            })
            const state = await run(service.getState())
            expect(
                state.entryPoints.points.find(
                    (point) => point.kind === 'public'
                )
            ).toMatchObject({ via: 'Test Tunnel', available: true })
        })
    })

    describe('update', () => {
        it('provisions the new edge BEFORE the lanes name it', async () => {
            const { service, order, refresher } = setup()
            await run(service.update({ public: tunnelInput }))
            expect(order).toEqual([
                `provision:${TEST_TUNNEL_ID}`,
                `setLanes:${TEST_TUNNEL_ID}`,
            ])
            expect(refresher.refresh).toHaveBeenCalled()
        })

        it('leaves the lanes untouched when the new edge cannot be provisioned', async () => {
            const { service, tunnel, lanesService } = setup()
            vi.mocked(tunnel.provision).mockReturnValueOnce(
                Effect.fail(new Error('account refused'))
            )
            await expect(
                run(service.update({ public: tunnelInput }))
            ).rejects.toThrow('account refused')
            expect(lanesService.setLanes).not.toHaveBeenCalled()
        })

        it('switches providers new-first, old-last', async () => {
            const { service, order } = setup({
                ...defaultIngressLanes(),
                public: { ...tunnelInput, acknowledgedInboundPorts: false },
            })
            await run(
                service.update({
                    public: {
                        provider: 'direct',
                        domain: 'apps.example.com',
                        acknowledgedInboundPorts: true,
                    },
                })
            )
            expect(order).toEqual(['setLanes:direct', 'teardown:test-tunnel'])
        })

        it("still turns the public lane off when the old edge's provider is unreachable", async () => {
            const { service, tunnel, getLanes } = setup({
                ...defaultIngressLanes(),
                public: { ...tunnelInput, acknowledgedInboundPorts: false },
            })
            vi.mocked(tunnel.teardown).mockReturnValueOnce(
                Effect.fail(new Error('provider down'))
            )
            await run(service.update({ public: null }))
            expect(getLanes().public).toBeNull()
        })

        it('pauses without calling the provider, so the tunnel and connector stay', async () => {
            const { service, tunnel, order, dns, getLanes } = setup({
                ...defaultIngressLanes(),
                public: { ...tunnelInput, acknowledgedInboundPorts: false },
            })
            await run(service.update({ public: { action: 'pause' } }))
            expect(order).toEqual([`setLanes:${TEST_TUNNEL_ID}`])
            expect(tunnel.teardown).not.toHaveBeenCalled()
            expect(getLanes().public).toMatchObject({
                enabled: false,
                provider: TEST_TUNNEL_ID,
                domain: 'apps.example.com',
            })
            // Its names go away: a record pointing at a tunnel with no route is a false green.
            expect(dns.removeRecords).toHaveBeenCalledWith(
                '*.apps.example.com',
                'acc-1'
            )
            expect(dns.reconcile).toHaveBeenCalledWith([])
        })

        it('resumes the configured lane and re-converges its records', async () => {
            const { service, tunnel, order, dns, getLanes } = setup({
                ...defaultIngressLanes(),
                public: {
                    ...tunnelInput,
                    acknowledgedInboundPorts: false,
                    enabled: false,
                },
            })
            await run(service.update({ public: { action: 'resume' } }))
            expect(order).toEqual([
                `provision:${TEST_TUNNEL_ID}`,
                `setLanes:${TEST_TUNNEL_ID}`,
            ])
            expect(tunnel.teardown).not.toHaveBeenCalled()
            expect(getLanes().public?.enabled).toBe(true)
            expect(dns.reconcile).toHaveBeenCalledWith([
                expect.objectContaining({
                    lane: 'public',
                    name: '*.apps.example.com',
                }),
            ])
        })

        it('refuses to pause or resume a lane that does not exist', async () => {
            const { service, lanesService } = setup()
            await expect(
                run(service.update({ public: { action: 'pause' } }))
            ).rejects.toThrow(/no public lane to pause/)
            await expect(
                run(service.update({ public: { action: 'resume' } }))
            ).rejects.toThrow(/no public lane to resume/)
            expect(lanesService.setLanes).not.toHaveBeenCalled()
        })

        it("refuses an inbound edge without the operator's acknowledgement", async () => {
            const { service, lanesService } = setup()
            await expect(
                run(
                    service.update({
                        public: {
                            provider: 'direct',
                            domain: 'apps.example.com',
                        },
                    })
                )
            ).rejects.toThrow(/acknowledgedInboundPorts/)
            expect(lanesService.setLanes).not.toHaveBeenCalled()
        })

        it('refuses options the provider does not declare, and missing required ones', async () => {
            const { service } = setup()
            await expect(
                run(
                    service.update({
                        public: {
                            ...tunnelInput,
                            options: { account: 'a', bogus: true },
                        },
                    })
                )
            ).rejects.toThrow(/bogus/)
            await expect(
                run(service.update({ public: { ...tunnelInput, options: {} } }))
            ).rejects.toThrow(/Account/)
        })

        it("keeps the provider's options when only the domain changes", async () => {
            const { service, getLanes } = setup({
                ...defaultIngressLanes(),
                public: { ...tunnelInput, acknowledgedInboundPorts: false },
            })
            await run(
                service.update({
                    public: {
                        provider: TEST_TUNNEL_ID,
                        domain: 'new.example.com',
                    },
                })
            )
            expect(getLanes().public).toMatchObject({
                domain: 'new.example.com',
                options: { account: 'acc-1' },
            })
        })

        it('removes the DNS record of a domain the edge no longer serves', async () => {
            const { service, dns } = setup({
                ...defaultIngressLanes(),
                public: { ...tunnelInput, acknowledgedInboundPorts: false },
            })
            await run(
                service.update({
                    public: {
                        provider: TEST_TUNNEL_ID,
                        domain: 'new.example.com',
                    },
                })
            )
            expect(dns.removeRecords).toHaveBeenCalledWith(
                '*.apps.example.com',
                'acc-1'
            )
            expect(dns.reconcile).toHaveBeenCalledWith([
                expect.objectContaining({
                    lane: 'public',
                    name: '*.new.example.com',
                }),
            ])
        })

        it('enables the private lane without touching the public edge', async () => {
            const { service, tunnel, getLanes } = setup()
            await run(
                service.update({
                    private: { enabled: true, exposeOnLan: true },
                })
            )
            expect(getLanes().private).toEqual({
                enabled: true,
                domain: 'deployer.internal',
                exposeOnLan: true,
            })
            expect(tunnel.provision).not.toHaveBeenCalled()
        })

        it("plans the private lane's A records from the nodes' overlay addresses only", async () => {
            const { service, dns } = setup({
                ...defaultIngressLanes(),
                private: {
                    enabled: true,
                    domain: 'deployer.example.com',
                    exposeOnLan: false,
                },
            })
            await run(service.reconcileDns())
            expect(dns.reconcile).toHaveBeenCalledWith([
                expect.objectContaining({
                    lane: 'private',
                    type: 'A',
                    contents: ['100.88.0.1', '100.88.0.2'],
                }),
            ])
        })
    })

    describe('teardownPublicEdge', () => {
        it('turns the lane off first, then tears the provider down and drops its records', async () => {
            const { service, order, dns, getLanes } = setup({
                ...defaultIngressLanes(),
                public: { ...tunnelInput, acknowledgedInboundPorts: false },
            })
            await run(service.teardownPublicEdge())
            // The connector must be gone before Cloudflare will delete its tunnel (1022).
            expect(order).toEqual(['setLanes:none', 'teardown:test-tunnel'])
            expect(getLanes().public).toBeNull()
            expect(dns.removeRecords).toHaveBeenCalledWith(
                '*.apps.example.com',
                'acc-1'
            )
        })

        it('restores the lane when the provider refuses, instead of orphaning the edge', async () => {
            const { service, tunnel, lanesService, getLanes } = setup({
                ...defaultIngressLanes(),
                public: { ...tunnelInput, acknowledgedInboundPorts: false },
            })
            vi.mocked(tunnel.teardown).mockReturnValueOnce(
                Effect.fail(new Error('provider down'))
            )
            const error = await failure(service.teardownPublicEdge())

            expect(error.kind).toBe('bad_gateway')
            expect(error.message).toMatch(/provider down/)
            // Off, then back: leaving it off would hide the tunnel that still exists.
            expect(lanesService.setLanes).toHaveBeenCalledTimes(2)
            expect(getLanes().public).not.toBeNull()
            // The reason stays on the lane after the toast is gone.
            const state = await run(service.getState())
            expect(state.edge.active?.status.detail).toMatch(/provider down/)
        })
    })

    describe('revokeMeshMember', () => {
        it('blocks the member through the node door', async () => {
            const { service, mesh } = setup()

            await run(service.revokeMeshMember('m2', 'decommissioned'))

            expect(mesh.blockNode).toHaveBeenCalledWith('m2')
        })

        it('reports an agent that stopped answering mid-revocation, instead of claiming it revoked', async () => {
            const { service, mesh } = setup()
            vi.mocked(mesh.blockNode).mockResolvedValueOnce(null)

            const error = await failure(
                service.revokeMeshMember('m2', 'decommissioned')
            )

            expect(error.kind).toBe('dependency_missing')
            expect(error.message).toMatch(/did not answer/)
        })

        it('refuses to revoke the node answering, and unknown members', async () => {
            const { service } = setup()
            await expect(
                run(service.revokeMeshMember('m1', 'x'))
            ).rejects.toThrow(/cannot revoke itself/)
            await expect(
                run(service.revokeMeshMember('m9', 'x'))
            ).rejects.toThrow(/No mesh member/)
        })

        it('reports the missing agent rather than a revocation nobody performed', async () => {
            const { service, mesh } = setup()
            vi.mocked(mesh.view).mockResolvedValue(null)
            await expect(
                run(service.revokeMeshMember('m2', 'x'))
            ).rejects.toThrow(/did not answer/)
        })
    })
})
