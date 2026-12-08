import { describe, expect, it } from 'vitest'

import {
    degradeReachability,
    toNetworkReachability,
    type PublicAccessPoint,
    type ReachabilityConfig,
    type ReachabilitySources,
} from './reachability'

const NOW = new Date('2026-01-01T00:00:00.000Z')

const CONFIG: ReachabilityConfig = {
    nodeId: 'node-1',
    publicAddress: '203.0.113.10',
    addressKind: 'ip',
    updatedAt: '2025-12-31T00:00:00.000Z',
}

const ACCESS_POINT: PublicAccessPoint = {
    configured: true,
    kind: 'ip',
    address: '203.0.113.10',
    publicUrl: 'https://console.example.com',
    providerId: null,
    tunnelEnabled: false,
    reachable: true,
    lastCheckedAt: '2026-01-01T00:00:00.000Z',
    latencyMs: 42,
    statusCode: 200,
    error: null,
}

const INGRESS = {
    mesh: {
        available: true,
        health: 'healthy' as const,
        clusterId: 'cluster-1',
        cidr: '100.88.0.0/16',
        address: '100.88.0.2',
        listenPort: 51_820,
        interfaceUp: true,
        members: [
            {
                memberId: 'node-1',
                name: 'this-node',
                kind: 'node' as const,
                address: '100.88.0.2',
                state: 'active' as const,
                self: true,
                labels: {},
                endpoints: [],
                lastSeenAt: '2026-01-01T00:00:00.000Z',
                stale: false,
                link: {
                    path: 'self' as const,
                    endpoint: null,
                    latestHandshakeAt: null,
                },
            },
            {
                memberId: 'node-2',
                name: 'peer',
                kind: 'node' as const,
                address: '100.88.0.3',
                state: 'active' as const,
                self: false,
                labels: {},
                endpoints: [{ kind: 'lan', address: '10.0.0.3' }],
                // Deliberately absent: an older fleet does not publish staleness.
                link: {
                    path: 'relay' as const,
                    endpoint: '100.88.0.9:51820',
                    latestHandshakeAt: '2026-01-01T00:00:00.000Z',
                },
            },
        ],
        doors: [],
        lastGossipAt: '2026-01-01T00:00:00.000Z',
        lastError: null,
    },
}

const FULL: ReachabilitySources = {
    config: CONFIG,
    accessPoint: ACCESS_POINT,
    ingress: INGRESS,
}

describe('toNetworkReachability', () => {
    it('maps the configured address, the live access point and every peer', () => {
        const state = toNetworkReachability(FULL, NOW)
        expect(state.config).toMatchObject({
            publicAddress: '203.0.113.10',
            addressKind: 'ip',
        })
        expect(state.accessPoint).toMatchObject({
            reachable: true,
            statusCode: 200,
            latencyMs: 42,
        })
        expect(state.peers).toHaveLength(2)
        expect(state.peers[1]).toMatchObject({
            memberId: 'node-2',
            self: false,
            link: { path: 'relay' },
            // Not published is null, never false.
            stale: null,
            lastSeenAt: null,
        })
        expect(state.mesh?.health).toBe('healthy')
        expect(state.notChecked).toEqual([])
        expect(state.generatedAt).toBe(NOW.toISOString())
    })

    it('names an access point that did not answer without emptying the peers', () => {
        const state = toNetworkReachability({ ...FULL, accessPoint: null }, NOW)
        expect(state.accessPoint).toBeNull()
        expect(state.notChecked).toEqual(['accessPoint'])
        expect(state.peers).toHaveLength(2)
        expect(state.config).not.toBeNull()
    })

    it('names an ingress that did not answer, and does not draw an empty mesh as healthy', () => {
        const state = toNetworkReachability({ ...FULL, ingress: null }, NOW)
        expect(state.peers).toEqual([])
        expect(state.mesh).toBeNull()
        expect(state.notChecked).toEqual(['ingress'])
    })

    it('is degraded, not failed, when every source is missing', () => {
        const state = toNetworkReachability(
            { config: null, accessPoint: null, ingress: null },
            NOW
        )
        expect(state.notChecked).toEqual(['config', 'accessPoint', 'ingress'])
        expect(state.config).toBeNull()
        expect(state.accessPoint).toBeNull()
        expect(state.peers).toEqual([])
        expect(state.mesh).toBeNull()
    })

    it('keeps the access point failure visible instead of calling it unreachable', () => {
        const state = toNetworkReachability(
            {
                ...FULL,
                accessPoint: {
                    ...ACCESS_POINT,
                    reachable: false,
                    error: 'connection refused',
                },
            },
            NOW
        )
        expect(state.accessPoint).toMatchObject({
            reachable: false,
            error: 'connection refused',
        })
    })
})

describe('degradeReachability', () => {
    it('carries the first real reason into detail', () => {
        const state = toNetworkReachability({ ...FULL, accessPoint: null }, NOW)
        const degraded = degradeReachability(state, {
            accessPoint: new Error('the fleet timed out'),
        })
        expect(degraded.detail).toBe('the fleet timed out')
        expect(degraded.notChecked).toEqual(['accessPoint'])
    })

    it('names sources in a fixed order when several failed together', () => {
        const state = toNetworkReachability(FULL, NOW)
        const degraded = degradeReachability(state, {
            ingress: new Error('agent did not answer'),
            accessPoint: new Error('probe timed out'),
            config: new Error('config store is down'),
        })
        expect(degraded.detail).toBe('config store is down')
    })

    it('never invents a reason from an empty failure set', () => {
        const state = toNetworkReachability(FULL, NOW)
        expect(degradeReachability(state, {}).detail).toBeNull()
    })
})
