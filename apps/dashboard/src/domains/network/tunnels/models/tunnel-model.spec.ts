import { describe, expect, it } from 'vitest'

import type { NetworkLaneRecord, NetworkTunnel } from '@deployer/bff-contracts'

import {
    connectionsLabel,
    connectorLabel,
    connectorsSummary,
    groupPathOfRoute,
    healthSentence,
    hostUnderLane,
    orderTunnels,
    recordsOwned,
    recordTarget,
    removalImpact,
    routeHref,
    routesBehind,
    tunnelLabel,
    tunnelNotCheckedLabels,
    tunnelPhrase,
    tunnelRouteLabel,
    validateTunnelName,
} from './tunnel-model'

function tunnel(
    partial: Partial<NetworkTunnel> & { id: string }
): NetworkTunnel {
    return {
        name: partial.id,
        status: 'healthy',
        connections: 0,
        createdAt: null,
        usedByStack: false,
        ...partial,
    }
}

const lane = { hostname: '*.apps.example.com' }
const routes = [
    {
        serviceId: 's1',
        path: 'acme/web',
        host: 'web.apps.example.com',
        port: 80,
    },
    {
        serviceId: 's2',
        path: 'acme/shop/api',
        host: 'api.apps.example.com',
        port: 8080,
    },
    { serviceId: 's3', path: 'acme/docs', host: 'docs.other.com', port: 80 },
]
const records: NetworkLaneRecord[] = [
    {
        lane: 'public',
        name: '*.apps.example.com',
        type: 'CNAME',
        contents: ['abc.cfargotunnel.com'],
        status: 'synced',
        detail: null,
    },
    {
        lane: 'private',
        name: '*.mesh.example.internal',
        type: 'A',
        contents: ['10.0.0.1'],
        status: 'manual',
        detail: null,
    },
]

describe('tunnel names', () => {
    it('uses the name, or the start of the id when there is none', () => {
        expect(tunnelLabel({ id: 'abcdef123456', name: 'edge' })).toBe('edge')
        expect(tunnelLabel({ id: 'abcdef123456', name: null })).toBe(
            'Unnamed tunnel abcdef12'
        )
        expect(tunnelLabel({ id: 'abcdef123456', name: '  ' })).toBe(
            'Unnamed tunnel abcdef12'
        )
    })
    it('asks for the id to confirm a tunnel with no name', () => {
        expect(tunnelPhrase({ id: 'abcdef123456', name: 'edge' })).toBe('edge')
        expect(tunnelPhrase({ id: 'abcdef123456', name: null })).toBe(
            'abcdef123456'
        )
    })
})

describe('orderTunnels', () => {
    it('lists running tunnels first, then unknown, down and inactive', () => {
        const ordered = orderTunnels([
            tunnel({ id: 'z', status: 'inactive' }),
            tunnel({ id: 'a', status: 'down' }),
            tunnel({ id: 'b', status: 'healthy' }),
            tunnel({ id: 'c', status: 'healthy', usedByStack: true }),
            tunnel({ id: 'd', status: 'degraded' }),
            tunnel({ id: 'e', status: 'unknown' }),
        ])
        expect(ordered.map((entry) => entry.id)).toEqual([
            'c',
            'b',
            'd',
            'e',
            'a',
            'z',
        ])
    })
    it('breaks ties by name then id, and does not change its input', () => {
        const input = [
            tunnel({ id: '2', name: 'beta' }),
            tunnel({ id: '1', name: 'alpha' }),
            tunnel({ id: '0', name: 'alpha' }),
        ]
        expect(orderTunnels(input).map((entry) => entry.id)).toEqual([
            '0',
            '1',
            '2',
        ])
        expect(input.map((entry) => entry.id)).toEqual(['2', '1', '0'])
    })
})

