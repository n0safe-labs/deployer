import { describe, expect, it } from 'vitest'

import {
    networkCreateDnsProviderInputSchema,
    networkDockerNetworkCreateInputSchema,
    networkDockerNetworkRemoveInputSchema,
    networkReplaceDnsTokenInputSchema,
    networkTunnelDetailSchema,
} from '@deployer/bff-contracts'

describe('network DNS provider contracts (multi-provider)', () => {
    it('accepts Cloudflare token and Route 53 credential pairs on create/replace, refusing empty credentials', () => {
        expect(
            networkCreateDnsProviderInputSchema.safeParse({
                name: 'cf',
                providerType: 'cloudflare',
                apiToken: 'tok',
            }).success
        ).toBe(true)
        expect(
            networkCreateDnsProviderInputSchema.safeParse({
                name: 'aws',
                providerType: 'route53',
                accessKeyId: 'AKIA',
                secretAccessKey: 'secret',
                region: 'eu-west-1',
            }).success
        ).toBe(true)
        expect(
            networkCreateDnsProviderInputSchema.safeParse({
                name: 'aws',
                providerType: 'route53',
            }).success
        ).toBe(false)

        expect(
            networkReplaceDnsTokenInputSchema.safeParse({
                id: 'p1',
                apiToken: 'new-token',
            }).success
        ).toBe(true)
        expect(
            networkReplaceDnsTokenInputSchema.safeParse({
                id: 'r53',
                accessKeyId: 'AKIA',
                secretAccessKey: 'secret',
                sessionToken: 'session',
            }).success
        ).toBe(true)
        expect(
            networkReplaceDnsTokenInputSchema.safeParse({ id: 'p1' }).success
        ).toBe(false)
    })
})

describe('network docker network contracts', () => {
    it('validates creation input and defaults driver to bridge', () => {
        const parsed = networkDockerNetworkCreateInputSchema.parse({
            name: 'app-net',
            subnet: '172.30.0.0/24',
        })
        expect(parsed.driver).toBe('bridge')
        expect(
            networkDockerNetworkCreateInputSchema.safeParse({
                name: 'app-net',
                driver: 'macvlan',
            }).success
        ).toBe(false)
        expect(
            networkDockerNetworkCreateInputSchema.safeParse({
                name: 'bridge',
                driver: 'bridge',
            }).success
        ).toBe(true)
        expect(
            networkDockerNetworkRemoveInputSchema.safeParse({
                networkIdOrName: 'app-net',
            }).success
        ).toBe(true)
    })
})

describe('network tunnel detail contract', () => {
    it('carries connectors, routes, health, traffic availability and notChecked sources', () => {
        const parsed = networkTunnelDetailSchema.parse({
            tunnel: {
                id: 't1',
                name: 'edge',
                status: 'healthy',
                connections: 1,
                createdAt: null,
            },
            connectors: [
                {
                    id: 'c1',
                    clientId: 'client-1',
                    coloName: 'AMS',
                    clientVersion: '1',
                    isPendingReconnect: false,
                    openedAt: null,
                    originIp: '203.0.113.4',
                },
            ],
            routes: [
                {
                    hostname: 'app.example.com',
                    path: null,
                    service: 'http://web:3000',
                },
            ],
            routesError: null,
            health: {
                status: 'healthy',
                checkedAt: '2026-12-15T10:00:00.000Z',
                connections: 1,
                error: null,
            },
            traffic: { available: false, detail: 'No counters' },
            notChecked: ['traffic'],
            error: null,
            generatedAt: '2026-12-15T10:00:00.000Z',
        })
        expect(parsed.routes).toHaveLength(1)
        expect(parsed.traffic.available).toBe(false)
        expect(parsed.notChecked).toEqual(['traffic'])
    })
})
