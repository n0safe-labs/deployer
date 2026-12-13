import { describe, expect, it } from 'vitest'

import { resolveEffectiveDependencies } from './group-dependency-resolution'

import type {
    EffectiveDependenciesInput,
    ServiceDependencyEdge,
} from './group-dependency-resolution'

const base = (
    overrides: Partial<EffectiveDependenciesInput> = {}
): EffectiveDependenciesInput => ({
    serviceId: 'api',
    ancestorGroupIds: ['root', 'shop', 'edge'],
    serviceEdges: [],
    groupEdges: [],
    groupMembers: {
        data: ['db'],
        platform: ['queue', 'cache'],
    },
    groupSubtreeServices: {
        data: ['db', 'db-migrate'],
        platform: ['queue', 'cache'],
    },
    ...overrides,
})

const own = (
    dependsOnServiceId: string,
    isRequired = true
): ServiceDependencyEdge => ({
    serviceId: 'api',
    dependsOnServiceId,
    isRequired,
    declaredBy: 'service',
})

describe('resolveEffectiveDependencies', () => {
    it('keeps the service’s own edges', () => {
        const result = resolveEffectiveDependencies(
            base({ serviceEdges: [own('db')] })
        )

        expect(result.requiredServiceIds).toEqual(['db'])
        expect(result.inheritedCount).toBe(0)
    })

    it('inherits a group→service edge declared by an ancestor', () => {
        const result = resolveEffectiveDependencies(
            base({
                groupEdges: [
                    {
                        groupId: 'shop',
                        dependsOnServiceId: 'db',
                        isRequired: true,
                    },
                ],
            })
        )

        expect(result.requiredServiceIds).toEqual(['db'])
        expect(result.edges[0]).toMatchObject({
            declaredBy: 'group',
            sourceGroupId: 'shop',
        })
    })

    it('ignores a group edge declared outside the lineage', () => {
        const result = resolveEffectiveDependencies(
            base({
                groupEdges: [
                    {
                        groupId: 'someone-else',
                        dependsOnServiceId: 'db',
                        isRequired: true,
                    },
                ],
            })
        )

        expect(result.edges).toEqual([])
    })

    it('expands a group→group edge to the target group’s whole subtree', () => {
        const result = resolveEffectiveDependencies(
            base({
                groupEdges: [
                    {
                        groupId: 'shop',
                        dependsOnGroupId: 'data',
                        isRequired: true,
                    },
                ],
            })
        )

        expect(result.requiredServiceIds).toEqual(['db', 'db-migrate'])
    })

    it('keeps the stricter requirement when the same target is declared twice', () => {
        const result = resolveEffectiveDependencies(
            base({
                serviceEdges: [own('db', false)],
                groupEdges: [
                    {
                        groupId: 'root',
                        dependsOnServiceId: 'db',
                        isRequired: true,
                    },
                ],
            })
        )

        expect(result.requiredServiceIds).toEqual(['db'])
    })

    it('drops a self-dependency instead of creating a cycle', () => {
        const result = resolveEffectiveDependencies(
            base({
                serviceEdges: [own('api')],
                groupEdges: [
                    {
                        groupId: 'root',
                        dependsOnServiceId: 'api',
                        isRequired: true,
                    },
                ],
            })
        )

        expect(result.edges).toEqual([])
    })
})
