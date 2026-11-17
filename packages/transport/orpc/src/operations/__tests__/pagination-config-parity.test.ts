import { describe, expect, it } from 'vitest'

import {
    createPaginationConfigSchema as baseConfigSchema,
    createPaginationSchema as basePaginationSchema,
} from '@deployer/orpc-utils/operations/base/utils/pagination'
import {
    createPaginationConfigSchema as zodConfigSchema,
    createPaginationSchema as zodPaginationSchema,
} from '@deployer/orpc-utils/operations/zod/utils/pagination'

/**
 * The two builders must validate ONE contract the same way. The Zod builder hardcoded `min(1)` while it read every
 * other bound from the config, so `minLimit` was silently ignored there and honoured by the Standard Schema builder.
 */
const limits = { defaultLimit: 10, maxLimit: 50, minLimit: 5 }

const zodAccepts = (
    schema: { safeParse(v: unknown): { success: boolean } },
    value: unknown
) => schema.safeParse(value).success

describe('pagination input schema', () => {
    it('honours minLimit instead of a hardcoded lower bound', () => {
        const schema = zodPaginationSchema(zodConfigSchema(limits))

        expect(zodAccepts(schema, { limit: 5 })).toBe(true)
        expect(zodAccepts(schema, { limit: 4 })).toBe(false)
        expect(zodAccepts(schema, { limit: 51 })).toBe(false)
        expect(schema.parse({})).toMatchObject({ limit: 10, offset: 0 })
    })

    it('agrees with the Standard Schema builder for the same config', () => {
        const zod = zodPaginationSchema(zodConfigSchema(limits))
        const base = basePaginationSchema(baseConfigSchema(limits))

        for (const value of [
            {},
            { limit: 4 },
            { limit: 5 },
            { limit: 50 },
            { limit: 51 },
        ]) {
            const standard = base['~standard'].validate(value)
            expect('issues' in standard).toBe(!zodAccepts(zod, value))
        }
    })
})
