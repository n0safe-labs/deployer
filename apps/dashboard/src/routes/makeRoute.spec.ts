import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import {
    GroupsPath as GeneratedGroupsPath,
    Root as GeneratedRoot,
    Services as GeneratedServices,
} from './index'
import { createRouteInfo, makeRoute } from './makeRoute'

const Root = makeRoute('/', createRouteInfo({ name: 'Root' }), {
    page: true,
    layout: true,
})

const ServicePage = makeRoute(
    '/services/[serviceId]',
    createRouteInfo({
        name: 'ServicesServiceId',
        params: z.object({ serviceId: z.string() }),
        search: z.looseObject({
            offset: z.number().int().optional(),
            flag: z.boolean().optional(),
            tags: z.string().array().optional(),
            q: z.string().optional(),
            status: z.enum(['all', 'live']).optional(),
        }),
    }),
    { page: true, layout: false }
)

const MultiParam = makeRoute(
    '/orgs/[orgId]/services/[serviceId]',
    createRouteInfo({
        name: 'OrgsOrgIdServicesServiceId',
        params: z.object({
            orgId: z.string(),
            serviceId: z.string(),
        }),
    }),
    { page: true, layout: false }
)

const GroupsPath = makeRoute(
    '/groups/[...path]',
    createRouteInfo({
        name: 'GroupsPath',
        params: z.object({ path: z.string().array() }),
    }),
    { page: true, layout: false }
)

const OptionalCatchAll = makeRoute(
    '/x/[[...rest]]',
    createRouteInfo({
        name: 'XRest',
        params: z.object({ rest: z.string().array().optional() }),
    }),
    { page: true, layout: false }
)

const AccessLayout = makeRoute('/access', createRouteInfo({ name: 'Access' }), {
    page: false,
    layout: true,
})

function rawFromUrl(url: string): Record<string, string | string[]> {
    const query = url.split('?')[1]?.split('#')[0] ?? ''
    const out: Record<string, string | string[]> = {}
    for (const [key, value] of new URLSearchParams(query).entries()) {
        const existing = out[key]
        if (existing === undefined) out[key] = value
        else if (Array.isArray(existing)) existing.push(value)
        else out[key] = [existing, value]
    }
    return out
}

describe('callable builder (archived fork)', () => {
    it('builds "/" for a static route with no args', () => {
        expect(Root()).toBe('/')
    })

    it('substitutes dynamic params verbatim (fork does not encode)', () => {
        expect(ServicePage({ serviceId: 'a/b c' })).toBe('/services/a/b c')
    })

    it('builds multi-param routes', () => {
        expect(MultiParam({ orgId: 'acme', serviceId: 'api' })).toBe(
            '/orgs/acme/services/api'
        )
    })

    it('joins catch-all segments', () => {
        expect(GroupsPath({ path: ['a', 'b/c'] })).toBe('/groups/a/b/c')
        expect(GroupsPath({ path: [] })).toBe('/groups/')
    })

    it('requires an array for the optional catch-all (fork behavior)', () => {
        expect(OptionalCatchAll({ rest: ['a', 'b'] })).toBe('/x/a/b')
        expect(OptionalCatchAll({ rest: [] })).toBe('/x/')
        expect(() => OptionalCatchAll({})).toThrow(
            /Expected array for catch-all param rest/
        )
    })

    it('throws on missing or wrongly-typed params', () => {
        expect(() => ServicePage()).toThrow(
            /Invalid params for route ServicesServiceId/
        )
        expect(() => (ServicePage as any)({ serviceId: 42 })).toThrow(
            /Invalid params for route ServicesServiceId/
        )
    })

    it('validates params on demand', () => {
        expect(ServicePage.validateParams({ serviceId: 'x' })).toEqual({
            serviceId: 'x',
        })
        expect(() => ServicePage.validateParams({})).toThrow()
    })

    it('exposes route metadata and $Infer types', () => {
        expect(ServicePage.routeName).toBe('ServicesServiceId')
        expect(ServicePage.hasPage).toBe(true)
        expect(ServicePage.hasLayout).toBe(false)
        expect(ServicePage.isLayoutOnly).toBe(false)
        const params: (typeof ServicePage)['$Infer']['Params'] = {
            serviceId: 'x',
        }
        const search: (typeof ServicePage)['$Infer']['Search'] = { q: 'a' }
        expect(params.serviceId).toBe('x')
        expect(search.q).toBe('a')
    })
})

