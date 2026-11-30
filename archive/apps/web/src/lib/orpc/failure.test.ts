import { ORPCError } from '@orpc/client'
import { describe, expect, it } from 'vitest'

import { failureCopy, failureMessage, failureStatus } from './failure'

describe('failureCopy', () => {
    it('reads a 409 as a change under the operator and offers reload', () => {
        const copy = failureCopy(new ORPCError('CONFLICT'), 'the rule')
        expect(copy.status).toBe(409)
        expect(copy.action).toBe('reload')
        expect(copy.actionLabel).toBe('Reload latest')
        expect(copy.title).toMatch(/changed while you were editing/i)
        expect(copy.message).toMatch(/Reload the latest/)
    })

    it('reads a 429 as a wait and never invents a duration', () => {
        const copy = failureCopy(new ORPCError('TOO_MANY_REQUESTS'))
        expect(copy.action).toBe('wait')
        expect(copy.waitSeconds).toBeUndefined()
        expect(copy.message).toMatch(/wait/i)
    })

    it('shows the wait the server supplied', () => {
        const copy = failureCopy(
            new ORPCError('TOO_MANY_REQUESTS', { data: { retryAfter: 30 } })
        )
        expect(copy.waitSeconds).toBe(30)
        expect(copy.message).toMatch(/30 seconds/)
    })

    it('never renders a client-side error message', () => {
        expect(
            failureMessage(new Error('Unexpected token < in JSON'))
        ).not.toMatch(/Unexpected token/)
    })

    it('names an unreachable server instead of "Failed to fetch"', () => {
        expect(failureMessage(new TypeError('Failed to fetch'))).toMatch(
            /could not be reached/
        )
    })

    it('derives a status from an ORPCError code', () => {
        expect(failureStatus(new ORPCError('NOT_FOUND'))).toBe(404)
        expect(failureStatus(new Error('boom'))).toBeNull()
    })
})
