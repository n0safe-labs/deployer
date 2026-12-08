import { describe, expect, it } from 'vitest'

import { ServiceTimeout } from '../errors'

import { withServiceDeadline } from './service-deadline'

import type { ClientContext, ClientLink } from '@orpc/client'

const options = {
    service: 'project',
    origin: 'http://project:3002',
    timeoutMs: 20,
}

const hanging = (seen?: {
    signal?: AbortSignal
}): ClientLink<ClientContext> => ({
    call: (_path, _input, callOptions) => {
        if (seen) seen.signal = callOptions.signal
        return new Promise(() => undefined)
    },
})

/** A link whose call resolves to an AsyncIterable, the way a mesh stream link does. */
const streaming = (
    source: () => AsyncIterable<unknown>,
    seen?: { signal?: AbortSignal }
): ClientLink<ClientContext> => ({
    call: (_path, _input, callOptions) => {
        if (seen) seen.signal = callOptions.signal
        return Promise.resolve(source())
    },
})

const collect = async <A>(source: unknown): Promise<A[]> => {
    const values: A[] = []
    for await (const value of source as AsyncIterable<A>) values.push(value)
    return values
}

describe('withServiceDeadline', () => {
    it('fails with a ServiceTimeout when the link never answers', async () => {
        const seen: { signal?: AbortSignal } = {}
        const failure = await withServiceDeadline(hanging(seen), options)
            .call([], undefined, {} as never)
            .catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(ServiceTimeout)
        expect((failure as ServiceTimeout).kind).toBe('bad_gateway')
        // The underlying call was aborted, not merely abandoned.
        expect(seen.signal?.aborted).toBe(true)
    })

    it("propagates the caller's abort instead of reporting a timeout", async () => {
        const controller = new AbortController()
        const pending = withServiceDeadline(hanging(), {
            ...options,
            timeoutMs: 60_000,
        }).call([], undefined, { signal: controller.signal } as never)

        controller.abort(new Error('caller left'))

        await expect(pending).rejects.toThrow('caller left')
    })

    it('does not put the unary deadline on a streamed procedure', async () => {
        // Slower to ANNOUNCE than the deadline: an unary call would time out before the
        // iterable arrived. A stream's lifetime is its subscriber's, not the request's.
        const link: ClientLink<ClientContext> = {
            call: () =>
                new Promise((resolve) =>
                    setTimeout(() => {
                        resolve(
                            (async function* () {
                                await Promise.resolve()
                                yield 1
                                yield 2
                            })()
                        )
                    }, 40)
                ),
        }

        const result = await withServiceDeadline(link, {
            ...options,
            timeoutMs: 10,
            isStream: () => true,
        }).call([], undefined, {} as never)

        await expect(collect<number>(result)).resolves.toEqual([1, 2])
    })

    it('keeps the caller abort attached after the stream has been announced', async () => {
        const seen: { signal?: AbortSignal } = {}
        const controller = new AbortController()
        const link = streaming(
            () =>
                (async function* () {
                    await Promise.resolve()
                    yield 1
                    yield 2
                })(),
            seen
        )

        const result = await withServiceDeadline(link, {
            ...options,
            timeoutMs: 60_000,
            isStream: () => true,
        }).call([], undefined, { signal: controller.signal } as never)

        const iterator = (result as AsyncIterable<number>)[
            Symbol.asyncIterator
        ]()
        expect(await iterator.next()).toEqual({ value: 1, done: false })

        // The call resolved with the iterable above; the abort must still reach the
        // transport, which is what closes the upstream socket.
        controller.abort(new Error('caller left'))
        expect(seen.signal?.aborted).toBe(true)

        await iterator.return?.(undefined)
    })

    it('returns the upstream stream when the consumer unsubscribes', async () => {
        let closed = false
        const link = streaming(() =>
            (async function* () {
                await Promise.resolve()
                try {
                    yield 1
                    yield 2
                } finally {
                    closed = true
                }
            })()
        )

        const result = await withServiceDeadline(link, {
            ...options,
            timeoutMs: 60_000,
            isStream: () => true,
        }).call([], undefined, {} as never)

        const iterator = (result as AsyncIterable<number>)[
            Symbol.asyncIterator
        ]()
        expect(await iterator.next()).toEqual({ value: 1, done: false })
        await iterator.return?.(undefined)

        expect(closed).toBe(true)
    })

    it('propagates a mid-stream failure and aborts the upstream link', async () => {
        const seen: { signal?: AbortSignal } = {}
        const link = streaming(
            () =>
                (async function* () {
                    await Promise.resolve()
                    yield 1
                    throw new Error('socket closed')
                })(),
            seen
        )

        const result = await withServiceDeadline(link, {
            ...options,
            timeoutMs: 60_000,
            isStream: () => true,
        }).call([], undefined, {} as never)

        await expect(collect<number>(result)).rejects.toThrow('socket closed')
        expect(seen.signal?.aborted).toBe(true)
    })

    it('still bounds a procedure the contract does not mark as streaming', async () => {
        const failure = await withServiceDeadline(hanging(), {
            ...options,
            isStream: () => false,
        })
            .call([], undefined, {} as never)
            .catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(ServiceTimeout)
    })
})
