import { describe, expect, it, vi } from 'vitest'

import {
    RuntimeAbortError,
    RuntimeHttpError,
    RuntimeNetworkError,
    RuntimeProtocolError,
    RuntimeTimeoutError,
} from '../errors'

import { withAbortSignal, withTimeout } from './deadline'
import {
    IDEMPOTENCY_KEY_HEADER,
    createIdempotencyKey,
    withIdempotencyHeader,
} from './idempotency'
import { collectPages, paginate } from './pagination'
import { isRetryableError, retry, retryMutation, retryRead } from './retry'
import { waitFor, waitForCondition } from './wait'

describe('pagination helpers', () => {
    it('follows nextCursor with limit and yields every item', async () => {
        const calls: unknown[] = []
        const pages = [
            { items: ['a', 'b'], nextCursor: 'c2' },
            { items: ['c'], nextCursor: null },
        ]
        const fetchPage = async (params: {
            cursor?: string
            limit?: number
        }) => {
            calls.push(params)
            const index = calls.length - 1
            return pages[index]!
        }

        const collected = await collectPages(fetchPage, {
            limit: 2,
            cursor: 'start',
        })
        expect(collected).toEqual(['a', 'b', 'c'])
        expect(calls).toEqual([
            { cursor: 'start', limit: 2 },
            { cursor: 'c2', limit: 2 },
        ])
    })

    it('paginates lazily and respects abort between pages', async () => {
        const controller = new AbortController()
        const items: string[] = []
        const iterable = paginate(
            async () => {
                controller.abort()
                return { items: ['x'], nextCursor: 'next' }
            },
            { signal: controller.signal }
        )
        await expect(
            (async () => {
                for await (const item of iterable) items.push(item)
            })()
        ).rejects.toBeInstanceOf(RuntimeAbortError)
        expect(items).toEqual([])
    })

    it('refuses a repeated cursor instead of looping forever', async () => {
        await expect(
            collectPages(async () => ({ items: [1], nextCursor: 'same' }), {
                cursor: 'same',
            })
        ).rejects.toBeInstanceOf(RuntimeProtocolError)
    })
})

describe('idempotency helpers', () => {
    it('generates unique prefixed keys', () => {
        const first = createIdempotencyKey()
        const second = createIdempotencyKey()
        expect(first).toMatch(/^idem_/u)
        expect(first).not.toBe(second)
        expect(createIdempotencyKey('op')).toMatch(/^op_/u)
    })

    it('copies headers and sets Idempotency-Key without mutating input', () => {
        const original = new Headers({ authorization: 'Bearer x' })
        const next = withIdempotencyHeader(original, 'key-1')
        expect(next.get('authorization')).toBe('Bearer x')
        expect(next.get(IDEMPOTENCY_KEY_HEADER)).toBe('key-1')
        expect(original.get(IDEMPOTENCY_KEY_HEADER)).toBeNull()

        const single = withIdempotencyHeader('key-2')
        expect(single.get(IDEMPOTENCY_KEY_HEADER)).toBe('key-2')
        expect(() => withIdempotencyHeader('  ')).toThrow(TypeError)
    })
})

describe('wait helper', () => {
    it('polls until the predicate holds and bounds timeouts', async () => {
        let checks = 0
        await waitForCondition(() => ++checks >= 2, {
            timeoutMs: 200,
            pollIntervalMs: 1,
        })
        expect(checks).toBe(2)
        expect(waitFor).toBe(waitForCondition)
        await expect(
            waitFor(() => false, { timeoutMs: 10, pollIntervalMs: 1 })
        ).rejects.toBeInstanceOf(RuntimeTimeoutError)
        const controller = new AbortController()
        controller.abort()
        await expect(
            waitFor(() => false, { signal: controller.signal })
        ).rejects.toBeInstanceOf(RuntimeAbortError)
    })
})

describe('deadline and abort helpers', () => {
    it('rejects with RuntimeTimeoutError carrying timeoutMs and operationId', async () => {
        const error = await withTimeout(
            (signal) =>
                new Promise((_resolve, reject) => {
                    signal.addEventListener('abort', () => {
                        reject(new Error('aborted'))
                    })
                }),
            20,
            { operationId: 'op_1' }
        ).then(
            () => undefined,
            (reason: unknown) => reason
        )
        expect(error).toBeInstanceOf(RuntimeTimeoutError)
        if (!(error instanceof RuntimeTimeoutError)) return
        expect(error.timeoutMs).toBe(20)
        expect(error.operationId).toBe('op_1')
    })

    it('aborts with RuntimeAbortError through withAbortSignal', async () => {
        const controller = new AbortController()
        const pending = withAbortSignal(
            (signal) =>
                new Promise((_resolve, reject) => {
                    signal.addEventListener('abort', () => {
                        reject(new DOMException('gone', 'AbortError'))
                    })
                }),
            controller.signal
        )
        controller.abort()
        await expect(pending).rejects.toBeInstanceOf(RuntimeAbortError)
    })

    it('maps DOM AbortError from an already aborted signal', async () => {
        const controller = new AbortController()
        controller.abort()
        await expect(
            withTimeout(async () => 1, 100, { signal: controller.signal })
        ).rejects.toBeInstanceOf(RuntimeAbortError)
    })
})

