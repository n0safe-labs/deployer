import { describe, expect, it } from 'vitest'

import {
    ancestorChoices,
    bindingPreview,
    bindingProblems,
    bindingRows,
    exposePreview,
    networkFindings,
    pathSteps,
    portProblems,
    previewHost,
    reachCount,
    reachLadder,
    reachSentence,
    reachShort,
    routeCards,
    routeSetup,
    setPortExposure,
    settingsHref,
    suggestAlias,
    suggestVariable,
} from './routing'
import { ROOT_ID, type TreeState } from '../core/types'

/**
 * company
 *   storefront  (domain shop.example.com): shop (http 3000 public), cart (http 8080, its group)
 *   backend: api (tcp 5432, its service)
 * shop is bound to api's port as DATABASE_URL.
 */
function fixture(): TreeState {
    return {
        groups: [
            {
                id: ROOT_ID,
                parentId: null,
                slug: 'company',
                name: 'company',
                description: '',
                projectId: null,
                reserved: false,
            },
            {
                id: 'sf',
                parentId: ROOT_ID,
                slug: 'storefront',
                name: 'storefront',
                description: '',
                projectId: null,
                reserved: false,
            },
            {
                id: 'bk',
                parentId: ROOT_ID,
                slug: 'backend',
                name: 'backend',
                description: '',
                projectId: null,
                reserved: false,
            },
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
                id: 'cart',
                groupId: 'sf',
                slug: 'cart',
                name: 'cart',
                projectId: null,
            },
            {
                id: 'api',
                groupId: 'bk',
                slug: 'api',
                name: 'api',
                projectId: null,
            },
        ],
        settings: [
            {
                id: 's1',
                nodeId: 'sf',
                key: 'domains.domain',
                value: 'shop.example.com',
                enforced: false,
                envKind: null,
            },
        ],
        environments: [],
        serviceEnvironments: {},
        blueprints: [],
        ports: [
            {
                id: 'p1',
                serviceId: 'shop',
                name: 'http',
                number: 3000,
                protocol: 'http',
                exposure: { kind: 'public' },
                confirmed: true,
            },
            {
                id: 'p3',
                serviceId: 'api',
                name: 'db',
                number: 5432,
                protocol: 'tcp',
                exposure: { kind: 'service' },
                confirmed: true,
            },
            {
                id: 'p4',
                serviceId: 'cart',
                name: 'http',
                number: 8080,
                protocol: 'http',
                exposure: { kind: 'group' },
                confirmed: true,
            },
        ],
        bindings: [
            {
                id: 'b1',
                consumerId: 'shop',
                providerPortId: 'p3',
                alias: 'database',
                envVar: 'DATABASE_URL',
                consumerEnvId: null,
                providerEnvId: null,
            },
        ],
        policies: [],
    }
}

describe('settings links and hosts', () => {
    it('links to a settings page of a node', () => {
        expect(settingsHref('company/storefront', 'domains')).toBe(
            '/groups/company/storefront?section=domains&tab=settings'
        )
    })

    it('previews the host under the domain, or under the placeholder base', () => {
        expect(previewHost(fixture(), 'shop')).toEqual({
            host: 'shop.shop.example.com',
            domain: 'shop.example.com',
        })
        expect(previewHost(fixture(), 'api')).toEqual({
            host: 'api.example.internal',
            domain: null,
        })
    })

    it('previews what exposing a port does: the first service by name and its first port', () => {
        expect(exposePreview(fixture(), 'sf')).toEqual({
            serviceId: 'cart',
            serviceName: 'cart',
            port: 8080,
            host: 'cart.shop.example.com',
            domain: 'shop.example.com',
        })
        expect(exposePreview(fixture(), 'bk')).toMatchObject({
            serviceName: 'api',
            port: 5432,
            host: 'api.example.internal',
            domain: null,
        })
    })
})

