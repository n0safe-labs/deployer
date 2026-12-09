import { describe, expect, it } from 'vitest'

import { accessRolePatchSchema } from './access'

/**
 * A PATCH body must carry exactly what the caller sent.
 *
 * Zod applies a `.default()` to an absent field, so deriving the patch schema
 * from the create body with `.partial()` would inject `rank: 0`,
 * `scope: 'global'` and `description: null` into a label-only edit — silently
 * demoting a role or un-scoping it. This is the regression test for that.
 */
describe('accessRolePatchSchema', () => {
    it('parses a label-only edit without injecting defaults', () => {
        const parsed = accessRolePatchSchema.parse({ label: 'Ops' })
        expect(parsed).toEqual({ label: 'Ops' })
        expect('rank' in parsed).toBe(false)
        expect('scope' in parsed).toBe(false)
        expect('description' in parsed).toBe(false)
        expect('resourceId' in parsed).toBe(false)
    })

    it('keeps an explicit zero rank and null resource', () => {
        expect(
            accessRolePatchSchema.parse({ rank: 0, resourceId: null })
        ).toEqual({ rank: 0, resourceId: null })
    })

    it('strips a name instead of forwarding it', () => {
        expect(
            accessRolePatchSchema.parse({ name: 'renamed', label: 'Ops' })
        ).toEqual({ label: 'Ops' })
    })
})