describe('retry helpers', () => {
    const httpError = (status: number, code?: string, retryAfterMs?: number) =>
        new RuntimeHttpError({
            status,
            code,
            message: `status ${String(status)}`,
            ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
        })

    it('retries reads up to three attempts with bounded jitter', async () => {
        const delays: number[] = []
        let attempts = 0
        const result = await retryRead(
            async () => {
                attempts += 1
                if (attempts < 3) throw httpError(503, 'UNAVAILABLE')
                return 'ok'
            },
            {
                sleep: (delay) => {
                    delays.push(delay)
                },
                random: () => 0.5,
            }
        )
        expect(result).toBe('ok')
        expect(attempts).toBe(3)
        // first cap 250 * 0.5 = 125, second cap 500 * 0.5 = 250
        expect(delays).toEqual([125, 250])
        expect(Math.max(...delays)).toBeLessThanOrEqual(2000)
    })

    it('retries network, timeout, 429 and deadline errors but never 4xx refusals', async () => {
        expect(
            isRetryableError(new RuntimeNetworkError({ message: 'down' }))
        ).toBe(true)
        expect(isRetryableError(new RuntimeTimeoutError('slow', 10))).toBe(true)
        expect(isRetryableError(httpError(429, 'RESOURCE_EXHAUSTED'))).toBe(
            true
        )
        expect(isRetryableError(httpError(502, 'UNAVAILABLE'))).toBe(true)
        expect(isRetryableError(httpError(504, 'DEADLINE_EXCEEDED'))).toBe(true)
        expect(isRetryableError(httpError(413, 'RESOURCE_EXHAUSTED'))).toBe(
            false
        )
        for (const [status, code] of [
            [400, 'INVALID_ARGUMENT'],
            [403, 'PERMISSION_DENIED'],
            [404, 'NOT_FOUND'],
            [412, 'FAILED_PRECONDITION'],
        ] as const) {
            expect(isRetryableError(httpError(status, code))).toBe(false)
        }
    })

    it('honors retryAfterMs and stops after attempts exhausted', async () => {
        const delays: number[] = []
        let attempts = 0
        await expect(
            retryRead(
                async () => {
                    attempts += 1
                    throw httpError(429, 'RESOURCE_EXHAUSTED', 777)
                },
                {
                    sleep: (delay) => {
                        delays.push(delay)
                    },
                    random: () => 1,
                }
            )
        ).rejects.toMatchObject({ status: 429 })
        expect(attempts).toBe(3)
        expect(delays).toEqual([777, 777])
    })

    it('refuses to retry mutations without an explicit idempotency key', async () => {
        let called = 0
        await expect(
            retryMutation(async () => {
                called += 1
                throw new RuntimeNetworkError({ message: 'down' })
            })
        ).rejects.toBeInstanceOf(TypeError)
        expect(called).toBe(0)

        await expect(
            retryMutation(
                async () => {
                    called += 1
                    throw new RuntimeNetworkError({ message: 'down' })
                },
                { idempotencyKey: '' }
            )
        ).rejects.toBeInstanceOf(TypeError)
        expect(called).toBe(0)
    })

    it('retries mutations only with an idempotency key', async () => {
        let attempts = 0
        const result = await retry(
            async () => {
                attempts += 1
                if (attempts === 1) throw httpError(503, 'UNAVAILABLE')
                return 'done'
            },
            {
                kind: 'mutation',
                idempotencyKey: 'key-1',
                sleep: () => undefined,
            }
        )
        expect(result).toBe('done')
        expect(attempts).toBe(2)
    })

    it('respects an AbortSignal during retry backoff', async () => {
        const controller = new AbortController()
        let attempts = 0
        const run = retryRead(
            async () => {
                attempts += 1
                throw new RuntimeNetworkError({ message: 'down' })
            },
            {
                signal: controller.signal,
                sleep: () => {
                    controller.abort()
                },
            }
        )
        await expect(run).rejects.toBeInstanceOf(RuntimeAbortError)
        expect(attempts).toBe(1)
    })

    it('does not retry non-retryable errors', async () => {
        const spy = vi.fn()
        await expect(
            retryRead(async () => {
                spy()
                throw httpError(404, 'NOT_FOUND')
            })
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
        expect(spy).toHaveBeenCalledTimes(1)
    })
})