describe('request path', () => {
    it('has ten steps in order with short titles', () => {
        const steps = pathSteps(fixture(), 'shop')
        expect(steps.map((step) => step.title)).toEqual([
            'Domain',
            'Address',
            'Listener',
            'Edge policy',
            'Route map',
            'Actions',
            'Traffic split',
            'Backend',
            'Endpoint group',
            'Replica',
        ])
        expect(steps.map((step) => step.index)).toEqual([
            1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
        ])
        expect(steps[0]).toMatchObject({
            value: 'shop.example.com',
            page: 'domains',
        })
        expect(steps[5]?.page).toBeNull()
    })
})

describe('route cards and setup', () => {
    it('builds one card per public port with source chips and a health state', () => {
        const cards = routeCards(fixture(), 'sf')
        expect(cards).toHaveLength(1)
        const card = cards[0]
        expect(card).toMatchObject({
            host: 'shop.shop.example.com',
            url: 'https://shop.shop.example.com',
            port: 3000,
            placeholder: false,
        })
        expect(
            card?.chips.map((chip) => `${chip.label}=${chip.value}`)
        ).toEqual([
            'Domain=shop.example.com',
            'Certificate=automatic',
            'Backend=shop:3000',
            'Release=rolling',
        ])
        expect(card?.health).toEqual({ tone: 'idle', word: 'Needs DNS' })
        expect(card?.steps).toHaveLength(10)
    })

    it('reports a missing domain and a missing DNS provider', () => {
        const [domain, dns] = routeSetup(fixture(), 'sf')
        expect(domain).toMatchObject({ met: true, label: 'A domain' })
        expect(dns).toMatchObject({
            met: false,
            label: 'A DNS provider',
            detail: 'A DNS provider writes the records for the domain.',
        })

        const bare = { ...fixture(), settings: [] }
        expect(routeSetup(bare, 'sf')[0]).toMatchObject({
            met: false,
            detail: 'A public port needs a domain to be reached on.',
        })
        expect(routeCards(bare, 'sf')[0]?.health).toEqual({
            tone: 'idle',
            word: 'Needs a domain',
        })
    })

    it('is live once a domain and a DNS provider are set', () => {
        const state = fixture()
        state.settings.push({
            id: 's2',
            nodeId: 'sf',
            key: 'domains.dnsProvider',
            value: 'cloudflare',
            enforced: false,
            envKind: null,
        })
        expect(routeCards(state, 'sf')[0]?.health).toEqual({
            tone: 'live',
            word: 'Configured',
        })
    })
})

