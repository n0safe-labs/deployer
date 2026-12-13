import { describe, expect, it } from 'vitest'
import { z } from 'zod'

import { coerceSearchParams } from './coerce-search'

// Mirrors real `route.info.ts` search schemas: services (int + boolean +
// enum), infrastructure (`hideEnv` string array), fleet/events (`types`
// string array), signin (`next` union).
const ServicesSearch = z.looseObject({
    q: z.string().optional(),
    status: z.enum(['all', 'active', 'paused', 'failed']).optional(),
    group: z.boolean().optional(),
    offset: z.number().int().optional(),
    limit: z.number().int().optional(),
})

const InfrastructureSearch = z.looseObject({
    view: z.enum(['map', 'list']).optional(),
    previews: z.boolean().optional(),
    hideEnv: z.string().array().optional(),
})

const FleetEventsSearch = z.looseObject({
    types: z.string().array().optional(),
    offset: z.number().int().optional(),
    limit: z.number().int().optional(),
})

const SigninSearch = z.looseObject({
    next: z.union([z.string(), z.string().array()]).optional(),
})

function parse<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
    return schema.parse(coerceSearchParams(schema, raw)) as z.output<S>
}

describe('coerceSearchParams', () => {
    it('coerces int fields from strings', () => {
        expect(parse(ServicesSearch, { offset: '2', limit: '50' })).toEqual({
            offset: 2,
            limit: 50,
        })
        expect(parse(ServicesSearch, { offset: 2 })).toEqual({ offset: 2 })
        expect(() => parse(ServicesSearch, { offset: 'bogus' })).toThrow()
        expect(() => parse(ServicesSearch, { offset: '2.5' })).toThrow()
    })

    it('coerces boolean fields from true/1/false/0', () => {
        expect(parse(ServicesSearch, { group: 'true' })).toEqual({
            group: true,
        })
        expect(parse(ServicesSearch, { group: '1' })).toEqual({ group: true })
        expect(parse(ServicesSearch, { group: 'false' })).toEqual({
            group: false,
        })
        expect(parse(ServicesSearch, { group: '0' })).toEqual({ group: false })
        expect(() => parse(ServicesSearch, { group: 'yes' })).toThrow()
    })

    it('leaves string and enum fields untouched', () => {
        expect(parse(ServicesSearch, { q: '123', status: 'active' })).toEqual({
            q: '123',
            status: 'active',
        })
        expect(() => parse(ServicesSearch, { status: 'bogus' })).toThrow()
    })

    it('wraps a single string for string-array fields', () => {
        expect(parse(InfrastructureSearch, { hideEnv: 'prod' })).toEqual({
            hideEnv: ['prod'],
        })
        expect(
            parse(InfrastructureSearch, { hideEnv: ['prod', 'dev'] })
        ).toEqual({ hideEnv: ['prod', 'dev'] })
        expect(parse(FleetEventsSearch, { types: 'deploy' })).toEqual({
            types: ['deploy'],
        })
        expect(
            parse(FleetEventsSearch, { types: ['deploy', 'alert'] })
        ).toEqual({ types: ['deploy', 'alert'] })
    })

    it('leaves union fields untouched (signin next)', () => {
        expect(parse(SigninSearch, { next: '/services' })).toEqual({
            next: '/services',
        })
        expect(parse(SigninSearch, { next: ['/a', '/b'] })).toEqual({
            next: ['/a', '/b'],
        })
    })

    it('coerces number/boolean array items', () => {
        const ArraysSearch = z.looseObject({
            ids: z.number().int().array().optional(),
            flags: z.boolean().array().optional(),
        })
        expect(parse(ArraysSearch, { ids: '1' })).toEqual({ ids: [1] })
        expect(parse(ArraysSearch, { ids: ['1', '2'] })).toEqual({
            ids: [1, 2],
        })
        expect(parse(ArraysSearch, { flags: '1' })).toEqual({ flags: [true] })
        expect(parse(ArraysSearch, { flags: ['true', '0'] })).toEqual({
            flags: [true, false],
        })
        expect(() => parse(ArraysSearch, { ids: ['bogus'] })).toThrow()
        expect(() => parse(ArraysSearch, { flags: ['yes'] })).toThrow()
    })

    it('unwraps defaults as well as optionals', () => {
        const DefaultSearch = z.looseObject({
            page: z.number().int().default(1),
            flag: z.boolean().default(false),
        })
        expect(parse(DefaultSearch, { page: '3', flag: 'true' })).toEqual({
            page: 3,
            flag: true,
        })
        expect(parse(DefaultSearch, {})).toEqual({ page: 1, flag: false })
    })

    it('preserves unknown keys (loose objects)', () => {
        expect(parse(ServicesSearch, { offset: '1', unknown: 'keep' })).toEqual(
            { offset: 1, unknown: 'keep' }
        )
    })

    it('passes non-object input through so Zod throws', () => {
        expect(coerceSearchParams(ServicesSearch, null)).toBe(null)
        expect(coerceSearchParams(ServicesSearch, 'x')).toBe('x')
        expect(() => parse(ServicesSearch, null)).toThrow()
    })

    it('returns raw untouched when the schema is not an object', () => {
        const raw = { offset: '2' }
        expect(coerceSearchParams(z.string(), raw)).toBe(raw)
    })
})
