import { oc } from '@orpc/contract'
import { of } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'
import * as z from 'zod'

import { observable } from './contract'
import { observableLinkPlugin } from './observable-plugin'

import type { Observable as RxObservable } from 'rxjs'

const chunk = z.object({ id: z.string() })

function makeContract(outputSchema: unknown) {
    return {
        nodes: {
            stream: { '~orpc': { outputSchemas: [outputSchema] } },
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

const collect = async <A>(source: RxObservable<A>): Promise<A[]> =>
    await new Promise<A[]>((resolve, reject) => {
        const values: A[] = []
        source.subscribe({
            next: (value) => {
                values.push(value)
            },
            error: reject,
            complete: () => {
                resolve(values)
            },
        })
    })

describe('observableLinkPlugin', () => {
    it('turns a streamed output into an Observable at the full contract path', async () => {
        const contract = makeContract(observable(chunk))
        const plugin = observableLinkPlugin(contract)

        const result = await plugin.intercept(
            { path: ['nodes', 'stream'], input: undefined },
            () =>
                Promise.resolve(
                    (async function* () {
                        await Promise.resolve()
                        yield { id: 'a' }
                        yield { id: 'b' }
                    })()
                )
        )

        expect(typeof (result as { subscribe?: unknown }).subscribe).toBe(
            'function'
        )
        await expect(
            collect(result as RxObservable<{ id: string }>)
        ).resolves.toEqual([{ id: 'a' }, { id: 'b' }])
    })

    it('still recognises an already-prefixed mesh path', async () => {
        const contract = makeContract(observable(chunk))
        const plugin = observableLinkPlugin(contract)

        const result = await plugin.intercept(
            { path: ['contract-id', 'nodes', 'stream'], input: undefined },
            () =>
                Promise.resolve(
                    (async function* () {
                        await Promise.resolve()
                        yield { id: 'prefixed' }
                    })()
                )
        )

        await expect(
            collect(result as RxObservable<{ id: string }>)
        ).resolves.toEqual([{ id: 'prefixed' }])
    })

    it('converts an Observable input into the AsyncIterable the wire carries', async () => {
        const contract = makeContract(observable(chunk))
        const plugin = observableLinkPlugin(contract)
        let forwarded: unknown

        await plugin.intercept(
            { path: ['nodes', 'stream'], input: of({ id: 'x' }) },
            (call) => {
                forwarded = call.input
                return Promise.resolve('ok')
            }
        )

        expect(Symbol.asyncIterator in (forwarded as object)).toBe(true)
        const collected: { id: string }[] = []
        for await (const value of forwarded as AsyncIterable<{ id: string }>) {
            collected.push(value)
        }
        expect(collected).toEqual([{ id: 'x' }])
    })

    it('recognises a procedure that streams its INPUT even when the output is plain', async () => {
        const contract = {
            nodes: {
                upload: {
                    '~orpc': {
                        inputSchemas: [observable(chunk)],
                        outputSchemas: [
                            oc.output(chunk)['~orpc'].outputSchemas?.[0],
                        ],
                    },
                },
            },
        }
        const plugin = observableLinkPlugin(contract)
        let forwarded: unknown

        await plugin.intercept(
            { path: ['nodes', 'upload'], input: of({ id: 'in' }) },
            (call) => {
                forwarded = call.input
                return Promise.resolve('ok')
            }
        )

        expect(Symbol.asyncIterator in (forwarded as object)).toBe(true)
    })

    it('leaves a plain procedure untouched', async () => {
        const contract = makeContract(
            oc.output(chunk)['~orpc'].outputSchemas?.[0]
        )
        const plugin = observableLinkPlugin(contract)
        const payload = { id: 'plain' }

        const result = await plugin.intercept(
            { path: ['nodes', 'plain'], input: undefined },
            () => Promise.resolve(payload)
        )

        expect(result).toBe(payload)
    })

    it('passes an unknown path through rather than guessing', async () => {
        const contract = makeContract(observable(chunk))
        const plugin = observableLinkPlugin(contract)
        const next = vi.fn(() => Promise.resolve('untouched'))

        const result = await plugin.intercept(
            { path: ['nodes', 'nope'], input: undefined },
            next
        )

        expect(result).toBe('untouched')
        expect(next).toHaveBeenCalledTimes(1)
    })
})