describe('who can reach a port', () => {
    it('counts the other services each step lets in', () => {
        const state = fixture()
        expect(reachCount(state, 'shop', { kind: 'process' })).toBe(0)
        expect(reachCount(state, 'shop', { kind: 'service' })).toBe(0)
        expect(reachCount(state, 'shop', { kind: 'group' })).toBe(1)
        expect(
            reachCount(state, 'shop', { kind: 'ancestor', groupId: 'sf' })
        ).toBe(1)
        expect(
            reachCount(state, 'shop', { kind: 'ancestor', groupId: ROOT_ID })
        ).toBe(2)
        expect(reachCount(state, 'shop', { kind: 'public' })).toBe(2)
    })

    it('lists the groups above, nearest first', () => {
        expect(
            ancestorChoices(fixture(), 'shop').map((group) => group.id)
        ).toEqual([ROOT_ID])
        expect(ancestorChoices(fixture(), 'missing')).toEqual([])
    })

    it('says who is reached in words', () => {
        expect(reachSentence('group', 1, 'storefront')).toBe(
            '1 other service in storefront can call this.'
        )
        expect(reachSentence('ancestor', 2, 'company')).toBe(
            '2 other services in company can call this.'
        )
        expect(reachSentence('group', 0, 'backend')).toBe(
            'No other service in backend can call this.'
        )
        expect(reachSentence('public', 2, '')).toBe(
            'Anyone on the internet can reach it, and so can 2 services inside.'
        )
        expect(reachShort('public', 0)).toBe('The internet')
        expect(reachShort('ancestor', 1)).toBe('1 service')
    })

    it('builds the five-step ladder with the labels of the exposure model', () => {
        const rungs = reachLadder(fixture(), 'shop')
        expect(rungs.map((rung) => rung.kind)).toEqual([
            'process',
            'service',
            'group',
            'ancestor',
            'public',
        ])
        expect(rungs.map((rung) => rung.label)).toEqual([
            'Its own process only',
            'Its service',
            'Its group',
            'Everything in company',
            'Public',
        ])
        expect(rungs[2]).toMatchObject({
            count: 1,
            who: '1 other service in storefront can call this.',
        })
        expect(rungs[3]).toMatchObject({
            count: 2,
            who: '2 other services in company can call this.',
        })
        expect(rungs[4]?.who).toBe(
            'Anyone on the internet can reach it, and so can 2 services inside.'
        )
    })

    it('marks the ancestor step unavailable at the top of the tree', () => {
        const state = fixture()
        state.services.push({
            id: 'top',
            groupId: ROOT_ID,
            slug: 'top',
            name: 'top',
            projectId: null,
        })
        const ancestor = reachLadder(state, 'top')[3]
        expect(ancestor).toMatchObject({ exposure: null, count: 0 })
    })

    it('changes a port reach and keeps its bindings; the same reach is no change', () => {
        const state = fixture()
        const next = setPortExposure(state, 'p3', { kind: 'group' })
        expect(next.ports.find((port) => port.id === 'p3')?.exposure).toEqual({
            kind: 'group',
        })
        expect(next.bindings).toHaveLength(1)
        expect(setPortExposure(state, 'p3', { kind: 'service' })).toBe(state)
        expect(setPortExposure(state, 'nope', { kind: 'group' })).toBe(state)
    })
})

describe('port checks', () => {
    const state = fixture()

    it('accepts a new name and number', () => {
        expect(
            portProblems(state, 'shop', {
                name: 'metrics',
                number: '9090',
                protocol: 'http',
            })
        ).toEqual({})
    })

    it('refuses a name and number the service already uses', () => {
        expect(
            portProblems(state, 'shop', {
                name: 'http',
                number: '3000',
                protocol: 'http',
            })
        ).toEqual({
            name: 'This service already has a port named http.',
            number: 'This service already opens http 3000.',
        })
        // The same number on another protocol is a different port.
        expect(
            portProblems(state, 'shop', {
                name: 'udp-3000',
                number: '3000',
                protocol: 'udp',
            })
        ).toEqual({})
    })

    it('refuses a bad name and an out-of-range number', () => {
        expect(
            portProblems(state, 'shop', {
                name: 'Admin',
                number: '70000',
                protocol: 'http',
            })
        ).toEqual({
            name: 'Use lowercase letters, digits and dashes, starting with a letter.',
            number: 'Use a whole number from 1 to 65535.',
        })
        expect(
            portProblems(state, 'shop', {
                name: '',
                number: '12.5',
                protocol: 'http',
            })
        ).toEqual({
            name: 'Enter a name.',
            number: 'Use a whole number from 1 to 65535.',
        })
    })
})

