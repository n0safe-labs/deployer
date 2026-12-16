import { describe, expect, it } from 'vitest'

import type { IngressState } from '@deployer/fleet-contracts'

import {
    classifyTunnelAccounts,
    deriveLaneState,
    doorFault,
    isEditableType,
    isStackTunnel,
    markDoorConflicts,
    providerStatus,
    toExposure,
    toNetworkCertificate,
    toNetworkDnsRecord,
    toNetworkDockerNetwork,
    toNetworkOverview,
    toNetworkTunnelDetail,
    unreadOverview,
    type DnsProviderRow,
} from './network-mappers'

type Lanes = IngressState['lanes']

/** The slice of an ingress state these mappers read, cast once. */
function ingress(options: {
    publicLane?: Lanes['public']
    privateEnabled?: boolean
    edgeServing?: boolean | null
    failure?: IngressState['failure']
}): IngressState {
    const edgeServing = options.edgeServing ?? null
    return {
        lanes: {
            entryPort: 80,
            private: {
                enabled: options.privateEnabled ?? false,
                domain: 'deployer.internal',
                exposeOnLan: false,
            },
            public: options.publicLane ?? null,
            consoleVisibility: 'private',
            surfaces: {
                console: { enabled: true, host: null, path: null },
                api: { host: null, path: null },
            },
        },
        exposure: {
            reachableOffMachine: false,
            reachableFromInternet: false,
            opensInboundPorts: false,
            usesProviderAccount: false,
            reachableOnLan: false,
        },
        domains: {
            local: 'deployer.localhost',
            private: null,
            public: options.publicLane?.domain ?? null,
        },
        consoleUrls: {
            local: 'http://web.deployer.localhost',
            private: null,
            public: null,
        },
        edge: {
            providers: [],
            active:
                edgeServing === null
                    ? null
                    : {
                          providerId: 'cloudflare-tunnel',
                          provider: null,
                          serving: edgeServing,
                          status: {
                              provisioned: true,
                              health: 'healthy',
                              detail: null,
                              facts: [],
                              resources: [
                                  {
                                      kind: 'tunnel',
                                      id: 'tun-1',
                                      accountId: 'acct-1',
                                  },
                              ],
                          },
                      },
        },
        dns: [],
        mesh: {
            available: false,
            clusterId: null,
            cidr: null,
            address: null,
            listenPort: null,
            interfaceUp: false,
            members: [],
            doors: [],
            lastGossipAt: null,
            lastError: null,
        },
        entryPoints: { joinable: false, preferred: null, points: [] },
        failure: options.failure ?? null,
    } as unknown as IngressState
}

const PUBLIC: NonNullable<Lanes['public']> = {
    provider: 'cloudflare-tunnel',
    domain: 'apps.example.com',
    acknowledgedInboundPorts: false,
    options: {},
}

describe('deriveLaneState', () => {
    it('always serves the local lane', () => {
        expect(deriveLaneState(ingress({}), 'local')).toBe('serving')
    })

    it('says off for a private lane that is switched off, serving when on', () => {
        expect(deriveLaneState(ingress({}), 'private')).toBe('off')
        expect(
            deriveLaneState(ingress({ privateEnabled: true }), 'private')
        ).toBe('serving')
    })

    it('tells a never configured public lane from a paused one', () => {
        expect(deriveLaneState(ingress({}), 'public')).toBe('notConfigured')
        expect(
            deriveLaneState(
                ingress({
                    publicLane: { ...PUBLIC, enabled: false },
                    edgeServing: false,
                }),
                'public'
            )
        ).toBe('paused')
    })

    it('does not call a public lane serving without an edge that says so', () => {
        const lane = { ...PUBLIC, enabled: true }
        expect(
            deriveLaneState(
                ingress({ publicLane: lane, edgeServing: true }),
                'public'
            )
        ).toBe('serving')
        expect(
            deriveLaneState(
                ingress({ publicLane: lane, edgeServing: false }),
                'public'
            )
        ).toBe('unverified')
        expect(deriveLaneState(ingress({ publicLane: lane }), 'public')).toBe(
            'unverified'
        )
    })

    it('treats a lane written before pause existed (no enabled flag) as configured and serving', () => {
        expect(
            deriveLaneState(
                ingress({ publicLane: PUBLIC, edgeServing: true }),
                'public'
            )
        ).toBe('serving')
    })
})

describe('doors', () => {
    const door = (
        port: number,
        state: 'running' | 'absent' | 'failed' = 'running'
    ) => ({
        lane: 'local' as const,
        container: `door-${String(port)}`,
        bindAddress: '127.0.0.1',
        port,
        state,
        detail: null,
    })

    it('marks two doors that claim the same address and port', () => {
        const marked = markDoorConflicts([door(80), door(80), door(81)])
        expect(marked.map((entry) => entry.conflict)).toEqual([
            true,
            true,
            false,
        ])
    })

    it('reports a fault only for a serving lane with a door that does not run', () => {
        const doors = markDoorConflicts([door(80, 'failed')])
        expect(doorFault('serving', doors)).toContain('127.0.0.1:80')
        expect(doorFault('off', doors)).toBeNull()
        expect(doorFault('serving', markDoorConflicts([door(80)]))).toBeNull()
    })
})

