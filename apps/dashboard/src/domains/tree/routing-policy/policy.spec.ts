import { describe, expect, it } from 'vitest'

import {
    allowedSet,
    allowText,
    blocksDeploy,
    effectiveValue,
    ladderOf,
    narrowingChoicesFor,
    rangeAllowFor,
    violationsOf,
} from './policy'
import { specOf } from '../schema/default-schema'
import {
    EMPTY_CONTEXT,
    type SchemaContext,
    type SettingSpec,
} from '../schema/types'
import { resolveSetting } from '../settings-previews/settings'
import {
    allowProblem,
    clearAllow,
    removeSetting,
    setAllow,
    setSetting,
} from '../core/state'
import {
    ROOT_ID,
    type Allow,
    type SettingEntry,
    type TreeState,
} from '../core/types'

const g = (id: string, parentId: string | null, slug: string) => ({
    id,
    parentId,
    slug,
    name: slug,
    description: '',
    projectId: null,
    reserved: false,
})

/** acme > payments > checkout > api, and web directly under payments. */
function fixture(): TreeState {
    return {
        groups: [
            g(ROOT_ID, null, 'acme'),
            g('pay', ROOT_ID, 'payments'),
            g('co', 'pay', 'checkout'),
        ],
        services: [
            {
                id: 'api',
                groupId: 'co',
                slug: 'api',
                name: 'api',
                projectId: null,
            },
            {
                id: 'web',
                groupId: 'pay',
                slug: 'web',
                name: 'web',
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

const need = (key: string): SettingSpec => {
    const found = specOf(key)
    if (found === undefined) throw new Error(`no spec for ${key}`)
    return found
}

const ROLLOUT = 'releases.rollout'
const MAX = 'previews.maxConcurrent'
const rollout = need(ROLLOUT)
const ctx = EMPTY_CONTEXT
const vals = (...values: string[]): Allow => ({ kind: 'values', values })

/** Writes an entry straight into the state, the way old or imported data can hold one. */
function raw(
    s: TreeState,
    entry: Partial<SettingEntry> & { nodeId: string; key: string }
): TreeState {
    const full = {
        id: `raw:${String(s.settings.length)}`,
        value: null,
        enforced: false,
        envKind: null,
        ...entry,
    } as SettingEntry
    return { ...s, settings: [...s.settings, full] }
}

describe('allowed set', () => {
    it('intersects the universe with every level from the root down, the node included', () => {
        let s = fixture()
        s = setAllow(s, ROOT_ID, ROLLOUT, vals('rolling', 'recreate', 'canary'))
        s = setAllow(s, 'pay', ROLLOUT, vals('rolling', 'canary'))
        s = setAllow(s, 'co', ROLLOUT, vals('canary'))
        expect(allowedSet(s, ROOT_ID, rollout, ctx).values).toEqual([
            'rolling',
            'recreate',
            'canary',
        ])
        expect(allowedSet(s, 'pay', rollout, ctx).values).toEqual([
            'rolling',
            'canary',
        ])
        const api = allowedSet(s, 'api', rollout, ctx)
        expect(api.values).toEqual(['canary'])
        expect(api.limitedBy.map((entry) => entry.groupName)).toEqual([
            'acme',
            'payments',
            'checkout',
        ])
        // The first level, root first, whose allow leaves a choice out is named.
        expect(api.excludedBy).toEqual({
            'blue-green': ROOT_ID,
            recreate: 'pay',
            rolling: 'co',
        })
        // A level that narrows nothing leaves the universe whole.
        expect(allowedSet(fixture(), 'api', rollout, ctx)).toMatchObject({
            limited: false,
            empty: false,
            values: ['rolling', 'recreate', 'blue-green', 'canary'],
        })
    })

    it("a level's own allow constrains its own value", () => {
        let s = setSetting(fixture(), 'pay', ROLLOUT, 'blue-green')
        s = setAllow(s, 'pay', ROLLOUT, vals('rolling', 'canary'))
        // Its own value stays in effect and is flagged.
        expect(effectiveValue(s, 'pay', rollout, ctx)).toMatchObject({
            value: 'blue-green',
            status: 'violation',
        })
        // A node below did not choose it: it is skipped and the person has to choose.
        expect(effectiveValue(s, 'api', rollout, ctx)).toMatchObject({
            value: null,
            status: 'needs-choice',
        })
    })

    it('an environment-scoped allow intersects with the unscoped ones and cannot escape them', () => {
        let s = setAllow(
            fixture(),
            ROOT_ID,
            ROLLOUT,
            vals('rolling', 'recreate')
        )
        s = setAllow(s, 'pay', ROLLOUT, vals('rolling'), 'production')
        expect(allowedSet(s, 'api', rollout, ctx, 'production').values).toEqual(
            ['rolling']
        )
        expect(allowedSet(s, 'api', rollout, ctx, 'staging').values).toEqual([
            'rolling',
            'recreate',
        ])
        expect(allowedSet(s, 'api', rollout, ctx, null).values).toEqual([
            'rolling',
            'recreate',
        ])
        // Scoping cannot add what the unscoped level excluded.
        expect(
            allowProblem(s, 'pay', ROLLOUT, vals('canary'), ctx, 'production')
        ).toContain('already excludes it')
        expect(setAllow(s, 'pay', ROLLOUT, vals('canary'), 'production')).toBe(
            s
        )
        // And if data holds such a thing anyway, the two intersect to nothing instead of the scoped one replacing the other.
        const bad = raw(
            setAllow(fixture(), ROOT_ID, ROLLOUT, vals('rolling', 'recreate')),
            {
                nodeId: 'pay',
                key: ROLLOUT,
                envKind: 'production',
                allow: vals('canary'),
            }
        )
        expect(
            allowedSet(bad, 'api', rollout, ctx, 'production')
        ).toMatchObject({ values: [], empty: true })
        expect(
            effectiveValue(bad, 'api', rollout, ctx, 'production')
        ).toMatchObject({ value: null, status: 'blocked' })
    })
})

describe('writing a restriction', () => {
    it('never widens what the level above allows', () => {
        const s = setAllow(fixture(), ROOT_ID, ROLLOUT, vals('rolling'))
        expect(
            allowProblem(s, 'pay', ROLLOUT, vals('rolling', 'canary'), ctx)
        ).toContain('"canary"')
        expect(setAllow(s, 'pay', ROLLOUT, vals('rolling', 'canary'))).toBe(s)
        const ranged = setAllow(fixture(), ROOT_ID, MAX, {
            kind: 'range',
            min: 2,
            max: 10,
        })
        expect(
            allowProblem(ranged, 'pay', MAX, { kind: 'range', max: 20 }, ctx)
        ).toContain('at most 10')
        expect(
            allowProblem(ranged, 'pay', MAX, { kind: 'range', min: 1 }, ctx)
        ).toContain('at least 2')
        expect(
            allowProblem(
                ranged,
                'pay',
                MAX,
                { kind: 'range', min: 3, max: 8 },
                ctx
            )
        ).toBeNull()
    })

    it('refuses an empty restriction', () => {
        const s = fixture()
        expect(allowProblem(s, ROOT_ID, ROLLOUT, vals(), ctx)).toBe(
            'Keep at least one choice.'
        )
        expect(allowProblem(s, ROOT_ID, MAX, { kind: 'range' }, ctx)).toBe(
            'Set the lowest or highest value that stays available.'
        )
        expect(
            allowProblem(
                s,
                ROOT_ID,
                MAX,
                { kind: 'range', min: 5, max: 2 },
                ctx
            )
        ).toBe('The lowest value is above the highest.')
        // A range that leaves nothing once the group above is taken into account.
        const capped = setAllow(s, ROOT_ID, MAX, { kind: 'range', max: 10 })
        expect(
            allowProblem(capped, 'pay', MAX, { kind: 'range', min: 20 }, ctx)
        ).toContain('Nothing would be left')
        expect(
            allowProblem(s, ROOT_ID, ROLLOUT, vals('teleport'), ctx)
        ).toContain('not one of the choices')
    })

    it('refuses to narrow a toggle: it is locked instead', () => {
        expect(
            allowProblem(
                fixture(),
                ROOT_ID,
                'releases.approvals',
                vals('true'),
                ctx
            )
        ).toContain('Lock')
    })

    it('refuses an allow that would exclude a value enforced at or above it', () => {
        let s = setSetting(fixture(), ROOT_ID, ROLLOUT, 'rolling', {
            enforced: true,
        })
        s = setAllow(s, 'pay', ROLLOUT, vals('rolling', 'canary'))
        expect(allowProblem(s, 'co', ROLLOUT, vals('canary'), ctx)).toBe(
            'acme enforces "rolling" here; it must stay allowed.'
        )
        expect(setAllow(s, 'co', ROLLOUT, vals('canary'))).toBe(s)
        expect(allowProblem(s, 'co', ROLLOUT, vals('rolling'), ctx)).toBeNull()
    })

    it('keeps the value when the allow changes, and the allow when the value changes', () => {
        let s = setSetting(fixture(), 'pay', ROLLOUT, 'rolling')
        s = setAllow(s, 'pay', ROLLOUT, vals('rolling', 'canary'))
        const here = (state: TreeState) =>
            state.settings.filter(
                (entry) => entry.nodeId === 'pay' && entry.key === ROLLOUT
            )
        expect(here(s)).toHaveLength(1)
        expect(here(s)[0]).toMatchObject({
            value: 'rolling',
            allow: vals('rolling', 'canary'),
        })
        s = setSetting(s, 'pay', ROLLOUT, 'canary')
        expect(here(s)[0]).toMatchObject({
            value: 'canary',
            allow: vals('rolling', 'canary'),
        })
        // Removing the value keeps the restriction, and an entry with only a restriction takes no part in resolution.
        s = removeSetting(s, 'pay', ROLLOUT)
        expect(here(s)).toHaveLength(1)
        expect(here(s)[0]?.allow).toEqual(vals('rolling', 'canary'))
        expect(resolveSetting(s, 'api', ROLLOUT)).toBeNull()
        s = setSetting(s, 'pay', ROLLOUT, 'rolling')
        expect(here(s)[0]).toMatchObject({
            value: 'rolling',
            allow: vals('rolling', 'canary'),
        })
        // Clearing the allow keeps the value; clearing an allow-only entry removes it.
        s = clearAllow(s, 'pay', ROLLOUT)
        expect(here(s)[0]).toMatchObject({ value: 'rolling', allow: null })
        expect(removeSetting(s, 'pay', ROLLOUT).settings).toHaveLength(0)
        expect(
            clearAllow(
                setAllow(fixture(), 'pay', ROLLOUT, vals('rolling')),
                'pay',
                ROLLOUT
            ).settings
        ).toHaveLength(0)
    })
})

describe('ranges', () => {
    it('intersects as the highest minimum and the lowest maximum', () => {
        let s = setAllow(fixture(), ROOT_ID, MAX, {
            kind: 'range',
            min: 2,
            max: 50,
        })
        s = setAllow(s, 'pay', MAX, { kind: 'range', min: 5 })
        s = setAllow(s, 'co', MAX, { kind: 'range', max: 20 })
        expect(allowedSet(s, 'api', need(MAX), ctx).range).toEqual({
            min: 5,
            max: 20,
        })
        expect(allowedSet(s, 'pay', need(MAX), ctx).range).toEqual({
            min: 5,
            max: 50,
        })
    })

    it('reads a duration range in minutes', () => {
        const duration: SettingSpec = {
            key: 'x.lifetime',
            section: 'previews',
            label: 'Lifetime',
            hint: '',
            mode: 'default',
            control: { type: 'duration', units: ['m', 'h', 'd'] },
        }
        let s = raw(fixture(), {
            nodeId: ROOT_ID,
            key: 'x.lifetime',
            allow: { kind: 'range', min: 60, max: 10080 },
        })
        s = raw(s, {
            nodeId: 'pay',
            key: 'x.lifetime',
            allow: { kind: 'range', max: 1440 },
        })
        expect(allowedSet(s, 'api', duration, ctx).range).toEqual({
            min: 60,
            max: 1440,
        })
        s = raw(s, { nodeId: 'api', key: 'x.lifetime', value: '48h' })
        const found = violationsOf(s, ctx, [duration])
        expect(found).toHaveLength(1)
        expect(found[0]).toMatchObject({
            nodeId: 'api',
            offending: ['48h'],
            policyNodeId: 'pay',
        })
    })
})

describe('defaults and choices', () => {
    const withDefault = (value: string): SettingSpec => ({
        ...rollout,
        default: value,
    })

    it('uses the default when it is allowed', () => {
        const s = setAllow(fixture(), 'pay', ROLLOUT, vals('rolling', 'canary'))
        expect(effectiveValue(s, 'api', withDefault('rolling'), ctx)).toEqual(
            expect.objectContaining({
                value: 'rolling',
                status: 'ok',
                source: { kind: 'default', nodeId: null },
            })
        )
    })

    it('takes the only allowed choice when the default is outside the set', () => {
        const s = setAllow(fixture(), 'pay', ROLLOUT, vals('rolling'))
        expect(
            effectiveValue(s, 'api', withDefault('blue-green'), ctx)
        ).toMatchObject({
            value: 'rolling',
            status: 'defaulted-by-policy',
            source: { kind: 'policy', nodeId: 'pay' },
        })
    })

    it('asks for a choice when the default is outside a set with several members', () => {
        const s = setAllow(fixture(), 'pay', ROLLOUT, vals('rolling', 'canary'))
        expect(
            effectiveValue(s, 'api', withDefault('blue-green'), ctx)
        ).toMatchObject({ value: null, status: 'needs-choice' })
    })

    it('says blocked when nothing is left, for instance when the only allowed provider is not connected', () => {
        const dns = need('domains.dnsProvider')
        const only: SchemaContext = {
            ...ctx,
            providers: {
                ...ctx.providers,
                dns: [{ value: 'r53', label: 'Route 53' }],
            },
        }
        const s = raw(fixture(), {
            nodeId: ROOT_ID,
            key: 'providers.allow.dns',
            value: ['cf'],
        })
        expect(effectiveValue(s, 'api', dns, only)).toMatchObject({
            value: null,
            status: 'blocked',
        })
    })

    it('lets an enforced value beat the order of narrowing and of nearness', () => {
        let s = setSetting(fixture(), ROOT_ID, ROLLOUT, 'rolling', {
            enforced: true,
        })
        s = setAllow(s, 'pay', ROLLOUT, vals('rolling', 'canary'))
        s = raw(s, { nodeId: 'pay', key: ROLLOUT, value: 'canary' })
        // Nearer and allowed, but the enforced value above wins.
        expect(effectiveValue(s, 'api', rollout, ctx)).toMatchObject({
            value: 'rolling',
            status: 'ok',
            source: { kind: 'enforced', nodeId: ROOT_ID },
        })
    })
})

describe('violations', () => {
    it('appear when an allow is added above a stored value, name the group that causes them, and block deploys', () => {
        let s = setSetting(fixture(), 'pay', ROLLOUT, 'recreate')
        s = setSetting(s, 'api', ROLLOUT, 'blue-green')
        expect(violationsOf(s, ctx)).toEqual([])
        expect(blocksDeploy(s, 'api', ctx)).toEqual([])
        s = setAllow(s, ROOT_ID, ROLLOUT, vals('rolling', 'canary'))
        const found = violationsOf(s, ctx)
        expect(
            found.map((entry) => [
                entry.nodeId,
                entry.key,
                entry.offending,
                entry.policyNodeId,
                entry.envKind,
            ])
        ).toEqual([
            ['pay', ROLLOUT, ['recreate'], ROOT_ID, null],
            ['api', ROLLOUT, ['blue-green'], ROOT_ID, null],
        ])
        expect(found[1]?.message).toBe(
            'api holds "blue-green" for Rollout strategy, which acme does not allow.'
        )
        // A service is blocked by its own violation and by one held by a group above it; others are not.
        expect(blocksDeploy(s, 'api', ctx)).toHaveLength(2)
        expect(blocksDeploy(s, 'web', ctx)).toEqual([
            'payments holds "recreate" for Rollout strategy, which acme does not allow.',
        ])
        expect(
            blocksDeploy(
                setAllow(fixture(), ROOT_ID, ROLLOUT, vals('rolling')),
                'web',
                ctx
            )
        ).toEqual([])
    })
})

describe('legacy providers.allow keys', () => {
    const provided: SchemaContext = {
        ...ctx,
        providers: {
            ...ctx.providers,
            dns: [
                { value: 'cf', label: 'Cloudflare' },
                { value: 'r53', label: 'Route 53' },
            ],
            registry: [
                { value: 'gh', label: 'GHCR' },
                { value: 'ecr', label: 'ECR' },
            ],
        },
    }

    it('are read as an allow on the key that consumes the provider', () => {
        let s = raw(fixture(), {
            nodeId: ROOT_ID,
            key: 'providers.allow.dns',
            value: ['cf'],
        })
        s = raw(s, {
            nodeId: 'pay',
            key: 'providers.allow.registry',
            value: ['gh'],
        })
        expect(
            allowedSet(s, 'api', need('domains.dnsProvider'), provided).values
        ).toEqual(['cf'])
        expect(
            allowedSet(s, 'api', need('providers.registry'), provided).values
        ).toEqual(['gh'])
        expect(
            allowedSet(s, ROOT_ID, need('providers.registry'), provided).values
        ).toEqual(['gh', 'ecr'])
    })

    it('make a stored provider outside the list a violation that blocks the deploy', () => {
        let s = raw(fixture(), {
            nodeId: ROOT_ID,
            key: 'providers.allow.dns',
            value: ['cf'],
        })
        s = raw(s, { nodeId: 'api', key: 'domains.dnsProvider', value: 'r53' })
        const found = violationsOf(s, provided)
        expect(found).toHaveLength(1)
        expect(found[0]).toMatchObject({
            nodeId: 'api',
            key: 'domains.dnsProvider',
            offending: ['r53'],
            policyNodeId: ROOT_ID,
        })
        expect(blocksDeploy(s, 'api', provided)).toHaveLength(1)
    })
})

describe('the ladder', () => {
    it('lists every level that sets or narrows, root first, with what decided the value', () => {
        let s = setAllow(
            fixture(),
            ROOT_ID,
            ROLLOUT,
            vals('rolling', 'canary', 'recreate')
        )
        s = setSetting(s, 'pay', ROLLOUT, 'recreate')
        s = setSetting(s, 'api', ROLLOUT, 'canary')
        expect(ladderOf(s, 'api', ROLLOUT)).toMatchObject([
            {
                nodeId: ROOT_ID,
                groupName: 'acme',
                status: 'narrowed',
                allow: vals('rolling', 'canary', 'recreate'),
            },
            { nodeId: 'pay', status: 'overridden', value: 'recreate' },
            { nodeId: 'api', status: 'winner', value: 'canary' },
        ])
        // Below the group that set it, the group's value decides.
        expect(
            ladderOf(s, 'co', ROLLOUT).map((rung) => [rung.nodeId, rung.status])
        ).toEqual([
            [ROOT_ID, 'narrowed'],
            ['pay', 'winner'],
        ])
        // Once payments narrows away the value it holds, it is skipped for everything below it.
        s = setAllow(s, 'pay', ROLLOUT, vals('rolling', 'canary'))
        expect(ladderOf(s, 'co', ROLLOUT)).toMatchObject([
            { nodeId: ROOT_ID, status: 'narrowed' },
            {
                nodeId: 'pay',
                status: 'skipped',
                value: 'recreate',
                allow: vals('rolling', 'canary'),
            },
        ])
        expect(effectiveValue(s, 'co', rollout, ctx)).toMatchObject({
            value: null,
            status: 'needs-choice',
        })
    })
})

describe('narrowing editor model', () => {
    it('offers only the choices the levels above allow and names the limiting group', () => {
        let s = setAllow(fixture(), ROOT_ID, ROLLOUT, vals('rolling', 'canary'))
        s = setAllow(s, 'pay', ROLLOUT, vals('canary'))
        const choices = narrowingChoicesFor(s, 'pay', rollout, ctx)
        expect(
            choices.filter((choice) => choice.available).map((c) => c.value)
        ).toEqual(['rolling', 'canary'])
        const excluded = choices.find((choice) => choice.value === 'blue-green')
        expect(excluded).toMatchObject({
            available: false,
            reason: expect.stringContaining('acme limits this to'),
        })
        expect(excluded?.reason).toContain('Rolling, Canary')

        const child = narrowingChoicesFor(s, 'co', rollout, ctx)
        expect(
            child.filter((choice) => choice.available).map((c) => c.value)
        ).toEqual(['canary'])
        expect(
            child.find((choice) => choice.value === 'rolling')
        ).toMatchObject({
            available: false,
            reason: 'payments limits this to Canary.',
        })
    })

    it('reports ancestor range bounds and the own allow', () => {
        let s = setAllow(fixture(), ROOT_ID, MAX, {
            kind: 'range',
            min: 2,
            max: 10,
        })
        s = setAllow(s, 'pay', MAX, { kind: 'range', min: 4 })
        const info = rangeAllowFor(s, 'pay', MAX)
        expect(info.parent).toEqual({ min: 2, max: 10 })
        expect(info.own).toEqual({ min: 4 })
        expect(info.limitedBy).toEqual([{ nodeId: ROOT_ID, groupName: 'acme' }])
        expect(allowText({ kind: 'range', min: 2, max: 10 })).toBe('2 to 10')
        expect(
            allowText({ kind: 'values', values: ['rolling', 'canary'] })
        ).toBe('rolling, canary')
    })
})
