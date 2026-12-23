import { Cause, Context, Effect, Exit } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type { PublicLane } from '@deployer/contracts-entities/entities/ingress/index'
import type { EffectHostShape } from '@deployer/nest-effect'
import type { EdgeContext } from '@deployer/shared/core/modules/edge/edge-provider'
import {
    EdgeStateStore,
    type EdgeStateStoreShape,
} from '@deployer/shared/core/modules/edge/edge-state.store'

import {
    MESH_GATEWAY_EDGE_ID,
    MeshGatewayEdge,
    MeshGatewayEdgeProvider,
    declaredGatewayAddress,
    meshGatewayDnsName,
    selectGatewayMembers,
} from './mesh-gateway.edge-provider'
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
    type MeshGatewayAgentProbe,
    type MeshGatewayAgentShape,
    type MeshGatewayDnsInspectResult,
    type MeshGatewayDnsPublishInput,
    type MeshGatewayDnsShape,
    type MeshGatewayMember,
    type MeshGatewayMembersShape,
    type MeshGatewayRoutePlan,
    type MeshGatewayRoutesInspectResult,
    type MeshGatewayRoutesShape,
} from './mesh-gateway.ports'

const LANE_DOMAIN = 'apps.example.com'

const lane = (domain = LANE_DOMAIN): PublicLane => ({
    enabled: true,
    provider: MESH_GATEWAY_EDGE_ID,
    domain,
    acknowledgedInboundPorts: true,
    options: {},
})

/** Caller-supplied ctx.nodes is deliberately empty: selection comes from the member directory. */
const ctx = (domain = LANE_DOMAIN): EdgeContext => ({
    lane: lane(domain),
    ingressTarget: 'http://deployer-traefik:8002',
    nodes: [],
    resourceName: 'deployer-stack',
})

const gatewayA: MeshGatewayMember = {
    nodeId: 'node-gw-a',
    labels: { 'deployer.edge': 'gateway' },
    publicAddress: '203.0.113.10',
    addressKind: 'ip',
}
const gatewayB: MeshGatewayMember = {
    nodeId: 'node-gw-b',
    labels: { 'deployer.edge': 'gateway' },
    publicAddress: 'https://203.0.113.11/path',
    addressKind: 'ip',
}
const homeNode: MeshGatewayMember = {
    nodeId: 'node-home',
    labels: { 'deployer.edge': 'worker' },
    publicAddress: '198.51.100.7',
    addressKind: 'ip',
}

const healthyProbe = (
    nodeId: string,
    overlayAddress = `10.42.0.${nodeId.endsWith('a') ? '1' : '2'}`
): MeshGatewayAgentProbe => ({
    nodeId,
    present: true,
    reachable: true,
    overlayAddress,
    lastSeenAt: Date.now(),
    detail: null,
})

class FakeMembers implements MeshGatewayMembersShape {
    calls = 0
    failure: unknown = null
    constructor(public members: readonly MeshGatewayMember[]) {}
    list(): ReturnType<MeshGatewayMembersShape['list']> {
        this.calls += 1
        return this.failure !== null
            ? Effect.fail(this.failure)
            : Effect.succeed(this.members)
    }
}

class FakeAgent implements MeshGatewayAgentShape {
    probes: string[] = []
    results = new Map<string, MeshGatewayAgentProbe>()
    failure: unknown = null
    probe(nodeId: string): ReturnType<MeshGatewayAgentShape['probe']> {
        this.probes.push(nodeId)
        if (this.failure !== null) return Effect.fail(this.failure)
        const result =
            this.results.get(nodeId) ??
            (nodeId.startsWith('node-gw')
                ? healthyProbe(nodeId)
                : {
                      nodeId,
                      present: false,
                      reachable: false,
                      overlayAddress: null,
                      lastSeenAt: null,
                      detail: 'not a gateway',
                  })
        return Effect.succeed(result)
    }
}

class FakeDns implements MeshGatewayDnsShape {
    records = new Map<string, Set<string>>()
    publishCalls: MeshGatewayDnsPublishInput[] = []
    inspectCalls: MeshGatewayDnsPublishInput[] = []
    removeCalls: { name: string; domain: string }[] = []
    createCalls = 0
    failure: unknown = null

