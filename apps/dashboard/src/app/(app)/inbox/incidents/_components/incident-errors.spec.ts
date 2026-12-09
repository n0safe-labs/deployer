import { describe, expect, it } from 'vitest'

import { isForbiddenError, isMissingError } from './incident-errors'

describe('incident error states', () => {
    it('reads the ORPC code and the serialized status', () => {
        expect(isForbiddenError({ code: 'FORBIDDEN' })).toBe(true)
        expect(isForbiddenError({ status: 403 })).toBe(true)
        expect(isForbiddenError({ data: { status: 403 } })).toBe(true)
        expect(isForbiddenError({ data: { code: 'FORBIDDEN' } })).toBe(true)
    })

    it('does not mistake an outage for a permission problem', () => {
        expect(isForbiddenError(new Error('fetch failed'))).toBe(false)
        expect(isForbiddenError({ status: 500 })).toBe(false)
        expect(isForbiddenError(null)).toBe(false)
    })

    it('recognizes a missing incident', () => {
        expect(isMissingError({ code: 'NOT_FOUND' })).toBe(true)
        expect(isMissingError({ data: { status: 404 } })).toBe(true)
        expect(isMissingError({ status: 403 })).toBe(false)
    })
})
