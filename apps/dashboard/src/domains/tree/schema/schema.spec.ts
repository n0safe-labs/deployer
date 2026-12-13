import { describe, expect, it } from 'vitest'

import { KEYS } from '../core/catalog'
import { declareEnvironment, setAllow, setSetting } from '../core/state'
import { ROOT_ID, type TreeState } from '../core/types'

import {
    allowedProviderIds,
    availabilityOf,
    evaluate,
    optionsOf,
    validateValue,
} from './availability'
import { BUNDLED_SCHEMA, specOf } from './default-schema'
import { EMPTY_CONTEXT, type SchemaContext } from './types'

const g = (id: string, parentId: string | null, slug: string) => ({
    id,
    parentId,
    slug,
    name: slug,
    description: '',
    projectId: null,
    reserved: false,
})

function fixture(): TreeState {
    return {
        groups: [g(ROOT_ID, null, 'northwind'), g('sf', ROOT_ID, 'storefront')],
        services: [
            {
                id: 'shop',
                groupId: 'sf',
                slug: 'shop',
                name: 'shop',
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

const WITH_DNS: SchemaContext = {
    ...EMPTY_CONTEXT,
    providers: {
        ...EMPTY_CONTEXT.providers,
        dns: [{ value: 'cf', label: 'Cloudflare' }],
    },
}
const need = (key: string) => {
    const found = specOf(key)
    if (found === undefined) throw new Error(`no spec for ${key}`)
    return found
}

describe('the bundled schema', () => {
    it('covers every setting the catalog has and nothing else', () => {
        expect(
            KEYS.filter((def) => specOf(def.key) === undefined).map(
                (def) => def.key
            )
        ).toEqual([])
        expect(BUNDLED_SCHEMA.specs.length).toBe(KEYS.length)
    })
})

describe('availability', () => {
    it('keeps the DNS provider closed until the domain is set', () => {
        let s = fixture()
        const dns = need('domains.dnsProvider')
        expect(availabilityOf(dns, s, 'sf', WITH_DNS)).toMatchObject({
            state: 'disabled',
            because: 'requires',
        })
        s = setSetting(s, ROOT_ID, 'domains.domain', 'northwind.com')
        expect(availabilityOf(dns, s, 'sf', WITH_DNS)).toEqual({
            state: 'editable',
        })
    })
    it('only offers a stance where a boundary applies, and only on groups', () => {
        let s = fixture()
        const stance = need('network.stance')
        expect(availabilityOf(stance, s, 'sf', EMPTY_CONTEXT).state).toBe(
            'disabled'
        )
        s = setSetting(s, ROOT_ID, 'network.boundary', true)
        expect(availabilityOf(stance, s, 'sf', EMPTY_CONTEXT).state).toBe(
            'editable'
        )
        expect(availabilityOf(stance, s, 'shop', EMPTY_CONTEXT).state).toBe(
            'hidden'
        )
    })
    it('says an ancestor enforces a value', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'releases.approvals', true, {
            enforced: true,
        })
        expect(
            availabilityOf(need('releases.approvals'), s, 'sf', EMPTY_CONTEXT)
        ).toMatchObject({ state: 'disabled', because: 'enforced' })
    })
    it('hides settings that belong elsewhere', () => {
        expect(
            availabilityOf(need('access.roles'), fixture(), 'sf', EMPTY_CONTEXT)
                .state
        ).toBe('hidden')
    })
    it('reads descendants and ancestors', () => {
        let s = fixture()
        s = setSetting(s, 'shop', 'ownership.tier', 'critical')
        expect(
            evaluate(
                { op: 'set', scope: 'descendants', key: 'ownership.tier' },
                s,
                'sf',
                EMPTY_CONTEXT
            )
        ).toBe(true)
        expect(
            evaluate(
                { op: 'set', scope: 'descendants', key: 'ownership.tier' },
                s,
                'shop',
                EMPTY_CONTEXT
            )
        ).toBe(false)
        s = setSetting(s, ROOT_ID, 'ownership.owner', 'platform')
        expect(
            evaluate(
                { op: 'set', scope: 'ancestors', key: 'ownership.owner' },
                s,
                'shop',
                EMPTY_CONTEXT
            )
        ).toBe(true)
        expect(
            evaluate(
                { op: 'set', scope: 'ancestors', key: 'ownership.owner' },
                s,
                ROOT_ID,
                EMPTY_CONTEXT
            )
        ).toBe(false)
    })
})

describe('options', () => {
    it('comes from connected providers and says when there are none', () => {
        const s = fixture()
        const dns = need('domains.dnsProvider')
        expect(optionsOf(dns, s, 'sf', WITH_DNS).map((o) => o.value)).toEqual([
            'cf',
        ])
        expect(validateValue(dns, 'cf', s, 'sf', WITH_DNS)).toBeNull()
        expect(validateValue(dns, 'cf', s, 'sf', EMPTY_CONTEXT)).toContain(
            'No dns providers connected yet'
        )
        expect(validateValue(dns, 'route53', s, 'sf', WITH_DNS)).toBe(
            'Choose one of the listed values.'
        )
    })
    it('offers automatic first, then the environments the node can see', () => {
        let s = fixture()
        const baseline = need('previews.baseline')
        expect(
            optionsOf(baseline, s, 'sf', EMPTY_CONTEXT).map((o) => o.value)
        ).toEqual(['auto'])
        s = declareEnvironment(s, ROOT_ID, {
            name: 'staging',
            kind: 'staging',
            order: 0,
        })
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
            order: 1,
        })
        expect(
            optionsOf(baseline, s, 'sf', EMPTY_CONTEXT).map((o) => o.value)
        ).toEqual(['auto', 'staging', 'production'])
        // `auto` and an environment name are both accepted writes.
        expect(
            validateValue(baseline, 'auto', s, 'sf', EMPTY_CONTEXT)
        ).toBeNull()
        expect(
            validateValue(baseline, 'staging', s, 'sf', EMPTY_CONTEXT)
        ).toBeNull()
    })
    it('disables a choice that its own rule forbids and explains why', () => {
        let s = fixture()
        s = setSetting(s, ROOT_ID, 'previews.enabled', true)
        s = declareEnvironment(s, ROOT_ID, {
            name: 'production',
            kind: 'production',
            order: 0,
        })
        s = setSetting(s, ROOT_ID, 'previews.baseline', 'production')
        const access = need('previews.dependencies')
        const readWrite = optionsOf(access, s, 'sf', EMPTY_CONTEXT).find(
            (o) => o.value === 'read-write'
        )
        expect(readWrite).toMatchObject({ disabled: true })
        expect(readWrite?.reason).toContain('must not write to production')
        expect(
            validateValue(access, 'read-write', s, 'sf', EMPTY_CONTEXT)
        ).toContain('must not write to production')
        expect(
            validateValue(access, 'namespaced', s, 'sf', EMPTY_CONTEXT)
        ).toBeNull()
    })
})