    publish(
        input: MeshGatewayDnsPublishInput
    ): ReturnType<MeshGatewayDnsShape['publish']> {
        this.publishCalls.push(input)
        if (this.failure !== null) return Effect.fail(this.failure)
        const existing = this.records.get(input.name) ?? new Set<string>()
        const next = new Set<string>()
        for (const address of input.addresses) {
            if (existing.has(address)) {
                next.add(address)
                continue
            }
            this.createCalls += 1
            next.add(address)
        }
        this.records.set(input.name, next)
        return Effect.void
    }

    inspect(
        input: MeshGatewayDnsPublishInput
    ): ReturnType<MeshGatewayDnsShape['inspect']> {
        this.inspectCalls.push(input)
        if (this.failure !== null) return Effect.fail(this.failure)
        const current = this.records.get(input.name) ?? new Set<string>()
        const missing = input.addresses.filter(
            (address) => !current.has(address)
        )
        return Effect.succeed({
            ok: missing.length === 0 && current.size === input.addresses.length,
            missing,
            detail:
                missing.length === 0
                    ? null
                    : `Missing A ${input.name} → ${missing.join(', ')}.`,
        } satisfies MeshGatewayDnsInspectResult)
    }

    remove(input: {
        name: string
        domain: string
    }): ReturnType<MeshGatewayDnsShape['remove']> {
        this.removeCalls.push(input)
        if (this.failure !== null) return Effect.fail(this.failure)
        this.records.delete(input.name)
        return Effect.void
    }
}

class FakeRoutes implements MeshGatewayRoutesShape {
    active = new Map<string, MeshGatewayRoutePlan>()
    published: MeshGatewayRoutePlan[] = []
    inspected: MeshGatewayRoutePlan[] = []
    withdrawn: string[] = []
    routes = 2
    failure: unknown = null

    publish(
        input: MeshGatewayRoutePlan
    ): ReturnType<MeshGatewayRoutesShape['publish']> {
        this.published.push(input)
        if (this.failure !== null) return Effect.fail(this.failure)
        this.active.set(input.name, input)
        return Effect.succeed({ routes: this.routes })
    }

    inspect(
        input: MeshGatewayRoutePlan
    ): ReturnType<MeshGatewayRoutesShape['inspect']> {
        this.inspected.push(input)
        if (this.failure !== null) return Effect.fail(this.failure)
        return Effect.succeed({
            ok: true,
            routes: this.routes,
            detail: null,
        } satisfies MeshGatewayRoutesInspectResult)
    }

    withdraw(name: string): ReturnType<MeshGatewayRoutesShape['withdraw']> {
        this.withdrawn.push(name)
        if (this.failure !== null) return Effect.fail(this.failure)
        this.active.delete(name)
        return Effect.void
    }
}

function setup(
    over: {
        members?: readonly MeshGatewayMember[]
        agent?: FakeAgent
        dns?: FakeDns
        routes?: FakeRoutes
    } = {}
) {
    let state: unknown = null
    let writeCalls = 0
    let failWriteOnCall: number | null = null
    const store = {
        read: vi.fn((_id: string, _schema: unknown) => Effect.succeed(state)),
        write: vi.fn((_id: string, _schema: unknown, value: unknown) => {
            writeCalls += 1
            if (failWriteOnCall === writeCalls) {
                return Effect.fail(new Error('state write failed'))
            }
            state = value
            return Effect.succeed(value)
        }),
        clear: vi.fn(() => {
            state = null
            return Effect.void
        }),
    } as unknown as EdgeStateStoreShape
    const members = new FakeMembers(
        over.members ?? [gatewayA, gatewayB, homeNode]
    )
    const agent = over.agent ?? new FakeAgent()
    const dns = over.dns ?? new FakeDns()
    const routes = over.routes ?? new FakeRoutes()
    const implementation = new MeshGatewayEdge.live()
    const world = <A, E, R>(
        effect: Effect.Effect<A, E, R>
    ): Effect.Effect<A, E> =>
        effect.pipe(
            Effect.provideService(MeshGatewayEdge, implementation),
            Effect.provideService(MeshGatewayMembersPort, members),
            Effect.provideService(MeshGatewayAgentPort, agent),
            Effect.provideService(MeshGatewayDnsPort, dns),
            Effect.provideService(MeshGatewayRoutesPort, routes),
            Effect.provideService(EdgeStateStore, store)
        ) as Effect.Effect<A, E>
    const edge = provideTo(implementation, (effect) => world(effect))
    const appContext = Context.make(MeshGatewayEdge, implementation).pipe(
        Context.add(MeshGatewayMembersPort, members),
        Context.add(MeshGatewayAgentPort, agent),
        Context.add(MeshGatewayDnsPort, dns),
        Context.add(MeshGatewayRoutesPort, routes),
        Context.add(EdgeStateStore, store)
    )
    const host = {
        context: () => Promise.resolve(appContext),
    } as unknown as EffectHostShape
    const provider = new MeshGatewayEdgeProvider.live(host)
    return {
        edge,
        provider,
        members,
        agent,
        dns,
        routes,
        store,
        getState: () => state,
        failNextWrite: () => {
            failWriteOnCall = writeCalls + 1
        },
    }
}

