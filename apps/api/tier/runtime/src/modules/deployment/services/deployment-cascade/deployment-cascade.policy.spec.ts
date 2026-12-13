import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import {
    planDeploymentCascade,
    planDeploymentReleaseSet,
    servicesBlockedBy,
    type CascadeDependencyEdge,
} from './deployment-cascade.policy'

const edge = (
    serviceId: string,
    dependsOnServiceId: string,
    isRequired = true
): CascadeDependencyEdge => ({
    serviceId,
    dependsOnServiceId,
    isRequired,
})

describe('planDeploymentCascade (DEPLOY-080)', () => {
    it('deploys the database before the api before the web', () => {
        // web -> api -> db, the classic dependent stack.
        const plan = planDeploymentCascade({
            rootServiceId: 'web',
            edges: [edge('web', 'api'), edge('api', 'db')],
        })

        expect(plan.waves.map((wave) => wave.map((n) => n.serviceId))).toEqual([
            ['db'],
            ['api'],
        ])
        expect(plan.root.serviceId).toBe('web')
    })

    it('puts independent dependencies in one wave and keeps the order deterministic', () => {
        const plan = planDeploymentCascade({
            rootServiceId: 'web',
            edges: [
                edge('web', 'api'),
                edge('web', 'worker'),
                edge('api', 'db'),
                edge('worker', 'db'),
            ],
        })

        expect(plan.waves.map((wave) => wave.map((n) => n.serviceId))).toEqual([
            ['db'],
            ['api', 'worker'],
        ])
    })

    it('ignores edges the root cannot reach', () => {
        const plan = planDeploymentCascade({
            rootServiceId: 'web',
            edges: [edge('web', 'api'), edge('other', 'unrelated')],
        })

        expect(plan.waves.map((wave) => wave.map((n) => n.serviceId))).toEqual([
            ['api'],
        ])
    })

    it('fails loudly on a cycle instead of picking an order', () => {
        expect(() =>
            planDeploymentCascade({
                rootServiceId: 'web',
                edges: [
                    edge('web', 'api'),
                    edge('api', 'db'),
                    edge('db', 'api'),
                ],
            })
        ).toThrow(RuntimeInvalid)
    })

    it('treats a self-edge as a cycle', () => {
        expect(() =>
            planDeploymentCascade({
                rootServiceId: 'web',
                edges: [edge('web', 'web')],
            })
        ).toThrow(/depends on itself/)
    })

    it('never orders a reused or linked target (PROJ-164 per-edge policy)', () => {
        const plan = planDeploymentCascade({
            rootServiceId: 'web',
            edges: [
                edge('web', 'api'),
                // The api reuses staging db: it must be linked, never deployed by this cascade.
                { ...edge('api', 'db'), deployable: false },
            ],
        })

        expect(plan.waves.map((wave) => wave.map((n) => n.serviceId))).toEqual([
            ['api'],
        ])
    })

    it('marks a node required only when a REQUIRED edge points at it', () => {
        const plan = planDeploymentCascade({
            rootServiceId: 'web',
            edges: [edge('web', 'api'), edge('web', 'cache', false)],
        })
        const wave = plan.waves[0] ?? []
        expect(wave.find((node) => node.serviceId === 'api')?.isRequired).toBe(
            true
        )
        expect(
            wave.find((node) => node.serviceId === 'cache')?.isRequired
        ).toBe(false)
    })
})

describe('servicesBlockedBy (DEPLOY-080 partial failure)', () => {
    const edges = [
        edge('web', 'api'),
        edge('api', 'db'),
        edge('web', 'cache', false),
    ]

    it('blocks the transitive dependents of a required failure', () => {
        expect(servicesBlockedBy({ edges, failedServiceIds: ['db'] })).toEqual([
            'api',
            'web',
        ])
    })

    it('does not block through an optional edge', () => {
        expect(
            servicesBlockedBy({ edges, failedServiceIds: ['cache'] })
        ).toEqual([])
    })

    it('does not list the failed service as blocked by itself', () => {
        expect(servicesBlockedBy({ edges, failedServiceIds: ['web'] })).toEqual(
            []
        )
    })
})

describe('planDeploymentReleaseSet (multi-service release sets)', () => {
    it('orders the closure dependency-first and keeps the requested flags', () => {
        const plan = planDeploymentReleaseSet({
            serviceIds: ['web'],
            edges: [edge('web', 'api'), edge('api', 'db')],
        })

        expect(plan.waves.map((wave) => wave.map((n) => n.serviceId))).toEqual([
            ['db'],
            ['api'],
            ['web'],
        ])
        expect(
            plan.waves.flat().find((node) => node.serviceId === 'web')
                ?.requested
        ).toBe(true)
        expect(
            plan.waves.flat().find((node) => node.serviceId === 'api')
                ?.requested
        ).toBe(false)
        expect(
            plan.waves.flat().find((node) => node.serviceId === 'web')
                ?.isRequired
        ).toBe(false)
        expect(
            plan.waves.flat().find((node) => node.serviceId === 'api')
                ?.isRequired
        ).toBe(true)
    })

    it('puts independent roots after a shared dependency, once each', () => {
        const plan = planDeploymentReleaseSet({
            serviceIds: ['web', 'admin'],
            edges: [
                edge('web', 'api'),
                edge('admin', 'api'),
                edge('api', 'db'),
            ],
        })

        expect(plan.waves.map((wave) => wave.map((n) => n.serviceId))).toEqual([
            ['db'],
            ['api'],
            ['admin', 'web'],
        ])
        expect(
            plan.waves.flat().filter((node) => node.serviceId === 'api')
        ).toHaveLength(1)
        expect(
            plan.waves
                .flat()
                .filter((node) => node.requested)
                .map((node) => node.serviceId)
        ).toEqual(['admin', 'web'])
    })

    it('sorts inside a wave so one graph always plans the same list', () => {
        const plan = planDeploymentReleaseSet({
            serviceIds: ['zulu', 'alpha'],
            edges: [],
        })

        expect(plan.waves.map((wave) => wave.map((n) => n.serviceId))).toEqual([
            ['alpha', 'zulu'],
        ])
    })

    it('never orders a reused or linked target (PROJ-164 per-edge policy)', () => {
        const plan = planDeploymentReleaseSet({
            serviceIds: ['web'],
            edges: [
                edge('web', 'api'),
                { ...edge('api', 'db'), deployable: false },
            ],
        })

        expect(plan.waves.map((wave) => wave.map((n) => n.serviceId))).toEqual([
            ['api'],
            ['web'],
        ])
    })

    it('fails loudly on a cycle instead of picking an order', () => {
        expect(() =>
            planDeploymentReleaseSet({
                serviceIds: ['web'],
                edges: [edge('web', 'api'), edge('api', 'web')],
            })
        ).toThrow(RuntimeInvalid)
    })

    it('treats a self-edge as a cycle', () => {
        expect(() =>
            planDeploymentReleaseSet({
                serviceIds: ['web'],
                edges: [edge('web', 'web')],
            })
        ).toThrow(/depends on itself/)
    })
})
