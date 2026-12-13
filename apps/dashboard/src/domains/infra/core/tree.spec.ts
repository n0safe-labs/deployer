import { describe, expect, it } from 'vitest'

import type { ProjectTopologyState } from '@/domains/topology/core/seed'
import { ROOT_ID, type TreeState } from '@/domains/tree/core/types'

import { buildTreeInfra } from './tree'

function group(id: string, parentId: string | null, slug: string) {
    return {
        id,
        parentId,
        slug,
        name: slug,
        description: '',
        projectId: null,
        reserved: false,
    }
}

function fixture(groupId = 'sf'): TreeState {
    return {
        groups: [
            group(ROOT_ID, null, 'company'),
            group('sf', ROOT_ID, 'storefront'),
            group('data', ROOT_ID, 'data'),
        ],
        services: [
            {
                id: 'shop',
                groupId,
                slug: 'shop',
                name: 'shop',
                projectId: 'p1',
            },
            { id: 'db', groupId, slug: 'db', name: 'db', projectId: 'p1' },
        ],
        settings: [
            {
                id: 's1',
                nodeId: 'sf',
                key: 'network.boundary',
                value: true,
                enforced: false,
                envKind: null,
            },
            {
                id: 's2',
                nodeId: 'sf',
                key: 'network.stance',
                value: 'deny-all',
                enforced: false,
                envKind: null,
            },
        ],
        environments: [
            {
                id: 'env-prod',
                nodeId: ROOT_ID,
                name: 'production',
                kind: 'production',
                order: 1,
                enforced: false,
            },
        ],
        serviceEnvironments: { shop: ['env-prod'], db: ['env-prod'] },
        blueprints: [],
        ports: [
            {
                id: 'port-shop',
                serviceId: 'shop',
                name: 'https',
                number: 443,
                protocol: 'https',
                exposure: { kind: 'public' },
                confirmed: true,
            },
            {
                id: 'port-db',
                serviceId: 'db',
                name: 'postgres',
                number: 5432,
                protocol: 'tcp',
                exposure: { kind: 'ancestor', groupId: ROOT_ID },
                confirmed: true,
            },
        ],
        bindings: [
            {
                id: 'bind',
                consumerId: 'shop',
                providerPortId: 'port-db',
                alias: 'db',
                envVar: 'DATABASE_URL',
                consumerEnvId: null,
                providerEnvId: null,
            },
        ],
        policies: [],
    }
}

function topology(): ProjectTopologyState {
    const component = (id: string, primitive: string, name: string) => ({
        id,
        name,
        primitive,
        image: null,
        placement: {},
        rollout: {},
        composeService: null,
    })
    return {
        projectId: 'p1',
        services: [
            {
                serviceId: 'shop',
                projectId: 'p1',
                name: 'shop',
                kind: 'app',
                scope: 'project',
                origin: { type: 'image', ref: 'example/shop' },
                image: null,
                labels: {},
                replicas: 2,
                healthyReplicas: 2,
                components: [component('web', 'webapp', 'web')],
                processes: [
                    {
                        id: 'proc-web',
                        componentId: 'web',
                        name: 'web',
                        type: 'web',
                        command: null,
                        replicas: 2,
                    },
                ],
                ports: [
                    {
                        id: 'shop:80',
                        name: 'http',
                        number: 80,
                        protocol: 'http',
                        exposure: 'public',
                        publishedAs: null,
                        processId: 'proc-web',
                        source: 'declared',
                        confidence: 1,
                        confirmed: true,
                    },
                ],
                environments: ['env-prod'],
                internalName: 'shop.storefront.company.internal',
            },
            {
                serviceId: 'db',
                projectId: 'p1',
                name: 'db',
                kind: 'database',
                scope: 'project',
                origin: { type: 'image', ref: 'postgres:16' },
                image: null,
                labels: {},
                replicas: 1,
                healthyReplicas: 1,
                components: [component('main', 'database', 'main')],
                processes: [
                    {
                        id: 'proc-db',
                        componentId: 'main',
                        name: 'db',
                        type: 'web',
                        command: null,
                        replicas: 1,
                    },
                ],
                ports: [
                    {
                        id: 'db:5432',
                        name: 'postgres',
                        number: 5432,
                        protocol: 'tcp',
                        exposure: 'project',
                        publishedAs: null,
                        processId: 'proc-db',
                        source: 'declared',
                        confidence: 1,
                        confirmed: true,
                    },
                ],
                environments: ['env-prod'],
                internalName: 'db.storefront.company.internal',
            },
        ],
        bindings: [
            {
                id: 'bind',
                consumerId: 'shop',
                providerId: 'db',
                providerPortId: 'db:5432',
                alias: 'db',
                envVar: 'DATABASE_URL',
                scope: 'project',
                grantedProjects: [],
                createdAt: '',
            },
        ],
        entrypoints: [],
        routers: [],
        middlewares: [],
        loadBalancers: [],
        network: { cidr: '', defaultStance: 'deny-all', mutualTls: false },
        toolInstalls: [],
        customTools: [],
    } as unknown as ProjectTopologyState
}