const refusalOf = async (
    effect: Effect.Effect<unknown, unknown>
): Promise<MeshGatewayRefused> => {
    const exit = await Effect.runPromiseExit(effect)
    expect(Exit.isFailure(exit)).toBe(true)
    if (!Exit.isFailure(exit)) throw new Error('expected failure')
    const error = Cause.squash(exit.cause)
    expect(error).toBeInstanceOf(MeshGatewayRefused)
    return error as MeshGatewayRefused
}

describe('MeshGatewayEdge', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('is an inbound edge that publishes :80/:443 and needs inbound-port acknowledgement', () => {
        const { provider } = setup()
        expect(provider.descriptor).toMatchObject({
            id: MESH_GATEWAY_EDGE_ID,
            kind: 'inbound',
            opensInboundPorts: true,
            usesProviderAccount: false,
            servesHttps: true,
            options: [],
        })
        expect(provider.ingress(lane())).toEqual({
            publishedPorts: [
                { published: 80, entrypoint: 'public' },
                { published: 443, entrypoint: 'public-tls' },
            ],
            tls: 'acme',
            publishOnlyOn: {
                label: 'deployer.edge',
                value: 'gateway',
            },
        })
    })

    it('selects only members labelled deployer.edge=gateway with a declared IPv4', () => {
        expect(
            selectGatewayMembers([homeNode, gatewayB, gatewayA]).map(
                (member) => member.nodeId
            )
        ).toEqual(['node-gw-a', 'node-gw-b'])
        expect(declaredGatewayAddress(gatewayA)).toBe('203.0.113.10')
        expect(declaredGatewayAddress(gatewayB)).toBe('203.0.113.11')
        expect(
            declaredGatewayAddress({
                ...gatewayA,
                publicAddress: 'gw.example.com',
                addressKind: 'hostname',
            })
        ).toBeNull()
    })

    it('publishes DNS and overlay routes for gateway members only and ignores non-gateways', async () => {
        const { edge, agent, dns, routes, getState } = setup()
        await Effect.runPromise(edge.publish(ctx()))

        expect(agent.probes).toEqual(['node-gw-a', 'node-gw-b'])
        expect(dns.publishCalls).toEqual([
            {
                name: meshGatewayDnsName(LANE_DOMAIN),
                domain: LANE_DOMAIN,
                addresses: ['203.0.113.10', '203.0.113.11'],
            },
        ])
        expect(routes.published).toHaveLength(1)
        expect(routes.published[0]).toMatchObject({
            name: 'deployer-stack',
            domain: LANE_DOMAIN,
            ingressTarget: 'http://deployer-traefik:8002',
        })
        expect(routes.published[0]?.gateways.map((g) => g.nodeId)).toEqual([
            'node-gw-a',
            'node-gw-b',
        ])
        expect(getState()).toEqual({
            domain: LANE_DOMAIN,
            dnsName: `*.${LANE_DOMAIN}`,
            gateways: [
                {
                    nodeId: 'node-gw-a',
                    address: '203.0.113.10',
                    overlayAddress: '10.42.0.1',
                },
                {
                    nodeId: 'node-gw-b',
                    address: '203.0.113.11',
                    overlayAddress: '10.42.0.2',
                },
            ],
        })
    })

    it('returns A records for the gateways declared addresses only', async () => {
        const { edge } = setup()
        await expect(
            Effect.runPromise(edge.dnsRecords(ctx()))
        ).resolves.toEqual([
            {
                name: `*.${LANE_DOMAIN}`,
                type: 'A',
                contents: ['203.0.113.10', '203.0.113.11'],
                proxied: false,
                preferredAccountId: null,
            },
        ])
    })

    it('reports healthy only after real agent, overlay, DNS and route checks', async () => {
        const { edge, agent, dns, routes } = setup()
        await Effect.runPromise(edge.publish(ctx()))
        const health = await Effect.runPromise(edge.health(ctx()))
        expect(health).toMatchObject({
            addresses: ['203.0.113.10', '203.0.113.11'],
            dnsName: `*.${LANE_DOMAIN}`,
            routes: 2,
        })
        expect(health.gateways.map((g) => g.overlayAddress)).toEqual([
            '10.42.0.1',
            '10.42.0.2',
        ])
        expect(agent.probes).toEqual([
            'node-gw-a',
            'node-gw-b',
            'node-gw-a',
            'node-gw-b',
        ])
        expect(dns.inspectCalls).toHaveLength(1)
        expect(routes.inspected).toHaveLength(1)

        const status = await Effect.runPromise(edge.status(ctx()))
        expect(status).toMatchObject({
            provisioned: true,
            health: 'healthy',
            detail: null,
        })
        expect(status.facts.map((fact) => fact.label)).toEqual([
            'Gateways',
            'Public addresses',
            'Overlay',
            'DNS',
            'Routes',
        ])
        expect(status.resources.map((resource) => resource.id)).toEqual([
            'node-gw-a',
            'node-gw-b',
        ])
    })

    it('reports down, not healthy, before the edge is published', async () => {
        const { edge } = setup()
        const status = await Effect.runPromise(edge.status(ctx()))
        expect(status.provisioned).toBe(false)
        expect(status.health).toBe('down')
        expect(status.detail).toMatch(/deployer\.edge=gateway/)
    })

    it('refuses with a typed refusal when no member is labelled gateway', async () => {
        const { edge, dns, routes, store } = setup({
            members: [homeNode],
        })
        const error = await refusalOf(edge.publish(ctx()))
        expect(error.code).toBe('gateway_members_missing')
        expect(error.dependency).toBe('gateway-members')
        expect(error.manualPath).toBe(MESH_GATEWAY_MANUAL_PATHS.members)
        expect(dns.publishCalls).toHaveLength(0)
        expect(routes.published).toHaveLength(0)
        expect(store.write).not.toHaveBeenCalled()

        const dnsError = await refusalOf(edge.dnsRecords(ctx()))
        expect(dnsError.dependency).toBe('gateway-members')
    })

    it('refuses a gateway with no declared public IPv4 address', async () => {
        const { edge, dns } = setup({
            members: [
                { ...gatewayA, publicAddress: null, addressKind: null },
                gatewayB,
            ],
        })
        const error = await refusalOf(edge.publish(ctx()))
        expect(error.code).toBe('declared_address_missing')
        expect(error.dependency).toBe('declared-address')
        expect(error.reason).toContain('node-gw-a')
        expect(error.manualPath).toBe(MESH_GATEWAY_MANUAL_PATHS.address)
        expect(dns.publishCalls).toHaveLength(0)
    })

    it('refuses a hostname declared address because A records need IPv4', async () => {
        const { edge } = setup({
            members: [
                {
                    ...gatewayA,
                    publicAddress: 'vps.example.com',
                    addressKind: 'hostname',
                },
            ],
        })
        const error = await refusalOf(edge.dnsRecords(ctx()))
        expect(error.dependency).toBe('declared-address')
        expect(error.manualPath).toBe(MESH_GATEWAY_MANUAL_PATHS.address)
    })

    it('refuses when a gateway agent does not answer', async () => {
        const agent = new FakeAgent()
        agent.results.set('node-gw-a', {
            nodeId: 'node-gw-a',
            present: true,
            reachable: false,
            overlayAddress: null,
            lastSeenAt: null,
            detail: 'node door did not answer',
        })
        const { edge, dns } = setup({ agent })
        const error = await refusalOf(edge.publish(ctx()))
        expect(error.code).toBe('agent_unavailable')
        expect(error.dependency).toBe('agent')
        expect(error.manualPath).toBe(MESH_GATEWAY_MANUAL_PATHS.agent)
        expect(dns.publishCalls).toHaveLength(0)
    })

    it('refuses when a gateway has no overlay address', async () => {
        const agent = new FakeAgent()
        agent.results.set('node-gw-a', healthyProbe('node-gw-a', ''))
        agent.results.set('node-gw-a', {
            ...healthyProbe('node-gw-a'),
            overlayAddress: null,
        })
        const { edge, dns } = setup({ agent })
        const error = await refusalOf(edge.publish(ctx()))
        expect(error.code).toBe('overlay_unavailable')
        expect(error.dependency).toBe('overlay')
        expect(error.manualPath).toBe(MESH_GATEWAY_MANUAL_PATHS.overlay)
        expect(dns.publishCalls).toHaveLength(0)
    })

    it('refuses publish when DNS is missing and names the dependency and manual path', async () => {
        const dns = new FakeDns()
        dns.failure = new Error('no DNS provider configured')
        const { edge, routes, store } = setup({ dns })
        const error = await refusalOf(edge.publish(ctx()))
        expect(error.code).toBe('dns_unavailable')
        expect(error.dependency).toBe('dns')
        expect(error.manualPath).toBe(
            meshGatewayDnsManualPath(`*.${LANE_DOMAIN}`, [
                '203.0.113.10',
                '203.0.113.11',
            ])
        )
        expect(routes.published).toHaveLength(0)
        expect(store.write).not.toHaveBeenCalled()
    })

    it('never reports healthy when DNS records are missing', async () => {
        const { edge, dns } = setup()
        await Effect.runPromise(edge.publish(ctx()))
        dns.records.clear()
        const error = await refusalOf(edge.health(ctx()))
        expect(error.code).toBe('dns_records_missing')
        expect(error.dependency).toBe('dns')
        expect(error.manualPath).toContain(`A *.${LANE_DOMAIN}`)
    })

    it('refuses when route source dependency fails during health', async () => {
        const routes = new FakeRoutes()
        const { edge } = setup({ routes })
        await Effect.runPromise(edge.publish(ctx()))
        routes.failure = new Error('route source unavailable')
        const error = await refusalOf(edge.health(ctx()))
        expect(error.dependency).toBe('route-source')
        expect(error.manualPath).toBe(MESH_GATEWAY_MANUAL_PATHS.route)
    })

    it('tears down DNS, routes and state, and is idempotent', async () => {
        const { edge, dns, routes, store, getState } = setup()
        await Effect.runPromise(edge.publish(ctx()))
        await Effect.runPromise(edge.teardown())
        expect(dns.removeCalls).toEqual([
            { name: `*.${LANE_DOMAIN}`, domain: LANE_DOMAIN },
        ])
        expect(routes.withdrawn).toEqual([`*.${LANE_DOMAIN}`])
        expect(store.clear).toHaveBeenCalledTimes(1)
        expect(getState()).toBeNull()

        await Effect.runPromise(edge.teardown())
        expect(dns.removeCalls).toHaveLength(1)
        expect(routes.withdrawn).toHaveLength(1)
        expect(store.clear).toHaveBeenCalledTimes(1)
    })

    it('refuses teardown with a typed DNS refusal and keeps state for retry', async () => {
        const { edge, dns, getState } = setup()
        await Effect.runPromise(edge.publish(ctx()))
        dns.failure = new Error('DNS provider gone')
        const error = await refusalOf(edge.teardown())
        expect(error.dependency).toBe('dns')
        expect(error.manualPath).toContain(`A *.${LANE_DOMAIN}`)
        expect(getState()).not.toBeNull()
    })

    it('publish is idempotent: repeated publish creates no duplicate DNS records', async () => {
        const { edge, dns, routes, getState } = setup()
        await Effect.runPromise(edge.publish(ctx()))
        const firstState = getState()
        await Effect.runPromise(edge.publish(ctx()))
        expect(getState()).toEqual(firstState)
        expect(dns.publishCalls).toHaveLength(2)
        expect(dns.createCalls).toBe(2)
        expect([...(dns.records.get(`*.${LANE_DOMAIN}`) ?? [])]).toEqual([
            '203.0.113.10',
            '203.0.113.11',
        ])
        expect(routes.published).toHaveLength(2)
        expect(routes.published[0]).toEqual(routes.published[1])
    })

    it('replaces the previous DNS wildcard when the lane domain changes', async () => {
        const { edge, dns, routes } = setup()
        await Effect.runPromise(edge.publish(ctx('old.example.com')))
        await Effect.runPromise(edge.publish(ctx('new.example.com')))
        expect(dns.removeCalls).toEqual([
            { name: '*.old.example.com', domain: 'old.example.com' },
        ])
        expect(dns.records.has('*.old.example.com')).toBe(false)
        expect([...(dns.records.get('*.new.example.com') ?? [])]).toEqual([
            '203.0.113.10',
            '203.0.113.11',
        ])
        expect(routes.published.map((plan) => plan.domain)).toEqual([
            'old.example.com',
            'new.example.com',
        ])
    })

    it('rolls back DNS and clears state when route publish fails after DNS', async () => {
        const { edge, dns, routes, getState } = setup()
        routes.failure = new Error('route publish failed')
        const error = await refusalOf(edge.publish(ctx()))
        expect(error).toMatchObject({
            code: 'route_source_unavailable',
            dependency: 'route-source',
        })
        expect(error.manualPath).toBe(MESH_GATEWAY_MANUAL_PATHS.route)
        expect(error.reason).toContain('route publish failed')
        expect(dns.records.has(`*.${LANE_DOMAIN}`)).toBe(false)
        expect(dns.removeCalls).toEqual([
            { name: `*.${LANE_DOMAIN}`, domain: LANE_DOMAIN },
        ])
        expect(routes.active.size).toBe(0)
        expect(getState()).toBeNull()
    })

    it('restores the previous DNS set and state when a later route publish fails', async () => {
        const { edge, members, dns, routes, getState, store } = setup()
        await Effect.runPromise(edge.publish(ctx()))
        const publishedState = getState()
        expect([...(dns.records.get(`*.${LANE_DOMAIN}`) ?? [])].sort()).toEqual(
            ['203.0.113.10', '203.0.113.11']
        )

        members.members = [gatewayA]
        routes.failure = new Error('route publish failed')
        const error = await refusalOf(edge.publish(ctx()))
        expect(error).toMatchObject({
            code: 'route_source_unavailable',
            dependency: 'route-source',
        })
        expect([...(dns.records.get(`*.${LANE_DOMAIN}`) ?? [])].sort()).toEqual(
            ['203.0.113.10', '203.0.113.11']
        )
        expect(getState()).toEqual(publishedState)
        expect(store.clear).not.toHaveBeenCalled()
    })

    it('keeps old DNS and state when a domain change fails after publishing the new DNS', async () => {
        const { edge, dns, routes, getState } = setup()
        await Effect.runPromise(edge.publish(ctx('old.example.com')))
        const oldState = getState()
        const oldRecords = [
            ...(dns.records.get('*.old.example.com') ?? []),
        ].sort()

        routes.failure = new Error('route publish failed')
        const error = await refusalOf(edge.publish(ctx('new.example.com')))
        expect(error).toMatchObject({
            code: 'route_source_unavailable',
            dependency: 'route-source',
        })
        expect(dns.records.has('*.new.example.com')).toBe(false)
        expect(
            [...(dns.records.get('*.old.example.com') ?? [])].sort()
        ).toEqual(oldRecords)
        expect(getState()).toEqual(oldState)
        expect(dns.removeCalls).toContainEqual({
            name: '*.new.example.com',
            domain: 'new.example.com',
        })
    })

    it('keeps old DNS and state when a domain change fails writing state after DNS publish', async () => {
        const { edge, dns, getState, failNextWrite } = setup()
        await Effect.runPromise(edge.publish(ctx('old.example.com')))
        const oldState = getState()
        const oldRecords = [
            ...(dns.records.get('*.old.example.com') ?? []),
        ].sort()

        failNextWrite()
        const error = await refusalOf(edge.publish(ctx('new.example.com')))
        expect(error).toMatchObject({
            code: 'state_unavailable',
            dependency: 'state',
        })
        expect(error.manualPath.length).toBeGreaterThan(0)
        expect(dns.records.has('*.new.example.com')).toBe(false)
        expect(
            [...(dns.records.get('*.old.example.com') ?? [])].sort()
        ).toEqual(oldRecords)
        expect(getState()).toEqual(oldState)
    })

    it('exposes the same behavior through the EdgeProvider adapter with host context', async () => {
        const { provider, dns } = setup()
        await Effect.runPromise(provider.provision(ctx()))
        expect(dns.publishCalls).toHaveLength(1)
        const status = await Effect.runPromise(provider.status(ctx()))
        expect(status).toMatchObject({ provisioned: true, health: 'healthy' })
        const join = provider.joinPath(ctx(), status)
        expect(join).toMatchObject({
            available: true,
            sources: 2,
            target: `https://api.${LANE_DOMAIN}`,
        })
        await Effect.runPromise(provider.teardown())
        expect(dns.removeCalls).toHaveLength(1)
    })
})
