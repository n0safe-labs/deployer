import { describe, expect, it } from 'vitest'

import {
    visibleEnvironments,
    instancesOf,
    showsEnvironmentUi,
    environmentProblem,
    servicesInEnvironment,
} from '../environments/environments'
import { boundaryOf, canReach } from '../network/exposure'
import { previewMove } from '../mutations/move'
import { internalName, nodeAtPath, pathOfNode, nameProblem } from './path'
import {
    baselineChoices,
    baselineEnvironment,
    canStartPreview,
    previewInstanceId,
    previewProblems,
    previewSafeMode,
    resolveBaseline,
    resolvePreviewDefaults,
} from '../settings-previews/previews'
import { resolveSetting, validateWrite } from '../settings-previews/settings'
import {
    createGroup,
    deleteGroup,
    moveNode,
    setSetting,
    declareEnvironment,
    setServiceEnvironments,
    removeSetting,
} from './state'
import { ROOT_ID, type TreeState } from './types'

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
            g('ops', ROOT_ID, 'ops'),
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
                groupId: 'ops',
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

describe('paths', () => {
    it('addresses nodes and reverses the internal name', () => {
        const s = fixture()
        expect(pathOfNode(s, 'api')).toBe('northwind/storefront/eu/api')
        expect(internalName('northwind/storefront/shop')).toBe(
            'shop.storefront.northwind.internal'
        )
        expect(nodeAtPath(s, 'northwind/storefront/shop')).toMatchObject({
            kind: 'service',
        })
        expect(nodeAtPath(s, 'northwind/storefront/eu')).toMatchObject({
            kind: 'group',
        })
        expect(nodeAtPath(s, 'northwind/nope')).toBeUndefined()
    })
    it('refuses a clashing sibling name', () => {
        expect(nameProblem(fixture(), 'sf', 'shop')).not.toBeNull()
        expect(nameProblem(fixture(), 'sf', 'cart')).toBeNull()
    })
    it('stops at 8 levels', () => {
        let s = fixture()
        let parent = 'eu'
        for (let i = 0; i < 5; i += 1) {
            s = createGroup(s, parent, `g${String(i)}`)
            parent = s.groups.at(-1)?.id ?? parent
        }
        expect(s.groups.length).toBe(9) // root, sf, eu + 5 = levels 1..8, plus ops
        expect(createGroup(s, parent, 'too-deep')).toBe(s)
    })
})

describe('settings', () => {
    it('nearest default wins, enforcement locks from the top', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'releases.rollout', 'rolling')
        s = setSetting(s, 'sf', 'releases.rollout', 'canary')
        expect(resolveSetting(s, 'shop', 'releases.rollout')?.value).toBe(
            'canary'
        )
        s = setSetting(s, ROOT_ID, 'releases.approvals', true, {
            enforced: true,
        })
        expect(
            validateWrite(s, 'sf', 'releases.approvals', false)
        ).not.toBeNull()
        expect(setSetting(s, 'sf', 'releases.approvals', false)).toBe(s)
        expect(resolveSetting(s, 'shop', 'releases.approvals')).toMatchObject({
            value: true,
            locked: true,
            enforcedBy: ROOT_ID,
        })
    })
    it('merges maps and lists down the tree', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'variables.vars', { A: '1' })
        s = setSetting(s, 'sf', 'variables.vars', { B: '2' })
        expect(resolveSetting(s, 'shop', 'variables.vars')?.value).toEqual({
            A: '1',
            B: '2',
        })
    })
    it('environment-kind values beat unscoped at the same level', () => {
        let s = fixture()
        s = setSetting(s, 'sf', 'releases.rollout', 'rolling')
        s = setSetting(s, 'sf', 'releases.rollout', 'blue-green', {
            envKind: 'production',
        })
        expect(
            resolveSetting(s, 'shop', 'releases.rollout', 'production')?.value
        ).toBe('blue-green')
        expect(
            resolveSetting(s, 'shop', 'releases.rollout', 'staging')?.value
        ).toBe('rolling')
    })
    it('reset to inherited', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'ownership.tier', 'standard')
        s = setSetting(s, 'sf', 'ownership.tier', 'critical')
        s = removeSetting(s, 'sf', 'ownership.tier')
        expect(resolveSetting(s, 'shop', 'ownership.tier')).toMatchObject({
            value: 'standard',
            fromNodeId: ROOT_ID,
        })
    })
})

