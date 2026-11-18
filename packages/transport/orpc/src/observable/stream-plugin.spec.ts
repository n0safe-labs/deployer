import { eventIterator, oc } from '@orpc/contract'
import { Effect, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import * as z from 'zod'

import { contractPlugin } from './contract-plugin'
import { isStreamedProcedure, streamTransform } from './stream-plugin'

const chunk = z.object({ id: z.string() })

/** A contract shaped the way a real one is: `~orpc` on each procedure, keyed by path. */
function makeContract(outputSchema: unknown) {
    return {
        nodes: {
            stream: {
                '~orpc': { outputSchemas: [outputSchema] },
            },
            plain: {
                '~orpc': {
                    outputSchemas: [
                        oc.output(chunk)['~orpc'].outputSchemas?.[0],
                    ],
                },
            },
        },
    }
}

describe('isStreamedProcedure', () => {
    it('recognises an eventIterator output', () => {
        const contract = makeContract(eventIterator(chunk))
        expect(isStreamedProcedure(contract.nodes.stream)).toBe(true)
    })

    it('rejects a plain output', () => {
        const contract = makeContract(
            oc.output(chunk)['~orpc'].outputSchemas?.[0]
        )
        expect(isStreamedProcedure(contract.nodes.plain)).toBe(false)
    })

    it('rejects a non-procedure', () => {
        expect(isStreamedProcedure(undefined)).toBe(false)
        expect(isStreamedProcedure({})).toBe(false)
    })
})

describe('contractPlugin', () => {
    it('converts a streamed output into a Stream, so the caller can run it', async () => {
        const contract = makeContract(eventIterator(chunk))
        const plugin = contractPlugin(contract, streamTransform())

        const call = {
            // serviceLink prefixes the contract id.
            path: ['contract-id', 'nodes', 'stream'],
            input: undefined,
        }

        const result = await plugin.intercept(call, () =>
            Promise.resolve(
                (async function* () {
                    await Promise.resolve()
                    yield { id: 'a' }
                    yield { id: 'b' }
                })()
            )
        )

        // The payoff: a Stream, not an AsyncIterable, so `yield*` keeps interruption.
        const collected = await Effect.runPromise(
            Stream.runCollect(result as Stream.Stream<{ id: string }>)
        )
        expect([...collected]).toEqual([{ id: 'a' }, { id: 'b' }])
    })

    it('leaves a plain procedure untouched', async () => {
        const contract = makeContract(
            oc.output(chunk)['~orpc'].outputSchemas?.[0]
        )
        const plugin = contractPlugin(contract, streamTransform())

        const payload = { id: 'plain' }
        const result = await plugin.intercept(
            { path: ['contract-id', 'nodes', 'plain'], input: undefined },
            () => Promise.resolve(payload)
        )
        expect(result).toBe(payload)
    })

    it('passes an unknown path through rather than guessing', async () => {
        const contract = makeContract(eventIterator(chunk))
        const plugin = contractPlugin(contract, streamTransform())
        const next = vi.fn(() => Promise.resolve('untouched'))

        const result = await plugin.intercept(
            { path: ['contract-id', 'nope'], input: undefined },
            next
        )

        expect(result).toBe('untouched')
        expect(next).toHaveBeenCalledTimes(1)
    })

    it('converts a Stream input into an AsyncIterable before the wire sees it', async () => {
        const contract = makeContract(eventIterator(chunk))
        const plugin = contractPlugin(contract, streamTransform())

        const stream = Stream.make({ id: 'x' }, { id: 'y' })
        let forwarded: unknown

        await plugin.intercept(
            { path: ['contract-id', 'nodes', 'stream'], input: stream },
            (call) => {
                forwarded = call.input
                return Promise.resolve('ok')
            }
        )

        // A Stream produces nothing until it runs, so the wire must receive an iterable.
        expect(Symbol.asyncIterator in (forwarded as object)).toBe(true)
        const collected: { id: string }[] = []
        for await (const value of forwarded as AsyncIterable<{ id: string }>) {
            collected.push(value)
        }
        expect(collected).toEqual([{ id: 'x' }, { id: 'y' }])
    })
})
