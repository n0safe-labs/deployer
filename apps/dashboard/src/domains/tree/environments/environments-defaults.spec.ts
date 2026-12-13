import { describe, expect, it } from 'vitest'

import {
    instancesOf,
    showsEnvironmentUi,
    visibleEnvironments,
} from './environments'
import {
    addEnvironment,
    ensureProduction,
    kindForTier,
    removeEnvironmentProblem,
    suggestedEnvironmentNames,
} from './environments-defaults'
import { seedNewTree, seedProduction } from '../core/seed'
import { declareEnvironment } from '../core/state'
import { ROOT_ID, type TreeState } from '../core/types'

function fixture(): TreeState {
    const g = (id: string, parentId: string | null, slug: string) => ({
        id,
        parentId,
        slug,
        name: slug,
        description: '',
        projectId: null,
        reserved: false,
    })
    return {
        groups: [
            g(ROOT_ID, null, 'northwind'),
            g('sf', ROOT_ID, 'storefront'),
            g('eu', 'sf', 'eu'),
        ],
        services: [
            {
                id: 'shop',
                groupId: 'sf',
                slug: 'shop',
                name: 'shop',
                projectId: null,
            },
            {
                id: 'api',
                groupId: 'eu',
                slug: 'api',
                name: 'api',
                projectId: null,
            },
            {
                id: 'tool',
                groupId: ROOT_ID,
                slug: 'tool',
                name: 'tool',
                projectId: null,
            },
        ],
        settings: [],
        environments: [],
        serviceEnvironments: {},
        blueprints: [],
        ports: [],
        bindings: [],
        policies: [],
    }
}

describe('the one-environment default', () => {
    it('declares production on a root that sees none, once', () => {
        const s = ensureProduction(fixture(), ROOT_ID)
        expect(s.environments).toHaveLength(1)
        expect(s.environments[0]).toMatchObject({
            nodeId: ROOT_ID,
            name: 'production',
            kind: 'production',
            order: 0,
            enforced: false,
        })
        expect(
            visibleEnvironments(s, 'api').map((e) => [e.name, e.tier])
        ).toEqual([['production', 'production']])
        expect(ensureProduction(s, ROOT_ID)).toBe(s)
        expect(ensureProduction(fixture(), 'nope').environments).toHaveLength(0)
    })
    it('leaves a tree that already declares environments as it is', () => {
        let s = fixture()
        s = declareEnvironment(s, ROOT_ID, {
            name: 'development',
            kind: 'development',
            order: 0,
        })
        s = declareEnvironment(s, ROOT_ID, {
            name: 'staging',
            kind: 'staging',
            order: 1,
        })
        expect(ensureProduction(s, ROOT_ID)).toBe(s)
        expect(seedProduction(s)).toBe(s)
        expect(visibleEnvironments(s, 'shop').map((e) => e.tier)).toEqual([
            'other',
            'other',
        ])
    })
    it('seeds a new tree with production and nothing else', () => {
        const s = seedNewTree('Northwind', 'northwind')
        expect(s.groups.map((g) => g.slug)).toEqual(['northwind'])
        expect(visibleEnvironments(s, ROOT_ID).map((e) => e.name)).toEqual([
            'production',
        ])
        expect(showsEnvironmentUi(s, ROOT_ID)).toBe(false)
        expect(seedProduction(fixture()).environments).toHaveLength(1)
    })
    it('maps a tier to the stored kind', () => {
        expect(kindForTier('production')).toBe('production')
        expect(kindForTier('other')).toBe('custom')
    })
})