describe('environments', () => {
    it('inherits, merges by name and creates instances', () => {
        let s = fixture()
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
            order: 1,
        })
        s = declareEnvironment(s, ROOT_ID, {
            name: 'staging',
            kind: 'staging',
            order: 0,
        })
        expect(visibleEnvironments(s, 'api').map((e) => e.name)).toEqual([
            'staging',
            'production',
        ])
        // Two environments are visible and the service chose none: one shared instance.
        expect(instancesOf(s, 'api')).toEqual([
            {
                id: 'northwind/storefront/eu/api',
                serviceId: 'api',
                environment: null,
                kind: null,
                tier: null,
            },
        ])
        const ids = s.environments.map((e) => e.id)
        s = setServiceEnvironments(s, 'api', ids)
        expect(instancesOf(s, 'api').map((i) => i.id)).toEqual([
            'northwind/storefront/eu/api@staging',
            'northwind/storefront/eu/api@production',
        ])
    })
    it('reads the tier of each environment, never the stored kind', () => {
        let s = fixture()
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
            order: 1,
        })
        s = declareEnvironment(s, ROOT_ID, {
            name: 'staging',
            kind: 'staging',
            order: 0,
        })
        s = declareEnvironment(s, ROOT_ID, {
            name: 'sandbox',
            kind: 'custom',
            order: 2,
        })
        expect(
            visibleEnvironments(s, 'shop').map((e) => [e.name, e.tier])
        ).toEqual([
            ['staging', 'other'],
            ['production', 'production'],
            ['sandbox', 'other'],
        ])
    })
    it('rejects the same name with another tier, accepts it with the same tier', () => {
        let s = fixture()
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
        })
        s = declareEnvironment(s, ROOT_ID, {
            name: 'qa',
            kind: 'staging',
            order: 1,
        })
        expect(
            declareEnvironment(s, 'sf', { name: 'production', kind: 'staging' })
        ).toBe(s)
        expect(
            declareEnvironment(s, 'sf', { name: 'qa', kind: 'production' })
        ).toBe(s)
        // staging and development are both the other tier, so this is the same environment.
        const same = declareEnvironment(s, 'sf', {
            name: 'qa',
            kind: 'development',
        })
        expect(same).not.toBe(s)
        expect(
            visibleEnvironments(same, 'shop').find((e) => e.name === 'qa')
                ?.declarationIds
        ).toHaveLength(2)
    })
    it('lets a group change its own tier without clashing with itself', () => {
        let s = fixture()
        s = declareEnvironment(s, 'sf', { name: 'qa', kind: 'staging' })
        const row = s.environments[0]
        expect(
            environmentProblem(
                s,
                'sf',
                { name: 'qa', kind: 'production' },
                row?.id
            )
        ).toBeNull()
    })
    it('keeps names that start with pr- or preview for previews', () => {
        const s = fixture()
        for (const name of ['pr-142', 'pr-1', 'preview', 'preview-eu']) {
            expect(
                environmentProblem(s, ROOT_ID, { name, kind: 'custom' })
            ).not.toBeNull()
            expect(
                declareEnvironment(s, ROOT_ID, { name, kind: 'custom' })
            ).toBe(s)
        }
        // A name that merely contains the word is fine.
        expect(
            environmentProblem(s, ROOT_ID, {
                name: 'eu-preview',
                kind: 'custom',
            })
        ).toBeNull()
        expect(
            environmentProblem(s, ROOT_ID, {
                name: 'a'.repeat(33),
                kind: 'custom',
            })
        ).not.toBeNull()
    })
    it('with one environment a service with no choice runs there, and no environment words show', () => {
        let s = fixture()
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
        })
        expect(showsEnvironmentUi(s, 'api')).toBe(false)
        expect(instancesOf(s, 'api')).toEqual([
            {
                id: 'northwind/storefront/eu/api@production',
                serviceId: 'api',
                environment: 'production',
                kind: 'production',
                tier: 'production',
            },
        ])
        expect(servicesInEnvironment(s, 'production').sort()).toEqual([
            'api',
            'shop',
            'tool',
        ])
        s = declareEnvironment(s, ROOT_ID, {
            name: 'staging',
            kind: 'custom',
            order: 0,
        })
        expect(showsEnvironmentUi(s, 'api')).toBe(true)
        expect(showsEnvironmentUi(fixture(), 'api')).toBe(false)
    })
    it('a group that declares a second environment is the only place that shows environment words', () => {
        let s = fixture()
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
        })
        s = declareEnvironment(s, 'sf', {
            name: 'staging',
            kind: 'custom',
            order: 0,
        })
        expect(showsEnvironmentUi(s, 'shop')).toBe(true)
        expect(showsEnvironmentUi(s, 'tool')).toBe(false)
    })
})

