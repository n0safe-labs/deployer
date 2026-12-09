import { describe, expect, it } from 'vitest'

import {
    headersText,
    hostsText,
    parseHeaders,
    parseHosts,
    publishedRouterNames,
    routeNameIsValid,
    routePublicationState,
    splitIsValid,
    splitTotal,
} from './routes-model'

describe('hosts', () => {
    it('drops blank lines and trims', () => {
        expect(parseHosts(' api.example.com \n\nshop.example.com\n')).toEqual([
            'api.example.com',
            'shop.example.com',
        ])
    })

    it('round-trips through the textarea', () => {
        const hosts = ['a.example.com', 'b.example.com']
        expect(parseHosts(hostsText(hosts))).toEqual(hosts)
    })
})

describe('headers', () => {
    it('parses one name:value per line, value keeps later colons', () => {
        expect(parseHeaders('X-Tenant: acme\nX-Url: https://x')).toEqual({
            'X-Tenant': 'acme',
            'X-Url': 'https://x',
        })
    })

    it('skips malformed lines', () => {
        expect(parseHeaders('no separator\n: empty name\nOk: yes')).toEqual({
            Ok: 'yes',
        })
    })

    it('round-trips through the textarea', () => {
        const headers = { 'X-Tenant': 'acme', 'X-Url': 'https://x' }
        expect(parseHeaders(headersText(headers))).toEqual(headers)
    })
})

describe('split', () => {
    const backend = (weight: number) => ({
        serviceId: '00000000-0000-0000-0000-000000000000',
        port: 80,
        weight,
    })

    it('sums the weights', () => {
        expect(splitTotal([backend(30), backend(70)])).toBe(100)
    })

    it('accepts 2–8 backends summing to 100', () => {
        expect(splitIsValid([backend(30), backend(70)])).toBe(true)
        expect(
            splitIsValid([backend(10), backend(10), backend(10), backend(70)])
        ).toBe(true)
    })

    it('refuses fewer than two, more than eight, or a bad sum', () => {
        expect(splitIsValid([backend(100)])).toBe(false)
        expect(splitIsValid([backend(50), backend(40)])).toBe(false)
        expect(splitIsValid(Array.from({ length: 9 }, () => backend(1)))).toBe(
            false
        )
    })
})

describe('route name', () => {
    it('matches the contract pattern', () => {
        expect(routeNameIsValid('api-web')).toBe(true)
        expect(routeNameIsValid('-leading')).toBe(false)
        expect(routeNameIsValid('Upper')).toBe(false)
        expect(routeNameIsValid('')).toBe(false)
    })
})

describe('publication state', () => {
    const content = {
        http: {
            routers: {
                'api-local': {},
                'api-private': {},
                'shop-public': {},
            },
        },
    }

    it('reads the router names out of the compiled document', () => {
        expect([...publishedRouterNames(content)]).toEqual([
            'api-local',
            'api-private',
            'shop-public',
        ])
        expect(publishedRouterNames(null)).toEqual(new Set())
    })

    it('derives live, draft and not-published from the active document', () => {
        const published = publishedRouterNames(content)
        expect(routePublicationState('api', published)).toBe('live')
        expect(routePublicationState('shop', published)).toBe('live')
        expect(routePublicationState('new-route', published)).toBe('draft')
        expect(routePublicationState('api', null)).toBe('not-published')
    })
})