describe('binding checks and preview', () => {
    it('suggests an alias and a variable from a service name', () => {
        expect(suggestAlias('Payments API')).toBe('payments-api')
        expect(suggestVariable('payments-api')).toBe('PAYMENTS_API_URL')
        expect(suggestVariable('3d')).toBe('SERVICE_3D_URL')
        expect(suggestVariable('')).toBe('')
    })

    it('accepts a new binding and refuses malformed or repeated ones', () => {
        const state = fixture()
        expect(
            bindingProblems(state, {
                consumerId: 'cart',
                providerPortId: 'p3',
                alias: 'db',
                envVar: 'DB_URL',
            })
        ).toEqual({})
        expect(
            bindingProblems(state, {
                consumerId: 'shop',
                providerPortId: 'p3',
                alias: 'database',
                envVar: 'DATABASE_URL',
            })
        ).toEqual({ alias: 'This connection already exists.' })
        expect(
            bindingProblems(state, {
                consumerId: 'shop',
                providerPortId: 'p3',
                alias: 'cache',
                envVar: 'DATABASE_URL',
            })
        ).toEqual({ envVar: 'DATABASE_URL is already filled by database.' })
        expect(
            bindingProblems(state, {
                consumerId: 'cart',
                providerPortId: 'p3',
                alias: 'Bad Alias',
                envVar: 'database_url',
            })
        ).toEqual({
            alias: 'Use lowercase letters, digits and dashes, starting with a letter.',
            envVar: 'Use capital letters, digits and underscores, starting with a letter.',
        })
        expect(
            bindingProblems(state, {
                consumerId: 'api',
                providerPortId: 'p3',
                alias: 'self',
                envVar: '',
            })
        ).toEqual({ port: 'A service cannot call itself.' })
        expect(
            bindingProblems(state, {
                consumerId: 'cart',
                providerPortId: '',
                alias: 'db',
                envVar: '',
            })
        ).toEqual({ port: 'Choose a port.' })
    })

    it('previews the injected variable and says the port does not reach yet', () => {
        const preview = bindingPreview(fixture(), {
            consumerId: 'cart',
            providerPortId: 'p3',
            alias: 'db',
            envVar: 'DB_URL',
        })
        expect(preview.variable).toEqual({
            name: 'DB_URL',
            value: 'tcp://api.backend.company.internal:5432',
        })
        expect(preview.internal).toBe('api.backend.company.internal')
        expect(preview.verdict?.allowed).toBe(false)
        expect(preview.crossing).toBeNull()
    })

    it('warns when the binding would leave a boundary', () => {
        const state = fixture()
        state.settings.push({
            id: 's2',
            nodeId: 'sf',
            key: 'network.boundary',
            value: true,
            enforced: false,
            envKind: null,
        })
        const preview = bindingPreview(state, {
            consumerId: 'cart',
            providerPortId: 'p3',
            alias: 'db',
            envVar: '',
        })
        expect(preview.variable).toBeNull()
        expect(preview.crossing?.kind).toBe('boundary')
    })

    it('writes a binding as a sentence', () => {
        const [row] = bindingRows(fixture(), 'shop')
        expect(row).toMatchObject({
            sentence: 'shop calls api:5432 as DATABASE_URL',
            reachable: false,
            crossing: null,
            envPair: null,
        })
    })
})

describe('findings', () => {
    it('explains a call that cannot get through and offers the narrowest wider reach', () => {
        const findings = networkFindings(fixture(), 'shop')
        expect(findings).toHaveLength(1)
        expect(findings[0]).toMatchObject({
            severity: 'problem',
            title: 'database cannot reach its port',
            sentence:
                'shop calls api:5432, but the port does not reach that far.',
            fix: {
                kind: 'raise-reach',
                portId: 'p3',
                exposure: { kind: 'ancestor', groupId: ROOT_ID },
                label: 'Widen reach to everything in company',
            },
        })
    })

    it('finds nothing to look at on a quiet service', () => {
        expect(networkFindings(fixture(), 'cart')).toEqual([])
    })

    it('warns about a public port with no domain', () => {
        const state = fixture()
        state.ports.push({
            id: 'p9',
            serviceId: 'api',
            name: 'web',
            number: 80,
            protocol: 'http',
            exposure: { kind: 'public' },
            confirmed: true,
        })
        expect(networkFindings(state, 'api')).toEqual([
            {
                id: 'no-domain:p9',
                severity: 'warning',
                title: 'A public port has no domain',
                sentence:
                    'Port web (80) is public, but no domain is set, so api.example.internal is only a placeholder.',
                fix: { kind: 'open', page: 'domains', label: 'Set a domain' },
            },
        ])
    })
})