describe('exposure and boundaries', () => {
    it('group reaches siblings only; ancestor reaches everything below it', () => {
        const s = fixture()
        expect(canReach(s, 'shop', 'api', { kind: 'group' })).toBe(false)
        expect(
            canReach(s, 'shop', 'api', { kind: 'ancestor', groupId: 'sf' })
        ).toBe(true)
        expect(
            canReach(s, 'shop', 'tool', { kind: 'ancestor', groupId: 'sf' })
        ).toBe(false)
        expect(
            canReach(s, 'shop', 'tool', { kind: 'ancestor', groupId: ROOT_ID })
        ).toBe(true)
        expect(canReach(s, 'shop', 'tool', { kind: 'public' })).toBe(true)
    })
    it('finds the nearest boundary', () => {
        let s = fixture()
        s = setSetting(s, 'sf', 'network.boundary', true)
        expect(boundaryOf(s, 'api')?.id).toBe('sf')
        expect(boundaryOf(s, 'tool')).toBeNull()
    })
})

describe('moves', () => {
    it('previews inherited changes and refuses cycles', () => {
        let s = fixture()
        s = setSetting(s, 'sf', 'ownership.owner', 'web')
        s = setSetting(s, 'ops', 'ownership.owner', 'platform')
        const preview = previewMove(s, 'api', 'ops')
        expect(preview.problem).toBeNull()
        expect(preview.changes).toEqual([
            {
                nodeId: 'api',
                key: 'ownership.owner',
                before: 'web',
                after: 'platform',
            },
        ])
        expect(previewMove(s, 'sf', 'eu').problem).not.toBeNull()
        expect(
            moveNode(s, 'api', 'ops').services.find((e) => e.id === 'api')
                ?.groupId
        ).toBe('ops')
    })
})

describe('reducers', () => {
    it('deletes only empty groups', () => {
        const s = fixture()
        expect(deleteGroup(s, 'sf')).toBe(s)
        const empty = createGroup(s, 'ops', 'tmp')
        const tmp = empty.groups.find((group) => group.slug === 'tmp')
        expect(deleteGroup(empty, tmp?.id ?? '').groups.length).toBe(
            s.groups.length
        )
    })
})

