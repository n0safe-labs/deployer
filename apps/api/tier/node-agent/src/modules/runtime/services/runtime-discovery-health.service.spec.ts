import { Deferred, Duration, Effect, Fiber } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    healthUrlForReplicaAddress,
    RuntimeDiscoveryHealth,
    RuntimeDiscoveryWaitTimeoutError,
    waitForDiscoveryService,
} from './runtime-discovery-health.service'

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

describe('healthUrlForReplicaAddress', () => {
    it('maps ws/wss/http/https replica addresses to their origin /health/ready URL', () => {
        expect(
            healthUrlForReplicaAddress(
                'ws://replica-1:8080/socket?x=1#fragment'
            )
        ).toBe('http://replica-1:8080/health/ready')
        expect(healthUrlForReplicaAddress('wss://replica-1.example/v1')).toBe(
            'https://replica-1.example/health/ready'
        )
        expect(healthUrlForReplicaAddress('http://127.0.0.1:3000/api')).toBe(
            'http://127.0.0.1:3000/health/ready'
        )
        expect(healthUrlForReplicaAddress('https://[::1]:8443')).toBe(
            'https://[::1]:8443/health/ready'
        )
    })

    it('returns null for invalid, credentialed, whitespace or control addresses', () => {
        for (const address of [
            '',
            'not a url',
            'ftp://host',
            'ws://user:pass@host',
            'ws://user@host',
            'ws://host/path with space',
            ' ws://host',
            'ws://host\n',
            'ws://host/\0',
            'http://',
        ]) {
            expect(healthUrlForReplicaAddress(address)).toBeNull()
        }
    })
})

describe('RuntimeDiscoveryHealth', () => {
    it('probes the mapped /health/ready URL with GET and treats 2xx as healthy', async () => {
        const calls: {
            readonly input: string | URL | Request
            readonly init: RequestInit | undefined
        }[] = []
        const fetchImpl = (input: string, init?: RequestInit) => {
            calls.push({ input, init })
            return Promise.resolve(new Response('{}', { status: 200 }))
        }
        const health = new RuntimeDiscoveryHealth.live({ fetchImpl })

        await expect(
            run(health.probe('ws://replica-1:8080/socket'))
        ).resolves.toBe(true)
        expect(calls).toHaveLength(1)
        expect(calls[0]?.input).toBe('http://replica-1:8080/health/ready')
        expect(calls[0]?.init).toMatchObject({
            method: 'GET',
            headers: { accept: 'application/json' },
            redirect: 'error',
        })
        expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal)
    })

    it('treats non-2xx responses as unhealthy', async () => {
        for (const status of [404, 503]) {
            const fetchImpl = () =>
                Promise.resolve(new Response(null, { status }))
            const health = new RuntimeDiscoveryHealth.live({ fetchImpl })
            await expect(
                run(health.probe('https://replica-1:8443'))
            ).resolves.toBe(false)
        }
    })

    it('returns false without fetching for an invalid address', async () => {
        let fetched = false
        const fetchImpl = () => {
            fetched = true
            return Promise.resolve(new Response())
        }
        const health = new RuntimeDiscoveryHealth.live({ fetchImpl })
        await expect(run(health.probe('ftp://invalid'))).resolves.toBe(false)
        expect(fetched).toBe(false)
    })

    it('returns false on rejection, synchronous throw and timeout without throwing', async () => {
        const rejecting = new RuntimeDiscoveryHealth.live({
            fetchImpl: () => Promise.reject(new Error('network down')),
        })
        await expect(run(rejecting.probe('ws://replica-1:8080'))).resolves.toBe(
            false
        )

        const throwing = new RuntimeDiscoveryHealth.live({
            fetchImpl: () => {
                throw new Error('sync failure')
            },
        })
        await expect(run(throwing.probe('ws://replica-1:8080'))).resolves.toBe(
            false
        )

        let signal: AbortSignal | undefined
        const hanging = new RuntimeDiscoveryHealth.live({
            fetchImpl: (_input: string, init?: RequestInit) => {
                signal = init?.signal ?? undefined
                return new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener(
                        'abort',
                        () => {
                            reject(new Error('aborted'))
                        },
                        { once: true }
                    )
                })
            },
            timeoutMs: 10,
        })
        await expect(run(hanging.probe('ws://replica-1:8080'))).resolves.toBe(
            false
        )
        expect(signal?.aborted).toBe(true)
    })
})

