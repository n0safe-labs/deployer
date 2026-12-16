import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Deferred, Effect, Fiber } from 'effect'
import { afterEach, describe, expect, it } from 'vitest'

import {
    openRuntimeGovernanceStore,
    RuntimeGovernanceStore,
    type RuntimeGovernanceStoreShape,
} from '../../../local/runtime-audit-store/runtime-audit-store'

import {
    canonicalIdempotencyBodyHash,
    RUNTIME_IDEMPOTENCY_TTL_MS,
    RuntimeIdempotencyConflictError,
    RuntimeIdempotencyInvalidKeyError,
    RuntimeIdempotencyService,
    RuntimeIdempotencyStoreUnavailableError,
    validateRuntimeIdempotencyKey,
    type RuntimeIdempotencyInput,
} from './runtime-idempotency.service'

const dirs: string[] = []
const stores: RuntimeGovernanceStoreShape[] = []

const freshDir = () => {
    const dir = mkdtempSync(join(tmpdir(), 'runtime-idempotency-service-'))
    dirs.push(dir)
    return dir
}

afterEach(async () => {
    for (const store of stores.splice(0)) {
        await Effect.runPromise(store.close())
    }
    for (const dir of dirs.splice(0)) {
        rmSync(dir, { recursive: true, force: true })
    }
})

const openStore = async (
    dir = freshDir()
): Promise<RuntimeGovernanceStoreShape> => {
    const store = await openRuntimeGovernanceStore(dir)
    stores.push(store)
    return store
}

const run = <A, E>(
    effect: Effect.Effect<A, E, RuntimeGovernanceStore>,
    store: RuntimeGovernanceStoreShape
) =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(RuntimeGovernanceStore, store))
    )

const request = (
    overrides: Partial<RuntimeIdempotencyInput> = {}
): RuntimeIdempotencyInput => ({
    workload: { workloadId: 'wl-1', deploymentId: 'dep-1' },
    procedure: '/v1/workloads/write',
    key: 'key-1',
    body: { a: 1 },
    requestId: 'req-1',
    ...overrides,
})

describe('RuntimeIdempotencyService helpers', () => {
    it('exposes the 24h default TTL', () => {
        expect(RUNTIME_IDEMPOTENCY_TTL_MS).toBe(24 * 60 * 60 * 1000)
    })

    it('validates opaque printable ASCII keys and rejects absent/empty/invalid ones', () => {
        expect(validateRuntimeIdempotencyKey(undefined)).toBeUndefined()
        expect(validateRuntimeIdempotencyKey('abc-123_!~')).toBe('abc-123_!~')
        expect(validateRuntimeIdempotencyKey('a'.repeat(200))).toBe(
            'a'.repeat(200)
        )

        for (const key of [
            '',
            ' ',
            'a'.repeat(201),
            'bad\nkey',
            'bad\x00key',
            'bad\tkey',
            ' key',
            'key ',
            'clé',
        ]) {
            expect(() => validateRuntimeIdempotencyKey(key)).toThrow(
                RuntimeIdempotencyInvalidKeyError
            )
        }
    })

    it('hashes canonical JSON with sorted object keys and ordered arrays', () => {
        const expected = createHash('sha256')
            .update('{"a":1,"b":[true,null,"x"]}')
            .digest('hex')
        expect(
            canonicalIdempotencyBodyHash({ b: [true, null, 'x'], a: 1 })
        ).toBe(expected)

        expect(
            canonicalIdempotencyBodyHash({ a: 1, b: { c: 2, d: [1, 2] } })
        ).toBe(canonicalIdempotencyBodyHash({ b: { d: [1, 2], c: 2 }, a: 1 }))
        expect(canonicalIdempotencyBodyHash([1, 2])).not.toBe(
            canonicalIdempotencyBodyHash([2, 1])
        )
        expect(canonicalIdempotencyBodyHash({ a: 1, b: undefined })).toBe(
            canonicalIdempotencyBodyHash({ a: 1 })
        )
        expect(canonicalIdempotencyBodyHash([undefined])).toBe(
            canonicalIdempotencyBodyHash([null])
        )
        expect(canonicalIdempotencyBodyHash(undefined)).toHaveLength(64)
    })
})