describe('toExposure', () => {
    it('says not checked, never no, when the edge cannot prove the public lane', () => {
        const state = ingress({
            publicLane: { ...PUBLIC, enabled: true },
        })
        const { rows } = toExposure(state)
        const internet = rows.find((row) => row.id === 'internet')
        expect(internet?.answer).toBe('notChecked')
        const account = rows.find((row) => row.id === 'providerAccount')
        expect(account?.answer).toBe('notChecked')
    })

    it('says paused for a paused lane and names what resuming restores', () => {
        const state = ingress({
            publicLane: { ...PUBLIC, enabled: false },
            edgeServing: false,
        })
        const { rows, summary } = toExposure(state)
        expect(rows.find((row) => row.id === 'internet')?.answer).toBe('paused')
        expect(summary).toContain('*.apps.example.com')
    })
})

describe('toNetworkOverview', () => {
    it('lists the lanes least exposed first and names the teardown when an edge exists', () => {
        const overview = toNetworkOverview(
            ingress({
                publicLane: { ...PUBLIC, enabled: true },
                edgeServing: true,
            }),
            new Date('2026-11-20T10:00:00.000Z')
        )
        expect(overview.lanes.map((lane) => lane.key)).toEqual([
            'local',
            'private',
            'public',
        ])
        expect(overview.teardown?.domain).toBe('apps.example.com')
        expect(overview.teardown?.resources).toEqual(['tun-1'])
        expect(overview.notChecked).toEqual([])
        expect(overview.lastFailure).toBeNull()
    })

    it('reports the last failed edge operation with the provider reason', () => {
        const overview = toNetworkOverview(
            ingress({
                publicLane: { ...PUBLIC, enabled: true },
                edgeServing: true,
                failure: {
                    operation: 'Tear down the public lane',
                    message: 'This tunnel has active connections',
                    at: '2026-11-27T20:32:00.000Z',
                },
            }),
            new Date('2026-11-20T10:00:00.000Z')
        )
        expect(overview.lastFailure).toEqual({
            operation: 'Tear down the public lane',
            message: 'This tunnel has active connections',
            at: '2026-11-27T20:32:00.000Z',
        })
    })

    it('empties every block and names the ingress when it could not be read', () => {
        const overview = unreadOverview(new Date('2026-11-20T10:00:00.000Z'))
        expect(overview.notChecked).toEqual(['ingress'])
        expect(overview.lanes).toEqual([])
        expect(overview.exposure).toBeNull()
        expect(overview.mesh).toBeNull()
    })
})

describe('DNS accounts and records', () => {
    const account = (
        overrides: Partial<DnsProviderRow> = {}
    ): DnsProviderRow => ({
        id: 'acct-1',
        name: 'Cloudflare',
        providerType: 'cloudflare',
        isActive: true,
        features: { dnsManagement: true, tunnelManagement: true },
        state: {
            status: 'ok',
            checkedAt: null,
            accountId: 'abc',
            tokenValid: true,
            error: null,
        },
        ...overrides,
    })

    it('calls an answered account with a rejected token degraded, not error', () => {
        expect(providerStatus(account())).toBe('connected')
        expect(
            providerStatus(
                account({
                    state: {
                        status: 'ok',
                        checkedAt: null,
                        accountId: null,
                        tokenValid: false,
                        error: null,
                    },
                })
            )
        ).toBe('degraded')
        expect(providerStatus(account({ isActive: false }))).toBe('inactive')
        expect(providerStatus(account({ state: null }))).toBe('unknown')
    })

    it('edits only the four record types the writer supports', () => {
        expect(isEditableType('A')).toBe(true)
        expect(isEditableType('TXT')).toBe(true)
        expect(isEditableType('MX')).toBe(false)
        expect(
            toNetworkDnsRecord({
                id: '1',
                type: 'MX',
                name: 'example.com',
                content: 'mail',
                ttl: 1,
            }).editable
        ).toBe(false)
    })

    it('reports no proxy flag for a TXT record', () => {
        expect(
            toNetworkDnsRecord({
                id: '1',
                type: 'TXT',
                name: 'example.com',
                content: 'v=spf1',
                ttl: 300,
                proxied: true,
            }).proxied
        ).toBeNull()
    })
})