describe('previews', () => {
    it('inherits defaults and reports where each value comes from', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'previews.enabled', true)
        s = setSetting(s, 'sf', 'previews.ttl', '3d')
        const r = resolvePreviewDefaults(s, 'shop')
        expect(r.enabled.value).toBe(true)
        expect(r.ttl).toMatchObject({ value: '3d' })
        expect(r.ttl.source?.fromNodeId).toBe('sf')
        expect(r.maxConcurrent).toMatchObject({ value: 10, source: null })
        expect(r.baselineKind).toMatchObject({ value: 'auto', source: null })
    })
    it('borrows the last non-production environment, else production in safe mode', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'previews.enabled', true)
        expect(previewProblems(s, 'shop').map((p) => p.kind)).toEqual([
            'no-environments',
        ])
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
            order: 1,
        })
        expect(baselineEnvironment(s, 'shop')?.name).toBe('production')
        expect(resolveBaseline(s, 'shop')).toMatchObject({
            auto: true,
            safeMode: true,
            fellBack: false,
        })
        expect(previewProblems(s, 'shop').map((p) => p.kind)).toEqual([
            'production-baseline',
        ])
        s = declareEnvironment(s, ROOT_ID, {
            name: 'staging',
            kind: 'staging',
            order: 0,
        })
        s = declareEnvironment(s, ROOT_ID, {
            name: 'qa',
            kind: 'custom',
            order: 2,
        })
        // qa sorts after production but is still the last environment that is not production.
        expect(baselineEnvironment(s, 'shop')?.name).toBe('qa')
        expect(resolveBaseline(s, 'shop').safeMode).toBe(false)
        expect(previewProblems(s, 'shop')).toEqual([])
        expect(previewSafeMode(s, 'shop')).toBeNull()
    })
    it('holds a production-only preview to safe mode, whatever the settings say', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'previews.enabled', true)
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
        })
        s = setSetting(s, ROOT_ID, 'previews.dependencies', 'read-write')
        expect(previewSafeMode(s, 'shop')).toEqual({
            access: 'read-only',
            secrets: 'preview-scoped',
            jobs: false,
            consumers: false,
            webhooks: false,
            protection: 'sign-in',
        })
        // The forced mode replaces the write, so the warning is the baseline one, not a write alarm.
        expect(previewProblems(s, 'shop').map((p) => p.kind)).toEqual([
            'production-baseline',
        ])
        s = setSetting(s, ROOT_ID, 'previews.dependencies', 'namespaced')
        s = setSetting(s, ROOT_ID, 'previews.protection', 'token')
        expect(previewSafeMode(s, 'shop')).toMatchObject({
            access: 'namespaced',
            protection: 'token',
        })
    })
    it('falls back to automatic when the chosen baseline is not an environment here', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'previews.enabled', true)
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
            order: 1,
        })
        s = declareEnvironment(s, ROOT_ID, {
            name: 'staging',
            kind: 'staging',
            order: 0,
        })
        // Old stored values still work: the environment that was staging.
        s = setSetting(s, ROOT_ID, 'previews.baseline', 'staging')
        expect(baselineEnvironment(s, 'shop')?.name).toBe('staging')
        expect(previewProblems(s, 'shop')).toEqual([])
        // Nothing was ever development: previews use automatic and say so.
        s = setSetting(s, ROOT_ID, 'previews.baseline', 'development')
        expect(baselineEnvironment(s, 'shop')?.name).toBe('staging')
        expect(previewProblems(s, 'shop').map((p) => p.kind)).toEqual([
            'no-baseline',
        ])
    })
    it('offers automatic first, then every environment by name', () => {
        let s = fixture()
        expect(baselineChoices(s, 'shop').map((c) => c.value)).toEqual(['auto'])
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
            order: 1,
        })
        expect(baselineChoices(s, 'shop')[0]?.description).toContain(
            'safe mode'
        )
        s = declareEnvironment(s, ROOT_ID, {
            name: 'staging',
            kind: 'staging',
            order: 0,
        })
        const choices = baselineChoices(s, 'shop')
        expect(choices.map((c) => c.value)).toEqual([
            'auto',
            'staging',
            'production',
        ])
        expect(choices[0]?.description).toContain('staging')
    })
    it('blocks writes into production and names preview instances', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'previews.enabled', true)
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
            order: 0,
        })
        s = setSetting(s, ROOT_ID, 'previews.baseline', 'production')
        s = setSetting(s, ROOT_ID, 'previews.dependencies', 'read-write')
        expect(previewProblems(s, 'shop').map((p) => p.kind)).toEqual([
            'production-write',
        ])
        expect(previewInstanceId(s, 'shop', 142)).toBe(
            'northwind/storefront/shop@pr-142'
        )
        expect(canStartPreview(s, 'shop', 10).ok).toBe(false)
        expect(canStartPreview(s, 'shop', 2).ok).toBe(true)
    })
})