describe('health sentences', () => {
    it('counts connections in the singular and the plural', () => {
        expect(connectionsLabel(0)).toBe('0 connections')
        expect(connectionsLabel(1)).toBe('1 connection')
        expect(connectionsLabel(4)).toBe('4 connections')
    })
    it('says what each state means', () => {
        expect(healthSentence({ status: 'healthy', connections: 4 })).toContain(
            'Healthy: 4 connections.'
        )
        expect(
            healthSentence({ status: 'degraded', connections: 1 })
        ).toContain('Degraded: 1 connection.')
        expect(healthSentence({ status: 'down', connections: 0 })).toBe(
            'Down: 0 connections. No connector is running, so the tunnel is not receiving traffic.'
        )
        expect(
            healthSentence({ status: 'inactive', connections: 0 })
        ).toContain('no connector has run it yet')
        expect(healthSentence({ status: 'unknown', connections: 2 })).toContain(
            'Not checked'
        )
    })
})

describe('hostUnderLane', () => {
    it('matches subdomains of a wildcard, not the bare domain or a lookalike', () => {
        expect(
            hostUnderLane('web.apps.example.com', '*.apps.example.com')
        ).toBe(true)
        expect(
            hostUnderLane('WEB.Apps.Example.com', '*.apps.example.com')
        ).toBe(true)
        expect(hostUnderLane('apps.example.com', '*.apps.example.com')).toBe(
            false
        )
        expect(hostUnderLane('notapps.example.com', '*.apps.example.com')).toBe(
            false
        )
        expect(hostUnderLane('docs.other.com', '*.apps.example.com')).toBe(
            false
        )
    })
    it('matches a plain domain and its subdomains', () => {
        expect(hostUnderLane('apps.example.com', 'apps.example.com')).toBe(true)
        expect(hostUnderLane('web.apps.example.com', 'apps.example.com')).toBe(
            true
        )
    })
    it('matches nothing without a lane hostname', () => {
        expect(hostUnderLane('web.apps.example.com', null)).toBe(false)
    })
})

describe('routesBehind', () => {
    it('gives the routes under the lane hostname, sorted by host, for the tunnel that carries the edge', () => {
        const result = routesBehind({ usedByStack: true }, lane, routes)
        expect(result.map((route) => route.host)).toEqual([
            'api.apps.example.com',
            'web.apps.example.com',
        ])
    })
    it('gives nothing for another tunnel, a missing lane or a lane with no hostname', () => {
        expect(routesBehind({ usedByStack: false }, lane, routes)).toEqual([])
        expect(routesBehind({ usedByStack: true }, null, routes)).toEqual([])
        expect(
            routesBehind({ usedByStack: true }, { hostname: null }, routes)
        ).toEqual([])
    })
})

describe('records and links', () => {
    it('gives the public lane records to the tunnel that carries it', () => {
        expect(
            recordsOwned({ usedByStack: true }, records).map(
                (record) => record.name
            )
        ).toEqual(['*.apps.example.com'])
        expect(recordsOwned({ usedByStack: false }, records)).toEqual([])
    })
    it('writes where a record points', () => {
        expect(
            recordTarget({ type: 'CNAME', contents: ['abc.cfargotunnel.com'] })
        ).toBe('CNAME abc.cfargotunnel.com')
        expect(recordTarget({ type: 'A', contents: [] })).toBe('—')
    })
    it('links a route to the routes view of its group', () => {
        expect(groupPathOfRoute({ path: 'acme/shop/api' })).toBe('acme/shop')
        expect(routeHref({ path: 'acme/shop/api' })).toBe(
            '/groups/acme/shop?net=routes&tab=network'
        )
        expect(routeHref({ path: 'api' })).toBe('/groups')
    })
})

