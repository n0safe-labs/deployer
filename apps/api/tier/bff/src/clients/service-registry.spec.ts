import { eventIterator, oc } from '@orpc/contract'
import { describe, expect, it } from 'vitest'

import { bffServiceClientOptions } from './service-registry'

/**
 * The BFF reaches its services two ways: `OpenAPILink` when it can dial them and a bare mesh
 * `ClientLink` when the node agent relays. The CALLER must not have to know which one answered.
 *
 * A streamed procedure is where that used to diverge: the direct transport installed
 * `ObservableLinkPlugin`, while the mesh link had no `StandardLink` to install into and handed
 * the BFF an `AsyncIterable`. Every BFF stream composer converts with
 * `toAsyncIteratorFromObservable`, so the mesh path failed at the mapping instead of streaming.
 *
 * `bffServiceClientOptions.decorateLink` is the seam that gives both transports the same shape;
 * this test pins the mesh side without booting Nest or an agent.
 */
const passthroughSchema = {
    '~standard': {
        version: 1 as const,
        vendor: 'bff-service-registry-test',
        validate: (value: unknown) => ({ value }),
    },
}

const contract = oc.router({
    ticks: oc.output(eventIterator(passthroughSchema)),
})

/** The smallest stream Link: one element, then completion. */
const tickingLink = {
    call: () =>
        Promise.resolve(
            (async function* () {
                await Promise.resolve()
                yield { tick: 1 }
            })()
        ),
}

const collect = async <A>(source: {
    subscribe: (observer: {
        next: (value: A) => void
        error: (error: unknown) => void
        complete: () => void
    }) => unknown
}): Promise<A[]> =>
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

describe('bffServiceClientOptions.decorateLink', () => {
    it('gives a mesh streamed procedure the Observable shape the direct transport uses', async () => {
        const decorate = bffServiceClientOptions.decorateLink
        expect(decorate).toBeDefined()

        const decorated = decorate?.(tickingLink, contract)
        const result = await decorated?.call(['ticks'], undefined, {
            context: {},
        })

        expect(typeof (result as { subscribe?: unknown }).subscribe).toBe(
            'function'
        )
        await expect(
            collect<{ tick: number }>(
                result as {
                    subscribe: (observer: {
                        next: (value: { tick: number }) => void
                        error: (error: unknown) => void
                        complete: () => void
                    }) => unknown
                }
            )
        ).resolves.toEqual([{ tick: 1 }])
    })

    it('leaves a unary procedure untouched', async () => {
        const unaryContract = oc.router({
            ping: oc.output(passthroughSchema),
        })
        const ping = { ok: true }
        const decorated = bffServiceClientOptions.decorateLink?.(
            { call: () => Promise.resolve(ping) },
            unaryContract
        )

        await expect(
            decorated?.call(['ping'], undefined, { context: {} })
        ).resolves.toBe(ping)
    })
})