describe('waitForDiscoveryService', () => {
    it('returns immediately when the attempt is already healthy', async () => {
        let calls = 0
        const ready = { healthy: true, name: 'svc' }
        const result = await run(
            waitForDiscoveryService({
                service: 'svc',
                timeoutMs: 1_000,
                pollIntervalMs: 10,
                now: () => 0,
                attempt: () => {
                    calls += 1
                    return Effect.succeed(ready)
                },
            })
        )
        expect(result).toBe(ready)
        expect(calls).toBe(1)
    })

    it('polls through null and unhealthy attempts until a healthy result', async () => {
        const answers: ({ readonly healthy: boolean } | null)[] = [
            null,
            { healthy: false },
            { healthy: true },
        ]
        let calls = 0
        const result = await run(
            waitForDiscoveryService({
                service: 'flapping',
                timeoutMs: 1_000,
                pollIntervalMs: 1,
                attempt: () => Effect.succeed(answers[calls++] ?? null),
            })
        )
        expect(result.healthy).toBe(true)
        expect(calls).toBe(3)
    })

    it('treats attempt errors as not ready and keeps polling', async () => {
        let calls = 0
        const result = await run(
            waitForDiscoveryService({
                service: 'erroring',
                timeoutMs: 1_000,
                pollIntervalMs: 1,
                attempt: () => {
                    calls += 1
                    return calls === 1
                        ? Effect.fail(new Error('probe failed'))
                        : Effect.succeed({ healthy: true })
                },
            })
        )
        expect(result.healthy).toBe(true)
        expect(calls).toBe(2)
    })

    it('fails with a typed timeout error carrying service and timeoutMs', async () => {
        let nowMs = 1_000
        let calls = 0
        const error = await run(
            waitForDiscoveryService({
                service: 'svc-timeout',
                timeoutMs: 50,
                pollIntervalMs: 1,
                now: () => nowMs,
                attempt: () => {
                    calls += 1
                    nowMs += 30
                    return Effect.succeed(null)
                },
            }).pipe(Effect.flip)
        )
        expect(error).toBeInstanceOf(RuntimeDiscoveryWaitTimeoutError)
        expect(error.code).toBe('DISCOVERY_WAIT_TIMEOUT')
        expect(error.service).toBe('svc-timeout')
        expect(error.timeoutMs).toBe(50)
        expect(error.message).toContain('svc-timeout')
        expect(error.message).toContain('50')
        expect(calls).toBe(2)
    })

    it('rejects non-positive or non-finite timeout and poll interval with RangeError', () => {
        const base = {
            service: 'svc',
            timeoutMs: 100,
            pollIntervalMs: 10,
            attempt: () => Effect.succeed({ healthy: true }),
        }
        for (const timeoutMs of [0, -1, Number.NaN, Infinity]) {
            expect(() =>
                waitForDiscoveryService({ ...base, timeoutMs })
            ).toThrow(RangeError)
        }
        for (const pollIntervalMs of [0, -1, Number.NaN, Infinity]) {
            expect(() =>
                waitForDiscoveryService({ ...base, pollIntervalMs })
            ).toThrow(RangeError)
        }
    })

    it('stops promptly on interruption without further attempts', async () => {
        const program = Effect.gen(function* () {
            let calls = 0
            const started = yield* Deferred.make<undefined>()
            const wait = waitForDiscoveryService({
                service: 'svc',
                timeoutMs: 10_000,
                pollIntervalMs: 5_000,
                attempt: () =>
                    Effect.gen(function* () {
                        calls += 1
                        if (calls === 1) {
                            yield* Deferred.succeed(started, undefined)
                        }
                        return null as { readonly healthy: boolean } | null
                    }),
            })
            const fiber = yield* Effect.forkChild(wait)
            yield* Deferred.await(started)
            yield* Fiber.interrupt(fiber)
            yield* Effect.sleep(Duration.millis(20))
            return calls
        })
        await expect(run(program)).resolves.toBe(1)
    })
})
