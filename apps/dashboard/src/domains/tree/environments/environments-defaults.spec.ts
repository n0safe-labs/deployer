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
import { toApply } from '../core/wire'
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

describe('starting an environment from production', () => {
    function withProductionSettings(): TreeState {
        let s = ensureProduction(fixture(), ROOT_ID)
        s = {
            ...s,
            settings: [
                {
                    id: 'p-domain',
                    nodeId: ROOT_ID,
                    key: 'domains.domain',
                    value: 'example.com',
                    enforced: false,
                    envKind: 'production',
                },
                {
                    id: 'p-dns',
                    nodeId: ROOT_ID,
                    key: 'domains.dnsProvider',
                    value: 'cloudflare',
                    enforced: true,
                    envKind: 'production',
                },
                {
                    id: 'p-regions',
                    nodeId: ROOT_ID,
                    key: 'placement.regions',
                    value: ['eu-west'],
                    enforced: false,
                    envKind: 'production',
                },
                {
                    id: 'p-constraints',
                    nodeId: ROOT_ID,
                    key: 'runtime.placement.constraints',
                    value: 'node.role==worker',
                    enforced: false,
                    envKind: 'production',
                },
                {
                    id: 'p-vars',
                    nodeId: ROOT_ID,
                    key: 'variables.vars',
                    value: { SECRET: 'not-copied' },
                    enforced: false,
                    envKind: 'production',
                },
                {
                    id: 'p-releases',
                    nodeId: ROOT_ID,
                    key: 'releases.rollout',
                    value: 'canary',
                    enforced: false,
                    envKind: 'production',
                },
                {
                    id: 'p-unscoped',
                    nodeId: ROOT_ID,
                    key: 'domains.issuer',
                    value: 'bring-your-own',
                    enforced: false,
                    envKind: null,
                },
                {
                    id: 'p-descendant',
                    nodeId: 'sf',
                    key: 'domains.domain',
                    value: 'shop.example.com',
                    enforced: false,
                    envKind: 'production',
                },
                {
                    id: 'existing-domain',
                    nodeId: ROOT_ID,
                    key: 'domains.domain',
                    value: 'existing.example.com',
                    enforced: false,
                    envKind: 'custom',
                },
            ],
        }
        return s
    }

    it('copies only production-scoped placement and domain settings into the new environment scope', () => {
        const before = withProductionSettings()
        const after = addEnvironment(before, ROOT_ID, {
            name: 'staging',
            production: false,
            copyFromProduction: true,
        })
        const target = after.environments.find(
            (entry) => entry.name === 'staging'
        )
        expect(target?.kind).toBe('custom')
        const copied = after.settings.filter(
            (entry) => entry.nodeId === ROOT_ID && entry.envKind === 'custom'
        )
        const byKey = new Map(copied.map((entry) => [entry.key, entry]))
        // Existing target row wins; each key is copied once.
        expect(
            copied.filter((entry) => entry.key === 'domains.domain')
        ).toHaveLength(1)
        expect(byKey.get('domains.domain')?.value).toBe('existing.example.com')
        expect(byKey.get('domains.dnsProvider')).toMatchObject({
            value: 'cloudflare',
            enforced: true,
        })
        expect(byKey.get('placement.regions')?.value).toEqual(['eu-west'])
        expect(byKey.get('runtime.placement.constraints')?.value).toBe(
            'node.role==worker'
        )
        // Never copied: variables/secrets, other sections, unscoped rows, descendants.
        expect(byKey.has('variables.vars')).toBe(false)
        expect(byKey.has('releases.rollout')).toBe(false)
        expect(byKey.has('domains.issuer')).toBe(false)
        expect(
            after.settings.some(
                (entry) => entry.nodeId === 'sf' && entry.envKind === 'custom'
            )
        ).toBe(false)
        // The copy is a fresh array, not a shared reference.
        expect(byKey.get('placement.regions')?.value).not.toBe(
            before.settings.find((entry) => entry.id === 'p-regions')?.value
        )
        // Instances only change for services explicitly opted in (none here).
        expect(instancesOf(after, 'shop').map((i) => i.environment)).toEqual([
            'production',
        ])
    })

    it('copies nothing when the option is off or the target is production-scoped', () => {
        const before = withProductionSettings()
        const off = addEnvironment(before, ROOT_ID, {
            name: 'staging',
            production: false,
        })
        expect(
            off.settings
                .filter(
                    (entry) =>
                        entry.nodeId === ROOT_ID && entry.envKind === 'custom'
                )
                .map((entry) => entry.key)
        ).toEqual(['domains.domain'])

        const prod = addEnvironment(before, ROOT_ID, {
            name: 'prod-eu',
            production: true,
            copyFromProduction: true,
        })
        const scoped = prod.settings
            .filter((entry) => entry.nodeId === ROOT_ID)
            .map((entry) => `${entry.key}|${entry.envKind ?? '*'}`)
        expect(new Set(scoped).size).toBe(scoped.length)
    })

    it('persists copied rows through the tree apply wire shape', () => {
        const after = addEnvironment(withProductionSettings(), ROOT_ID, {
            name: 'staging',
            production: false,
            copyFromProduction: true,
        })
        const wire = toApply(after)
        expect(wire.expectedVersion).toBe(1)
        expect(
            wire.settings.find(
                (entry) =>
                    entry.groupId === ROOT_ID &&
                    entry.key === 'domains.dnsProvider' &&
                    entry.envKind === 'custom'
            )
        ).toMatchObject({ value: 'cloudflare', enforced: true })
        const scopes = wire.settings.map(
            (entry) => `${entry.groupId}|${entry.key}|${entry.envKind ?? '*'}`
        )
        expect(new Set(scopes).size).toBe(scopes.length)
    })
})
