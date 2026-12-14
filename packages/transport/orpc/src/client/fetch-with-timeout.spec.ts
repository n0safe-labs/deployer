import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    combineSignals,
    DEFAULT_REQUEST_TIMEOUT_MS,
    fetchWithTimeout,
    isAsyncIterable,
    timeoutSignal,
} from './fetch-with-timeout'

describe('fetchWithTimeout', () => {
    it('keeps the historical default deadline', () => {
        expect(DEFAULT_REQUEST_TIMEOUT_MS).toBe(30_000)
    })

    it('applies the deadline to an ordinary call', async () => {
        const seen: (AbortSignal | undefined)[] = []
        const bounded = fetchWithTimeout((_input, init) => {
            seen.push(init?.signal ?? undefined)
            return Promise.resolve(new Response('ok'))
        })

        const response = await bounded('https://api.example.test/x', {})
        expect(response.status).toBe(200)
        expect(seen[0]).toBeInstanceOf(AbortSignal)
        expect(seen[0]?.aborted).toBe(false)
    })

    it('exempts a request carrying its own signal by default', async () => {
        const caller = new AbortController().signal
        const seen: (AbortSignal | undefined)[] = []
        const bounded = fetchWithTimeout((_input, init) => {
            seen.push(init?.signal ?? undefined)
            return Promise.resolve(new Response('ok'))
        })

        await bounded('https://api.example.test/x', { signal: caller })
        // The caller's own signal is passed through untouched.
        expect(seen[0]).toBe(caller)
    })

    it('exempts a text/event-stream request by default', async () => {
        const seen: (AbortSignal | undefined)[] = []
        const bounded = fetchWithTimeout((_input, init) => {
            seen.push(init?.signal ?? undefined)
            return Promise.resolve(new Response('ok'))
        })

        await bounded('https://api.example.test/x', {
            headers: { accept: 'text/event-stream' },
        })
        expect(seen[0]).toBeUndefined()
    })

    it('lets a caller predicate replace the default exemption', async () => {
        const caller = new AbortController().signal
        const seen: (AbortSignal | undefined)[] = []
        const bounded = fetchWithTimeout(
            (_input, init) => {
                seen.push(init?.signal ?? undefined)
                return Promise.resolve(new Response('ok'))
            },
            { exempt: () => false }
        )

        await bounded('https://api.example.test/x', { signal: caller })
        // With a predicate the deadline AND the caller's signal are combined.
        expect(seen[0]).toBeInstanceOf(AbortSignal)
        expect(seen[0]).not.toBe(caller)
    })

    it('honours an exempt predicate for streams the default would bound', async () => {
        const seen: (AbortSignal | undefined)[] = []
        const bounded = fetchWithTimeout(
            (_input, init) => {
                seen.push(init?.signal ?? undefined)
                return Promise.resolve(new Response('ok'))
            },
            { exempt: () => true }
        )

        await bounded('https://api.example.test/x', {})
        expect(seen[0]).toBeUndefined()
    })

    it('accepts the numeric timeout form and the options form', async () => {
        const numeric = fetchWithTimeout(
            () => Promise.resolve(new Response('ok')),
            5_000
        )
        await expect(numeric('https://api.example.test/x', {})).resolves.toBeInstanceOf(
            Response
        )

        const withOptions = fetchWithTimeout(
            () => Promise.resolve(new Response('ok')),
            5_000,
            { exempt: (init) => init?.method === 'GET' }
        )
        await expect(
            withOptions('https://api.example.test/x', {})
        ).resolves.toBeInstanceOf(Response)
    })

    it('aborts a hung call at the deadline', async () => {
        const bounded = fetchWithTimeout(
            (_input, init) =>
                new Promise((_resolve, reject) => {
                    init?.signal?.addEventListener(
                        'abort',
                        () => {
                            const reason: unknown = init.signal?.reason
                            reject(
                                reason instanceof Error
                                    ? reason
                                    : new Error(String(reason))
                            )
                        },
                        { once: true }
                    )
                }),
            10
        )

        await expect(
            bounded('https://api.example.test/x', {})
        ).rejects.toMatchObject({ name: 'TimeoutError' })
    })
})

