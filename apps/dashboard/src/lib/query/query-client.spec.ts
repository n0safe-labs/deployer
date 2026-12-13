import { QueryCache } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'

import { createQueryClient, isUnauthorized } from './query-client'

type RetryFn = (failureCount: number, error: unknown) => boolean

function retryOf(client: ReturnType<typeof createQueryClient>): RetryFn {
    const retry = client.getDefaultOptions().queries?.retry
    if (typeof retry !== 'function')
        throw new Error('expected the default retry to be a predicate')
    return retry as RetryFn
}

describe('createQueryClient', () => {
    it('keeps the production query defaults exact', () => {
        const queries = createQueryClient().getDefaultOptions().queries

        expect(queries?.staleTime).toBe(10_000)
        expect(queries?.refetchOnWindowFocus).toBe(true)
    })

    it('leaves gcTime unset so the TanStack default applies', () => {
        const queries = createQueryClient().getDefaultOptions().queries

        expect(queries?.gcTime).toBeUndefined()
    })

    it('never retries a 401, at any failure count', () => {
        const retry = retryOf(createQueryClient())

        expect(retry(0, { status: 401 })).toBe(false)
        expect(retry(0, { code: 'UNAUTHORIZED' })).toBe(false)
        expect(retry(3, { data: { status: '401' } })).toBe(false)
    })

    it('retries anything else exactly once', () => {
        const retry = retryOf(createQueryClient())
        const failure = new Error('flaky read')

        expect(retry(0, failure)).toBe(true)
        expect(retry(1, failure)).toBe(false)
        expect(retry(2, { status: 500 })).toBe(false)
    })

    it('uses a caller-provided query cache unchanged', () => {
        const queryCache = new QueryCache()
        const client = createQueryClient({ queryCache })

        expect(client.getQueryCache()).toBe(queryCache)
    })

    it('builds its own cache when none is passed', () => {
        const client = createQueryClient()

        expect(client.getQueryCache()).toBeInstanceOf(QueryCache)
        expect(createQueryClient().getQueryCache()).not.toBe(
            client.getQueryCache()
        )
    })
})

describe('isUnauthorized', () => {
    it('accepts the UNAUTHORIZED code', () => {
        expect(isUnauthorized({ code: 'UNAUTHORIZED' })).toBe(true)
    })

    it('accepts a numeric or string status', () => {
        expect(isUnauthorized({ status: 401 })).toBe(true)
        expect(isUnauthorized({ status: '401' })).toBe(true)
    })

    it('accepts a nested data.status, numeric or string', () => {
        expect(isUnauthorized({ data: { status: 401 } })).toBe(true)
        expect(isUnauthorized({ data: { status: '401' } })).toBe(true)
    })

    it('rejects everything else', () => {
        expect(isUnauthorized({ status: 403 })).toBe(false)
        expect(isUnauthorized({ status: '500' })).toBe(false)
        expect(isUnauthorized({ code: 'FORBIDDEN' })).toBe(false)
        expect(isUnauthorized({ data: { status: 200 } })).toBe(false)
        expect(isUnauthorized({ data: null })).toBe(false)
        expect(isUnauthorized(new Error('401'))).toBe(false)
        expect(isUnauthorized('401')).toBe(false)
        expect(isUnauthorized(null)).toBe(false)
        expect(isUnauthorized(undefined)).toBe(false)
    })
})
