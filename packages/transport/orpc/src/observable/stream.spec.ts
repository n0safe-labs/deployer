import { eventIterator, oc } from '@orpc/contract'
import { Deferred, Effect, Fiber, Stream } from 'effect'
import { describe, expect, it } from 'vitest'
import * as z from 'zod'

import {
    STREAM_DETAILS_SYMBOL,
    getStreamSchemaDetails,
    streamFromAsyncIterable,
    streamed,
} from './stream'

const chunk = z.object({ id: z.string() })

describe('streamed()', () => {
    it('marks the schema so a link can tell it apart from a plain one', () => {
        const schema = streamed(chunk)
        expect(getStreamSchemaDetails(schema)).toBeDefined()

        const standard = (
            schema as unknown as {
                '~standard': Record<PropertyKey, unknown>
            }
        )['~standard']
        expect(standard[STREAM_DETAILS_SYMBOL]).toBeDefined()
    })

    it('leaves a plain schema unmarked', () => {
        const plain = oc.output(chunk)
        expect(getStreamSchemaDetails(plain)).toBeUndefined()
    })

    it('accepts an AsyncIterable, so a caller may pass the wire form directly', () => {
        const schema = streamed(chunk)
        const iterable = (async function* () {
            await Promise.resolve()
            yield { id: 'a' }
        })()

        const result = schema['~standard'].validate(iterable) as {
            readonly issues?: unknown
        }
        expect(result.issues).toBeUndefined()
    })

    it('still uses the eventIterator transport underneath', () => {
        // A plain eventIterator contract and a streamed() one must be wire-compatible:
        // the difference is what the CALLER holds, not what goes over the socket.
        const streamedSchema = streamed(chunk)
        const iteratorSchema = eventIterator(chunk)
        expect(getStreamSchemaDetails(iteratorSchema)).toBeUndefined()
        expect(getStreamSchemaDetails(streamedSchema)).toBeDefined()
    })
})

describe('streamFromAsyncIterable', () => {
    it('turns an async iterable into a Stream that emits in order', async () => {
        const iterable = (async function* () {
            await Promise.resolve()
            yield 1
            yield 2
            yield 3
        })()

        const collected = await Effect.runPromise(
            Stream.runCollect(
                streamFromAsyncIterable(iterable, (error) => error)
            )
        )
        expect([...collected]).toEqual([1, 2, 3])
    })

    it('converts a thrown transport error into the caller-chosen error type', async () => {
        const iterable = (async function* () {
            await Promise.resolve()
            yield 1
            throw new Error('socket closed')
        })()

        const exit = await Effect.runPromiseExit(
            Stream.runCollect(
                streamFromAsyncIterable(iterable, (error) =>
                    error instanceof Error ? error.message : 'unknown'
                )
            )
        )
        expect(exit._tag).toBe('Failure')
    })

    it('is interruption-aware: interrupting the consumer closes the source and stops pulling', async () => {
        // A hand-written iterator, not a generator: `return()` runs synchronously even
        // while a pull is pending, which is exactly the contract `fromAsyncIterable`
        // relies on to release the transport without waiting for the socket.
        const firstPull = Effect.runSync(Deferred.make<undefined>())
        const secondPull = Effect.runSync(Deferred.make<undefined>())
        let produced = 0
        let closed = false
        const iterable: AsyncIterable<number> = {
            [Symbol.asyncIterator]: () => ({
                next: () => {
                    produced += 1
                    if (produced === 1) {
                        Effect.runSync(Deferred.succeed(firstPull, undefined))
                        return Promise.resolve({ value: 1, done: false })
                    }
                    // The second pull is the one that is in flight when the interrupt
                    // lands; it never settles, so only cancellation can end the reader.
                    Effect.runSync(Deferred.succeed(secondPull, undefined))
                    return new Promise<IteratorResult<number>>(() => undefined)
                },
                return: () => {
                    closed = true
                    return Promise.resolve({ value: undefined, done: true })
                },
            }),
        }

        const fiber = Effect.runFork(
            Stream.runDrain(
                streamFromAsyncIterable(iterable, (error) => error)
            )
        )
        await Effect.runPromise(Deferred.await(firstPull))
        await Effect.runPromise(Deferred.await(secondPull))
        expect(closed).toBe(false)

        await Effect.runPromise(Fiber.interrupt(fiber))

        expect(closed).toBe(true)
        const atInterrupt = produced
        await Effect.runPromise(Effect.yieldNow)
        // No further `next()` call ran: the producer stops with the subscriber, which
        // the RxJS interval version did not guarantee.
        expect(produced).toBe(atInterrupt)
        expect(produced).toBe(2)
    })
})
