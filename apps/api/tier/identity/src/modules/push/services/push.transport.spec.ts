import { Readable } from 'node:stream'

import { Deferred, Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it, vi } from 'vitest'

import type { PushInvalid } from '../domain/push.errors'

import {
    MAX_PUSH_RESPONSE_BYTES,
    PUSH_TIMEOUT_MS,
    PushTransportError,
    WebPushTransport,
    readCappedPushResponse,
    type PushHttpRequestInput,
    type PushHttpResponse,
    type WebPushDelivery,
} from './push.transport'

vi.mock('web-push', () => ({
    default: {
        generateRequestDetails: vi.fn(() => ({
            method: 'POST',
            headers: { authorization: 'vapid t=…' },
            body: Buffer.from('encrypted'),
            endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        })),
    },
    generateVAPIDKeys: vi.fn(),
}))

const delivery: WebPushDelivery = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    keys: { p256dh: 'B'.repeat(80), auth: 'a'.repeat(20) },
    payload: '{"title":"down"}',
    vapid: {
        subject: 'mailto:ops@example.com',
        publicKey: 'public',
        privateKey: 'private',
    },
}

const publicResolver = () =>
    Promise.resolve([{ address: '93.184.216.34', family: 4 }])

const refused = async (
    endpoint: string,
    resolve?: () => Promise<{ address: string; family: number }[]>
): Promise<PushInvalid> =>
    Effect.runPromise(
        Effect.flip(
            new WebPushTransport.live({
                ...(resolve === undefined ? {} : { resolve }),
            }).validate(endpoint)
        )
    )

describe('WebPushTransport validation', () => {
    it.each([
        'https://127.0.0.1/deployer',
        'https://10.0.0.7/deployer',
        'https://192.168.1.10/deployer',
        'https://169.254.169.254/latest/meta-data',
        'https://[::1]/deployer',
        'https://[fe80::1]/deployer',
    ])(
        'refuses the private/link-local/metadata endpoint %s',
        async (endpoint) => {
            await expect(refused(endpoint)).resolves.toBeInstanceOf(Error)
        }
    )

    it('refuses a public-looking name that resolves to private space', async () => {
        const error = await refused('https://push.example.com/deployer', () =>
            Promise.resolve([{ address: '10.0.0.5', family: 4 }])
        )
        expect(error.message).toContain('non-public')
    })
})

