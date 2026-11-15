import { describe, expect, it } from 'vitest'

import { buildGraph, type BuildGraphInput } from './build-graph'

import type { ServiceGraphNode } from './graph-types'

const service = (id: string): ServiceGraphNode => ({
    id,
    name: id.toUpperCase(),
    type: 'app',
    projectId: 'project',
    isActive: true,
    parentId: null,
})

const build = (input: Partial<BuildGraphInput>) =>
    buildGraph({
        sortedServices: [],
        dependencies: [],
        dependencyRoutes: [],
        environmentOrder: [],
        selectedEnvironment: 'all',
        serviceEnvironments: {},
        navigate: () => undefined,
        ...input,
    })

const serviceNodeIds = (nodes: ReturnType<typeof buildGraph>['nodes']) =>
    nodes
        .filter((node) => node.type === 'serviceNode')
        .map((node) => node.id)
        .sort()

describe('buildGraph — environment membership comes from real links', () => {
    it('places a service only in the environments it is linked to', () => {
        const { nodes } = build({
            sortedServices: [service('api'), service('db')],
            environmentOrder: ['production', 'qa', 'staging'],
            serviceEnvironments: {
                api: ['production', 'qa'],
                db: ['production'],
            },
        })

        expect(serviceNodeIds(nodes)).toEqual([
            'production::api',
            'production::db',
            'qa::api',
        ])
        expect(serviceNodeIds(nodes)).not.toContain('qa::db')
        expect(serviceNodeIds(nodes)).not.toContain('staging::api')
    })

    it('renders no service node at all when a service has no link', () => {
        const { nodes } = build({
            sortedServices: [service('api')],
            environmentOrder: ['production', 'staging'],
        })

        expect(serviceNodeIds(nodes)).toEqual([])
        // Lanes still exist for the project's environments; only nodes are absent.
        expect(
            nodes
                .filter((node) => node.type === 'environmentGroup')
                .map((node) => node.data.environment)
        ).toEqual(['production', 'staging'])
    })

    it('ignores a link whose environment is not in the project list', () => {
        const { nodes, environments } = build({
            sortedServices: [service('api')],
            environmentOrder: ['production'],
            serviceEnvironments: { api: ['production', 'retired-env'] },
        })

        expect(environments).toEqual(['production'])
        expect(serviceNodeIds(nodes)).toEqual(['production::api'])
        expect(serviceNodeIds(nodes)).not.toContain('retired-env::api')
    })

    it('derives lanes from the links when no project order is supplied', () => {
        const { environments } = build({
            sortedServices: [service('api')],
            serviceEnvironments: { api: ['qa', 'production'] },
        })

        expect(environments).toEqual(['qa', 'production'])
    })

    it('draws an edge only where both ends share a linked environment', () => {
        const { edges } = build({
            sortedServices: [service('api'), service('db')],
            dependencies: [
                {
                    id: 'dep-1',
                    serviceId: 'api',
                    dependsOnServiceId: 'db',
                    isRequired: true,
                },
            ],
            environmentOrder: ['production', 'qa'],
            serviceEnvironments: {
                api: ['production'],
                db: ['production', 'qa'],
            },
        })

        expect(edges.map((edge) => edge.id)).toEqual([
            'dep-1::production::production',
        ])
    })
})