describe('adding an environment', () => {
    function oneEnvironment(): TreeState {
        return ensureProduction(fixture(), ROOT_ID)
    }
    const ids = (s: TreeState) =>
        ['shop', 'api', 'tool'].map((id) => instancesOf(s, id).map((i) => i.id))

    it('creates no instance and places a non-production one before production', () => {
        const before = oneEnvironment()
        const after = addEnvironment(before, ROOT_ID, {
            name: 'staging',
            production: false,
        })
        expect(after).not.toBe(before)
        expect(
            visibleEnvironments(after, 'shop').map((e) => [
                e.name,
                e.tier,
                e.order,
            ])
        ).toEqual([
            ['staging', 'other', 0],
            ['production', 'production', 1],
        ])
        expect(after.environments.find((e) => e.name === 'staging')?.kind).toBe(
            'custom'
        )
        // Every service still has exactly the instance it had, and none was created for staging.
        expect(ids(after)).toEqual(ids(before))
        expect(ids(after)).toEqual([
            ['northwind/storefront/shop@production'],
            ['northwind/storefront/eu/api@production'],
            ['northwind/tool@production'],
        ])
        expect(showsEnvironmentUi(after, 'shop')).toBe(true)
    })
    it('runs every service below, or only the ones named', () => {
        const all = addEnvironment(oneEnvironment(), ROOT_ID, {
            name: 'staging',
            production: false,
            runIn: 'all',
        })
        expect(instancesOf(all, 'api').map((i) => i.id)).toEqual([
            'northwind/storefront/eu/api@staging',
            'northwind/storefront/eu/api@production',
        ])
        const some = addEnvironment(oneEnvironment(), ROOT_ID, {
            name: 'staging',
            production: false,
            runIn: ['shop'],
        })
        expect(instancesOf(some, 'shop').map((i) => i.environment)).toEqual([
            'staging',
            'production',
        ])
        expect(instancesOf(some, 'api').map((i) => i.environment)).toEqual([
            'production',
        ])
    })
    it('declares a second production-tier environment after the first', () => {
        const s = addEnvironment(oneEnvironment(), ROOT_ID, {
            name: 'prod-eu',
            production: true,
        })
        expect(
            visibleEnvironments(s, 'shop').map((e) => [e.name, e.tier])
        ).toEqual([
            ['production', 'production'],
            ['prod-eu', 'production'],
        ])
        expect(s.environments.find((e) => e.name === 'prod-eu')?.kind).toBe(
            'production'
        )
    })
    it('refuses what the model refuses', () => {
        const s = oneEnvironment()
        expect(
            addEnvironment(s, ROOT_ID, { name: 'pr-1', production: false })
        ).toBe(s)
        expect(
            addEnvironment(s, ROOT_ID, {
                name: 'production',
                production: false,
            })
        ).toBe(s)
    })
    it('suggests names only while there is one environment', () => {
        const s = oneEnvironment()
        expect(suggestedEnvironmentNames(s, 'shop')).toEqual([
            'staging',
            'qa',
            'dev',
        ])
        expect(
            suggestedEnvironmentNames(
                addEnvironment(s, ROOT_ID, {
                    name: 'staging',
                    production: false,
                }),
                'shop'
            )
        ).toEqual([])
        expect(suggestedEnvironmentNames(fixture(), 'shop')).toEqual([])
    })
})

describe('removing an environment', () => {
    it('keeps the last production environment while services run under it', () => {
        const s = ensureProduction(fixture(), ROOT_ID)
        const id = s.environments[0]?.id ?? ''
        expect(removeEnvironmentProblem(s, id)).toContain('3 services run here')
        const empty = seedNewTree()
        expect(
            removeEnvironmentProblem(empty, empty.environments[0]?.id ?? '')
        ).toBeNull()
    })
    it('lets a second production environment or any other environment go', () => {
        let s = ensureProduction(fixture(), ROOT_ID)
        s = addEnvironment(s, ROOT_ID, { name: 'staging', production: false })
        s = addEnvironment(s, ROOT_ID, { name: 'prod-eu', production: true })
        for (const name of ['staging', 'prod-eu', 'production']) {
            expect(
                removeEnvironmentProblem(
                    s,
                    s.environments.find((e) => e.name === name)?.id ?? ''
                )
            ).toBeNull()
        }
    })
})
