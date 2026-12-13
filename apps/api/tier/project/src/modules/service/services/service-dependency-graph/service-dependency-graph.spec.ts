import { describe, expect, it } from 'vitest'

import { defaultServiceDependencyTargetConfig } from '@deployer/project-contracts/modules/service/dependencies/shared'

import {
    requiredDependents,
    resolveDependencyGraph,
    type DependencyGraphEdge,
} from './service-dependency-graph'

const id = (n: number) => `00000000-0000-4000-8000-00000000000${String(n)}`

function edge(
    service: number,
    dependsOn: number,
    overrides: Partial<DependencyGraphEdge> = {}
): DependencyGraphEdge {
    return {
        serviceId: id(service),
        serviceName: `svc-${String(service)}`,
        dependsOnServiceId: id(dependsOn),
        dependsOnName: `svc-${String(dependsOn)}`,
        isRequired: true,
        dependsOnIsActive: true,
        targetConfig: defaultServiceDependencyTargetConfig,
        ...overrides,
    }
}

describe('resolveDependencyGraph (catalog graph view)', () => {
    it('orders dependencies first and groups parallel work into waves', () => {
        // c depends on a and b; a depends on d.
        const graph = resolveDependencyGraph({
            serviceId: id(3),
            edges: [edge(3, 1), edge(3, 2), edge(1, 4)],
        })

        expect(graph.order).toEqual([id(2), id(4), id(1), id(3)])
        expect(graph.waves).toEqual([[id(2), id(4)], [id(1)], [id(3)]])
        expect(graph.requiredServiceIds).toEqual([id(1), id(2), id(4)])
        expect(graph.optionalServiceIds).toEqual([])
        expect(graph.hasCycle).toBe(false)
    })

    it('keeps optional targets in the order but out of the required set', () => {
        const graph = resolveDependencyGraph({
            serviceId: id(1),
            edges: [edge(1, 2, { isRequired: false })],
        })

        expect(graph.order).toEqual([id(2), id(1)])
        expect(graph.requiredServiceIds).toEqual([])
        expect(graph.optionalServiceIds).toEqual([id(2)])
    })

    it('reports a required inactive target as a deploy gate', () => {
        const graph = resolveDependencyGraph({
            serviceId: id(1),
            edges: [edge(1, 2, { dependsOnIsActive: false })],
        })

        expect(graph.inactiveRequiredServiceIds).toEqual([id(2)])
    })

    it('reuses a staging target instead of ordering it as deployed', () => {
        const graph = resolveDependencyGraph({
            serviceId: id(1),
            edges: [
                edge(1, 2, {
                    targetConfig: {
                        ...defaultServiceDependencyTargetConfig,
                        mode: 'staging',
                        environment: 'staging',
                    },
                }),
            ],
        })

        expect(graph.order).toEqual([id(1)])
        expect(graph.reusedServiceIds).toEqual([id(2)])
        expect(graph.requiredServiceIds).toEqual([])
    })

    it('links an external target without deploying it', () => {
        const graph = resolveDependencyGraph({
            serviceId: id(1),
            edges: [
                edge(1, 2, {
                    targetConfig: {
                        ...defaultServiceDependencyTargetConfig,
                        mode: 'external',
                        lifecycle: 'keep',
                    },
                }),
            ],
        })

        expect(graph.externalServiceIds).toEqual([id(2)])
        expect(graph.order).toEqual([id(1)])
    })

    it('flags a legacy cycle and still returns every node', () => {
        const graph = resolveDependencyGraph({
            serviceId: id(1),
            edges: [edge(1, 2), edge(2, 1)],
        })

        expect(graph.hasCycle).toBe(true)
        expect([...graph.order].sort()).toEqual([id(1), id(2)].sort())
    })

    it('lists direct required dependents for the delete guard', () => {
        const edges = [
            edge(1, 2),
            edge(3, 2, { isRequired: false }),
            edge(4, 2),
        ]

        expect(
            requiredDependents(id(2), edges).map((e) => e.serviceId)
        ).toEqual([id(1), id(4)])
    })
})