describe('validateTunnelName', () => {
    it('accepts lowercase letters, digits and single dashes up to 63 characters', () => {
        expect(validateTunnelName('edge')).toBeUndefined()
        expect(validateTunnelName('my-tunnel-2')).toBeUndefined()
        expect(validateTunnelName('a'.repeat(63))).toBeUndefined()
    })
    it('refuses empty, too long, uppercase, spaces, doubled or edge dashes', () => {
        expect(validateTunnelName('')).toBe('Enter a name for the tunnel')
        expect(validateTunnelName('a'.repeat(64))).toBe(
            'Use 63 characters or fewer'
        )
        for (const bad of [
            'Edge',
            'my tunnel',
            'a--b',
            '-a',
            'a-',
            'a_b',
            'é',
        ]) {
            expect(validateTunnelName(bad)).toContain('lowercase letters')
        }
    })
    it('refuses a name already on the account', () => {
        expect(validateTunnelName('edge', ['edge'])).toBe(
            'A tunnel with this name already exists on this account'
        )
        expect(validateTunnelName('other', ['edge'])).toBeUndefined()
    })
})

describe('removalImpact', () => {
    it('asks for a plain confirm for a tunnel the platform does not use', () => {
        const impact = removalImpact(
            tunnel({ id: 'x', connections: 2 }),
            lane,
            records,
            routes
        )
        expect(impact.takesLaneDown).toBe(false)
        expect(impact.phrase).toBeNull()
        expect(impact.records).toEqual([])
        expect(impact.routes).toEqual([])
        expect(impact.sentence).toContain('2 connections')
    })
    it('names what stops for the tunnel that carries the public edge, and asks for its name', () => {
        const impact = removalImpact(
            tunnel({
                id: 'x',
                name: 'edge',
                usedByStack: true,
                connections: 2,
            }),
            lane,
            records,
            routes
        )
        expect(impact.takesLaneDown).toBe(true)
        expect(impact.phrase).toBe('edge')
        expect(impact.records.map((record) => record.name)).toEqual([
            '*.apps.example.com',
        ])
        expect(impact.routes.map((route) => route.host)).toEqual([
            'api.apps.example.com',
            'web.apps.example.com',
        ])
        expect(impact.sentence).toContain('takes the public lane down')
    })
    it('asks for the id when the tunnel that carries the edge has no name', () => {
        const impact = removalImpact(
            tunnel({ id: 'abc123', name: null, usedByStack: true }),
            lane,
            [],
            []
        )
        expect(impact.phrase).toBe('abc123')
    })
})

describe('tunnel detail model', () => {
    const connector = {
        id: 'uuid-1',
        clientId: 'client-1',
        coloName: 'AMS',
        clientVersion: '2026.1',
        isPendingReconnect: false,
        openedAt: '2026-12-15T10:00:00.000Z',
        originIp: '203.0.113.4',
    }
    it('labels connectors by client id, then id, then unnamed', () => {
        expect(connectorLabel(connector)).toBe('client-1')
        expect(connectorLabel({ ...connector, clientId: null })).toBe('uuid-1')
        expect(connectorLabel({ ...connector, clientId: null, id: null })).toBe(
            'Unnamed connector'
        )
    })
    it('summarises connector counts and pending reconnects', () => {
        expect(connectorsSummary([])).toBe('No connector reported')
        expect(connectorsSummary([connector])).toBe('1 connector')
        expect(
            connectorsSummary([
                connector,
                { ...connector, id: 'uuid-2', isPendingReconnect: true },
            ])
        ).toBe('2 connectors (1 reconnecting)')
    })
    it('formats configured ingress routes and catch-all rules', () => {
        expect(
            tunnelRouteLabel({
                hostname: 'app.example.com',
                path: '/api',
                service: 'http://web:3000',
            })
        ).toBe('app.example.com/api → http://web:3000')
        expect(
            tunnelRouteLabel({
                hostname: null,
                path: null,
                service: 'http_status:404',
            })
        ).toBe('All traffic → http_status:404')
    })
    it('explains each not-checked source honestly, including traffic', () => {
        expect(
            tunnelNotCheckedLabels(['routes', 'connections', 'traffic'])
        ).toEqual([
            'Ingress routes could not be read from the provider',
            'Connector connections could not be read from the provider',
            'Traffic byte counters are not reported by the provider API',
        ])
    })
})
