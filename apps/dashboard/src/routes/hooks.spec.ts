import { beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

const navState = vi.hoisted(() => ({
    search: new URLSearchParams(),
}))

vi.mock('next/navigation', () => ({
    useRouter: () => ({ push: vi.fn() }),
    useParams: () => ({}),
    useSearchParams: () => navState.search,
}))

import { useSearchParams } from './hooks'
import { createRouteInfo, makeRoute } from './makeRoute'

const ServicePage = makeRoute(
    '/services/[serviceId]',
    createRouteInfo({
        name: 'ServicesServiceId',
        params: z.object({ serviceId: z.string() }),
        search: z.looseObject({
            offset: z.number().int().optional(),
            flag: z.boolean().optional(),
            tags: z.string().array().optional(),
            next: z.union([z.string(), z.string().array()]).optional(),
            status: z.enum(['all', 'live']).optional(),
        }),
    }),
    { page: true, layout: false }
)

describe('useSearchParams', () => {
    beforeEach(() => {
        navState.search = new URLSearchParams()
    })

    it('coerces raw URL strings based on the search schema', () => {
        navState.search = new URLSearchParams(
            'offset=2&flag=true&tags=a&status=live&next=%2Fservices'
        )
        expect(useSearchParams(ServicePage)).toEqual({
            offset: 2,
            flag: true,
            tags: ['a'],
            status: 'live',
            next: '/services',
        })
    })

    it('coerces repeated keys to arrays', () => {
        navState.search = new URLSearchParams('tags=a&tags=b')
        expect(useSearchParams(ServicePage)).toEqual({ tags: ['a', 'b'] })
    })

    it('still throws on genuinely invalid values', () => {
        navState.search = new URLSearchParams('offset=bogus')
        expect(() => useSearchParams(ServicePage)).toThrow(
            /Invalid search params/
        )
        navState.search = new URLSearchParams('status=bogus')
        expect(() => useSearchParams(ServicePage)).toThrow(
            /Invalid search params/
        )
    })
})