describe('tunnels', () => {
    it('recognises the stack tunnel by id, and by account when the edge names one', () => {
        const resources = [
            { kind: 'tunnel', id: 'tun-1', accountId: 'acct-1' },
            { kind: 'tunnel', id: 'tun-2', accountId: null },
        ]
        expect(isStackTunnel(resources, 'acct-1', 'tun-1')).toBe(true)
        expect(isStackTunnel(resources, 'acct-2', 'tun-1')).toBe(false)
        expect(isStackTunnel(resources, 'acct-9', 'tun-2')).toBe(true)
        expect(isStackTunnel(resources, 'acct-1', 'tun-3')).toBe(false)
    })

    it('says why an account cannot run tunnels', () => {
        const row = (overrides: Partial<DnsProviderRow>): DnsProviderRow => ({
            id: 'a',
            name: 'A',
            providerType: 'cloudflare',
            isActive: true,
            features: { dnsManagement: true, tunnelManagement: true },
            state: null,
            ...overrides,
        })
        const { eligible, excluded } = classifyTunnelAccounts([
            row({ id: 'ok' }),
            row({ id: 'off', isActive: false }),
            row({ id: 'other', providerType: 'route53' }),
            row({
                id: 'nofeature',
                features: { dnsManagement: true, tunnelManagement: false },
            }),
        ])
        expect(eligible.map((entry) => entry.id)).toEqual(['ok'])
        expect(excluded.map((entry) => entry.providerId)).toEqual([
            'off',
            'other',
            'nofeature',
        ])
        expect(excluded.every((entry) => entry.reason !== '')).toBe(true)
    })
})

describe('certificates', () => {
    it('keeps a missing certificate honest: no dates, and the reason is carried', () => {
        const row = toNetworkCertificate({
            id: 'cert-1',
            projectDomainId: 'domain-1',
            host: 'app.example.com',
            status: 'missing',
            issuer: null,
            subject: null,
            notBefore: null,
            notAfter: null,
            lastError: 'connection refused',
            lastCheckedAt: '2026-01-01T00:00:00.000Z',
        })
        expect(row.status).toBe('missing')
        expect(row.notAfter).toBeNull()
        expect(row.lastError).toBe('connection refused')
    })
})

describe('tunnel detail mapper', () => {
    it('maps connectors, routes, health, traffic availability and per-source errors', () => {
        const detail = toNetworkTunnelDetail(
            {
                tunnel: {
                    id: 't1',
                    name: 'edge',
                    status: 'healthy',
                    createdAt: '2026-12-15T09:00:00.000Z',
                    connections: [
                        {
                            id: 'c1',
                            clientId: 'client-1',
                            coloName: 'AMS',
                            clientVersion: '2026.1',
                            isPendingReconnect: false,
                            openedAt: '2026-12-15T10:00:00.000Z',
                            originIp: '203.0.113.4',
                        },
                    ],
                },
                routes: [
                    {
                        hostname: 'app.example.com',
                        path: '/api',
                        service: 'http://web:3000',
                    },
                    {
                        hostname: null,
                        path: null,
                        service: 'http_status:404',
                    },
                ],
                routesError: null,
                health: {
                    status: 'healthy',
                    checkedAt: '2026-12-15T10:01:00.000Z',
                    connections: 1,
                    error: null,
                },
                traffic: {
                    available: false,
                    detail: 'No traffic counters',
                },
                notChecked: ['traffic'],
                error: null,
            },
            new Date('2026-12-15T10:02:00.000Z')
        )

        expect(detail.tunnel).toMatchObject({
            id: 't1',
            name: 'edge',
            status: 'healthy',
            connections: 1,
        })
        expect(detail.connectors[0]).toMatchObject({
            clientId: 'client-1',
            coloName: 'AMS',
        })
        expect(detail.routes).toEqual([
            {
                hostname: 'app.example.com',
                path: '/api',
                service: 'http://web:3000',
            },
            { hostname: null, path: null, service: 'http_status:404' },
        ])
        expect(detail.health).toMatchObject({
            status: 'healthy',
            connections: 1,
            error: null,
        })
        expect(detail.traffic.available).toBe(false)
        expect(detail.notChecked).toEqual(['traffic'])
        expect(detail.generatedAt).toBe('2026-12-15T10:02:00.000Z')
    })

    it('never invents a tunnel when the provider read failed, and carries its error', () => {
        const detail = toNetworkTunnelDetail({
            tunnel: null,
            routes: [],
            routesError: null,
            health: {
                status: 'unknown',
                checkedAt: '2026-12-15T10:01:00.000Z',
                connections: 0,
                error: 'upstream down',
            },
            traffic: { available: false, detail: 'No traffic counters' },
            notChecked: ['routes', 'connections', 'traffic'],
            error: 'upstream down',
        })
        expect(detail.tunnel).toBeNull()
        expect(detail.connectors).toEqual([])
        expect(detail.error).toBe('upstream down')
        expect(detail.health.error).toBe('upstream down')
    })
})

describe('docker network mapper', () => {
    it('projects runtime network fields with nullable subnet/gateway', () => {
        expect(
            toNetworkDockerNetwork({
                id: 'net-1',
                name: 'app-net',
                driver: 'bridge',
                scope: 'local',
                internal: false,
                attachable: true,
                subnet: '172.30.0.0/24',
                gateway: '172.30.0.1',
                containerIds: ['c1'],
                createdAt: '2026-12-15T10:00:00.000Z',
            })
        ).toEqual({
            id: 'net-1',
            name: 'app-net',
            driver: 'bridge',
            scope: 'local',
            internal: false,
            attachable: true,
            subnet: '172.30.0.0/24',
            gateway: '172.30.0.1',
            containerIds: ['c1'],
            createdAt: '2026-12-15T10:00:00.000Z',
        })
    })
})
