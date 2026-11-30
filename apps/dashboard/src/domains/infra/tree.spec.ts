import { describe, expect, it } from 'vitest'

import type { ProjectTopologyState } from '@/domains/topology/seed'
import { ROOT_ID, type TreeState } from '@/domains/tree/types'

import { buildTreeInfra } from './tree'

function group(id: string, parentId: string | null, slug: string) {
    return { id, parentId, slug, name: slug, description: '', projectId: null, reserved: false }
}

function fixture(groupId = 'sf'): TreeState {
    return {
        groups: [group(ROOT_ID, null, 'company'), group('sf', ROOT_ID, 'storefront'), group('data', ROOT_ID, 'data')],
        services: [
            { id: 'shop', groupId, slug: 'shop', name: 'shop', projectId: 'p1' },
            { id: 'db', groupId, slug: 'db', name: 'db', projectId: 'p1' },
        ],
        settings: [
            { id: 's1', nodeId: 'sf', key: 'network.boundary', value: true, enforced: false, envKind: null },
            { id: 's2', nodeId: 'sf', key: 'network.stance', value: 'deny-all', enforced: false, envKind: null },
        ],
        environments: [{ id: 'env-prod', nodeId: ROOT_ID, name: 'production', kind: 'production', order: 1, enforced: false }],
        serviceEnvironments: { shop: ['env-prod'], db: ['env-prod'] },
        blueprints: [],
        ports: [],
        bindings: [],
        policies: [],
    }
}

function topology(): ProjectTopologyState {
    const component = (id: string, primitive: string, name: string) => ({ id, name, primitive, image: null, placement: {}, rollout: {}, composeService: null })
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
                processes: [{ id: 'proc-web', componentId: 'web', name: 'web', type: 'web', command: null, replicas: 2 }],
                ports: [{ id: 'shop:80', name: 'http', number: 80, protocol: 'http', exposure: 'public', publishedAs: null, processId: 'proc-web', source: 'declared', confidence: 1, confirmed: true }],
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
                processes: [{ id: 'proc-db', componentId: 'main', name: 'db', type: 'web', command: null, replicas: 1 }],
                ports: [{ id: 'db:5432', name: 'postgres', number: 5432, protocol: 'tcp', exposure: 'project', publishedAs: null, processId: 'proc-db', source: 'declared', confidence: 1, confirmed: true }],
                environments: ['env-prod'],
                internalName: 'db.storefront.company.internal',
            },
        ],
        bindings: [
            { id: 'bind', consumerId: 'shop', providerId: 'db', providerPortId: 'db:5432', alias: 'db', envVar: 'DATABASE_URL', scope: 'project', grantedProjects: [], createdAt: '' },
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
        const graph = buildTreeInfra({ state: fixture(), topology: [topology()] })
        const ids = new Set(graph.nodes.map((node) => node.id))

        expect(ids).toContain('tgroup:company')
        expect(ids).toContain('tgroup:company/storefront')
        expect(ids).toContain('treesvc:company/storefront/shop')
        expect(ids).toContain('treeinst:company/storefront/shop@production')
        expect(ids).toContain('treecomp:company/storefront/shop@production:web')

        const instance = graph.nodes.find((node) => node.id === 'treeinst:company/storefront/shop@production')
        expect(instance?.parentId).toBe('treesvc:company/storefront/shop')
        expect(instance?.envKind).toBe('production')
    })

    it('draws a boundary only on the group that declares it, and writes exposure on bindings', () => {
        const graph = buildTreeInfra({ state: fixture(), topology: [topology()] })
        const boundary = graph.nodes.find((node) => node.kind === 'network')
        expect(boundary?.parentId).toBe('tgroup:company/storefront')
        expect(boundary?.sublabel).toContain('deny by default')

        const binding = graph.edges.find((edge) => edge.kind === 'binds')
        expect(binding?.label).toBe('DATABASE_URL · group')
        expect(binding?.crossProject).toBe(false)
    })

    it('marks a binding across a boundary as a crossing', () => {
        const state = fixture('data')
        state.services = state.services.map((service) => (service.id === 'db' ? { ...service, groupId: 'sf' } : service))
        const graph = buildTreeInfra({ state, topology: [topology()] })
        const binding = graph.edges.find((edge) => edge.kind === 'binds')
        expect(binding?.crossProject).toBe(true)
    })
})
