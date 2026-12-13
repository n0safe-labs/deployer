import { describe, expect, it } from 'vitest'

import { networkSummary, stanceClauses } from './network-summary'
import { setSetting } from '../core/state'
import { ROOT_ID, type TreeState } from '../core/types'

const g = (id: string, parentId: string | null, slug: string) => ({
    id,
    parentId,
    slug,
    name: slug,
    description: '',
    projectId: null,
    reserved: false,
})
const svc = (id: string, groupId: string) => ({
    id,
    groupId,
    slug: id,
    name: id,
    projectId: null,
})

/** northwind > storefront (shop, db) and northwind > ops (worker). */
function fixture(): TreeState {
    return {
        groups: [
            g(ROOT_ID, null, 'northwind'),
            g('sf', ROOT_ID, 'storefront'),
            g('ops', ROOT_ID, 'ops'),
        ],
        services: [svc('shop', 'sf'), svc('db', 'sf'), svc('worker', 'ops')],
        settings: [],
        environments: [],
        serviceEnvironments: {},
        blueprints: [],
        ports: [],
        bindings: [],
        policies: [],
    }
}

describe('networkSummary', () => {
    it('gives zeros and an open stance for an empty group, and for an unknown one', () => {
        const summary = networkSummary(fixture(), 'sf')
        expect(summary).toMatchObject({
            services: 2,
            ports: 0,
            publicRoutes: 0,
            rules: 0,
            bindings: 0,
            crossings: 0,
            findingsCount: 0,
            publicRoutesPossible: false,
        })
        expect(summary.stance).toEqual({
            boundary: 'none',
            boundaryName: null,
            stance: 'allow-inside',
            mutualTls: false,
            domain: null,
        })
        expect(networkSummary(fixture(), 'nope')).toMatchObject({
            services: 0,
            findingsCount: 0,
        })
    })

    it('reads the stance from the nearest boundary and the domain from the group', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'network.boundary', true)
        s = setSetting(s, ROOT_ID, 'network.stance', 'deny-all')
        s = setSetting(s, ROOT_ID, 'network.mutualTls', true)
        s = setSetting(s, ROOT_ID, 'domains.domain', 'northwind.com')
        expect(networkSummary(s, 'sf').stance).toEqual({
            boundary: 'above',
            boundaryName: 'northwind',
            stance: 'deny-all',
            mutualTls: true,
            domain: 'northwind.com',
        })
        expect(networkSummary(s, ROOT_ID).stance.boundary).toBe('here')
        expect(networkSummary(s, 'sf').publicRoutesPossible).toBe(true)
        expect(
            networkSummary(s, 'sf', { dnsProviderConnected: false })
                .publicRoutesPossible
        ).toBe(false)
        expect(
            networkSummary(s, 'sf', { dnsProviderConnected: true })
                .publicRoutesPossible
        ).toBe(true)
    })

    it('counts routes, rules and bindings below a group', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'network.boundary', true)
        s = {
            ...s,
            ports: [
                {
                    id: 'p1',
                    serviceId: 'shop',
                    name: 'https',
                    number: 443,
                    protocol: 'https',
                    exposure: { kind: 'public' },
                    confirmed: true,
                },
                {
                    id: 'p2',
                    serviceId: 'db',
                    name: 'sql',
                    number: 5432,
                    protocol: 'tcp',
                    exposure: { kind: 'group' },
                    confirmed: true,
                },
            ],
            bindings: [
                {
                    id: 'b1',
                    consumerId: 'shop',
                    providerPortId: 'p2',
                    alias: 'db',
                    envVar: null,
                    consumerEnvId: null,
                    providerEnvId: null,
                },
            ],
            policies: [
                {
                    id: 'r1',
                    groupId: 'sf',
                    effect: 'deny',
                    fromServiceId: null,
                    toServiceId: null,
                    port: null,
                },
            ],
        }
        // One public port, so one route. Both services share the root boundary, so nothing crosses.
        expect(networkSummary(s, 'sf')).toMatchObject({
            ports: 2,
            publicRoutes: 1,
            rules: 1,
            bindings: 1,
            crossings: 0,
            findingsCount: 0,
        })
        // The rule belongs to storefront, not to ops.
        expect(networkSummary(s, 'ops')).toMatchObject({
            ports: 0,
            rules: 0,
            bindings: 0,
        })
    })

    it('finds a binding that crosses a boundary and one that points at a port that does not reach it', () => {
        let s = fixture()
        s = setSetting(s, 'sf', 'network.boundary', true)
        s = {
            ...s,
            ports: [
                {
                    id: 'p2',
                    serviceId: 'db',
                    name: 'sql',
                    number: 5432,
                    protocol: 'tcp',
                    exposure: { kind: 'ancestor', groupId: ROOT_ID },
                    confirmed: true,
                },
                {
                    id: 'p3',
                    serviceId: 'db',
                    name: 'admin',
                    number: 8080,
                    protocol: 'http',
                    exposure: { kind: 'service' },
                    confirmed: true,
                },
            ],
            bindings: [
                // worker sits outside the storefront boundary: a crossing.
                {
                    id: 'b2',
                    consumerId: 'worker',
                    providerPortId: 'p2',
                    alias: 'sql',
                    envVar: null,
                    consumerEnvId: null,
                    providerEnvId: null,
                },
                // shop and db share the boundary, but the port only reaches its own service.
                {
                    id: 'b3',
                    consumerId: 'shop',
                    providerPortId: 'p3',
                    alias: 'admin',
                    envVar: null,
                    consumerEnvId: null,
                    providerEnvId: null,
                },
            ],
        }
        const summary = networkSummary(s, 'sf')
        expect(summary).toMatchObject({
            bindings: 2,
            crossings: 1,
            findingsCount: 2,
        })
        expect(summary.findings.map((entry) => [entry.id, entry.kind])).toEqual(
            [
                ['b2', 'crossing'],
                ['unreachable:b3', 'unreachable'],
            ]
        )
        // ops holds the worker, which is the consumer of b2 only.
        expect(networkSummary(s, 'ops')).toMatchObject({
            bindings: 1,
            crossings: 1,
            findingsCount: 1,
        })
    })

    it('does not flag a service binding to its own private port', () => {
        let s = fixture()
        s = {
            ...s,
            ports: [
                {
                    id: 'p9',
                    serviceId: 'shop',
                    name: 'x',
                    number: 9,
                    protocol: 'tcp',
                    exposure: { kind: 'process' },
                    confirmed: true,
                },
            ],
            bindings: [
                {
                    id: 'b9',
                    consumerId: 'shop',
                    providerPortId: 'p9',
                    alias: 'x',
                    envVar: null,
                    consumerEnvId: null,
                    providerEnvId: null,
                },
            ],
        }
        expect(networkSummary(s, 'sf').findingsCount).toBe(0)
    })
})

describe('stanceClauses', () => {
    it('says only the domain when no boundary applies', () => {
        const clauses = stanceClauses({
            boundary: 'none',
            boundaryName: null,
            stance: 'allow-inside',
            mutualTls: false,
            domain: null,
        })
        expect(clauses.map((entry) => entry.key)).toEqual([
            'boundary',
            'domain',
        ])
        expect(clauses[1]?.text).toBe(
            'No domain is set, so public routes are not possible yet.'
        )
    })

    it('names the boundary, the stance, mutual TLS and the domain', () => {
        const clauses = stanceClauses({
            boundary: 'above',
            boundaryName: 'northwind',
            stance: 'deny-all',
            mutualTls: true,
            domain: 'northwind.com',
        })
        expect(clauses.map((entry) => entry.text)).toEqual([
            'This group sits inside the northwind boundary.',
            'Calls are denied unless a rule or a binding allows them.',
            'Both sides of a call prove who they are.',
            'Public routes use northwind.com.',
        ])
    })
})