describe('search params (archived fork)', () => {
    it('serializes typed search with query-string', () => {
        const url = ServicePage(
            { serviceId: 's1' },
            {
                offset: 2,
                q: 'a b',
                flag: true,
                tags: ['a', 'b'],
                status: 'live',
            }
        )
        expect(url.startsWith('/services/s1?')).toBe(true)
        expect(url).toContain('q=a%20b')
        expect(url).toContain('tags=a&tags=b')
        expect(url).toContain('offset=2')
        expect(url).toContain('flag=true')
        expect(url).toContain('status=live')
    })

    it('round-trips string fields through the URL', () => {
        const url = ServicePage(
            { serviceId: 's1' },
            { q: 'a b', tags: ['a', 'b'], status: 'live' }
        )
        expect(ServicePage.validateSearch(rawFromUrl(url))).toEqual({
            q: 'a b',
            tags: ['a', 'b'],
            status: 'live',
        })
    })

    it('omits "?" when search is empty', () => {
        expect(ServicePage({ serviceId: 's' })).toBe('/services/s')
        expect(ServicePage({ serviceId: 's' }, {})).toBe('/services/s')
    })

    it('appends the anchor after the query string', () => {
        expect(ServicePage({ serviceId: 's' }, { q: 'x' }, 'details')).toBe(
            '/services/s?q=x#details'
        )
    })

    it('validateSearch parses without coercion (fork behavior)', () => {
        expect(ServicePage.validateSearch({ offset: 2 })).toEqual({
            offset: 2,
        })
        // Raw URL strings are NOT coerced by the fork: numbers must be typed.
        expect(() => ServicePage.validateSearch({ offset: '2' })).toThrow()
        expect(() => ServicePage.validateSearch({ status: 'bogus' })).toThrow()
    })
})

describe('Link (archived fork)', () => {
    it('renders an anchor with the built href', () => {
        const html = renderToStaticMarkup(
            React.createElement(
                ServicePage.Link,
                {
                    serviceId: 'api',
                    search: { q: 'x y' },
                    className: 'nav-link',
                },
                'Go'
            )
        )
        expect(html).toContain('href="/services/api?q=x%20y"')
        expect(html).toContain('class="nav-link"')
        expect(html).toContain('>Go<')
    })

    it('requires param props (type level)', () => {
        // @ts-expect-error Link requires the serviceId param prop
        const badProps: React.ComponentProps<typeof ServicePage.Link> = {
            search: { q: 'x' },
        }
        void badProps
    })

    it('is absent on layout-only builders', () => {
        expect('Link' in AccessLayout).toBe(false)
        expect(AccessLayout.hasPage).toBe(false)
        expect(AccessLayout.isLayoutOnly).toBe(true)
        // @ts-expect-error layout-only builders have no Link
        void AccessLayout.Link
    })
})

// The archived hooks constrain Search to z.ZodObject<z.ZodRawShape>; this
// probe proves the scaffolded z.looseObject searches satisfy it (option (a)).
type _LooseSearchIsZodObject =
    (typeof ServicePage)['searchSchema'] extends z.ZodObject<z.ZodRawShape>
        ? true
        : false
const _looseSearchCheck: _LooseSearchIsZodObject = true
void _looseSearchCheck

describe('generated index (CLI)', () => {
    it('wires Root (layout-only), Services and GroupsPath', () => {
        expect(GeneratedRoot.routeName).toBe('Root')
        expect(GeneratedRoot.hasPage).toBe(false)
        expect(GeneratedRoot.isLayoutOnly).toBe(true)
        expect('Link' in GeneratedRoot).toBe(false)
        expect(GeneratedServices()).toBe('/services')
        expect(GeneratedGroupsPath({ path: ['a', 'b'] })).toBe('/groups/a/b')
    })
})