describe('strict values', () => {
    const s = fixture()
    it('checks text formats', () => {
        const domain = need('domains.domain')
        expect(
            validateValue(domain, 'example.com', s, 'sf', EMPTY_CONTEXT)
        ).toBeNull()
        expect(validateValue(domain, 'Exa mple', s, 'sf', EMPTY_CONTEXT)).toBe(
            'Enter a domain such as example.com.'
        )
        const pattern = need('previews.urlPattern')
        expect(
            validateValue(
                pattern,
                'pr-{number}.{service}.{domain}',
                s,
                'sf',
                EMPTY_CONTEXT
            )
        ).toBeNull()
        expect(
            validateValue(pattern, 'preview.{service}', s, 'sf', EMPTY_CONTEXT)
        ).toContain('{number} or {branch}')
    })
    it('checks numbers, toggles and maps', () => {
        const max = need('previews.maxConcurrent')
        expect(validateValue(max, 5, s, 'sf', EMPTY_CONTEXT)).toBeNull()
        expect(validateValue(max, 0, s, 'sf', EMPTY_CONTEXT)).toBe(
            'Use 1 or more.'
        )
        expect(validateValue(max, 101, s, 'sf', EMPTY_CONTEXT)).toBe(
            'Use 100 or less.'
        )
        expect(validateValue(max, 2.5, s, 'sf', EMPTY_CONTEXT)).toBe(
            'Use steps of 1.'
        )
        expect(
            validateValue(need('runner.nonRoot'), 'yes', s, 'sf', EMPTY_CONTEXT)
        ).toBe('This setting is on or off.')
        const vars = need('variables.vars')
        expect(
            validateValue(vars, { API_URL: 'x' }, s, 'sf', EMPTY_CONTEXT)
        ).toBeNull()
        expect(
            validateValue(vars, { api_url: 'x' }, s, 'sf', EMPTY_CONTEXT)
        ).toContain('capital letters')
    })
    it('checks multi-selects', () => {
        const mw = need('routing.middlewares')
        expect(
            validateValue(mw, ['compress', 'cors'], s, 'sf', EMPTY_CONTEXT)
        ).toBeNull()
        expect(
            validateValue(mw, ['compress', 'magic'], s, 'sf', EMPTY_CONTEXT)
        ).toContain('"magic"')
    })
})

const enabled = (options: { value: string; disabled: boolean }[]) =>
    options.filter((o) => !o.disabled).map((o) => o.value)

/** A legacy `providers.allow.<kind>` entry, written straight into the state (the catalog may no longer list the key). */
function withLegacy(
    s: TreeState,
    nodeId: string,
    key: string,
    list: string[]
): TreeState {
    return {
        ...s,
        settings: [
            ...s.settings,
            {
                id: `legacy:${nodeId}:${key}`,
                nodeId,
                key,
                value: list,
                enforced: false,
                envKind: null,
            },
        ],
    }
}

