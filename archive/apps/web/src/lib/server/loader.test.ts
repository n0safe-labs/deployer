import { QueryClient, dehydrate } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'

import { prefetch } from './query'

/**
 * The streaming contract: a page that starts its reads and dehydrates BEFORE they
 * settle must ship the PENDING query, promise included. That promise is what the
 * client's suspense hook awaits — without it the browser would issue the request
 * itself and the whole point of the server loader is lost.
 */
describe('dehydrating a streamed page', () => {
    const includesPending = {
        shouldDehydrateQuery: (query: { state: { status: string } }) =>
            query.state.status !== 'error',
    }

    it('ships a pending query with its promise', () => {
        const queryClient = new QueryClient()
        const options = {
            queryKey: ['streamed'],
            queryFn: () => new Promise<number>(() => undefined),
        }

        // Started, deliberately not awaited — what `stream: true` does.
        void prefetch(queryClient, options)

        const state = dehydrate(queryClient, includesPending)
        expect(state.queries).toHaveLength(1)
        expect(state.queries[0]?.state.status).toBe('pending')
        expect(state.queries[0]?.promise).toBeDefined()
    })

    it('omits a query the server could not read, so the client retries', async () => {
        const queryClient = new QueryClient()
        const options = {
            queryKey: ['failed'],
            queryFn: () => Promise.reject(new Error('upstream down')),
        }

        await prefetch(queryClient, options)

        const state = dehydrate(queryClient, includesPending)
        expect(state.queries).toHaveLength(0)
    })
})