describe('the tree graph', () => {
    it('draws groups, services, instances and components in place', () => {
        const graph = buildTreeInfra({
            state: fixture(),
            topology: [topology()],
        })
        const ids = new Set(graph.nodes.map((node) => node.id))

        expect(ids).toContain('tgroup:company')
        expect(ids).toContain('tgroup:company/storefront')
        expect(ids).toContain('treesvc:company/storefront/shop')
        expect(ids).toContain('treeinst:company/storefront/shop@production')
        expect(ids).toContain('treecomp:company/storefront/shop@production:web')

        const instance = graph.nodes.find(
            (node) => node.id === 'treeinst:company/storefront/shop@production'
        )
        expect(instance?.parentId).toBe('treesvc:company/storefront/shop')
        expect(instance?.envKind).toBe('production')
    })

    it('draws a boundary only on the group that declares it, and writes the tree port on the binding', () => {
        const graph = buildTreeInfra({
            state: fixture(),
            topology: [topology()],
        })
        const boundary = graph.nodes.find((node) => node.kind === 'network')
        expect(boundary?.parentId).toBe('tgroup:company/storefront')
        expect(boundary?.sublabel).toContain('deny by default')

        // The tree port (443, ancestor) wins over the topology seed's port (80, public -> group).
        const shop = graph.nodes.find(
            (node) => node.id === 'treesvc:company/storefront/shop'
        )
        expect(shop?.sublabel).toBe('1 component, 1 port')
        expect(shop?.meta.Ports).toBe('https 443 (public)')
        expect(
            graph.nodes.find(
                (node) => node.id === 'treesvc:company/storefront/db'
            )?.meta.Ports
        ).toBe('tcp 5432 (ancestor)')

        const binding = graph.edges.find((edge) => edge.kind === 'binds')
        expect(binding?.label).toBe('DATABASE_URL · ancestor')
        expect(binding?.crossProject).toBe(false)
    })

    it('maps every tree exposure to the graph word without inventing a host', () => {
        const state = fixture()
        state.ports = [
            {
                id: 'p-process',
                serviceId: 'shop',
                name: 'one',
                number: 1001,
                protocol: 'tcp',
                exposure: { kind: 'process' },
                confirmed: true,
            },
            {
                id: 'p-service',
                serviceId: 'shop',
                name: 'two',
                number: 1002,
                protocol: 'tcp',
                exposure: { kind: 'service' },
                confirmed: true,
            },
            {
                id: 'p-group',
                serviceId: 'shop',
                name: 'three',
                number: 1003,
                protocol: 'tcp',
                exposure: { kind: 'group' },
                confirmed: true,
            },
            {
                id: 'p-ancestor',
                serviceId: 'shop',
                name: 'four',
                number: 1004,
                protocol: 'tcp',
                exposure: { kind: 'ancestor', groupId: ROOT_ID },
                confirmed: true,
            },
            {
                id: 'p-public',
                serviceId: 'shop',
                name: 'five',
                number: 1005,
                protocol: 'https',
                exposure: { kind: 'public' },
                confirmed: true,
            },
        ]
        const graph = buildTreeInfra({ state, topology: [topology()] })
        const shop = graph.nodes.find(
            (node) => node.id === 'treesvc:company/storefront/shop'
        )
        expect(shop?.meta.Ports).toBe(
            'tcp 1001 (process); tcp 1002 (service); tcp 1003 (group); tcp 1004 (ancestor); https 1005 (public)'
        )
        expect(shop?.meta.Ports).not.toContain('://')
    })

    it('marks a binding across a boundary as a crossing', () => {
        const state = fixture('data')
        state.services = state.services.map((service) =>
            service.id === 'db' ? { ...service, groupId: 'sf' } : service
        )
        const graph = buildTreeInfra({ state, topology: [topology()] })
        const binding = graph.edges.find((edge) => edge.kind === 'binds')
        expect(binding?.crossProject).toBe(true)
        expect(binding?.crossEnv).toBe(false)
    })

    it('reads a binding crossing an environment from the tree rows', () => {
        const state = fixture()
        state.environments.push({
            id: 'env-stg',
            nodeId: ROOT_ID,
            name: 'staging',
            kind: 'staging',
            order: 2,
            enforced: false,
        })
        state.bindings = [
            {
                ...state.bindings[0]!,
                consumerEnvId: 'env-prod',
                providerEnvId: 'env-stg',
            },
        ]
        const graph = buildTreeInfra({ state, topology: [topology()] })
        expect(
            graph.edges.find((edge) => edge.kind === 'binds')?.crossEnv
        ).toBe(true)
    })

    it('keeps topology components but never borrows its ports or bindings', () => {
        const state = fixture()
        state.ports = []
        state.bindings = []
        const graph = buildTreeInfra({ state, topology: [topology()] })
        expect(
            graph.nodes.some(
                (node) =>
                    node.id ===
                    'treecomp:company/storefront/shop@production:web'
            )
        ).toBe(true)
        expect(
            graph.nodes.find(
                (node) => node.id === 'treesvc:company/storefront/shop'
            )?.meta.Ports
        ).toBeUndefined()
        expect(
            graph.edges.filter((edge) => edge.kind === 'binds')
        ).toHaveLength(0)
    })
})
