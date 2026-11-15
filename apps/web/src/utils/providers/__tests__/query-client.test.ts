import { describe, expect, it } from 'vitest'

import {
    createQueryClient,
    httpStatusOf,
    QUERY_STALE_TIME_MS,
    shouldRetry,
} from '../query-client'

describe('the console query client', () => {
    it('keeps data fresh for fifteen seconds instead of zero', () => {
        const defaults = createQueryClient().getDefaultOptions()
        expect(defaults.queries?.staleTime).toBe(QUERY_STALE_TIME_MS)
        expect(QUERY_STALE_TIME_MS).toBe(15_000)
    })

    it('does not retry a client error, and retries a transient one once', () => {
        expect(shouldRetry(0, { status: 404 })).toBe(false)
        expect(shouldRetry(0, { status: 401 })).toBe(false)
        expect(shouldRetry(0, { status: 500 })).toBe(true)
        expect(shouldRetry(1, { status: 500 })).toBe(false)
        expect(shouldRetry(0, new Error('network down'))).toBe(true)
        expect(shouldRetry(1, new Error('network down'))).toBe(false)
    })

    it('never replays a mutation silently', () => {
        expect(
            createQueryClient().getDefaultOptions().mutations?.retry
        ).toBe(0)
    })

    it('reads a status only where one exists', () => {
        expect(httpStatusOf({ status: 403 })).toBe(403)
        expect(httpStatusOf(new Error('nope'))).toBeUndefined()
        expect(httpStatusOf(null)).toBeUndefined()
    })
})