describe('legacy provider allow-lists', () => {
    const ctx: SchemaContext = {
        ...EMPTY_CONTEXT,
        providers: {
            ...EMPTY_CONTEXT.providers,
            dns: [
                { value: 'cf', label: 'Cloudflare' },
                { value: 'r53', label: 'Route 53' },
                { value: 'gd', label: 'Gandi' },
            ],
        },
    }
    it('still narrows what groups and services below may choose, and only ever narrows', () => {
        let s = fixture()
        const dns = need('domains.dnsProvider')
        expect(enabled(optionsOf(dns, s, 'sf', ctx))).toEqual([
            'cf',
            'r53',
            'gd',
        ])
        s = withLegacy(s, ROOT_ID, 'providers.allow.dns', ['cf', 'r53'])
        // The excluded choice is kept, disabled, and says who limits it.
        const gandi = optionsOf(dns, s, 'sf', ctx).find((o) => o.value === 'gd')
        expect(gandi).toMatchObject({
            disabled: true,
            reason: 'northwind limits this to Cloudflare, Route 53.',
        })
        expect(validateValue(dns, 'gd', s, 'sf', ctx)).toBe(
            'northwind limits this to Cloudflare, Route 53.'
        )
        expect(validateValue(dns, 'cf', s, 'sf', ctx)).toBeNull()
        s = withLegacy(s, 'sf', 'providers.allow.dns', ['r53'])
        expect(enabled(optionsOf(dns, s, 'shop', ctx))).toEqual(['r53'])
        // The root's own choice is limited by the root's own list too.
        expect(enabled(optionsOf(dns, s, ROOT_ID, ctx))).toEqual(['cf', 'r53'])
    })
    it('keeps allowedProviderIds: the list a setting edits is limited only by the levels above', () => {
        let s = withLegacy(fixture(), ROOT_ID, 'providers.allow.dns', [
            'cf',
            'r53',
        ])
        s = withLegacy(s, 'sf', 'providers.allow.dns', ['r53'])
        expect(allowedProviderIds(s, 'sf', 'dns', true)).toEqual(['r53'])
        expect(allowedProviderIds(s, 'sf', 'dns', false)).toEqual(['cf', 'r53'])
        expect(allowedProviderIds(fixture(), 'sf', 'dns', true)).toBeNull()
    })
})

describe('narrowing any choice', () => {
    it('narrows a select that is not a provider, keeping excluded choices visible and disabled', () => {
        let s = fixture()
        const rollout = need('releases.rollout')
        s = setAllow(s, ROOT_ID, 'releases.rollout', {
            kind: 'values',
            values: ['rolling', 'canary'],
        })
        const options = optionsOf(rollout, s, 'shop', EMPTY_CONTEXT)
        expect(enabled(options)).toEqual(['rolling', 'canary'])
        expect(options.find((o) => o.value === 'blue-green')).toMatchObject({
            disabled: true,
            reason: 'northwind limits this to Rolling, Canary.',
        })
        expect(
            validateValue(rollout, 'canary', s, 'shop', EMPTY_CONTEXT)
        ).toBeNull()
        expect(
            validateValue(rollout, 'blue-green', s, 'shop', EMPTY_CONTEXT)
        ).toBe('northwind limits this to Rolling, Canary.')
    })
    it('narrows a multiselect and a number', () => {
        let s = fixture()
        s = setAllow(s, ROOT_ID, 'routing.middlewares', {
            kind: 'values',
            values: ['compress', 'cors'],
        })
        const mw = need('routing.middlewares')
        expect(
            validateValue(mw, ['compress'], s, 'sf', EMPTY_CONTEXT)
        ).toBeNull()
        expect(
            validateValue(
                mw,
                ['compress', 'rate-limit'],
                s,
                'sf',
                EMPTY_CONTEXT
            )
        ).toContain('limits this to Compression, Cross-origin rules')
        s = setAllow(s, 'sf', 'previews.maxConcurrent', {
            kind: 'range',
            min: 2,
            max: 10,
        })
        const max = need('previews.maxConcurrent')
        expect(validateValue(max, 5, s, 'shop', EMPTY_CONTEXT)).toBeNull()
        expect(validateValue(max, 11, s, 'shop', EMPTY_CONTEXT)).toBe(
            'storefront limits this to between 2 and 10.'
        )
        // The group's own value is limited by its own restriction; the root, above it, is not.
        expect(validateValue(max, 11, s, 'sf', EMPTY_CONTEXT)).toBe(
            'storefront limits this to between 2 and 10.'
        )
        expect(validateValue(max, 11, s, ROOT_ID, EMPTY_CONTEXT)).toBeNull()
    })
})
