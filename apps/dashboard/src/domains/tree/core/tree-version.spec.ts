import { describe, expect, it } from 'vitest'

import { isTreeVersionConflict } from './tree-version'

describe('isTreeVersionConflict', () => {
    it('recognises the server stale version refusal', () => {
        expect(
            isTreeVersionConflict(
                new Error(
                    'The group tree changed since it was read (expected version 2); reload and try again.'
                )
            )
        ).toBe(true)
        expect(isTreeVersionConflict({ data: { message: 'stale tree' } })).toBe(
            true
        )
        expect(isTreeVersionConflict(new Error('something else'))).toBe(false)
        expect(isTreeVersionConflict(null)).toBe(false)
    })
})
