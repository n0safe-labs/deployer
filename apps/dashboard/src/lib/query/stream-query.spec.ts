import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'

import { createObservableQueryUtils } from '@deployer/orpc-utils/observable/tanstack-query'

import { mergeStreamItems } from './stream-feed/stream-feed'

interface Row {
    id: string
    at: string
}

/** A stand-in for the RxJS observable the Observable link plugin hands back. */
function fakeObservable(
    values: readonly Row[],
    options: { complete?: boolean } = {}
) {
    return {
        subscribe(observer: {
            next: (value: Row) => void
            complete: () => void
        }) {
            for (const value of values) observer.next(value)
            // Complete on a microtask: the stream's own subscription is assigned after
            // `subscribe` returns, and a real SSE frame never completes synchronously.
            if (options.complete ?? true) queueMicrotask(observer.complete)
            return { unsubscribe() {} }
        },
    }
}

function fakeClient(values: readonly Row[], complete?: boolean) {
    return {
        feed: {
            stream: () => fakeObservable(values, { complete }),
        },
    }
}

function fakeQueryContext(queryKey: readonly unknown[]) {
    const client = new QueryClient()
    return {
        client,
        context: {
            client,
            queryKey,
            signal: new AbortController().signal,
            meta: undefined,
        },
    }
}

describe('observable stream query', () => {
    it('accumulates a fake stream and lets the caller reduce it', async () => {
        const live = createObservableQueryUtils(
            fakeClient([
                { id: 'a', at: '2026-01-01T00:00:01.000Z' },
                { id: 'b', at: '2026-01-01T00:00:02.000Z' },
            ])
        )
        const options = live.feed.stream.experimental_streamedObservableOptions(
            {
                input: {},
                initialData: [],
            }
        )
        const { client, context } = fakeQueryContext(options.queryKey)

        const result = (await options.queryFn(context)) as Row[]
        const selected = mergeStreamItems([], result, {
            limit: 10,
            at: (row) => row.at,
            order: 'oldest-first',
        })

        expect(selected.map((row) => row.id)).toEqual(['a', 'b'])
        expect(client.getQueryData(options.queryKey)).toBeDefined()
    })

    it('treats a clean end as incomplete when the caller says so', async () => {
        const live = createObservableQueryUtils(
            fakeClient([{ id: 'a', at: '2026-01-01T00:00:01.000Z' }])
        )
        const options = live.feed.stream.experimental_streamedObservableOptions(
            {
                input: {},
                initialData: [],
                isComplete: () => false,
            }
        )
        const { context } = fakeQueryContext(options.queryKey)

        await expect(options.queryFn(context)).rejects.toThrow(
            'Stream ended before the work completed'
        )
    })
})