describe('WebPushTransport send', () => {
    it('resolves once and pins only the addresses the guard approved', async () => {
        const resolve = vi.fn(publicResolver)
        const request = vi.fn((_input: PushHttpRequestInput) =>
            Promise.resolve<PushHttpResponse>({ statusCode: 201 })
        )
        const transport = new WebPushTransport.live({ resolve, request })

        await expect(
            Effect.runPromise(transport.send(delivery))
        ).resolves.toEqual({ statusCode: 201 })

        expect(resolve).toHaveBeenCalledTimes(1)
        const input = vi.mocked(request).mock.calls[0]?.[0]
        expect(input?.addresses).toEqual([
            { address: '93.184.216.34', family: 4 },
        ])
        expect(input?.url.toString()).toBe(delivery.endpoint)
        expect(input?.timeoutMs).toBe(PUSH_TIMEOUT_MS)
    })

    it('revalidates the endpoint before sending, so a re-pointed host is refused', async () => {
        const request = vi.fn((_input: PushHttpRequestInput) =>
            Promise.resolve<PushHttpResponse>({ statusCode: 201 })
        )
        const transport = new WebPushTransport.live({
            resolve: () =>
                Promise.resolve([{ address: '10.0.0.5', family: 4 }]),
            request,
        })

        const error = await Effect.runPromise(
            Effect.flip(transport.send(delivery))
        )

        expect(error).toBeInstanceOf(PushTransportError)
        expect(error.message).toContain('non-public')
        expect(request).not.toHaveBeenCalled()
    })

    it('aborts the in-flight request when the send is interrupted', async () => {
        let aborted = false
        const started = Effect.runSync(Deferred.make<undefined>())
        const request = (input: PushHttpRequestInput) =>
            new Promise<PushHttpResponse>((_resolve, reject) => {
                input.signal.addEventListener(
                    'abort',
                    () => {
                        aborted = true
                        reject(new Error('aborted'))
                    },
                    { once: true }
                )
                Effect.runSync(Deferred.succeed(started, undefined))
            })
        const transport = new WebPushTransport.live({
            resolve: publicResolver,
            request,
        })

        const fiber = Effect.runFork(transport.send(delivery))
        await Effect.runPromise(Deferred.await(started))
        await Effect.runPromise(Fiber.interrupt(fiber))

        expect(aborted).toBe(true)
    })

    it('bounds a hung request with the timeout and aborts it', async () => {
        let aborted = false
        const started = Effect.runSync(Deferred.make<undefined>())
        const request = (input: PushHttpRequestInput) =>
            new Promise<PushHttpResponse>((_resolve, reject) => {
                input.signal.addEventListener(
                    'abort',
                    () => {
                        aborted = true
                        reject(new Error('aborted'))
                    },
                    { once: true }
                )
                Effect.runSync(Deferred.succeed(started, undefined))
            })
        const transport = new WebPushTransport.live({
            resolve: publicResolver,
            request,
        })

        const error = await Effect.runPromise(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(transport.send(delivery))
                yield* Deferred.await(started)
                yield* TestClock.adjust(PUSH_TIMEOUT_MS)
                return yield* Fiber.join(fiber)
            }).pipe(Effect.provide(TestClock.layer()), Effect.flip)
        )

        expect(error).toBeInstanceOf(PushTransportError)
        expect(error.message).toContain('timed out')
        expect(aborted).toBe(true)
    })

    it.each(['https://127.0.0.1/x', 'https://[::1]/x'])(
        'refuses the literal loopback endpoint %s before any request',
        async (endpoint) => {
            const request = vi.fn((_input: PushHttpRequestInput) =>
                Promise.resolve<PushHttpResponse>({ statusCode: 201 })
            )
            const transport = new WebPushTransport.live({
                resolve: publicResolver,
                request,
            })

            const error = await Effect.runPromise(
                Effect.flip(transport.send({ ...delivery, endpoint }))
            )

            expect(error).toBeInstanceOf(PushTransportError)
            expect(error.message).toContain('non-public')
            expect(request).not.toHaveBeenCalled()
        }
    )

    it('reduces a rejected request carrying a secret body to the generic failure', async () => {
        const transport = new WebPushTransport.live({
            resolve: publicResolver,
            request: () =>
                Promise.reject(new Error('SUPERSECRET push service body')),
        })

        const error = await Effect.runPromise(
            Effect.flip(transport.send(delivery))
        )

        // The provider's rejection is attacker-influenced read-back; the transport may
        // only surface its own sentence, never the cause's message.
        expect(error).toBeInstanceOf(PushTransportError)
        expect(error.message).toBe('push delivery failed')
        expect(error.message).not.toContain('SUPERSECRET')
    })

    it('never includes the push service body in a non-2xx failure', async () => {
        const transport = new WebPushTransport.live({
            resolve: publicResolver,
            request: () =>
                Promise.resolve<PushHttpResponse>({ statusCode: 403 }),
        })

        const error = await Effect.runPromise(
            Effect.flip(transport.send(delivery))
        )

        expect(error).toBeInstanceOf(PushTransportError)
        expect(error.statusCode).toBe(403)
        expect(error.message).toBe('push service answered 403')
        expect(error.message).not.toContain('SUPERSECRET')
    })
})

describe('readCappedPushResponse', () => {
    it('stops at the cap and discards the rest of the body', async () => {
        const response = Readable.from([
            Buffer.alloc(MAX_PUSH_RESPONSE_BYTES + 1),
        ])
        Object.assign(response, { statusCode: 201 })

        const status = await readCappedPushResponse(
            response as unknown as Parameters<typeof readCappedPushResponse>[0]
        )

        expect(status).toBe(201)
        expect(response.destroyed).toBe(true)
    })
})