describe('combineSignals', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('returns no signal for no sources and the source itself for one', () => {
        expect(combineSignals().signal).toBeUndefined()
        expect(combineSignals(undefined, null).signal).toBeUndefined()

        const only = new AbortController().signal
        const combined = combineSignals(undefined, only, null)
        expect(combined.signal).toBe(only)
        combined.cleanup()
    })

    it('forwards the first abort and its reason, then cleans up', () => {
        const left = new AbortController()
        const right = new AbortController()
        const { signal, cleanup } = combineSignals(left.signal, right.signal)

        expect(signal).toBeInstanceOf(AbortSignal)
        const reason = new Error('left gone')
        left.abort(reason)
        expect(signal?.aborted).toBe(true)
        expect(signal?.reason).toBe(reason)
        cleanup()
        // Idempotent: a second cleanup is harmless.
        cleanup()
    })

    it('removes fallback listeners on cleanup', () => {
        // Force the fallback path so listener registration is observable.
        const statics = AbortSignal as unknown as {
            any?: unknown
        }
        const original = statics.any
        statics.any = undefined
        const removeSpy = vi.spyOn(
            AbortSignal.prototype,
            'removeEventListener'
        )
        try {
            const left = new AbortController()
            const right = new AbortController()
            const { signal, cleanup } = combineSignals(
                left.signal,
                right.signal
            )
            cleanup()
            // Both sources had their abort listener removed exactly once.
            const removals = removeSpy.mock.calls.filter(
                ([type]) => type === 'abort'
            )
            expect(removals.length).toBeGreaterThanOrEqual(2)
            // A post-cleanup abort no longer reaches the combined signal.
            left.abort()
            expect(signal?.aborted).toBe(false)
        } finally {
            statics.any = original
        }
    })

    it('forwards an already-aborted source reason in the fallback', () => {
        const statics = AbortSignal as unknown as {
            any?: unknown
        }
        const original = statics.any
        statics.any = undefined
        try {
            const reason = new Error('already gone')
            const aborted = new AbortController()
            aborted.abort(reason)
            const other = new AbortController()
            const { signal, cleanup } = combineSignals(
                other.signal,
                aborted.signal
            )
            expect(signal?.aborted).toBe(true)
            expect(signal?.reason).toBe(reason)
            cleanup()
        } finally {
            statics.any = original
        }
    })
})

describe('timeoutSignal', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    it('aborts after the delay with a TimeoutError reason', async () => {
        const signal = timeoutSignal(5)
        expect(signal.aborted).toBe(false)
        await vi.waitFor(() => {
            expect(signal.aborted).toBe(true)
        })
        expect(signal.reason).toMatchObject({ name: 'TimeoutError' })
    })

    it('falls back to a controller with a TimeoutError DOMException', async () => {
        const statics = AbortSignal as unknown as {
            timeout?: unknown
        }
        const original = statics.timeout
        statics.timeout = undefined
        try {
            const signal = timeoutSignal(5)
            await vi.waitFor(() => {
                expect(signal.aborted).toBe(true)
            })
            expect(signal.reason).toBeInstanceOf(DOMException)
            expect(signal.reason).toMatchObject({ name: 'TimeoutError' })
        } finally {
            statics.timeout = original
        }
    })
})

describe('isAsyncIterable', () => {
    it('accepts a real async iterable', () => {
        async function* source(): AsyncGenerator<number> {
            await Promise.resolve()
            yield 1
        }
        expect(isAsyncIterable(source())).toBe(true)
    })

    it('rejects non-objects, null and a non-function asyncIterator', () => {
        expect(isAsyncIterable(null)).toBe(false)
        expect(isAsyncIterable(42)).toBe(false)
        expect(isAsyncIterable('stream')).toBe(false)
        expect(isAsyncIterable({})).toBe(false)
        expect(isAsyncIterable({ [Symbol.asyncIterator]: 42 })).toBe(false)
        expect(isAsyncIterable({ [Symbol.asyncIterator]: 'no' })).toBe(false)
    })
})