describe('RuntimeIdempotencyService', () => {
    it('replays the same key and body once and returns the original request id', async () => {
        const store = await openStore()
        const now = 1_700_000_000_000
        const service = new RuntimeIdempotencyService.live(store, {
            now: () => now,
        })
        let calls = 0
        const handler = () =>
            Effect.sync(() => {
                calls += 1
                return { id: 'result-1', nested: { ok: true } }
            })

        const first = await run(
            service.run(
                request({ body: { b: 2, a: 1 }, requestId: 'req-orig' }),
                handler
            ),
            store
        )
        expect(first).toEqual({
            value: { id: 'result-1', nested: { ok: true } },
            status: 200,
            replayed: false,
            originalRequestId: 'req-orig',
        })

        const second = await run(
            service.run(
                request({ body: { a: 1, b: 2 }, requestId: 'req-replay' }),
                handler
            ),
            store
        )
        expect(second).toEqual({
            value: { id: 'result-1', nested: { ok: true } },
            status: 200,
            replayed: true,
            originalRequestId: 'req-orig',
        })
        expect(calls).toBe(1)
    })

    it('conflicts when the same key is reused with a different body and never leaks the body', async () => {
        const store = await openStore()
        const service = new RuntimeIdempotencyService.live(store, {
            now: () => 1_700_000_000_000,
        })
        let calls = 0
        const handler = () =>
            Effect.sync(() => {
                calls += 1
                return { ok: true }
            })
        await run(
            service.run(
                request({
                    body: { secret: 'SUPER_SECRET_BODY', value: 1 },
                }),
                handler
            ),
            store
        )

        const error = await run(
            service.run(
                request({
                    body: { secret: 'SUPER_SECRET_BODY', value: 2 },
                }),
                handler
            ),
            store
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(RuntimeIdempotencyConflictError)
        if (!(error instanceof RuntimeIdempotencyConflictError)) return
        expect(error.code).toBe('IDEMPOTENCY_CONFLICT')
        expect(error.reason).toBe('idempotency_conflict')
        expect(error.message).not.toContain('SUPER_SECRET_BODY')
        expect(String(error)).not.toContain('SUPER_SECRET_BODY')
        expect(calls).toBe(1)
    })

    it('returns idempotency_in_progress for a concurrent request with the same key', async () => {
        const store = await openStore()
        const service = new RuntimeIdempotencyService.live(store, {
            now: () => 1_700_000_000_000,
        })

        const program = Effect.gen(function* () {
            const started = yield* Deferred.make<undefined>()
            const release = yield* Deferred.make<undefined>()
            let calls = 0
            const handler = () =>
                Effect.gen(function* () {
                    calls += 1
                    yield* Deferred.succeed(started, undefined)
                    yield* Deferred.await(release)
                    return { ok: true }
                })

            const firstFiber = yield* Effect.forkChild(
                service.run(request({ requestId: 'req-first' }), handler)
            )
            yield* Deferred.await(started)
            const secondError = yield* Effect.flip(
                service.run(request({ requestId: 'req-second' }), handler)
            )
            yield* Deferred.succeed(release, undefined)
            const first = yield* Fiber.join(firstFiber)
            return { first, secondError, calls }
        })

        const { first, secondError, calls } = await run(program, store)
        expect(first.replayed).toBe(false)
        expect(secondError).toBeInstanceOf(RuntimeIdempotencyConflictError)
        if (secondError instanceof RuntimeIdempotencyConflictError) {
            expect(secondError.code).toBe('IDEMPOTENCY_CONFLICT')
            expect(secondError.reason).toBe('idempotency_in_progress')
        }
        expect(calls).toBe(1)
    })

    it('keeps completed records durable across a store reopen', async () => {
        const dir = freshDir()
        const now = 1_700_000_000_000
        let calls = 0
        const handler = () =>
            Effect.sync(() => {
                calls += 1
                return { persisted: true }
            })

        const firstStore = await openStore(dir)
        const firstService = new RuntimeIdempotencyService.live(firstStore, {
            now: () => now,
        })
        const first = await run(
            firstService.run(
                request({ key: 'durable', requestId: 'req-first' }),
                handler
            ),
            firstStore
        )
        await Effect.runPromise(firstStore.close())

        const reopened = await openStore(dir)
        const reopenedService = new RuntimeIdempotencyService.live(reopened, {
            now: () => now,
        })
        const replay = await run(
            reopenedService.run(
                request({ key: 'durable', requestId: 'req-replay' }),
                handler
            ),
            reopened
        )
        expect(replay).toEqual({
            value: first.value,
            status: 200,
            replayed: true,
            originalRequestId: 'req-first',
        })
        expect(calls).toBe(1)
    })

    it('treats expired records as new and prunes expired records by count', async () => {
        const store = await openStore()
        let now = 1_700_000_000_000
        const service = new RuntimeIdempotencyService.live(store, {
            now: () => now,
            ttlMs: 50,
        })
        let calls = 0
        const handler = () =>
            Effect.sync(() => {
                calls += 1
                return { call: calls }
            })

        const first = await run(
            service.run(request({ key: 'expiring' }), handler),
            store
        )
        now += 50
        const second = await run(
            service.run(request({ key: 'expiring' }), handler),
            store
        )
        expect(first.value).toEqual({ call: 1 })
        expect(second.value).toEqual({ call: 2 })
        expect(second.replayed).toBe(false)
        expect(calls).toBe(2)

        await run(service.run(request({ key: 'prune-1' }), handler), store)
        await run(service.run(request({ key: 'prune-2' }), handler), store)
        now += 51
        const pruned = await run(service.prune(), store)
        expect(pruned).toBe(3)
        expect(await run(service.prune(), store)).toBe(0)
    })

    it('returns store unavailable without executing the handler when the store is closed', async () => {
        const store = await openStore()
        await Effect.runPromise(store.close())
        const service = new RuntimeIdempotencyService.live(store)
        let calls = 0
        const error = await run(
            service.run(
                request({ body: { secret: 'SUPER_SECRET_BODY' } }),
                () =>
                    Effect.sync(() => {
                        calls += 1
                        return { ok: true }
                    })
            ),
            store
        ).catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(RuntimeIdempotencyStoreUnavailableError)
        if (!(error instanceof RuntimeIdempotencyStoreUnavailableError)) {
            return
        }
        expect(error.code).toBe('IDEMPOTENCY_STORE_UNAVAILABLE')
        expect(error.reason).toBe('idempotency_store_unavailable')
        expect(String(error)).not.toContain('SUPER_SECRET_BODY')
        expect(calls).toBe(0)
    })

    it('aborts a failed handler so the same key can be retried with the original error unchanged', async () => {
        const store = await openStore()
        const service = new RuntimeIdempotencyService.live(store, {
            now: () => 1_700_000_000_000,
        })
        let calls = 0
        const failure = new Error('handler failed')
        const failed = await run(
            service.run(request({ key: 'retry' }), () => {
                calls += 1
                return Effect.fail(failure)
            }),
            store
        ).catch((caught: unknown) => caught)
        expect(failed).toBe(failure)
        expect(calls).toBe(1)

        const retried = await run(
            service.run(request({ key: 'retry' }), () =>
                Effect.sync(() => {
                    calls += 1
                    return { retried: true }
                })
            ),
            store
        )
        expect(retried).toEqual({
            value: { retried: true },
            status: 200,
            replayed: false,
            originalRequestId: 'req-1',
        })
        expect(calls).toBe(2)
    })

    it('aborts and reports store unavailable when completion fails', async () => {
        const store = await openStore()
        const failingStore = {
            ...store,
            completeIdempotency: () => Effect.succeed(false),
        }
        const service = new RuntimeIdempotencyService.live(failingStore, {
            now: () => 1_700_000_000_000,
        })
        let calls = 0
        const error = await run(
            service.run(request({ key: 'complete-fail' }), () =>
                Effect.sync(() => {
                    calls += 1
                    return { ok: true }
                })
            ),
            store
        ).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeIdempotencyStoreUnavailableError)
        expect(calls).toBe(1)

        const retried = await run(
            new RuntimeIdempotencyService.live(store, {
                now: () => 1_700_000_000_000,
            }).run(request({ key: 'complete-fail' }), () =>
                Effect.sync(() => {
                    calls += 1
                    return { ok: true }
                })
            ),
            store
        )
        expect(retried.replayed).toBe(false)
        expect(calls).toBe(2)
    })

    it('aborts and reports store unavailable when the handler result is undefined', async () => {
        const store = await openStore()
        const service = new RuntimeIdempotencyService.live(store, {
            now: () => 1_700_000_000_000,
        })
        const error = await run(
            service.run(request({ key: 'undefined-result' }), () =>
                Effect.succeed(undefined)
            ),
            store
        ).catch((caught: unknown) => caught)
        expect(error).toBeInstanceOf(RuntimeIdempotencyStoreUnavailableError)

        const retried = await run(
            service.run(request({ key: 'undefined-result' }), () =>
                Effect.succeed({ ok: true })
            ),
            store
        )
        expect(retried.value).toEqual({ ok: true })
        expect(retried.replayed).toBe(false)
    })

    it('rejects invalid keys before touching the store or handler', async () => {
        const store = await openStore()
        const service = new RuntimeIdempotencyService.live(store)
        let calls = 0
        for (const key of [
            '',
            ' ',
            'a'.repeat(201),
            'bad\nkey',
            ' key',
            'key ',
        ]) {
            const error = await run(
                service.run(
                    request({
                        key,
                        body: { secret: 'SUPER_SECRET_BODY' },
                    }),
                    () =>
                        Effect.sync(() => {
                            calls += 1
                            return { ok: true }
                        })
                ),
                store
            ).catch((caught: unknown) => caught)
            expect(error).toBeInstanceOf(RuntimeIdempotencyInvalidKeyError)
            if (!(error instanceof RuntimeIdempotencyInvalidKeyError)) {
                continue
            }
            expect(error.code).toBe('INVALID_IDEMPOTENCY_KEY')
            expect(error.reason).toBe('invalid_idempotency_key')
            expect(String(error)).not.toContain('SUPER_SECRET_BODY')
        }
        expect(calls).toBe(0)

        const closed = await openStore()
        await Effect.runPromise(closed.close())
        const closedService = new RuntimeIdempotencyService.live(closed)
        await expect(
            run(
                closedService.run(request({ key: ' bad' }), () =>
                    Effect.succeed({ ok: true })
                ),
                closed
            )
        ).rejects.toBeInstanceOf(RuntimeIdempotencyInvalidKeyError)
    })

    it('executes without dedupe when no key is provided', async () => {
        const store = await openStore()
        const service = new RuntimeIdempotencyService.live(store)
        let calls = 0
        const handler = () =>
            Effect.sync(() => {
                calls += 1
                return { call: calls }
            })

        const first = await run(
            service.run(
                request({ key: undefined, requestId: 'req-a' }),
                handler
            ),
            store
        )
        const second = await run(
            service.run(
                request({ key: undefined, requestId: 'req-b' }),
                handler
            ),
            store
        )
        expect(first).toEqual({
            value: { call: 1 },
            status: 200,
            replayed: false,
            originalRequestId: 'req-a',
        })
        expect(second).toEqual({
            value: { call: 2 },
            status: 200,
            replayed: false,
            originalRequestId: 'req-b',
        })
        expect(calls).toBe(2)
    })

    it('stores only a redacted marker when persistResponse is false and refuses replay', async () => {
        const store = await openStore()
        let storedBody: string | undefined
        let storedStatus: number | undefined
        const spyStore: RuntimeGovernanceStoreShape = {
            ...store,
            completeIdempotency: (input) => {
                storedBody = input.body
                storedStatus = input.status
                return store.completeIdempotency(input)
            },
        }
        const service = new RuntimeIdempotencyService.live(spyStore, {
            now: () => 1_700_000_000_000,
        })
        let calls = 0
        const handler = () =>
            Effect.sync(() => {
                calls += 1
                return { value: 'SUPER_SECRET_RESPONSE' }
            })

        const first = await run(
            service.run(
                request({
                    key: 'secret-key',
                    procedure: 'secrets.read',
                    body: { ref: 'DATABASE_URL' },
                    requestId: 'req-secret-first',
                    persistResponse: false,
                }),
                handler
            ),
            spyStore
        )
        expect(first.value).toEqual({ value: 'SUPER_SECRET_RESPONSE' })
        expect(first.replayed).toBe(false)
        expect(first.originalRequestId).toBe('req-secret-first')
        expect(calls).toBe(1)
        expect(storedStatus).toBe(204)
        expect(storedBody).toBe(JSON.stringify({ redacted: true }))
        expect(storedBody).not.toContain('SUPER_SECRET_RESPONSE')

        const replayError = await run(
            service.run(
                request({
                    key: 'secret-key',
                    procedure: 'secrets.read',
                    body: { ref: 'DATABASE_URL' },
                    requestId: 'req-secret-replay',
                    persistResponse: false,
                }),
                handler
            ),
            spyStore
        ).catch((caught: unknown) => caught)
        expect(replayError).toBeInstanceOf(RuntimeIdempotencyConflictError)
        if (!(replayError instanceof RuntimeIdempotencyConflictError)) return
        expect(replayError.code).toBe('IDEMPOTENCY_CONFLICT')
        expect(replayError.reason).toBe('idempotency_replay_unavailable')
        expect(String(replayError)).not.toContain('SUPER_SECRET_RESPONSE')
        expect(calls).toBe(1)
    })

    it('scopes the same key independently by workload, deployment and procedure', async () => {
        const store = await openStore()
        const service = new RuntimeIdempotencyService.live(store, {
            now: () => 1_700_000_000_000,
        })
        let calls = 0
        const handler = () =>
            Effect.sync(() => {
                calls += 1
                return { call: calls }
            })
        const variants = [
            request({
                key: 'shared',
                requestId: 'req-w1',
            }),
            request({
                key: 'shared',
                requestId: 'req-w2',
                workload: { workloadId: 'wl-2', deploymentId: 'dep-1' },
            }),
            request({
                key: 'shared',
                requestId: 'req-d2',
                workload: { workloadId: 'wl-1', deploymentId: 'dep-2' },
            }),
            request({
                key: 'shared',
                requestId: 'req-p2',
                procedure: '/v1/other',
            }),
        ]

        for (const variant of variants) {
            const result = await run(service.run(variant, handler), store)
            expect(result.replayed).toBe(false)
            expect(result.originalRequestId).toBe(variant.requestId)
        }
        expect(calls).toBe(4)

        const replay = await run(service.run(variants[0]!, handler), store)
        expect(replay.replayed).toBe(true)
        expect(replay.value).toEqual({ call: 1 })
        expect(calls).toBe(4)
    })
})
