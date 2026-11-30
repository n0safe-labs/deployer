import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { attempt, isForbidden, newOutcomes } from './read-outcome'

describe('isForbidden', () => {
    it('reads the oRPC code or the HTTP status', () => {
        expect(isForbidden({ code: 'FORBIDDEN' })).toBe(true)
        expect(isForbidden({ status: 403 })).toBe(true)
    })

    it('treats every other failure as a failure to read', () => {
        expect(isForbidden({ code: 'BAD_GATEWAY', status: 502 })).toBe(false)
        expect(isForbidden(new Error('boom'))).toBe(false)
        expect(isForbidden(null)).toBe(false)
        expect(isForbidden('FORBIDDEN')).toBe(false)
    })
})

describe('attempt', () => {
    it('passes a value through and records nothing', async () => {
        const outcomes = newOutcomes<'a'>()
        const value = await Effect.runPromise(
            attempt(outcomes, 'a', Effect.succeed(3))
        )
        expect(value).toBe(3)
        expect(outcomes).toEqual({ notChecked: [], denied: [] })
    })

    it('names a refused source as denied and leaves the value null', async () => {
        const outcomes = newOutcomes<'a'>()
        const value = await Effect.runPromise(
            attempt(outcomes, 'a', Effect.fail({ code: 'FORBIDDEN' }))
        )
        expect(value).toBeNull()
        expect(outcomes).toEqual({ notChecked: [], denied: ['a'] })
    })

    it('names a dead source as not checked', async () => {
        const outcomes = newOutcomes<'a'>()
        const value = await Effect.runPromise(
            attempt(outcomes, 'a', Effect.fail(new Error('down')))
        )
        expect(value).toBeNull()
        expect(outcomes).toEqual({ notChecked: ['a'], denied: [] })
    })
})
